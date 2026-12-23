// Robotun Wi-Fi'sinde internet yokken de uygulama açılsın
const ONBELLEK = 'cdtp-v16';
const DOSYALAR = ['./', 'index.html', 'stil.css?v=13', 'test.js?v=13', 'uygulama.js?v=16', 'algila_isci.js?v=12', 'sim3d.js', 'eldiven3d.js?v=15', 'demo.js?v=15', 'sim3d.html', 'sim3d_uygulama.js', 'sim3d_stil.css', 'manifest.json', 'ArUco_A4_Baski.pdf',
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
