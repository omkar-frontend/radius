import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncRoute, fromSupabase } from '../middleware/error.js';

const router = Router();
router.use(requireAuth);

const COLUMNS = 'id, starts_on, ends_on, reason, note, created_at';
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');

/**
 * Declared time off - holiday, injury, illness.
 *
 * A pause claims no location and earns no attendance, so unlike a check-in
 * there is nothing here worth forging: it only stops a week being judged
 * against the weekly goal. That is why these are ordinary table writes rather
 * than a SECURITY DEFINER function, with RLS doing the ownership check.
 */
const reason = z.enum(['holiday', 'injured', 'ill', 'other']);
const note = z.string().trim().max(120).optional().nullable();

/**
 * Both ends inclusive, so a range must not run backwards.
 *
 * Written to tolerate a missing half, because PATCH reuses it: sending only
 * `endsOn` cannot be judged here at all - the other end lives in the row. The
 * database's `pauses_ordered` CHECK is the real guard for that case, and the
 * handler below turns its 23514 into a readable message.
 */
const ordered = (v) => !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn;
const orderedError = {
  message: 'The end date cannot be before the start date.',
  path: ['endsOn'],
};

const pauseBody = z.object({
  startsOn: isoDate,
  endsOn: isoDate,
  reason: reason.default('other'),
  note,
}).refine(ordered, orderedError);

/**
 * Spelled out rather than `pauseBody.partial()` for two reasons: zod refuses
 * .partial() on a schema that already carries a .refine(), and `reason` must
 * lose its .default() here - otherwise editing only the dates would silently
 * reset a 🏖 holiday to "other".
 */
const pausePatch = z.object({
  startsOn: isoDate.optional(),
  endsOn: isoDate.optional(),
  reason: reason.optional(),
  note,
})
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update.' })
  .refine(ordered, orderedError);

/** GET /api/pauses - newest first. */
router.get('/', asyncRoute(async (req, res) => {
  const { data, error } = await req.db
    .from('pauses').select(COLUMNS).order('starts_on', { ascending: false });
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ pauses: data ?? [] });
}));

/** POST /api/pauses - "I'm away from X to Y". */
router.post('/', validate(pauseBody), asyncRoute(async (req, res) => {
  const { startsOn, endsOn, reason, note } = req.body;

  const { data, error } = await req.db
    .from('pauses')
    .insert({
      user_id: req.user.id,     // RLS checks this too, but be explicit
      starts_on: startsOn,
      ends_on: endsOn,
      reason,
      note: note || null,
    })
    .select(COLUMNS)
    .single();

  // The schema caps a single pause at 180 days so one row cannot freeze a
  // streak forever by accident.
  if (error?.code === '23514') {
    throw new ApiError(400, 'That range looks wrong - a break can be at most 180 days.');
  }
  const failure = fromSupabase(error);
  if (failure) throw failure;

  res.status(201).json({ pause: data });
}));

/** PATCH /api/pauses/:id - came back early, or stayed longer. */
router.patch('/:id', validate(pausePatch), asyncRoute(async (req, res) => {
  const { startsOn, endsOn, reason, note } = req.body;
  const patch = {
    ...(startsOn !== undefined && { starts_on: startsOn }),
    ...(endsOn !== undefined && { ends_on: endsOn }),
    ...(reason !== undefined && { reason }),
    ...(note !== undefined && { note: note || null }),
  };
  if (!Object.keys(patch).length) throw new ApiError(400, 'Nothing to update.');

  const { data, error } = await req.db
    .from('pauses').update(patch).eq('id', req.params.id).select(COLUMNS).maybeSingle();

  if (error?.code === '23514') {
    throw new ApiError(400, 'That range looks wrong - the end cannot be before the start.');
  }
  const failure = fromSupabase(error);
  if (failure) throw failure;
  if (!data) throw new ApiError(404, 'No such break.');

  res.json({ pause: data });
}));

/** DELETE /api/pauses/:id - it never happened; the weeks get judged again. */
router.delete('/:id', asyncRoute(async (req, res) => {
  const { data, error } = await req.db
    .from('pauses').delete().eq('id', req.params.id).select('id').maybeSingle();
  const failure = fromSupabase(error);
  if (failure) throw failure;
  if (!data) throw new ApiError(404, 'No such break.');
  res.json({ ok: true, id: data.id });
}));

export default router;
