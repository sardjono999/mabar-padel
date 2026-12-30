// Tampilan disimpan di HP supaya tetap kebuka saat sinyal jelek.
// Selalu coba versi terbaru dulu, baru pakai simpanan kalau jaringan gagal atau lambat.
const CACHE = 'mabar-padel-v1';
const FILES = ['./', 'config.js', 'app.js', 'app.css', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mabar-padel-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Data dari Apps Script tidak pernah lewat sini, jadi tidak pernah basi karena cache.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;

  const dariJaringan = fetch(e.request, { cache: 'no-cache' }).then(async (res) => {
    if (res.ok) {
      const c = await caches.open(CACHE);
      await c.put(key, res.clone());
    }
    return res;
  });
  e.waitUntil(dariJaringan.catch(() => {}));
  e.respondWith((async () => {
    const lambat = new Promise((ok) => setTimeout(ok, 3000));
    const res = await Promise.race([dariJaringan.catch(() => null), lambat]);
    if (res) return res;
    return (await caches.match(key)) || dariJaringan;
  })());
});
