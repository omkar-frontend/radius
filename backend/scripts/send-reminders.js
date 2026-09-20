/*
 * The evening nudge.
 *
 * Run this on a schedule -- hourly, on the hour. Each run asks the database who
 * is due right now (their chosen hour, in their own timezone) and pushes to
 * every device they have registered.
 *
 * It lives outside the API server on purpose: this is the only piece that needs
 * the service-role key, and the process that answers browser requests should
 * never hold one. It has no direct rights on any table -- only EXECUTE on three
 * SECURITY DEFINER functions: due_nudges() and record_nudge() from
 * db/13_nudge_kinds.sql, and forget_push() from db/05_push_reminders.sql.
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

/*
 * What each kind of nudge actually says.
 *
 * The copy lives here rather than in SQL: due_nudges() decides and measures,
 * this decides how to put it. Every line is written to be read on a lock screen
 * with no app open behind it, and none of them scold -- a missed week is
 * reported, never judged.
 *
 * `tag` is per-kind so a recap cannot silently replace an unread break notice,
 * while two of the same kind still collapse rather than stack.
 */
const COPY = {
  break_ending: (name) => ({
    title: 'Break ends tomorrow 🌱',
    body: `${name} - tomorrow is the last day of your time off. No pressure either way.`,
  }),
  streak_risk: (name, d) => ({
    title: 'One day to go ⏳',
    body: `${d.have} of ${d.need} this week, and today is the last day. One more does it.`,
  }),
  weekly_recap: (name, d) => (d.met
    ? {
      title: `Last week: ${d.days} of ${d.goal} ✓`,
      body: 'Goal met. New week starts today.',
    }
    : {
      title: `Last week: ${d.days} of ${d.goal}`,
      body: `${d.goal - d.days} short. Fresh week from today.`,
    }),
  daily: (name) => ({
    title: 'No mark yet today 🌿',
    body: `${name} - you have not checked in yet. There is still time.`,
  }),
};

const { data: due, error } = await db.rpc('due_nudges');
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

const counts = {};

for (const row of due) {
  const write = COPY[row.kind];
  // A kind the database knows about and this deploy does not. Skipping beats
  // guessing: the device keeps its last_sent_at, so it is simply due again
  // tomorrow, once the deploy has caught up.
  if (!write) {
    console.error(`unknown nudge kind "${row.kind}", skipping`);
    continue;
  }

  const { title, body } = write(row.display_name?.split(' ')[0] ?? 'Hey', row.data ?? {});
  const payload = JSON.stringify({ title, body, url: APP_URL, tag: `radius-${row.kind}` });

  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      payload,
      // Push services hold a notification for at most this long if the device
      // is offline. A nudge that arrives tomorrow is worse than none.
      { TTL: 3 * 60 * 60, urgency: 'normal' },
    );
    await db.rpc('record_nudge', { p_id: row.subscription_id, p_ok: true, p_kind: row.kind });
    counts[row.kind] = (counts[row.kind] ?? 0) + 1;
    sent += 1;
  } catch (err) {
    // 404/410 is the push service saying this install is gone for good --
    // uninstalled, or the browser rotated the endpoint. Anything else (a 5xx,
    // a timeout) is transient and only worth counting.
    if (err?.statusCode === 404 || err?.statusCode === 410) {
      await db.rpc('forget_push', { p_id: row.subscription_id });
      dropped += 1;
    } else {
      await db.rpc('record_nudge', { p_id: row.subscription_id, p_ok: false, p_kind: row.kind });
      failed += 1;
      console.error(`push failed (${err?.statusCode ?? '?'}):`, err?.body ?? err?.message ?? err);
    }
  }
}

const breakdown = Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', ') || 'none';
console.log(`sent ${sent} (${breakdown}), dropped ${dropped} dead, ${failed} failed, of ${due.length} due.`);
