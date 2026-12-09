// Service Worker: "primero la red, luego la caché".
// - Con internet: carga siempre la versión más reciente y la guarda en caché.
// - Sin internet (o con conexión muy lenta): usa la copia guardada, así la app funciona offline.
// - Cuando hay una versión nueva del propio sw.js, la app muestra un aviso "Actualizar".
// Si cambias algún archivo, sube el número de VERSION para renovar la caché.
const VERSION = 'taller-v13';
const NUCLEO = [
  './', './index.html', './manifest.json',
  './icon.svg', './icon-192.png', './icon-512.png', './icon-maskable-512.png',
  './apple-touch-icon.png', './favicon-64.png', './sim.js'
];
const ESPERA_RED_MS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION).then((cache) =>
      Promise.all(NUCLEO.map((url) => cache.add(url).catch(() => null)))
    )
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function redConTiempo(req) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('tiempo')), ESPERA_RED_MS);
    fetch(req, { cache: 'no-cache' }).then((r) => { clearTimeout(t); resolve(r); }, (err) => { clearTimeout(t); reject(err); });
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    redConTiempo(req)
      .then((resp) => {
        if (resp && resp.ok) {
          const copia = resp.clone();
          caches.open(VERSION).then((c) => c.put(req, copia)).catch(() => {});
        }
        return resp;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((hit) => {
          if (hit) return hit;
          if (req.mode === 'navigate') return caches.match('./index.html');
          return new Response('Sin conexión', { status: 503, statusText: 'Sin conexión' });
        })
      )
  );
});
