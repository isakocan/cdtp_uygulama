/* Demo: gerçek ölçüm zincirini robotsuz gösterir.
 * Three.js ile yandan görünen bir oda çizilir ve kamera yerine verilir. Etiketler, LED ve karar
 * gerçek kamerayla aynı kodla okunur. Robot verisi /api/status biçiminde üretilir. */
'use strict';
window.Demo = (() => {
  // Sahne metre cinsindendir. Senaryo konumları 800 birim = 1 m olarak yazılıdır.
  const PPM = 800;
  const metre = (x) => (x - 640) / PPM;
  // Sanal kamera uygulamanın varsaydığı odakla (960 piksel) aynıdır, böylece mesafe ölçümü gerçek hesapla yapılır
  const ODAK = 960, UZAKLIK = 1.25, KAM_Y = 0.45, UFUK = 244;
  const TEKER_R = 0.0325;
  const ISTASYON_X = metre(1195);
  const LED_Y = 0.06;
  let zamanlayici = null;
  let gorev = 'denge';
  let t0 = null;
  let sahne = null; // { tuval, ciz }
  const LED = {
    x: Math.round(640 + (ODAK * ISTASYON_X) / UZAKLIK),
    y: Math.round(UFUK + (ODAK * (KAM_Y - LED_Y)) / UZAKLIK),
  };

  const yumusak = (u) => { const c = Math.max(0, Math.min(1, u)); return c * c * (3 - 2 * c); };
  const yol = (t, a, b, t1, t2) => a + (b - a) * yumusak((t - t1) / (t2 - t1));

  function durumAl() {
    const t = t0 === null ? 0 : (Date.now() - t0) / 1000;
    const d = { t, x: 640, egim: Math.sin(Date.now() / 420) * 1.2, led: false, komut: 'STOP' };
    if (gorev === 'denge') {
      if (t > 12) d.egim += 9 * Math.exp(-(t - 12) * 0.9) * Math.cos((t - 12) * 3);
    } else if (gorev === 'yon') {
      d.x = yol(t, 200, 984, 2, 8);
      if (t > 2 && t < 8) { d.komut = 'FORWARD'; d.egim += 2.5; }
    } else if (gorev === 'sarj') {
      d.x = yol(t, 600, 1085, 1.5, 7);
      if (t > 1.5 && t < 7) { d.komut = 'FORWARD'; d.egim += 2; }
      d.led = t > 8.5;
    } else {
      d.x = t < 11.5 ? yol(t, 180, 540, 1.5, 6) : yol(t, 540, 1085, 11.5, 17);
      if ((t > 1.5 && t < 6) || (t > 11.5 && t < 17)) { d.komut = 'FORWARD'; d.egim += 2.2; }
      d.led = t > 18.5;
    }
    return d;
  }

  async function sahneKur() {
    if (sahne) return;
    const tuval = document.createElement('canvas');
    const cizici = new THREE.WebGLRenderer({ canvas: tuval, antialias: true, preserveDrawingBuffer: true });
    cizici.setPixelRatio(1);
    cizici.setSize(1280, 720, false);
    cizici.shadowMap.enabled = true;
    cizici.shadowMap.type = THREE.PCFSoftShadowMap;

    const dunya = new THREE.Scene();
    dunya.background = new THREE.Color(0xcfd8dc);
    const kamera = new THREE.PerspectiveCamera((2 * Math.atan(360 / ODAK) * 180) / Math.PI, 16 / 9, 0.05, 20);
    kamera.position.set(0, KAM_Y, UZAKLIK);
    // Kamera yataydır (etiketler eğilmez), zemin görünsün diye görüş penceresi aşağı kaydırılır
    kamera.setViewOffset(1280, 720, 0, 360 - UFUK, 1280, 720);

    dunya.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 0.75));
    const gunes = new THREE.DirectionalLight(0xfff4e0, 0.55);
    gunes.position.set(-0.8, 1.6, 1.1);
    gunes.castShadow = true;
    gunes.shadow.mapSize.set(2048, 2048);
    Object.assign(gunes.shadow.camera, { left: -1.3, right: 1.3, top: 1.3, bottom: -1.3, near: 0.2, far: 5 });
    gunes.shadow.radius = 4;
    dunya.add(gunes);

    const mat = (renk, p = {}) => new THREE.MeshStandardMaterial({ color: renk, roughness: 0.7, metalness: 0.05, ...p });
    function ekle(ust, geo, m, x, y, z) {
      const o = new THREE.Mesh(geo, m);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      ust.add(o);
      return o;
    }
    const kutuGeo = (w, h, d) => new THREE.BoxGeometry(w, h, d);
    const silindir = (r, boy, n = 32) => new THREE.CylinderGeometry(r, r, boy, n);

    // Oda: parke zemin, duvar, arkada yatak, komodin ve saksı
    const parke = document.createElement('canvas');
    parke.width = parke.height = 512;
    const pc = parke.getContext('2d');
    ['#c29a6b', '#b98f60', '#c8a275', '#bd9567'].forEach((renk, i) => {
      pc.fillStyle = renk; pc.fillRect(0, i * 128, 512, 128);
      pc.fillStyle = 'rgba(60,35,15,.35)'; pc.fillRect(0, i * 128, 512, 3); pc.fillRect((i * 190) % 512, i * 128, 3, 128);
    });
    const doku = new THREE.CanvasTexture(parke);
    doku.wrapS = doku.wrapT = THREE.RepeatWrapping;
    doku.repeat.set(6, 6);
    doku.anisotropy = cizici.capabilities.getMaxAnisotropy();
    const zemin = ekle(dunya, new THREE.PlaneGeometry(6, 6), mat(0xffffff, { map: doku, roughness: 0.85 }), 0, 0, -1);
    zemin.rotation.x = -Math.PI / 2;
    ekle(dunya, new THREE.PlaneGeometry(8, 3), mat(0xdfe5e6, { roughness: 1 }), 0, 1.5, -1.9);
    ekle(dunya, kutuGeo(8, 0.08, 0.02), mat(0xffffff), 0, 0.04, -1.89);
    // yatak
    ekle(dunya, kutuGeo(0.95, 0.16, 0.55), mat(0x8a6a4c), -0.85, 0.12, -1.5);
    ekle(dunya, kutuGeo(0.9, 0.09, 0.52), mat(0xf4f1ea), -0.85, 0.245, -1.5);
    ekle(dunya, kutuGeo(0.55, 0.03, 0.54), mat(0x5b84a8), -0.68, 0.3, -1.5);
    ekle(dunya, kutuGeo(0.2, 0.07, 0.36), mat(0xffffff), -1.18, 0.32, -1.5);
    ekle(dunya, kutuGeo(0.06, 0.46, 0.57), mat(0x74573d), -1.34, 0.23, -1.5);
    // komodin ve saksı
    ekle(dunya, kutuGeo(0.3, 0.3, 0.3), mat(0xa98261), 0.15, 0.15, -1.65);
    ekle(dunya, silindir(0.06, 0.1), mat(0xc0603c), 0.95, 0.05, -1.45);
    [[0, 0.17, 0.09], [-0.05, 0.14, 0.06], [0.05, 0.13, 0.065]].forEach(([x, y, r]) =>
      ekle(dunya, new THREE.SphereGeometry(r, 20, 16), mat(0x3f7a4b, { roughness: 0.9 }), 0.95 + x, y, -1.45));

    // Etiketler gerçek sözlükten üretilir. Görselin 8 biriminin 6'sı siyah karedir.
    const sozluk = new AR.Dictionary('ARUCO_4X4_1000');
    const etiketDokulari = [];
    for (const id of [0, 1, 2]) {
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sozluk.generateSVG(id).replace('<svg', '<svg width="256" height="256"'));
      await img.decode();
      const t = document.createElement('canvas');
      t.width = t.height = 256;
      t.getContext('2d').drawImage(img, 0, 0, 256, 256);
      const d = new THREE.CanvasTexture(t);
      d.anisotropy = 4;
      etiketDokulari[id] = d;
    }
    // Işıktan etkilenmeyen düz yüzey: okuma her açıda aynı kalır
    function etiket(ust, id, kenar, x, y, z) {
      const s = (kenar * 8) / 6;
      const o = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshBasicMaterial({ map: etiketDokulari[id] }));
      o.position.set(x, y, z);
      ust.add(o);
    }

    // Etiket çevresi düz ve geniş beyaz olmalı, yoksa kenar çizgisi siyah kareye karışır ve okunmaz
    const beyaz = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const onuBeyaz = (yan) => [yan, yan, yan, yan, beyaz, yan];

    // Robot: ön yüzü z = 0 düzleminde, teker ekseni etrafında eğilir
    const robot = new THREE.Group();
    robot.position.y = TEKER_R;
    dunya.add(robot);
    const tabla = mat(0xe9a31c, { roughness: 0.5 });
    const metal = mat(0xb9c0c5, { metalness: 0.7, roughness: 0.35 });
    [0.03, 0.105, 0.18].forEach((y) => ekle(robot, kutuGeo(0.112, 0.012, 0.085), tabla, 0, y, -0.047));
    for (const x of [-0.048, 0.048]) for (const z of [-0.012, -0.08]) ekle(robot, silindir(0.0045, 0.16, 12), metal, x, 0.105, z);
    ekle(robot, kutuGeo(0.08, 0.035, 0.05), mat(0x2b3a67), 0, 0.056, -0.05);          // pil yuvası
    ekle(robot, kutuGeo(0.066, 0.008, 0.042), mat(0x14532d), 0, 0.118, -0.05);        // kart
    ekle(robot, kutuGeo(0.02, 0.008, 0.018), metal, 0.012, 0.126, -0.05);
    ekle(robot, kutuGeo(0.05, 0.025, 0.03), mat(0x333b41), 0, 0.012, -0.05);          // motorlar
    // etiket plakası
    ekle(robot, kutuGeo(0.082, 0.078, 0.004), onuBeyaz(mat(0xdddddd)), 0, 0.103, -0.0022);
    etiket(robot, 0, 0.05, 0, 0.103, 0);
    // ilaç kutusu
    ekle(robot, kutuGeo(0.07, 0.066, 0.06), onuBeyaz(mat(0xf7f8f8)), 0, 0.219, -0.0305);
    ekle(robot, kutuGeo(0.072, 0.012, 0.062), mat(0xd33a35), 0, 0.257, -0.0305);
    etiket(robot, 1, 0.035, 0, 0.217, 0);

    const tekerler = [0.012, -0.108].map((z) => {
      const g = new THREE.Group();
      g.position.set(0, TEKER_R, z);
      dunya.add(g);
      ekle(g, silindir(TEKER_R, 0.022), mat(0x17191b, { roughness: 0.95 }), 0, 0, 0).rotation.x = Math.PI / 2;
      ekle(g, silindir(TEKER_R * 0.68, 0.024), mat(0xf0c531), 0, 0, 0).rotation.x = Math.PI / 2;
      for (let i = 0; i < 3; i++) ekle(g, kutuGeo(TEKER_R * 1.25, 0.005, 0.026), mat(0x9a7a10), 0, 0, 0).rotation.z = (i * Math.PI) / 3;
      return g;
    });

    // Şarj istasyonu: ön yüzünde etiket ve LED
    const ist = new THREE.Group();
    ist.position.x = ISTASYON_X;
    dunya.add(ist);
    const govde = mat(0x2f3a41, { roughness: 0.55 });
    ekle(ist, kutuGeo(0.13, 0.22, 0.09), govde, 0, 0.11, -0.047);
    ekle(ist, kutuGeo(0.2, 0.008, 0.13), govde, -0.035, 0.004, -0.05);
    for (const z of [-0.025, -0.07]) ekle(ist, kutuGeo(0.022, 0.006, 0.012), mat(0xd9a441, { metalness: 0.8, roughness: 0.3 }), -0.07, 0.035, z);
    ekle(ist, kutuGeo(0.09, 0.082, 0.002), onuBeyaz(mat(0xdddddd)), 0, 0.14, -0.0012);
    etiket(ist, 2, 0.05, 0, 0.14, 0);
    ekle(ist, silindir(0.022, 0.003), mat(0x0d1215), 0, LED_Y, -0.001).rotation.x = Math.PI / 2;
    const ledMalz = new THREE.MeshBasicMaterial({ color: 0x1d3327 });
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.016, 32), ledMalz);
    led.position.set(0, LED_Y, 0.001);
    ist.add(led);
    const ledIsik = new THREE.PointLight(0x37ff8b, 0, 0.45);
    ledIsik.position.set(0, LED_Y, 0.06);
    dunya.add(ledIsik);
    ledIsik.position.x = ISTASYON_X;

    // Hedef işareti (yön ve tam görevde)
    const hedef = new THREE.Mesh(new THREE.RingGeometry(0.075, 0.09, 48), new THREE.MeshBasicMaterial({ color: 0x14a866, side: THREE.DoubleSide }));
    hedef.rotation.x = -Math.PI / 2;
    dunya.add(hedef);

    sahne = {
      tuval,
      ciz() {
        const d = durumAl();
        const x = metre(d.x);
        robot.position.x = x;
        robot.rotation.z = (-d.egim * Math.PI) / 180;
        tekerler.forEach((g) => { g.position.x = x; g.rotation.z = -x / TEKER_R; });
        ledMalz.color.setHex(d.led ? 0xe6fff0 : 0x1d3327);
        ledIsik.intensity = d.led ? 0.9 : 0;
        hedef.visible = gorev === 'yon' || gorev === 'tam';
        hedef.position.set(metre(gorev === 'yon' ? 984 : 540), 0.002, -0.05);
        cizici.render(dunya, kamera);
      },
    };
  }

  return {
    async baslat(g) {
      this.durdur();
      await sahneKur();
      gorev = g;
      t0 = null;
      sahne.ciz();
      zamanlayici = setInterval(() => sahne.ciz(), 33);
      return { stream: sahne.tuval.captureStream(30), led: { ...LED } };
    },
    testBasladi() { t0 = Date.now(); },
    telemetri() {
      const d = durumAl();
      return { p: d.egim, pk: Math.abs(d.egim), arm: 1, ir: '11', chg: 0, bat: 76, home: 0, gen: 1, gon: 1, gcmd: d.komut, pwml: d.komut === 'STOP' ? 34 : 148, pwmr: d.komut === 'STOP' ? 32 : 146 };
    },
    durdur() { clearInterval(zamanlayici); zamanlayici = null; },
  };
})();
