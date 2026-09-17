import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { asyncRoute, fromSupabase } from '../middleware/error.js';

const router = Router();
router.use(requireAuth);

/**
 * GET /api/export - everything this app knows about you, in one file.
 *
 * Read with the caller's own token like every other route, so RLS is what
 * scopes it; there is no privileged path here and no user id to pass.
 *
 * Attendance is unbounded on purpose. The list endpoint caps its page because
 * a screen only ever draws so much, but an export that quietly stops at 500
 * rows is worse than no export -- you would not know it had.
 */
router.get('/', asyncRoute(async (req, res) => {
  const [profile, gyms, attendance, pauses] = await Promise.all([
    req.db.from('profiles').select('*').eq('id', req.user.id).maybeSingle(),
    req.db.from('gyms').select('*').order('created_at', { ascending: true }),
    req.db.from('attendance')
      .select('id, attendance_date, checked_in_at, gym_id, latitude, longitude, accuracy_meters, distance_meters, note, mood, gyms(name)')
      .order('attendance_date', { ascending: true }),
    req.db.from('pauses').select('*').order('starts_on', { ascending: true }),
  ]);

  for (const result of [profile, gyms, attendance, pauses]) {
    const failure = fromSupabase(result.error);
    if (failure) throw failure;
  }

  res.json({
    exported_at: new Date().toISOString(),
    account: { id: req.user.id, email: req.user.email },
    profile: profile.data,
    gyms: gyms.data ?? [],
    // Flattened so the place's name travels with the row -- an export whose
    // rows only carry a uuid needs the gyms array to be readable at all, and
    // a spreadsheet is not going to do that join.
    attendance: (attendance.data ?? []).map(({ gyms: place, ...row }) => ({
      ...row,
      gym_name: place?.name ?? null,
    })),
    pauses: pauses.data ?? [],
  });
}));

export default router;
