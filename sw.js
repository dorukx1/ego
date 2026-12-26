const CORE_CACHE = 'ankara-ulasim-core-v57';
const CDN_CACHE = 'ankara-ulasim-cdn-v57';
const API_CACHE = 'ankara-ulasim-api-v57';
const VALID_CACHES = [CORE_CACHE, CDN_CACHE, API_CACHE];

const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app-core.js',
  './app-ego.js',
  './app-rail.js',
  './app-features.js',
  './app-init.js',
  './manifest.json',
  './vendor/tailwind.css',
  './vendor/lucide.min.js',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/images/marker-icon.png',
  './vendor/leaflet/images/marker-icon-2x.png',
  './vendor/leaflet/images/marker-shadow.png',
  './vendor/fonts/inter.css',
  './vendor/fonts/inter-latin.woff2',
  './vendor/fonts/inter-latin-ext.woff2'
];
const CDN_HOSTS = new Set([
  'cdn.tailwindcss.com',
  'unpkg.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CORE_CACHE)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => !VALID_CACHES.includes(k))
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

function isStaticCdn(url) {
  return CDN_HOSTS.has(url.hostname);
}

function isCacheableWorkerApi(url) {
  return url.pathname === '/api/schedule' || url.pathname === '/api/lines';
}

function isLiveApiOrTile(url) {
  if (url.pathname === '/api/stop' || url.pathname === '/api/line') return true;
  if (url.hostname.includes('basemaps.cartocdn.com') || url.hostname.includes('arcgisonline.com') || url.hostname.includes('project-osrm.org') || url.hostname.includes('arcgis.com') || url.hostname.includes('open-meteo.com')) return true;
  return false;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  if (event.request.headers.has('range') || url.pathname.endsWith('.mp4')) return;
  if (isLiveApiOrTile(url)) return;

  // Same-origin core shell: Network-first with offline cache fallback
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(event.request)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CORE_CACHE).then((c) => c.put(event.request, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(event.request).then((m) => m || caches.match('./index.html')))
    );
    return;
  }

  // CDN assets (Tailwind, Lucide, Leaflet, Fonts): Stale-While-Revalidate for underground offline use
  if (isStaticCdn(url)) {
    event.respondWith(
      caches.open(CDN_CACHE).then(async (cache) => {
        const cached = await cache.match(event.request);
        const networkFetch = fetch(event.request)
          .then((resp) => {
            if (resp && (resp.ok || resp.type === 'opaque')) {
              cache.put(event.request, resp.clone()).catch(() => {});
            }
            return resp;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
    return;
  }

  // Worker schedules & line catalog: Network-first with cache fallback
  if (isCacheableWorkerApi(url)) {
    event.respondWith(
      fetch(event.request)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(API_CACHE).then((c) => c.put(event.request, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(event.request))
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const isSilence = event.action === 'silence';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      if (isSilence) {
        for (const client of clientList) {
          try { client.postMessage({ type: 'AU_SILENCE_ALARM' }); } catch {}
        }
      }
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('./index.html');
    })
  );
});
