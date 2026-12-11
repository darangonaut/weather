// Weather AI service worker: appka funguje offline (posledné počasie je v localStorage).
// Pri aktivácii zmaže všetky staré cache vrátane tých z pôvodnej Next.js/Workbox verzie.
const CACHE = 'weather-v2';
const CORE = [
  '/', '/app.css?v=1', '/app.js?v=2', '/i18n.js?v=1', '/manifest.webmanifest', '/icon.svg', '/icon-192x192.png',
  '/fonts/bricolage-latin.woff2', '/fonts/bricolage-latin-ext.woff2', '/fonts/hanken-latin.woff2', '/fonts/hanken-latin-ext.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  // Stránka: najprv sieť (nová verzia), offline z cache.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((r) => {
          // Len úspešnú odpoveď — inak by 502/503 počas výpadku prepísala offline kópiu stránky.
          if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); }
          return r;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Assety majú verziu v URL → cache-first, chýbajúce (fonty postáv) sa doplnia.
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return r;
    })),
  );
});
