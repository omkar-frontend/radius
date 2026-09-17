import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { env } from '../config/env.js';
import { ApiError, asyncRoute, fromSupabase } from '../middleware/error.js';

/**
 * Web push subscriptions.
 *
 * This API only stores and removes them. Sending is a separate scheduled job
 * (scripts/send-reminders.js) precisely so the service-role key never has to
 * live in the process that answers requests from browsers.
 */
const router = Router();
router.use(requireAuth);

/**
 * GET /api/push/key - the VAPID public key.
 *
 * Public by nature: it is handed to the push service in every subscription.
 * The private half stays with the sender job and never comes near this app.
 */
router.get('/key', asyncRoute(async (_req, res) => {
  if (!env.vapidPublicKey) throw new ApiError(501, 'Reminders are not configured on this server.');
  res.json({ key: env.vapidPublicKey });
}));

const subscription = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(1).max(255),
    auth: z.string().min(1).max(255),
  }),
});

/**
 * POST /api/push/subscribe
 *
 * Idempotent on the endpoint. Browsers re-issue the same endpoint for the same
 * install, and rotate it silently now and then -- so this is an upsert, and the
 * old row is left to be cleaned up by its own failures.
 */
router.post('/subscribe', validate(subscription), asyncRoute(async (req, res) => {
  const { endpoint, keys } = req.body;

  const { data, error } = await req.db
    .from('push_subscriptions')
    .upsert(
      {
        user_id: req.user.id,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        user_agent: (req.get('User-Agent') ?? '').slice(0, 400) || null,
        failure_count: 0,
      },
      { onConflict: 'endpoint' },
    )
    .select('id, created_at')
    .single();

  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.status(201).json({ subscription: data });
}));

const unsubscribe = z.object({ endpoint: z.string().url().max(2000) });

/** DELETE /api/push/subscribe - this device stops being nudged. */
router.delete('/subscribe', validate(unsubscribe), asyncRoute(async (req, res) => {
  const { error } = await req.db
    .from('push_subscriptions')
    .delete()
    .eq('endpoint', req.body.endpoint);

  const failure = fromSupabase(error);
  if (failure) throw failure;
  res.json({ ok: true });
}));

export default router;
