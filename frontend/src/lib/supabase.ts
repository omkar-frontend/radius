import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Add them to frontend/.env',
  );
}

/**
 * The one and only identity system in this app.
 *
 * Sign-up, sign-in, sign-out, token refresh and password reset all happen here,
 * in the browser, against Supabase Auth. Our own API issues no tokens and holds
 * no session -- it just verifies the one this client produces.
 *
 * The anon key is meant to be public; it grants nothing on its own. Every table
 * is behind RLS keyed on auth.uid(), so what a token can reach is decided in
 * Postgres, not here.
 *
 * Note there is no `db.schema` option: this client is used for AUTH ONLY. All
 * data goes through the backend, which talks to the `gym` schema.
 */
export const supabase = createClient(supabaseUrl, supabaseAnonKey);
