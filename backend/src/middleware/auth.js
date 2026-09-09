import { anonClient, userClient } from '../lib/supabase.js';
import { ApiError } from './error.js';

/**
 * Auth is entirely Supabase's. The browser holds the session and sends us
 *   Authorization: Bearer <access_token>
 * and all we do is ask Supabase who that is, then hand the same token down to
 * Postgres so RLS can do the real enforcement.
 *
 * Verifying a JWT costs a round trip, so cache the answer briefly -- otherwise
 * one dashboard load (profile + gyms + stats + calendar) is four auth calls.
 * Negative results are cached too, so a junk token cannot be used to hammer
 * Supabase.
 */
const AUTH_CACHE_TTL_MS = 60_000;
const AUTH_CACHE_MAX_ENTRIES = 1000;
const authCache = new Map();

function readBearerToken(req) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

async function resolveUser(token) {
  const cached = authCache.get(token);
  if (cached && cached.expiresAt > Date.now()) return cached.user;
  if (cached) authCache.delete(token);

  const { data, error } = await anonClient.auth.getUser(token);
  const user = error || !data?.user ? null : data.user;

  // Map keeps insertion order, so the first key is the oldest entry.
  if (authCache.size >= AUTH_CACHE_MAX_ENTRIES) {
    const oldest = authCache.keys().next().value;
    if (oldest !== undefined) authCache.delete(oldest);
  }
  authCache.set(token, { user, expiresAt: Date.now() + AUTH_CACHE_TTL_MS });

  return user;
}

/**
 * On success the request carries `req.user` and `req.db`, a Supabase client
 * bound to that user's JWT.
 */
export async function requireAuth(req, _res, next) {
  const token = readBearerToken(req);
  if (!token) return next(new ApiError(401, 'Please sign in.'));

  let user;
  try {
    user = await resolveUser(token);
  } catch (err) {
    // Supabase unreachable. Answer 503, not 401 -- a network blip should not
    // look like a signed-out user and bounce someone to the login screen.
    console.error('Auth lookup failed:', err?.message ?? err);
    return next(new ApiError(503, 'Could not verify your session right now. Try again in a moment.'));
  }

  if (!user) return next(new ApiError(401, 'Your session has expired. Please sign in again.'));

  req.user = user;
  req.accessToken = token;
  req.db = userClient(token);
  next();
}
