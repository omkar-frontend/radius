/*
 * GymTrack's service worker.
 *
 * Two jobs: make the app installable (iOS only allows Home Screen web apps to
 * receive push at all), and keep the shell usable on a bad gym-basement
 * connection. It deliberately never touches API or Supabase requests -- those
 * are cross-origin and must always hit the network, because stale attendance
 * is worse than no attendance.
 */
const VERSION = 'gymtrack-v1';
const SHELL = '/';

self.addEventListener('install', () => {
  // A new worker should take over rather than wait for every tab to close.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;   // the API and Supabase: never cached

  // Navigations: network first, so a deploy is picked up immediately; the
  // cached shell is only there for when the network is gone.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        const cache = await caches.open(VERSION);
        cache.put(SHELL, fresh.clone());
        return fresh;
      } catch {
        const cache = await caches.open(VERSION);
        const cached = await cache.match(SHELL);
        return cached ?? Response.error();
      }
    })());
    return;
  }

  // Build assets carry a content hash in the filename, so a hit is always the
  // right file and can be served straight from cache.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(request);
      if (hit) return hit;
      const fresh = await fetch(request);
      if (fresh.ok) cache.put(request, fresh.clone());
      return fresh;
    })());
  }
});

/* --------------------------------------------------------------------------
 * Push: the evening nudge, sent by backend/scripts/send-reminders.js.
 * -------------------------------------------------------------------------- */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : undefined };
  }

  event.waitUntil(
    self.registration.showNotification(data.title ?? 'GymTrack', {
      body: data.body ?? 'No mark yet today.',
      icon: '/icon-192.png',
      // Not the app icon. Android discards a badge's colours and paints its
      // ALPHA channel as a flat white shape in the status bar -- and the app
      // icon is opaque to its corners, so its silhouette is a plain square.
      // badge-96.png is the same mark drawn as a transparent-backed cut-out.
      badge: '/badge-96.png',
      // A tag means a second nudge replaces the first rather than stacking.
      tag: data.tag ?? 'gymtrack',
      data: { url: data.url ?? '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/';

  event.waitUntil((async () => {
    // Reuse an open window if there is one -- opening a second copy of an
    // installed app is disorienting.
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = open.find((c) => c.url.startsWith(self.location.origin));
    if (existing) {
      await existing.focus();
      return;
    }
    await self.clients.openWindow(url);
  })());
});
