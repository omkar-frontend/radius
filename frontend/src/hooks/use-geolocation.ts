import * as React from 'react';

export type Fix = {
  latitude: number;
  longitude: number;
  accuracy: number;
  at: number;
};

type State = {
  fix: Fix | null;
  error: string | null;
  /** True while we're waiting on the very first fix. */
  loading: boolean;
  supported: boolean;
};

const MESSAGES: Record<number, string> = {
  1: 'Location is blocked. Allow it in your browser settings and try again.',
  2: 'Your device could not work out where it is. Step outside or try again.',
  3: 'Finding you took too long. Give it another go.',
};

/**
 * Watches the device position. `watchPosition` (rather than a one-shot get)
 * lets the accuracy tighten over a few seconds, which matters a lot when the
 * geofence is small.
 */
export function useGeolocation(enabled = true) {
  const [state, setState] = React.useState<State>({
    fix: null,
    error: null,
    loading: enabled,
    supported: typeof navigator !== 'undefined' && 'geolocation' in navigator,
  });

  const [nonce, setNonce] = React.useState(0);
  const retry = React.useCallback(() => setNonce((n) => n + 1), []);

  React.useEffect(() => {
    if (!enabled) return;
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, supported: false, loading: false, error: 'This browser has no location support.' }));
      return;
    }

    setState((s) => ({ ...s, loading: true, error: null }));

    const id = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) =>
        setState({
          fix: {
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracy: coords.accuracy,
            at: timestamp,
          },
          error: null,
          loading: false,
          supported: true,
        }),
      (err) =>
        setState((s) => ({
          ...s,
          loading: false,
          error: MESSAGES[err.code] ?? err.message,
        })),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );

    return () => navigator.geolocation.clearWatch(id);
  }, [enabled, nonce]);

  return { ...state, retry };
}

/** Same maths as the database, so the UI and the server agree. */
export function haversineMeters(
  lat1: number, lon1: number, lat2: number, lon2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(m: number): string {
  if (m < 1) return `${Math.round(m * 100)} cm`;
  if (m < 1000) return `${m < 10 ? m.toFixed(1) : Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}
