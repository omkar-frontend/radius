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
  /** True while too few fixes have arrived to trust the reading yet. */
  settling: boolean;
  supported: boolean;
};

/** A held fix older than this is assumed out of date -- you have probably moved. */
const STALE_MS = 30_000;
/** Reject an incoming fix this much looser than the best one we already hold. */
const WORSE_FACTOR = 1.6;
/** How many recent fixes to average over. */
const SAMPLE_LIMIT = 6;
/** Samples spread wider than this mean you are walking, not standing still. */
const CLUSTER_METERS = 25;
/** Below this many samples the reading is still warming up. */
const SETTLED_SAMPLES = 3;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * One position out of the recent ones.
 *
 * Standing still, a phone's fixes scatter by several metres, so the median of
 * the cluster is a better guess than whichever reading arrived last -- and a
 * median rather than a mean so a single wild sample cannot drag it. If the
 * samples are spread out you are walking, and the newest reading is the honest
 * answer.
 */
function smooth(samples: Fix[]): Fix {
  const latest = samples[samples.length - 1];
  if (samples.length < 2) return latest;

  const latitude = median(samples.map((f) => f.latitude));
  const longitude = median(samples.map((f) => f.longitude));

  const spread = Math.max(
    ...samples.map((f) => haversineMeters(f.latitude, f.longitude, latitude, longitude)),
  );
  if (spread > CLUSTER_METERS) return latest;

  return {
    latitude,
    longitude,
    // Median rather than the best sample's figure: averaging does tighten the
    // estimate, but claiming the best reading's accuracy would overstate it.
    accuracy: median(samples.map((f) => f.accuracy)),
    at: latest.at,
  };
}

const MESSAGES: Record<number, string> = {
  1: 'Location is blocked. Allow it in your browser settings and try again.',
  2: 'Your device could not work out where it is. Step outside or try again.',
  3: 'Finding you took too long. Give it another go.',
};

/**
 * Watches the device position. `watchPosition` (rather than a one-shot get)
 * lets the accuracy tighten over a few seconds, which matters a lot when the
 * geofence is small.
 *
 * Raw fixes are not shown as they arrive. A phone will happily follow a tight
 * 8 m GPS fix with a 60 m WiFi one, and taking the newest every time is what
 * makes the distance jump around while you stand still. So a much looser fix
 * is ignored while a fresh good one is in hand, and what the app displays --
 * and sends on check-in -- is smoothed across the recent cluster.
 */
export function useGeolocation(enabled = true) {
  const [state, setState] = React.useState<State>({
    fix: null,
    error: null,
    loading: enabled,
    settling: enabled,
    supported: typeof navigator !== 'undefined' && 'geolocation' in navigator,
  });

  const samples = React.useRef<Fix[]>([]);

  const [nonce, setNonce] = React.useState(0);
  const retry = React.useCallback(() => setNonce((n) => n + 1), []);

  React.useEffect(() => {
    if (!enabled) return;
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, supported: false, loading: false, settling: false, error: 'This browser has no location support.' }));
      return;
    }

    samples.current = [];
    setState((s) => ({ ...s, loading: true, settling: true, error: null }));

    const id = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        const raw: Fix = {
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
          at: timestamp,
        };

        // Anything old enough to predate a walk is no longer evidence of where
        // you are now.
        const fresh = samples.current.filter((f) => raw.at - f.at < STALE_MS);
        const best = fresh.reduce<Fix | null>(
          (acc, f) => (acc && acc.accuracy <= f.accuracy ? acc : f),
          null,
        );

        // Drop a much looser fix rather than let it overwrite a good one. It is
        // only ignored while the better fix is still fresh: once that ages out
        // of `fresh`, the loose reading is all we have and is accepted.
        if (best && raw.accuracy > best.accuracy * WORSE_FACTOR) {
          samples.current = fresh;
          return;
        }

        const next = [...fresh, raw].slice(-SAMPLE_LIMIT);
        samples.current = next;

        setState({
          fix: smooth(next),
          error: null,
          loading: false,
          settling: next.length < SETTLED_SAMPLES,
          supported: true,
        });
      },
      (err) =>
        setState((s) => ({
          ...s,
          loading: false,
          settling: false,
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
