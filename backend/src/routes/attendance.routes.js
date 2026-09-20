import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncRoute, fromSupabase } from '../middleware/error.js';

const router = Router();
router.use(requireAuth);

const checkInBody = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).optional(),
  gymId: z.string().uuid().optional(),
  note: z.string().trim().max(280).optional(),
  mood: z.enum(['great', 'good', 'okay', 'tired']).optional(),
});

/**
 * POST /api/attendance/check-in
 *
 * The browser's coordinates are only ever a *claim*. The database function
 * recomputes the distance against the stored gym centre and decides - this
 * route just relays the verdict.
 *
 * A day can hold one mark per place, so `gymId` is worth sending: without it
 * the function picks the nearest place you have not marked yet, and the client
 * may have shown you a different one while the GPS was still settling. With it,
 * what the screen promised is what gets written.
 *
 * `already_checked_in` means *this place* is done today - not the day. It is
 * still a 200: asking again is not an error, and other places stay open.
 */
router.post('/check-in', validate(checkInBody), asyncRoute(async (req, res) => {
  const { latitude, longitude, accuracy, gymId, note, mood } = req.body;

  const { data, error } = await req.db.rpc('check_in', {
    p_lat: latitude,
    p_lon: longitude,
    p_accuracy: accuracy ?? null,
    p_gym_id: gymId ?? null,
    p_note: note ?? null,
    p_mood: mood ?? null,
  });
  const failure = fromSupabase(error);
  if (failure) throw failure;

  const status = {
    checked_in: 201,
    already_checked_in: 200,
    too_far: 409,
    no_gyms: 412,
  }[data?.status] ?? 200;

  res.status(status).json(data);
}));

const listQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  // Visits, not days - a two-place day spends two of these. The ceiling is
  // raised accordingly so "roughly the last six months" still fits.
  limit: z.coerce.number().int().min(1).max(1000).default(120),
});

/** GET /api/attendance?from=&to=&limit= */
router.get('/', validate(listQuery, 'query'), asyncRoute(async (req, res) => {
  const { from, to, limit } = req.validatedQuery;

  // A day can now carry several rows, so checked_in_at is the tie-break -
  // without it the order within a day is whatever the planner felt like, and
  // the journal would reshuffle morning and evening between reloads.
  let query = req.db
    .from('attendance')
    .select('id, attendance_date, checked_in_at, distance_meters, accuracy_meters, note, mood, gyms(id, name, accent)')
    .order('attendance_date', { ascending: false })
    .order('checked_in_at', { ascending: false })
    .limit(limit);

  if (from) query = query.gte('attendance_date', from);
  if (to) query = query.lte('attendance_date', to);

  const { data, error } = await query;
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ attendance: data });
}));

/**
 * GET /api/attendance/today - the places already marked today, oldest first.
 *
 * The Today screen needs this to aim the orb at the nearest place you have
 * NOT been to yet. "Today" is the caller's own local date, resolved in the
 * database from their profile timezone rather than trusted from the browser.
 */
router.get('/today', asyncRoute(async (req, res) => {
  const { data, error } = await req.db.rpc('today_visits');
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ visits: data ?? [] });
}));

/** GET /api/attendance/stats - streaks (in days) and totals (in days + visits). */
router.get('/stats', asyncRoute(async (req, res) => {
  const { data, error } = await req.db.rpc('attendance_stats');
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ stats: data });
}));

const calendarQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});

/**
 * GET /api/attendance/calendar?year=&month=
 *
 * One entry per DAY, with its visits nested under `places`. Aggregating in SQL
 * rather than here is what keeps "12 of 30 days lit up" honest on a month that
 * contains two-place days.
 */
router.get('/calendar', validate(calendarQuery, 'query'), asyncRoute(async (req, res) => {
  const { year, month } = req.validatedQuery;
  const { data, error } = await req.db.rpc('attendance_calendar', { p_year: year, p_month: month });
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ days: data ?? [] });
}));

const yearQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
});

/**
 * GET /api/attendance/year?year=
 *
 * The heatmap's data. Same per-day aggregation as /calendar but deliberately
 * lighter - a year of per-visit jsonb is a lot of bytes to spend on squares
 * that are 10px wide.
 */
router.get('/year', validate(yearQuery, 'query'), asyncRoute(async (req, res) => {
  const { year } = req.validatedQuery;
  const { data, error } = await req.db.rpc('attendance_year', { p_year: year });
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ days: data ?? [] });
}));

/** GET /api/attendance/rhythm - when you go, by hour and by weekday. */
router.get('/rhythm', asyncRoute(async (req, res) => {
  const { data, error } = await req.db.rpc('attendance_rhythm');
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ rhythm: data });
}));

/** GET /api/attendance/mood - how you felt, by time of day and by place. */
router.get('/mood', asyncRoute(async (req, res) => {
  const { data, error } = await req.db.rpc('attendance_mood');
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ mood: data });
}));

/** GET /api/attendance/gaps - longest run, longest gap, comebacks. */
router.get('/gaps', asyncRoute(async (req, res) => {
  const { data, error } = await req.db.rpc('attendance_gaps');
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ gaps: data });
}));

const notePatch = z.object({
  note: z.string().trim().max(280).nullable().optional(),
  mood: z.enum(['great', 'good', 'okay', 'tired']).nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });

/** PATCH /api/attendance/:id - only note + mood are writable (column-level GRANT). */
router.patch('/:id', validate(notePatch), asyncRoute(async (req, res) => {
  const { note, mood } = req.body;
  const patch = {
    ...(note !== undefined && { note: note || null }),
    ...(mood !== undefined && { mood: mood || null }),
  };

  const { data, error } = await req.db
    .from('attendance').update(patch).eq('id', req.params.id)
    .select('id, attendance_date, note, mood').maybeSingle();
  const failure = fromSupabase(error);
  if (failure) throw failure;
  if (!data) throw new ApiError(404, 'No such day in your log.');
  res.json({ attendance: data });
}));

export default router;
