// Service worker: appen (skallet) virker også med dårlig dekning. Kart og høyde krever nett.
const CACHE = 'befaring-v3';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'sosi.js', 'manifest.webmanifest', 'icon.svg',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/proj4@2.11.0/dist/proj4.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  const isShell = SHELL.some(s => e.request.url.endsWith(s.replace('./', ''))) || u.pathname.endsWith('/');
  if (e.request.method !== 'GET' || !isShell) return; // kartfliser/API går rett på nett
  // nett først (får alltid nyeste versjon), cache som reserve
  e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); return r; })
    .catch(() => caches.match(e.request)));
});
