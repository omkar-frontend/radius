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
  /** The error is a refused permission, not a slow or missing reading. */
  denied: boolean;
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
/** ...but never for longer than this after the first one: a third may not come. */
const SETTLE_MS = 4_000;
/** Silence this long means the held fix may no longer be where you are. */
const LOST_MS = 60_000;
/** A check-in will not rely on a reading older than this without a new one. */
const CONFIRM_MAX_AGE_MS = 10_000;
/** How long a single on-demand reading may take. */
const READ_ONCE_MS = 5_000;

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

const DENIED = 1;

const MOVED_ON =
  'Your location has not updated for a while, so you may have moved. Try again.';

function toFix({ coords, timestamp }: GeolocationPosition): Fix {
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    accuracy: coords.accuracy,
    // Never in the future: a device clock that runs ahead would otherwise make
    // an old reading look permanently fresh.
    at: Math.min(timestamp, Date.now()),
  };
}

/**
 * One brand-new reading, or a rejection.
 *
 * The browser's own timeout does not start until permission is settled, and
 * some browsers sit on the request in a backgrounded page, so the deadline is
 * enforced here as well.
 */
function readOnce(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject({ code: 3, message: '' }), READ_ONCE_MS);
    navigator.geolocation.getCurrentPosition(
      (position) => { window.clearTimeout(timer); resolve(toFix(position)); },
      (err) => { window.clearTimeout(timer); reject(err); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: READ_ONCE_MS },
    );
  });
}

type Failure = { code: number; message: string };

/** The running watch, for the parts of the hook that live outside its effect. */
type Session = { accept: (raw: Fix, force?: boolean) => void; fail: (err: Failure) => void };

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
 *
 * Browsers only promise a reading when the position CHANGES, so neither
 * silence nor a timeout means the location was lost: a laptop on a desk may
 * report once and never again. Settling therefore has a deadline, and a held
 * fix survives errors until it is old enough that you could have left.
 */
export function useGeolocation(enabled = true) {
  const [state, setState] = React.useState<State>({
    fix: null,
    error: null,
    denied: false,
    loading: enabled,
    settling: enabled,
    supported: typeof navigator !== 'undefined' && 'geolocation' in navigator,
  });

  const held = React.useRef<Fix | null>(null);
  const session = React.useRef<Session | null>(null);

  const [nonce, setNonce] = React.useState(0);
  const retry = React.useCallback(() => setNonce((n) => n + 1), []);

  React.useEffect(() => {
    if (!enabled) return;
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, supported: false, loading: false, settling: false, error: 'This browser has no location support.' }));
      return;
    }

    let live = true;
    let samples: Fix[] = [];
    let settled = false;
    /** When the last usable reading landed here. 0 until there is one. */
    let heardAt = 0;
    let settleTimer: number | undefined;
    let silenceTimer: number | undefined;

    held.current = null;
    setState((s) => ({ ...s, loading: true, settling: true, error: null, denied: false }));

    const fail = (err: Failure) => {
      if (!live) return;
      const denied = err.code === DENIED;
      // A reading that came late is not a reading that was lost. The exception
      // is permission, which is a decision rather than a hiccup.
      if (!denied && heardAt && Date.now() - heardAt < LOST_MS) return;
      if (denied) held.current = null;
      setState((s) => ({
        ...s,
        loading: false,
        settling: false,
        denied,
        error: !denied && heardAt ? MOVED_ON : MESSAGES[err.code] ?? err.message,
      }));
    };

    /** Nothing for a minute: ask outright, and only give up if that fails too. */
    const listenForSilence = () => {
      window.clearTimeout(silenceTimer);
      silenceTimer = window.setTimeout(() => {
        // Location is suspended in a hidden page, so a failure would mean nothing.
        if (document.hidden) return listenForSilence();
        readOnce().then((raw) => accept(raw, true), fail);
      }, LOST_MS);
    };

    const accept = (raw: Fix, force = false) => {
      if (!live) return;

      // Anything old enough to predate a walk is no longer evidence of where
      // you are now.
      const fresh = samples.filter((f) => raw.at - f.at < STALE_MS);
      const best = fresh.reduce<Fix | null>(
        (acc, f) => (acc && acc.accuracy <= f.accuracy ? acc : f),
        null,
      );

      // Drop a much looser fix rather than let it overwrite a good one. It is
      // only ignored while the better fix is still fresh: once that ages out
      // of `fresh`, the loose reading is all we have and is accepted.
      if (!force && best && raw.accuracy > best.accuracy * WORSE_FACTOR) {
        samples = fresh;
        return;
      }

      // The deadline runs from the first reading, not from opening the page.
      if (!heardAt) {
        settleTimer = window.setTimeout(() => {
          settled = true;
          setState((s) => ({ ...s, settling: false }));
        }, SETTLE_MS);
      }

      samples = [...fresh, raw].slice(-SAMPLE_LIMIT);
      heardAt = Date.now();
      if (samples.length >= SETTLED_SAMPLES) settled = true;

      const fix = smooth(samples);
      held.current = fix;
      // `settled` latches: samples age out when a phone goes quiet, and that
      // must not send a page that was ready back to "Finding you…".
      setState({ fix, error: null, denied: false, loading: false, settling: !settled, supported: true });
      listenForSilence();
    };

    session.current = { accept, fail };

    const id = navigator.geolocation.watchPosition(
      (position) => accept(toFix(position)),
      fail,
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );

    return () => {
      live = false;
      session.current = null;
      window.clearTimeout(settleTimer);
      window.clearTimeout(silenceTimer);
      navigator.geolocation.clearWatch(id);
    };
  }, [enabled, nonce]);

  /**
   * Where you are right now, for the moment it counts.
   *
   * The server measures from whatever coordinates it is handed, so a phone that
   * went quiet could mark a place you have since left. A held fix is used only
   * while it is young; past that a new reading is fetched, and null means there
   * was none to be had and nothing should be marked.
   */
  const confirm = React.useCallback(async (): Promise<Fix | null> => {
    const current = held.current;
    if (current && Date.now() - current.at <= CONFIRM_MAX_AGE_MS) return current;
    try {
      const raw = await readOnce();
      // Returned as it came rather than smoothed: averaging it with older
      // readings would pull it back towards where you used to be.
      session.current?.accept(raw, true);
      return raw;
    } catch (err) {
      const failure = err as Failure;
      if (failure.code === DENIED) session.current?.fail(failure);
      return null;
    }
  }, []);

  return { ...state, retry, confirm };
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
