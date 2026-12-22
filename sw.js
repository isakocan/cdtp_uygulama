// Robotun Wi-Fi'sinde internet yokken de uygulama açılsın
const ONBELLEK = 'cdtp-v6';
const DOSYALAR = ['./', 'index.html', 'stil.css?v=6', 'uygulama.js?v=6', 'algila_isci.js?v=6', 'sim3d.js', 'manifest.json', 'ArUco_A4_Baski.pdf',
  'vendor/cv.js', 'vendor/aruco.js', 'vendor/aruco_4x4_1000.js', 'vendor/three.min.js', 'vendor/OrbitControls.js'];
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(ONBELLEK).then((c) => c.addAll(DOSYALAR)));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ad) => Promise.all(ad.filter((a) => a !== ONBELLEK).map((a) => caches.delete(a)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  e.respondWith(fetch(e.request).then((y) => {
    const kopya = y.clone();
    if (y.ok) caches.open(ONBELLEK).then((c) => c.put(e.request, kopya));
    return y;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
