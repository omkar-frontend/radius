import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncRoute, fromSupabase } from '../middleware/error.js';

const router = Router();
router.use(requireAuth);

const COLUMNS = 'id, name, address, latitude, longitude, radius_meters, accent, is_active, created_at';

const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);

const radiusMeters = z.number().int().min(1).max(5000);
const accent = z.enum(['peach', 'sage', 'lavender', 'sky', 'butter', 'blush']);

const gymBody = z.object({
  name: z.string().trim().min(1, 'Give it a name.').max(80),
  address: z.string().trim().max(300).optional().nullable(),
  latitude,
  longitude,
  radiusMeters: radiusMeters.default(2),
  accent: accent.default('peach'),
});

/**
 * .partial() keeps the defaults above, and zod 4 fills them in for any field
 * that was not sent - so flipping `isActive` would also write a 2 m fence and
 * a peach accent. Both are redeclared without one: in a PATCH, absent has to
 * mean "leave it alone".
 */
const gymPatch = gymBody.partial().extend({
  radiusMeters: radiusMeters.optional(),
  accent: accent.optional(),
  isActive: z.boolean().optional(),
})
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });

const coords = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

/** GET /api/gyms - all of my saved places. */
router.get('/', asyncRoute(async (req, res) => {
  const { data, error } = await req.db.from('gyms').select(COLUMNS).order('created_at', { ascending: true });
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ gyms: data });
}));

/** GET /api/gyms/nearby?lat=&lng= - same list, with live distances. */
router.get('/nearby', validate(coords, 'query'), asyncRoute(async (req, res) => {
  const { lat, lng } = req.validatedQuery;
  const { data, error } = await req.db.rpc('nearby_gyms', { p_lat: lat, p_lon: lng });
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ gyms: data ?? [] });
}));

/**
 * GET /api/gyms/stats - how much each place has actually been used.
 *
 * Declared above POST and below the other GETs purely for reading order; there
 * is no GET /:id for `stats` to be mistaken for.
 */
router.get('/stats', asyncRoute(async (req, res) => {
  const { data, error } = await req.db.rpc('place_stats');
  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ places: data ?? [] });
}));

/** POST /api/gyms - pin a new place. */
router.post('/', validate(gymBody), asyncRoute(async (req, res) => {
  const { name, address, latitude: lat, longitude: lng, radiusMeters, accent } = req.body;

  const { data, error } = await req.db
    .from('gyms')
    .insert({
      user_id: req.user.id,      // RLS also checks this, but be explicit
      name,
      address: address || null,
      latitude: lat,
      longitude: lng,
      radius_meters: radiusMeters,
      accent,
    })
    .select(COLUMNS)
    .single();

  if (error?.code === '23505') throw new ApiError(409, `You already saved a place called “${name}”.`);
  const failure = fromSupabase(error);
  if (failure) throw failure;

  res.status(201).json({ gym: data });
}));

/** PATCH /api/gyms/:id */
router.patch('/:id', validate(gymPatch), asyncRoute(async (req, res) => {
  const { name, address, latitude: lat, longitude: lng, radiusMeters, accent, isActive } = req.body;
  const patch = {
    ...(name !== undefined && { name }),
    ...(address !== undefined && { address: address || null }),
    ...(lat !== undefined && { latitude: lat }),
    ...(lng !== undefined && { longitude: lng }),
    ...(radiusMeters !== undefined && { radius_meters: radiusMeters }),
    ...(accent !== undefined && { accent }),
    ...(isActive !== undefined && { is_active: isActive }),
  };

  const { data, error } = await req.db
    .from('gyms').update(patch).eq('id', req.params.id).select(COLUMNS).maybeSingle();
  const failure = fromSupabase(error);
  if (failure) throw failure;
  if (!data) throw new ApiError(404, 'That place is not on your map.');

  res.json({ gym: data });
}));

/** DELETE /api/gyms/:id - takes its attendance history with it (ON DELETE CASCADE). */
router.delete('/:id', asyncRoute(async (req, res) => {
  const { data, error } = await req.db
    .from('gyms').delete().eq('id', req.params.id).select('id').maybeSingle();
  const failure = fromSupabase(error);
  if (failure) throw failure;
  if (!data) throw new ApiError(404, 'That place is not on your map.');
  res.json({ ok: true, id: data.id });
}));

export default router;
