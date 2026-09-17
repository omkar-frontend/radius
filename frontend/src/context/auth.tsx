import * as React from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { api, ApiError } from '@/lib/api';
import type { Profile } from '@/lib/types';

type AuthState = {
  user: User | null;
  session: Session | null;
  /** App-level profile from our API. Null until the first fetch lands. */
  profile: Profile | null;
  loading: boolean;
  signOut: (scope?: 'global' | 'local') => Promise<void>;
  refreshProfile: () => Promise<void>;
  setProfile: (profile: Profile) => void;
};

const AuthContext = React.createContext<AuthState | null>(null);

export const browserTimezone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/**
 * supabase re-reads and re-parses the session from storage on every access, so
 * a value-identical session arrives as a fresh object. Left alone that makes
 * `user` a new reference on each read and re-runs every effect keyed on it --
 * getSession() and the INITIAL_SESSION event alone fire twice on mount.
 */
function isSameSession(a: Session | null, b: Session | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.access_token === b.access_token && a.user.id === b.user.id;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = React.useState<Session | null>(null);
  const [profile, setProfile] = React.useState<Profile | null>(null);
  const [loading, setLoading] = React.useState(true);

  // Returning `prev` lets React bail out of the render entirely.
  const applySession = React.useCallback((next: Session | null) => {
    setSession((prev) => (isSameSession(prev, next) ? prev : next));
    setLoading(false);
  }, []);

  React.useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => applySession(data.session));

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, next) => applySession(next),
    );
    return () => subscription.unsubscribe();
  }, [applySession]);

  const userId = session?.user.id ?? null;

  const refreshProfile = React.useCallback(async () => {
    const { profile } = await api.profile.get();
    setProfile(profile);
  }, []);

  // The profile row is minted by a database trigger at sign-up, so it is
  // already there - we just read it once per signed-in user.
  React.useEffect(() => {
    if (!userId) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    void api.profile
      .get()
      .then(({ profile }) => { if (!cancelled) setProfile(profile); })
      .catch((err) => {
        // A 401 here just means the token went stale mid-flight;
        // onAuthStateChange will sort it out.
        if (!(err instanceof ApiError && err.status === 401)) console.error(err);
      });
    return () => { cancelled = true; };
  }, [userId]);

  /**
   * Sign out. Global by default, which is the right answer for a person
   * leaving a shared machine: it revokes the refresh token server-side.
   *
   * 'local' only clears this browser, and exists for the one case where the
   * server call cannot succeed -- signing out of an account that has just been
   * deleted is a request signed by a user who no longer exists. Asking for a
   * revocation there can fail and strand the tab signed in to nothing.
   */
  const signOut = React.useCallback(async (scope: 'global' | 'local' = 'global') => {
    await supabase.auth.signOut({ scope });
  }, []);

  const value = React.useMemo<AuthState>(
    () => ({
      user: session?.user ?? null,
      session,
      profile,
      loading,
      signOut,
      refreshProfile,
      setProfile,
    }),
    [session, profile, loading, signOut, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
