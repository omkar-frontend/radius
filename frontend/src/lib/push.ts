import { api } from '@/lib/api';

/**
 * Web push, from the browser's side.
 *
 * The awkward part is iOS: Safari only grants push to a web app that has been
 * added to the Home Screen, and in a normal tab the APIs are either missing or
 * present-but-useless. So the UI has to be able to say *why* it cannot offer
 * this, not just grey a switch out.
 */
export type PushSupport =
  | 'ready'              // everything present, we can ask
  | 'needs-install'      // iOS, still in a Safari tab
  | 'unsupported';       // no service worker or no push at all

export type PushState = {
  support: PushSupport;
  permission: NotificationPermission | 'unavailable';
  /** True when this particular device is registered. */
  subscribed: boolean;
};

export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    // iOS Safari's own flag, which predates the standard media query.
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    // iPadOS reports itself as a Mac; the touch points give it away.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function pushSupport(): PushSupport {
  if (!('serviceWorker' in navigator)) return 'unsupported';
  if (!('PushManager' in window) || !('Notification' in window)) {
    return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
  }
  // iOS exposes the APIs in a tab but refuses to subscribe until installed.
  if (isIOS() && !isStandalone()) return 'needs-install';
  return 'ready';
}

export async function readPushState(): Promise<PushState> {
  const support = pushSupport();
  if (support !== 'ready') {
    return { support, permission: 'unavailable', subscribed: false };
  }
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  return { support, permission: Notification.permission, subscribed: !!existing };
}

/** The VAPID key travels as base64url and has to reach the browser as bytes. */
function toKeyBytes(base64Url: string): Uint8Array {
  const padded = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/**
 * Ask for permission and register this device.
 *
 * Must be called straight from a click: both Safari and Chrome ignore a
 * permission request that is not tied to a gesture.
 *
 * Turning this on is five round trips -- the permission prompt, the VAPID key,
 * the service worker, the browser's own push service, and our subscribe call --
 * and on a phone that adds up to seconds. `onStep` exists so the UI can say
 * which of them is currently taking the time instead of going quiet.
 */
export async function enablePush(onStep: (step: string) => void = () => {}): Promise<void> {
  if (pushSupport() !== 'ready') throw new Error('This browser cannot do notifications yet.');

  onStep('Asking your browser for permission…');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notifications are blocked for this app. Allow them in your browser settings.'
        : 'Notifications were not allowed.',
    );
  }

  onStep('Waking the notification worker…');
  const { key } = await api.push.key();
  const registration = await navigator.serviceWorker.ready;

  // A subscription may already exist against an older key -- reusing it would
  // send pushes that this server cannot sign.
  const existing = await registration.pushManager.getSubscription();
  if (existing) await existing.unsubscribe();

  onStep('Registering this device…');
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: toKeyBytes(key) as BufferSource,
  });

  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('The browser returned an incomplete subscription.');
  }

  onStep('Saving it to your account…');
  await api.push.subscribe({
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
  });
}

/** Unregister this device. Other devices keep their own subscriptions. */
export async function disablePush(onStep: (step: string) => void = () => {}): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;

  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  onStep('Forgetting this device…');
  await api.push.remove(endpoint);
}
