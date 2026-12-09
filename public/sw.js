/* BMeet & BTalk Production Service Worker (v10)
   Instant-Refresh Network-First (no stale cache on refresh) + Offline Fallback + Auto-Update */

const CACHE_NAME = 'btalk-v50';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/css/btalk.css',
  '/css/shell.css',
  '/css/btalk-clean.css',
  '/manifest.json',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/btalk-logo.png',
  '/btalk-logo.svg',
  '/flavor.js',
  '/js/android-app.js',
  '/js/i18n.js',
  '/js/webrtc.js',
  '/js/voice-ai.js',
  '/js/native-contacts.js',
  '/js/app.js',
  '/js/btalk.js',
  '/js/shell.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(SHELL_ASSETS.map((url) => cache.add(url).catch(() => {})))
    )
  );
  // Always activate immediately so refreshing the same link loads the newest release right away
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;

  // Navigation requests: always bypass browser HTTP cache to fetch fresh HTML on refresh, fallback to cache offline
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('/index.html', clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  const isCodeAsset = /\.(js|css|html|json|webmanifest)$/i.test(url.pathname);
  event.respondWith(
    fetch(event.request, isCodeAsset ? { cache: 'no-store' } : undefined)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
