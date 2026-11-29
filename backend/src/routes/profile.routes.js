import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncRoute, fromSupabase } from '../middleware/error.js';

/**
 * Profile only. Sign-up, sign-in, sign-out, refresh and password reset all
 * happen in the browser against Supabase Auth directly -- this API never sees
 * a password and has no session of its own.
 *
 * The profile row is normally created by the on_auth_user_created trigger, so
 * it already exists by the time anyone gets here. GET below still handles the
 * missing case by creating it, rather than making the user fill in a form for
 * data we already hold -- see the note there.
 */
const router = Router();
router.use(requireAuth);

const COLUMNS = 'id, display_name, avatar_emoji, timezone, weekly_goal, reminder_enabled, reminder_hour, created_at';

/**
 * A bad timezone is not a cosmetic problem: gym.user_local_date() does
 * `now() at time zone <value>`, so junk in this field would break check-in for
 * that user. The database rejects it too (gym.profiles has a validation
 * trigger); catching it here just turns a 500 into a readable field error.
 */
const ianaTimezone = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    (tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Not a recognised time zone (try e.g. Asia/Kolkata).' },
  );

/** The trigger's rule, mirrored: email local-part, else a friendly default. */
function deriveDisplayName(user) {
  const local = String(user.email ?? '').split('@')[0].trim();
  return local ? local.slice(0, 60) : 'Friend';
}

/**
 * The browser tells us its own zone in X-Time-Zone. Advisory and untrusted, so
 * it is validated and falls back to UTC.
 */
function requestedTimezone(req) {
  const parsed = ianaTimezone.safeParse(req.get('X-Time-Zone') ?? '');
  return parsed.success ? parsed.data : 'UTC';
}

/**
 * GET /api/profile - get-or-create.
 *
 * A signed-in user with no profile row is not made to fill in an onboarding
 * form. Everything the row needs is already known: the id and email come from
 * the verified token, and the timezone comes from the browser. Blocking the app
 * to ask for it would add a way to lock people out while fixing nothing.
 *
 * This matters mainly for accounts that predate this app's trigger, which on a
 * Supabase project shared with other apps is a real population. Getting the
 * timezone right here is the point: without it gym.user_local_date() silently
 * falls back to UTC and check-ins land on the wrong calendar day.
 */
router.get('/', asyncRoute(async (req, res) => {
  const shapedUser = {
    id: req.user.id,
    email: req.user.email,
    createdAt: req.user.created_at,
  };

  const read = async () =>
    req.db.from('profiles').select(COLUMNS).eq('id', req.user.id).maybeSingle();

  let { data, error } = await read();
  let failure = fromSupabase(error);
  if (failure) throw failure;

  if (!data) {
    // ignoreDuplicates so a concurrent first request cannot clobber a row that
    // just appeared, or blow up on the primary key.
    const { error: seedError } = await req.db.from('profiles').upsert(
      {
        id: req.user.id,
        display_name: deriveDisplayName(req.user),
        timezone: requestedTimezone(req),
      },
      { onConflict: 'id', ignoreDuplicates: true },
    );
    failure = fromSupabase(seedError);
    if (failure) throw failure;

    ({ data, error } = await read());
    failure = fromSupabase(error);
    if (failure) throw failure;
  }

  res.json({ user: shapedUser, profile: data });
}));

const profilePatch = z
  .object({
    displayName: z.string().trim().min(1).max(60).optional(),
    avatarEmoji: z.string().trim().min(1).max(8).optional(),
    timezone: ianaTimezone.optional(),
    weeklyGoal: z.number().int().min(1).max(7).optional(),
    reminderEnabled: z.boolean().optional(),
    // Local hour in the profile's own timezone, which is why it lives here
    // rather than on the device.
    reminderHour: z.number().int().min(0).max(23).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });

router.patch('/', validate(profilePatch), asyncRoute(async (req, res) => {
  const { displayName, avatarEmoji, timezone, weeklyGoal, reminderEnabled, reminderHour } = req.body;
  const patch = {
    ...(displayName !== undefined && { display_name: displayName }),
    ...(avatarEmoji !== undefined && { avatar_emoji: avatarEmoji }),
    ...(timezone !== undefined && { timezone }),
    ...(weeklyGoal !== undefined && { weekly_goal: weeklyGoal }),
    ...(reminderEnabled !== undefined && { reminder_enabled: reminderEnabled }),
    ...(reminderHour !== undefined && { reminder_hour: reminderHour }),
  };

  // upsert, not update: a user who predates this app's trigger (likely on a
  // Supabase project shared with other apps) has no profile row yet, and an
  // UPDATE matching zero rows would fail here rather than fix itself. Every
  // other column has a default, so an insert is safe.
  const { data, error } = await req.db
    .from('profiles')
    .upsert({ id: req.user.id, ...patch }, { onConflict: 'id' })
    .select(COLUMNS)
    .single();
  const failure = fromSupabase(error);
  if (failure) throw failure;

  res.json({ profile: data });
}));

/**
 * Off for now. gym.delete_my_account() removes the auth.users row, and this
 * Supabase project is shared: that one row is the person's sign-in for every
 * app on it, not just this one. Turn back on (here and in data-card.tsx) once
 * the function erases only what belongs to Radius.
 */
const ACCOUNT_DELETION_ENABLED = false;

/**
 * DELETE /api/profile - erase the account and everything in it.
 *
 * The work is done by gym.delete_my_account(), a SECURITY DEFINER function that
 * takes no arguments and only ever deletes auth.uid()'s own row. This route is
 * a relay: it has no id to pass and no elevated key to do it with, which is the
 * whole reason the privilege lives in the database instead of here.
 *
 * The browser still holds a session for a user who no longer exists afterwards,
 * so the client must sign out on a 200. There is nothing to sign back into.
 */
router.delete('/', asyncRoute(async (req, res) => {
  if (!ACCOUNT_DELETION_ENABLED) {
    throw new ApiError(403, 'Deleting your account is switched off for now.');
  }

  const { data, error } = await req.db.rpc('delete_my_account');
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ ok: true, erased: data });
}));

export default router;
