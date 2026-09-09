import { createClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

const base = {
  // This process never owns a session; it borrows the caller's.
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  // Everything this app owns lives in the `gym` schema, not `public`.
  // NOTE: `gym` must also be listed under Settings -> API -> Exposed schemas,
  // or PostgREST answers PGRST106 for every query.
  db: { schema: env.dbSchema },
};

/** Used only to verify the bearer tokens the browser sends us. */
export const anonClient = createClient(env.supabaseUrl, env.supabaseAnonKey, base);

/**
 * A client that speaks as the signed-in user, so every query runs under that
 * user's RLS policies.
 *
 * There is no service-role key in this process on purpose: the database, not
 * this server, is the security boundary. If this code has a bug, RLS still
 * holds the line.
 */
export function userClient(accessToken) {
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    ...base,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}
