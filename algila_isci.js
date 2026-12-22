// ArUco algılama ayrı iş parçacığında: kamera görüntüsü hiç takılmaz
importScripts('vendor/cv.js', 'vendor/aruco.js', 'vendor/aruco_4x4_1000.js');
const dedektor = new AR.Detector({ dictionaryName: 'ARUCO_4X4_1000', maxHammingDistance: 2 });
self.onmessage = (e) => {
  const { veri, w, h } = e.data;
  const bas = performance.now();
  let etiketler = [];
  try {
    etiketler = dedektor.detect({ width: w, height: h, data: veri })
      .filter((m) => m.id <= 2)
      .map((m) => ({ id: m.id, koseler: m.corners.map((p) => ({ x: p.x, y: p.y })) }));
  } catch (_) { /* bozuk kare */ }
  self.postMessage({ etiketler, w, h, sureMs: performance.now() - bas });
};
