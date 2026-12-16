// iron´s neon city – offline cache. Code (html/js) is fetched fresh when online; big assets come from the cache.
const CACHE = 'neon-city-v2';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './game.js', './arcade.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png']).catch(() => { }))); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const asset = /\/(models|tex|icons)\//.test(url.pathname) || url.hostname === 'cdn.jsdelivr.net';
  if (url.origin !== location.origin && !asset) return; // peer server, voice etc. go straight to the network
  if (asset) { e.respondWith(caches.open(CACHE).then(c => c.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; })))); return; }
  e.respondWith(fetch(req).then(r => { if (r.ok) caches.open(CACHE).then(c => c.put(req, r.clone())); return r; }).catch(() => caches.match(req)));
});
