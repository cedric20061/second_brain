// mobile/public/sw.js
// Service Worker PWA Second Brain — Remember :
// 1. Cache du shell applicatif (mode hors-ligne / chargement instantané)
// 2. Réception des Web Push envoyés par l'Edge Function Supabase `send-reminders` (Urgency: high)
// 3. Navigation directe vers la carte ciblée au clic sur la notification (iOS & Android)

const CACHE_NAME = 'sb-remember-pwa-v3';
const SHELL_ASSETS = ['/index.html', '/manifest.webmanifest', '/icons/icon-192.png'];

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
  // Ne jamais intercepter les appels API externes (Supabase) ni le script du Service Worker
  if (url.origin !== self.location.origin || url.pathname === '/sw.js') return;

  // Navigation HTML (/, /app, /privacy) : toujours revalider sur le réseau en premier
  // pour éviter tout décalage HTML/CSS au rechargement, avec repli hors-ligne sur /index.html
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req.url, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match('/index.html');
          return cached || Response.error();
        }),
    );
    return;
  }

  // Assets statiques versionnés (/assets/*, /icons/*, /manifest.webmanifest)
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        return cached || Response.error();
      }),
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

  // Important pour Android/FCM (Urgency: high) : toujours afficher une notification visible
  // afin que Google Play Services ne dépriorise jamais l'application en mode Doze.
  const showPromise = self.registration
    .showNotification(payload.title, options)
    .catch(() =>
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: '/icons/icon-192.png',
        data: options.data,
      }),
    );

  event.waitUntil(showPromise);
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
