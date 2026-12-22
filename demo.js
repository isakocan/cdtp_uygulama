/* Demo: gerçek ölçüm zincirini robotsuz gösterir.
 * Three.js ile yandan görünen bir oda çizilir ve kamera yerine verilir. Etiketler, LED ve karar
 * gerçek kamerayla aynı kodla okunur. Robot verisi /api/status biçiminde üretilir. */
'use strict';
window.Demo = (() => {
  // Sahne metre cinsindendir. Sanal kamera uygulamanın varsaydığı odakla (960 piksel) aynıdır,
  // böylece mesafe ölçümü gerçek hesapla yapılır.
  const ODAK = 960, UZAKLIK = 1.25, KAM_Y = 0.45, UFUK = 244;
  const TEKER_R = 0.0325, YUZ = 0.048; // gövde merkezinden etiket yüzüne
  const ISTASYON_X = 0.68;
  const LED_Y = 0.09; // istasyon etiketinin 5 cm altı, çıktıdaki kartla aynı
  const LED = {
    x: Math.round(640 + (ODAK * ISTASYON_X) / (UZAKLIK - YUZ)),
    y: Math.round(UFUK + (ODAK * (KAM_Y - LED_Y)) / (UZAKLIK - YUZ)),
  };

  // Her adım: [tür, süre (s), yazı, mesafe (m)]
  const SENARYO = {
    denge: { x: 0, adim: [['dur', 12, 'Dik duruyor'], ['it', 6, 'Hafifçe itildi, toparlanıyor'], ['dur', 14, 'Dik duruyor']] },
    yon: { x: -0.55, adim: [['dur', 2, 'Başlangıçta dengede'], ['ileri', 6, 'Eldiven ileri', 0.98], ['dur', 6, 'Eldiven düz, robot duruyor']] },
    sarj: { x: -0.4, adim: [['dur', 1.5, 'Dengede'], ['ileri', 5, 'Eldiven ileri, istasyona gidiyor', 0.8], ['ara', 3.5, 'IR ile istasyonu arıyor'], ['yanas', 2.5, 'İstasyona yanaşıyor', 0.14], ['sarj', 6, 'İstasyonda, LED yanıyor']] },
    tam: { x: -0.55, adim: [
      ['dur', 3, 'Kutuyla dengede'], ['ileri', 4, 'İleri', 0.4], ['dur', 1, 'Dur'], ['sag', 1.6, 'Sağa 90° dönüyor'], ['ileri', 2, 'İleri, engelin yanından', 0.22], ['sol', 1.6, 'Sola 90° dönüyor'],
      ['ileri', 3.5, 'İleri, hastaya gidiyor', 0.35], ['dur', 6, 'Hedefte 5 saniye bekliyor'], ['geri', 2, 'Geri çekiliyor', 0.12], ['dur', 0.6, 'Dur'],
      ['sol', 1.6, 'Sola 90° dönüyor'], ['ileri', 2, 'İleri', 0.22], ['sag', 1.6, 'Sağa 90° dönüyor'], ['ileri', 3, 'İleri, istasyona', 0.3],
      ['ara', 3.5, 'IR ile istasyonu arıyor'], ['yanas', 2, 'İstasyona yanaşıyor', 0.11], ['sarj', 6, 'İstasyonda, LED yanıyor']] },
  };
  const TUR = { ileri: 'ileri', geri: 'geri', sag: 'don', sol: 'don', ara: 'oto', yanas: 'oto', sarj: 'oto' };

  let zamanlayici = null;
  let gorev = 'denge';
  let t0 = null;      // oynarken başlangıç anı
  let sabit = 0;      // dururken gösterilen an
  let sahne = null;

  const yumusak = (u) => { const c = Math.max(0, Math.min(1, u)); return c * c * (3 - 2 * c); };
  const sure = () => SENARYO[gorev].adim.reduce((a, b) => a + b[1], 0);
  const saat = () => Math.min(sure(), t0 === null ? sabit : (Date.now() - t0) / 1000);

  // Herhangi bir andaki robot durumu: çubuk ileri geri kaydırılabilsin diye yalnız zamana bağlıdır
  function durumAl() {
    const t = saat();
    const d = { t, x: SENARYO[gorev].x, z: 0, yon: 0, egim: Math.sin(t * 2.4) * 1.1, led: false, tur: 'dur', ad: '', u: 0 };
    let bas = 0;
    for (const [tur, s, ad, m = 0] of SENARYO[gorev].adim) {
      if (t < bas) break;
      const ham = Math.min(1, (t - bas) / s);
      const u = yumusak(ham);
      const rad = (d.yon * Math.PI) / 180;
      const git = (tur === 'geri' ? -m : m) * u;
      d.x += git * Math.cos(rad);
      d.z += git * Math.sin(rad); // sağa dönünce kameraya doğru yürür
      if (tur === 'sag') d.yon += 90 * u;
      if (tur === 'sol') d.yon -= 90 * u;
      if (t < bas + s || bas + s >= sure()) {
        Object.assign(d, { tur, ad, u: ham });
        const itki = Math.sin(Math.PI * ham);
        if (tur === 'ileri') d.egim += 3 * itki;
        if (tur === 'geri') d.egim -= 3 * itki;
        if (tur === 'ara') d.yon += 16 * Math.sin(ham * Math.PI * 4);
        if (tur === 'it') d.egim += 10 * Math.exp(-(t - bas) * 0.8) * Math.cos((t - bas) * 3);
        if (tur === 'sarj') d.led = t - bas > 1.2;
      }
      bas += s;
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

    // Robot: tekerlekler yönü belirler, gövde teker ekseni etrafında eğilir. Etiketler dört yüzde.
    const kok = new THREE.Group();
    dunya.add(kok);
    const govdeR = new THREE.Group();
    govdeR.position.y = TEKER_R;
    kok.add(govdeR);
    const tabla = mat(0xe9a31c, { roughness: 0.5 });
    const metal = mat(0xb9c0c5, { metalness: 0.7, roughness: 0.35 });
    [0.03, 0.145, 0.158].forEach((y, i) => ekle(govdeR, kutuGeo(0.096, i === 1 ? 0.004 : 0.01, 0.096), tabla, 0, y === 0.145 ? 0.058 : y, 0));
    for (const x of [-0.042, 0.042]) for (const z of [-0.042, 0.042]) ekle(govdeR, silindir(0.0045, 0.13, 12), metal, x, 0.09, z);
    ekle(govdeR, kutuGeo(0.07, 0.022, 0.06), mat(0x2b3a67), 0, 0.045, 0);   // pil yuvası
    ekle(govdeR, kutuGeo(0.05, 0.022, 0.05), mat(0x333b41), 0, 0.014, 0);   // motorlar
    ekle(govdeR, kutuGeo(0.092, 0.076, 0.092), beyaz, 0, 0.103, 0);         // etiket yüzleri
    ekle(govdeR, kutuGeo(0.07, 0.068, 0.07), beyaz, 0, 0.198, 0);           // ilaç kutusu
    ekle(govdeR, kutuGeo(0.074, 0.01, 0.074), mat(0xd33a35), 0, 0.238, 0);
    [[0, YUZ, 0.036], [Math.PI / 2, YUZ, 0.036], [Math.PI, YUZ, 0.036], [-Math.PI / 2, YUZ, 0.036]].forEach(([a, r0, r1]) => {
      const yuzler = new THREE.Group();
      yuzler.rotation.y = a;
      govdeR.add(yuzler);
      etiket(yuzler, 0, 0.05, 0, 0.103, r0 - 0.001);
      etiket(yuzler, 1, 0.04, 0, 0.198, r1);
    });

    const tekerler = [0.062, -0.062].map((z) => {
      const g = new THREE.Group();
      g.position.set(0, TEKER_R, z);
      kok.add(g);
      ekle(g, silindir(TEKER_R, 0.022), mat(0x17191b, { roughness: 0.95 }), 0, 0, 0).rotation.x = Math.PI / 2;
      ekle(g, silindir(TEKER_R * 0.68, 0.024), mat(0xf0c531), 0, 0, 0).rotation.x = Math.PI / 2;
      for (let i = 0; i < 3; i++) ekle(g, kutuGeo(TEKER_R * 1.25, 0.005, 0.026), mat(0x9a7a10), 0, 0, 0).rotation.z = (i * Math.PI) / 3;
      return g;
    });

    // Yerde engel: sağa sola dönmenin nedeni
    ekle(dunya, kutuGeo(0.09, 0.05, 0.09), mat(0x6b7f8c), 0.02, 0.025, -0.11);

    // Şarj istasyonu: ön yüzünde etiket ve LED
    const ist = new THREE.Group();
    ist.position.set(ISTASYON_X, 0, YUZ);
    dunya.add(ist);
    const govde = mat(0x2f3a41, { roughness: 0.55 });
    ekle(ist, kutuGeo(0.13, 0.2, 0.09), govde, 0, 0.1, -0.047);
    ekle(ist, kutuGeo(0.2, 0.008, 0.13), govde, -0.035, 0.004, -0.05);
    for (const z of [-0.025, -0.07]) ekle(ist, kutuGeo(0.022, 0.006, 0.012), mat(0xd9a441, { metalness: 0.8, roughness: 0.3 }), -0.07, 0.035, z);
    ekle(ist, kutuGeo(0.075, 0.07, 0.002), onuBeyaz(mat(0xdddddd)), 0, 0.14, -0.0012);
    etiket(ist, 2, 0.05, 0, 0.14, 0);
    const daire = new THREE.Mesh(new THREE.CircleGeometry(0.0165, 32), new THREE.MeshBasicMaterial({ color: 0x050708 }));
    daire.position.set(0, LED_Y, 0.0006);
    ist.add(daire);
    const ledMalz = new THREE.MeshBasicMaterial({ color: 0x1d3327 });
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.0055, 24), ledMalz);
    led.position.set(0, LED_Y, 0.0012);
    ist.add(led);
    const ledIsik = new THREE.PointLight(0x37ff8b, 0, 0.45);
    ledIsik.position.set(ISTASYON_X, LED_Y, YUZ + 0.06);
    dunya.add(ledIsik);

    // Hedef işareti (yön ve tam görevde)
    const hedef = new THREE.Mesh(new THREE.RingGeometry(0.075, 0.09, 48), new THREE.MeshBasicMaterial({ color: 0x14a866, side: THREE.DoubleSide }));
    hedef.rotation.x = -Math.PI / 2;
    dunya.add(hedef);

    // Serbest bakışta görünen telefon ve ayağı
    const tel = new THREE.Group();
    tel.position.set(0, KAM_Y, UZAKLIK + 0.02);
    dunya.add(tel);
    const siyah = mat(0x15181b, { roughness: 0.4 });
    [[kutuGeo(0.15, 0.075, 0.009), siyah, 0, 0, 0], [silindir(0.006, KAM_Y - 0.04, 10), metal, 0, -KAM_Y / 2 - 0.02, 0], [silindir(0.07, 0.012, 24), siyah, 0, -KAM_Y + 0.006, 0]]
      .forEach(([g, m, x, y, z]) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); tel.add(o); });

    let serbest = null; // { cizici, kamera, kontrol }
    sahne = {
      tuval,
      serbestAc(hedefTuval) {
        if (!hedefTuval) { if (serbest) serbest.acik = false; return; }
        if (!serbest) {
          const c2 = new THREE.WebGLRenderer({ canvas: hedefTuval, antialias: true });
          c2.shadowMap.enabled = true;
          c2.shadowMap.type = THREE.PCFSoftShadowMap;
          const k2 = new THREE.PerspectiveCamera(42, 16 / 9, 0.03, 20);
          k2.position.set(1.15, 0.85, 1.45);
          const o = new THREE.OrbitControls(k2, hedefTuval);
          o.target.set(0.05, 0.1, 0);
          o.enablePan = false;
          o.enableDamping = true;
          Object.assign(o, { minDistance: 0.45, maxDistance: 2.8, minAzimuthAngle: -1.45, maxAzimuthAngle: 1.45, minPolarAngle: 0.05, maxPolarAngle: 1.5 });
          serbest = { cizici: c2, kamera: k2, kontrol: o };
        }
        serbest.acik = true;
      },
      ciz() {
        const d = durumAl();
        kok.position.set(d.x, 0, d.z);
        kok.rotation.y = (-d.yon * Math.PI) / 180;
        govdeR.rotation.z = (-d.egim * Math.PI) / 180;
        tekerler.forEach((g) => { g.rotation.z = -(d.x + d.z) / TEKER_R; });
        ledMalz.color.setHex(d.led ? 0xe6fff0 : 0x1d3327);
        ledIsik.intensity = d.led ? 0.9 : 0;
        hedef.visible = gorev === 'yon' || gorev === 'tam';
        hedef.position.set(gorev === 'yon' ? 0.43 : 0.2, 0.002, gorev === 'yon' ? 0 : 0.22);
        cizici.render(dunya, kamera);
        if (serbest && serbest.acik) {
          const t = serbest.cizici.domElement, w = t.clientWidth, h = t.clientHeight;
          if (w && h) {
            if (t.width !== w * 2 || t.height !== h * 2) {
              serbest.cizici.setPixelRatio(2);
              serbest.cizici.setSize(w, h, false);
              serbest.kamera.aspect = w / h;
              serbest.kamera.updateProjectionMatrix();
            }
            serbest.kontrol.update();
            serbest.cizici.render(dunya, serbest.kamera);
          }
        }
      },
    };
  }

  const GCMD = { ileri: 'FORWARD', geri: 'BACKWARD', sag: 'RIGHT', sol: 'LEFT' };
  return {
    async baslat(g) {
      this.durdur();
      gorev = g;
      t0 = null;
      sabit = 0;
      await sahneKur();
      sahne.ciz();
      zamanlayici = setInterval(() => sahne.ciz(), 33);
      return { stream: sahne.tuval.captureStream(30), led: { ...LED } };
    },
    testBasladi() { t0 = Date.now(); },
    serbest(t) { if (sahne) sahne.serbestAc(t); },
    sar(t) { t0 = null; sabit = t; if (sahne) sahne.ciz(); },
    saat,
    sure,
    adimAdi: () => durumAl().ad,
    adimlar() {
      let bas = 0;
      return SENARYO[gorev].adim.map(([tur, s, ad]) => { const a = { ad, sure: s, bas, tur: TUR[tur] || 'dur' }; bas += s; return a; });
    },
    telemetri() {
      const d = durumAl();
      const gcmd = GCMD[d.tur] || 'STOP';
      const home = ['ara', 'yanas', 'sarj'].includes(d.tur);
      const surer = d.tur !== 'dur' && d.tur !== 'sarj' && d.tur !== 'it';
      return {
        p: d.egim, pk: Math.abs(d.egim), arm: 1, chg: 0, bat: 76, gen: 1, gon: 1, gcmd, home: home ? 1 : 0,
        ir: d.tur === 'ara' ? (Math.sin(d.u * Math.PI * 4) > 0 ? '01' : '10') : (d.tur === 'yanas' || d.tur === 'sarj' ? '00' : '11'),
        ep: gcmd === 'FORWARD' ? 22 : gcmd === 'BACKWARD' ? -22 : 0, er: gcmd === 'RIGHT' ? 22 : gcmd === 'LEFT' ? -22 : 0,
        pwml: surer ? 150 : 33, pwmr: surer ? 146 : 31,
      };
    },
    durdur() { clearInterval(zamanlayici); zamanlayici = null; },
  };
})();
