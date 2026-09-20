import type {
  AttendanceRow, CalendarDay, CheckInResult, ExportBundle, Gaps, Gym, Mood, MoodStats,
  NearbyGym, Pause, PauseReason, PlaceStats, Profile, Rhythm, Stats, TodayVisit, User, YearDay,
} from '@/lib/types';
import { supabase } from '@/lib/supabase';

const BASE = (import.meta.env.VITE_BACKEND_URL ?? 'http://localhost:5001').replace(/\/$/, '');

const localTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export class ApiError extends Error {
  status: number;
  details?: { field: string; message: string }[];
  constructor(status: number, message: string, details?: ApiError['details']) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/* ---------------------------------------------------------------------------
 * Bearer token
 *
 * supabase.auth.getSession() re-reads and re-parses storage on every call, and
 * this runs before every request -- four times for one dashboard load. Mirror
 * the token here and let onAuthStateChange keep it current.
 * ------------------------------------------------------------------------- */
let cachedToken: string | null = null;
let cachedExpiresAt: number | null = null;
/** True once onAuthStateChange has told us definitively whether a session exists. */
let sessionResolved = false;

/** Refresh slightly early so a token never goes out mid-flight. */
const EXPIRY_MARGIN_SECONDS = 60;

function remember(session: { access_token: string; expires_at?: number } | null) {
  cachedToken = session?.access_token ?? null;
  cachedExpiresAt = session?.expires_at ?? null;
}

// Fires immediately with INITIAL_SESSION, then on sign-in, sign-out and refresh.
supabase.auth.onAuthStateChange((_event, session) => {
  remember(session);
  sessionResolved = true;
});

function cachedTokenIsUsable() {
  if (!cachedToken || !cachedExpiresAt) return false;
  return cachedExpiresAt - EXPIRY_MARGIN_SECONDS > Date.now() / 1000;
}

async function getAccessToken(): Promise<string | null> {
  if (cachedTokenIsUsable()) return cachedToken;
  // Signed out, and we know it - don't pay for a storage read to confirm.
  if (sessionResolved && cachedToken === null) return null;
  // Cold start, or at/near expiry - getSession refreshes it for us.
  const { data } = await supabase.auth.getSession();
  remember(data.session);
  return cachedToken;
}

/* ------------------------------------------------------------------------- */

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getAccessToken();

  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        // Only the browser knows this. The API uses it to seed a profile for a
        // user who somehow has none, so their check-ins land on the right
        // calendar day instead of silently defaulting to UTC.
        'X-Time-Zone': localTimezone(),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Is the backend running?');
  }

  const text = await res.text();
  const body = text ? JSON.parse(text) : null;

  if (!res.ok) throw new ApiError(res.status, body?.error ?? res.statusText, body?.details);
  return body as T;
}

const qs = (params: Record<string, string | number | undefined>) =>
  '?' + new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  ).toString();

export const api = {
  /** Profile only - auth itself is supabase.auth, straight from the browser. */
  profile: {
    get: () => request<{ user: User; profile: Profile | null }>('/profile'),
    update: (body: Partial<{
      displayName: string; avatarEmoji: string; timezone: string; weeklyGoal: number;
      reminderEnabled: boolean; reminderHour: number;
    }>) =>
      request<{ profile: Profile }>('/profile', { method: 'PATCH', body: JSON.stringify(body) }),
    /** Irreversible. The session outlives the account, so sign out after this. */
    erase: () => request<{ ok: true; erased: Record<string, number | boolean> }>(
      '/profile', { method: 'DELETE' },
    ),
  },

  /** Everything the app holds about you, in one object. */
  exportAll: () => request<ExportBundle>('/export'),

  push: {
    key: () => request<{ key: string }>('/push/key'),
    subscribe: (body: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
      request<{ subscription: { id: string } }>('/push/subscribe', { method: 'POST', body: JSON.stringify(body) }),
    remove: (endpoint: string) =>
      request<{ ok: true }>('/push/subscribe', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
  },

  gyms: {
    list: () => request<{ gyms: Gym[] }>('/gyms'),
    nearby: (lat: number, lng: number) =>
      request<{ gyms: NearbyGym[] }>('/gyms/nearby' + qs({ lat, lng })),
    stats: () => request<{ places: PlaceStats[] }>('/gyms/stats'),
    create: (body: {
      name: string; address?: string | null; latitude: number; longitude: number;
      radiusMeters: number; accent: string;
    }) => request<{ gym: Gym }>('/gyms', { method: 'POST', body: JSON.stringify(body) }),
    update: (id: string, body: Record<string, unknown>) =>
      request<{ gym: Gym }>(`/gyms/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    remove: (id: string) => request<{ ok: true }>(`/gyms/${id}`, { method: 'DELETE' }),
  },

  /** Declared time off - the streak skips these weeks instead of failing them. */
  pauses: {
    list: () => request<{ pauses: Pause[] }>('/pauses'),
    create: (body: { startsOn: string; endsOn: string; reason?: PauseReason; note?: string | null }) =>
      request<{ pause: Pause }>('/pauses', { method: 'POST', body: JSON.stringify(body) }),
    update: (id: string, body: Partial<{ startsOn: string; endsOn: string; reason: PauseReason; note: string | null }>) =>
      request<{ pause: Pause }>(`/pauses/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    remove: (id: string) => request<{ ok: true }>(`/pauses/${id}`, { method: 'DELETE' }),
  },

  attendance: {
    checkIn: (body: {
      latitude: number; longitude: number; accuracy?: number;
      gymId?: string; note?: string; mood?: Mood;
    }) => request<CheckInResult>('/attendance/check-in', { method: 'POST', body: JSON.stringify(body) }),
    /** One row per VISIT - a two-place day spends two of `limit`. */
    list: (params: { from?: string; to?: string; limit?: number } = {}) =>
      request<{ attendance: AttendanceRow[] }>('/attendance' + qs(params)),
    /** The places already marked today, oldest first. */
    today: () => request<{ visits: TodayVisit[] }>('/attendance/today'),
    stats: () => request<{ stats: Stats }>('/attendance/stats'),
    /** One entry per DAY, its visits nested under `places`. */
    calendar: (year: number, month: number) =>
      request<{ days: CalendarDay[] }>('/attendance/calendar' + qs({ year, month })),
    year: (year: number) => request<{ days: YearDay[] }>('/attendance/year' + qs({ year })),
    rhythm: () => request<{ rhythm: Rhythm }>('/attendance/rhythm'),
    mood: () => request<{ mood: MoodStats }>('/attendance/mood'),
    gaps: () => request<{ gaps: Gaps }>('/attendance/gaps'),
    amend: (id: string, body: { note?: string | null; mood?: Mood | null }) =>
      request<{ attendance: { id: string } }>(`/attendance/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  },
};
