// mobile/public/sw.js
// Service Worker PWA Second Brain — Remember :
// 1. Cache du shell applicatif (mode hors-ligne / chargement instantané)
// 2. Réception des Web Push envoyés par l'Edge Function Supabase `send-reminders`
// 3. Navigation directe vers la carte ciblée au clic sur la notification (iOS & Android)

const CACHE_NAME = 'sb-remember-pwa-v2';
const SHELL_ASSETS = ['/', '/app', '/index.html', '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Ne jamais mettre en cache les appels API Supabase
  if (url.origin !== self.location.origin) return;

  // Navigation HTML : réseau d'abord, repli sur le shell index.html hors-ligne
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone));
          return res;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }

  // Assets statiques du même domaine : réseau d'abord avec mise en cache, repli hors-ligne
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req)),
  );
});

// ── Réception Web Push (RFC 8291 déchiffré par le navigateur) ──────────────

self.addEventListener('push', (event) => {
  let payload = {
    type: 'remember-card',
    syncId: null,
    title: '✦ Remember — À réviser',
    body: 'Ouvre l’application pour réviser ta carte.',
    note: null,
    pageTitle: null,
    pageUrl: null,
    dueCount: 1,
  };

  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const actions = payload.syncId
    ? [
        { action: 'review-good', title: '✓ Je savais' },
        { action: 'review-forgot', title: '↺ Oublié' },
      ]
    : [];

  const options = {
    body: payload.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.syncId ? `sb-card-${payload.syncId}` : 'sb-remember-test',
    renotify: true,
    vibrate: [120, 60, 120],
    actions,
    data: {
      syncId: payload.syncId,
      pageUrl: payload.pageUrl,
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

// ── Clic sur notification ou bouton d'action ───────────────────────────────

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const syncId = event.notification.data?.syncId || null;
  const quickRating =
    event.action === 'review-good'
      ? 'good'
      : event.action === 'review-forgot'
        ? 'forgot'
        : null;

  const params = new URLSearchParams();
  if (syncId) params.set('card', syncId);
  if (quickRating) params.set('quick', quickRating);
  const targetPath = params.toString() ? `/app?${params.toString()}` : '/app';
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
            client.postMessage({
              type: 'SB_NOTIFICATION_OPEN',
              syncId,
              quickRating,
            });
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      }),
  );
});
