const V = 'app-2', MAPA = 'mapa-1', TOPE = 600;
const BASE = ['./', 'index.html', 'estilo.css', 'app.js', 'nucleo.js', 'vendor/leaflet.js', 'vendor/leaflet.css', 'fuentes/overpass-latin-400-normal.woff2', 'fuentes/overpass-latin-700-normal.woff2', 'fuentes/overpass-latin-900-normal.woff2', 'manifest.webmanifest', 'icono-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(BASE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V && x !== MAPA).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  if (u.hostname === 'tile.openstreetmap.org') e.respondWith(caches.open(MAPA).then(async c => {
    const g = await c.match(e.request); if (g) return g;
    const r = await fetch(e.request); if (r.ok || r.type === 'opaque') { c.put(e.request, r.clone()); c.keys().then(k => { if (k.length > TOPE) k.slice(0, 60).forEach(x => c.delete(x)); }); } return r;
  }));
  else if (u.origin === location.origin && !u.pathname.startsWith('/api/')) e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(V).then(c => c.put(e.request, k)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
