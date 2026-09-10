/*
 * The evening nudge.
 *
 * Run this on a schedule -- hourly, on the hour. Each run asks the database who
 * is due right now (their chosen hour, in their own timezone, with today still
 * unmarked) and pushes to every device they have registered.
 *
 * It lives outside the API server on purpose: this is the only piece that needs
 * the service-role key, and the process that answers browser requests should
 * never hold one. See db/05_push_reminders.sql for the two SECURITY DEFINER
 * functions it is allowed to call -- it has no direct rights on any table.
 *
 *   node --env-file-if-exists=.env scripts/send-reminders.js
 *
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY,
 *      VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: or https: URL),
 *      APP_URL (where a tapped notification opens), SUPABASE_DB_SCHEMA.
 */
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

const {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY,
  VAPID_SUBJECT,
  APP_URL = 'https://example.com',
  SUPABASE_DB_SCHEMA = 'gym',
} = process.env;

const missing = Object.entries({
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT,
}).filter(([, v]) => !v).map(([k]) => k);

if (missing.length) {
  console.error(`Missing env: ${missing.join(', ')}`);
  process.exit(1);
}

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  db: { schema: SUPABASE_DB_SCHEMA },
});

const { data: due, error } = await db.rpc('due_reminders');
if (error) {
  console.error('Could not read who is due:', error.message);
  process.exit(1);
}

if (!due?.length) {
  console.log('Nobody is due this hour.');
  process.exit(0);
}

let sent = 0;
let dropped = 0;
let failed = 0;

for (const row of due) {
  const payload = JSON.stringify({
    title: 'No mark yet today 🌿',
    body: `${row.display_name?.split(' ')[0] ?? 'Hey'} — you have not checked in yet. There is still time.`,
    url: APP_URL,
    tag: 'gymtrack-daily',
  });

  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      payload,
      // Push services hold a notification for at most this long if the device
      // is offline. A nudge that arrives tomorrow is worse than none.
      { TTL: 3 * 60 * 60, urgency: 'normal' },
    );
    await db.rpc('record_push_result', { p_id: row.subscription_id, p_ok: true });
    sent += 1;
  } catch (err) {
    // 404/410 is the push service saying this install is gone for good --
    // uninstalled, or the browser rotated the endpoint. Anything else (a 5xx,
    // a timeout) is transient and only worth counting.
    if (err?.statusCode === 404 || err?.statusCode === 410) {
      await db.rpc('forget_push', { p_id: row.subscription_id });
      dropped += 1;
    } else {
      await db.rpc('record_push_result', { p_id: row.subscription_id, p_ok: false });
      failed += 1;
      console.error(`push failed (${err?.statusCode ?? '?'}):`, err?.body ?? err?.message ?? err);
    }
  }
}

console.log(`sent ${sent}, dropped ${dropped} dead, ${failed} failed, of ${due.length} due.`);
