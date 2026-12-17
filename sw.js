// Guarda la app para que funcione sin internet.
// Con internet siempre busca la versión más nueva; sin internet usa la guardada.
const C = 'nutricontrol-v2';
const ARCHIVOS = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(C).then(c => c.addAll(ARCHIVOS)));
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(res => {
    const copia = res.clone();
    caches.open(C).then(c => c.put(e.request, copia));
    return res;
  }).catch(() => caches.match(e.request)));
});
