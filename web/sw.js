// Partscope — service worker for the web version (GitHub Pages).
// Caches the app so it keeps working offline; a new version replaces the cache when sw.js changes.
const CACHE = 'partscope-__VERSION__';
// The page is cached once (as ./); index.html requests are answered with the same copy.
const FILES = ['./', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache (GitHub Pages lets it keep pages for 10 minutes), so a new
  // version never stores the page of the version it replaces.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    // Older versions' copies; 'ocv-' is the name used up to v1.1.0 (Offline CAD Viewer).
    .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('partscope-') || k.startsWith('ocv-')) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const url = new URL(req.url);
  const key = req.mode === 'navigate' || url.pathname.endsWith('/index.html') ? './' : req;
  // Only this version's cache: the origin is shared with other apps and older versions, whose copies must never answer.
  e.respondWith(caches.open(CACHE).then((c) => c.match(key, { ignoreSearch: true })).then((hit) => hit || fetch(req)));
});
