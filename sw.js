/* Cache hors ligne : réseau d'abord, copie locale si le réseau manque. */
const CACHE = 'president-royal-v6';
const FILES = ['./', 'index.html', 'css/app.css', 'js/engine.js', 'js/net.js', 'js/peerjs.min.js', 'js/qrcode.js', 'js/online.js', 'js/audio.js', 'js/app.js',
  ...['Manrope-400', 'Manrope-500', 'Manrope-600', 'Manrope-700', 'Manrope-800', 'Cinzel-500', 'Cinzel-600', 'Cinzel-700'].map((f) => 'fonts/' + f + '.ttf')];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
