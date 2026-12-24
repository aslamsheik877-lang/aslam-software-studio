// AtlasHire service worker: network-first for fresh pages, cache fallback when offline.
const CACHE = 'atlashire-v5';
const ASSETS = [
  '/', '/index.html', '/styles.css', '/styles-app.css', '/app.js', '/core.js', '/icons.js',
  '/i18n.js', '/i18n-core.js', '/i18n-more.js', '/tips.js', '/pages-public.js', '/pages-app.js', '/chat.js',
  '/manifest.webmanifest', '/favicon.svg', '/fonts/bricolage-grotesque.woff2', '/fonts/inter.woff2',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()).catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('/index.html') : Response.error()))),
  );
});
