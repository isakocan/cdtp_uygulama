/* ÇDTP 3B Robot Simülasyonu (Three.js, 1 birim = 1 metre)
 * Gerçek boyutlara yakın iki tekerlekli denge robotu, ilaç kutusu,
 * 30 cm / 90° şarj yaklaşma bölgesi, 0,8–1,2 m hedef koridoru ve istasyon LED'i.
 */

window.CDTP3DSim = (() => {
  'use strict';

  const ISTASYON_X = 1.18;
  const ISTASYON_Z = 0.16;
  const TEKER_R = 0.0325; // 65 mm çap
  const DOCK_MESAFE = 0.088; // Robot merkezi dock önündeki temas mesafesi
  const YATAK_KONUM = { x: -0.62, z: -0.58, yaw: 0.44 };

  function arucoTexture(id) {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 256;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 256, 256);

    if (typeof AR !== 'undefined' && AR.DICTIONARIES && AR.DICTIONARIES.ARUCO_4X4_1000) {
      const dictObj = new AR.Dictionary('ARUCO_4X4_1000');
      const dict = AR.DICTIONARIES.ARUCO_4X4_1000;
      const raw = dict.codeList[id];
      const bin = Array.isArray(raw) ? dictObj._bytes2bin(raw, dict.nBits) : dictObj._hex2bin(Number(raw), dict.nBits);
      const n = Math.sqrt(dict.nBits);
      const g = n + 2;
      const m = 212;
      const pad = (256 - m) / 2;
      const cell = m / g;
      for (let r = 0; r < g; r++) {
        for (let c = 0; c < g; c++) {
          const beyaz = (r > 0 && c > 0 && r < g - 1 && c < g - 1) && bin[(r - 1) * n + (c - 1)] === '1';
          ctx.fillStyle = beyaz ? '#ffffff' : '#141414';
          ctx.fillRect(pad + c * cell, pad + r * cell, cell + 0.5, cell + 0.5);
        }
      }
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
    return tex;
  }

  function metinTexture(metin, bg, fg) {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 64;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 256, 64);
    if (bg) {
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(6, 8, 244, 48, 24);
      ctx.fill();
    }
    ctx.fillStyle = fg || '#2a2925';
    ctx.font = '600 26px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(metin, 128, 33);
    const tex = new THREE.CanvasTexture(cv);
    tex.minFilter = THREE.LinearFilter;
    return tex;
  }

  function olustur(container) {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dad5ca');
    scene.fog = new THREE.Fog('#dad5ca', 3.4, 7.6);

    const w = container.clientWidth || 960;
    const h = container.clientHeight || 540;
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 30);
    camera.position.set(0.18, 1.38, 1.98);

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.94;
    renderer.domElement.className = 'sim3d-canvas';
    container.appendChild(renderer.domElement);

    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0.18, 0.06, -0.14);
    controls.minDistance = 0.35;
    controls.maxDistance = 4.2;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.update();

    // Aydınlatma (yumuşak, dengeli laboratuvar ışığı)
    const hemi = new THREE.HemisphereLight('#fffdf8', '#b8b0a1', 0.68);
    scene.add(hemi);

    const key = new THREE.DirectionalLight('#fffaf0', 0.68);
    key.position.set(1.6, 2.8, 1.8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -1.2;
    key.shadow.camera.right = 1.9;
    key.shadow.camera.top = 1.2;
    key.shadow.camera.bottom = -1.2;
    key.shadow.bias = -0.0005;
    scene.add(key);

    const rim = new THREE.DirectionalLight('#c6d9f0', 0.28);
    rim.position.set(-1.5, 1.2, -1.3);
    scene.add(rim);

    // Zemin
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshStandardMaterial({ color: '#d7d2c6', roughness: 0.94, metalness: 0.0 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // 10 cm hassas ızgara (tüm oda)
    const grid = new THREE.GridHelper(3.8, 38, '#a39c8e', '#c1bbb0');
    grid.position.set(0.2, 0.0008, -0.15);
    scene.add(grid);

    // Başlangıç (0 m) çizgisi + 0,8–1,2 m hedef bandı (dinamik grup)
    const koridorGrup = new THREE.Group();
    scene.add(koridorGrup);

    const bantMat = new THREE.MeshBasicMaterial({
      color: '#2e6f4e', transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false,
    });
    const bantMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.56), bantMat);
    bantMesh.rotation.x = -Math.PI / 2;
    bantMesh.position.set(1.0, 0.0018, 0);
    koridorGrup.add(bantMesh);

    const cizgiMat = new THREE.MeshBasicMaterial({ color: '#2e6f4e', transparent: true, opacity: 0.65 });
    const basCizgi = new THREE.Mesh(new THREE.PlaneGeometry(0.009, 0.56), cizgiMat);
    basCizgi.rotation.x = -Math.PI / 2;
    basCizgi.position.set(0, 0.0022, 0);
    koridorGrup.add(basCizgi);

    const sinir1 = new THREE.Mesh(new THREE.PlaneGeometry(0.007, 0.56), cizgiMat);
    sinir1.rotation.x = -Math.PI / 2;
    sinir1.position.set(0.8, 0.0022, 0);
    koridorGrup.add(sinir1);

    const sinir2 = sinir1.clone();
    sinir2.position.set(1.2, 0.0022, 0);
    koridorGrup.add(sinir2);

    const etiket0 = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.056),
      new THREE.MeshBasicMaterial({ map: metinTexture('0 m başlangıç', 'rgba(28,27,25,0.72)', '#f7f5f0'), transparent: true })
    );
    etiket0.rotation.x = -Math.PI / 2;
    etiket0.position.set(0, 0.004, 0.36);
    koridorGrup.add(etiket0);

    const etiketHedef = new THREE.Mesh(
      new THREE.PlaneGeometry(0.36, 0.088),
      new THREE.MeshBasicMaterial({ map: metinTexture('0,8 – 1,2 m hedef', 'rgba(46,111,78,0.82)', '#f7f5f0'), transparent: true })
    );
    etiketHedef.rotation.x = -Math.PI / 2;
    etiketHedef.position.set(1.0, 0.004, 0.36);
    koridorGrup.add(etiketHedef);

    // 30 cm / 90° şarj yaklaşma bölgesi
    const koniGeo = new THREE.CircleGeometry(0.30, 32, Math.PI - Math.PI / 4, Math.PI / 2);
    const koniMesh = new THREE.Mesh(
      koniGeo,
      new THREE.MeshBasicMaterial({ color: '#245a8a', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })
    );
    koniMesh.rotation.x = -Math.PI / 2;
    koniMesh.position.set(ISTASYON_X - 0.03, 0.0018, ISTASYON_Z);
    scene.add(koniMesh);

    const koniKenar = new THREE.Mesh(
      new THREE.RingGeometry(0.294, 0.303, 32, 1, Math.PI - Math.PI / 4, Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#245a8a', transparent: true, opacity: 0.72, side: THREE.DoubleSide })
    );
    koniKenar.rotation.x = -Math.PI / 2;
    koniKenar.position.set(ISTASYON_X - 0.03, 0.0022, ISTASYON_Z);
    scene.add(koniKenar);

    const etiketKoni = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.072),
      new THREE.MeshBasicMaterial({ map: metinTexture('30 cm otonom IR', 'rgba(36,90,138,0.85)', '#f7f5f0'), transparent: true })
    );
    etiketKoni.rotation.x = -Math.PI / 2;
    etiketKoni.position.set(ISTASYON_X - 0.22, 0.004, ISTASYON_Z + 0.34);
    scene.add(etiketKoni);

    // --- 3B Hasta Yatağı ve Komodin (açılı köşede, Bütünleşik görevde görünür) ---
    const odaGrup = new THREE.Group();
    scene.add(odaGrup);

    const yatakGrup = new THREE.Group();
    yatakGrup.position.set(YATAK_KONUM.x, 0, YATAK_KONUM.z);
    yatakGrup.rotation.y = YATAK_KONUM.yaw;
    odaGrup.add(yatakGrup);

    const ahsapMat = new THREE.MeshStandardMaterial({ color: '#8a6f55', roughness: 0.72 });
    const silteMat = new THREE.MeshStandardMaterial({ color: '#f3efe6', roughness: 0.9 });
    const ortuMat = new THREE.MeshStandardMaterial({ color: '#6b8e85', roughness: 0.85 });

    // Karyola ayakları & çerçeve
    const yatakKasa = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.34), ahsapMat);
    yatakKasa.position.set(0, 0.11, 0);
    yatakKasa.castShadow = true;
    yatakKasa.receiveShadow = true;
    yatakGrup.add(yatakKasa);

    const baslik = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.28, 0.36), ahsapMat);
    baslik.position.set(-0.275, 0.16, 0);
    baslik.castShadow = true;
    yatakGrup.add(baslik);

    [[-0.25, -0.14], [0.25, -0.14], [-0.25, 0.14], [0.25, 0.14]].forEach(([lx, lz]) => {
      const ayak = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.10, 0.03), ahsapMat);
      ayak.position.set(lx, 0.05, lz);
      ayak.castShadow = true;
      yatakGrup.add(ayak);
    });

    // Şilte, yastık ve örtü
    const silte = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.065, 0.31), silteMat);
    silte.position.set(0.01, 0.165, 0);
    silte.castShadow = true;
    yatakGrup.add(silte);

    const yastik = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.22), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 }));
    yastik.position.set(-0.18, 0.21, 0);
    yastik.castShadow = true;
    yatakGrup.add(yastik);

    const ortu = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.072, 0.322), ortuMat);
    ortu.position.set(0.11, 0.172, 0);
    ortu.castShadow = true;
    yatakGrup.add(ortu);

    // Küçük komodin + su bardağı
    const komodin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.14), ahsapMat);
    komodin.position.set(-0.20, 0.08, 0.27);
    komodin.castShadow = true;
    yatakGrup.add(komodin);
    const bardak = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.013, 0.045, 14),
      new THREE.MeshStandardMaterial({ color: '#cfe3f2', roughness: 0.2, transparent: true, opacity: 0.85 })
    );
    bardak.position.set(-0.20, 0.183, 0.27);
    yatakGrup.add(bardak);

    // Yatak teslimat noktası halkası + etiketi
    const teslimNokta = new THREE.Mesh(
      new THREE.RingGeometry(0.095, 0.112, 32),
      new THREE.MeshBasicMaterial({ color: '#245a8a', transparent: true, opacity: 0.72, side: THREE.DoubleSide })
    );
    teslimNokta.rotation.x = -Math.PI / 2;
    teslimNokta.position.set(-0.34, 0.003, -0.34);
    odaGrup.add(teslimNokta);

    const etiketYatak = new THREE.Mesh(
      new THREE.PlaneGeometry(0.28, 0.064),
      new THREE.MeshBasicMaterial({ map: metinTexture('Hasta yatağı', 'rgba(28,27,25,0.82)', '#f7f5f0'), transparent: true })
    );
    etiketYatak.rotation.x = -Math.PI / 2;
    etiketYatak.position.set(-0.62, 0.006, -0.06);
    odaGrup.add(etiketYatak);

    // Başlangıç halkası (oda ortası)
    const basHalka = new THREE.Mesh(
      new THREE.RingGeometry(0.09, 0.105, 32),
      new THREE.MeshBasicMaterial({ color: '#6e6a63', transparent: true, opacity: 0.65, side: THREE.DoubleSide })
    );
    basHalka.rotation.x = -Math.PI / 2;
    basHalka.position.set(0, 0.003, 0);
    odaGrup.add(basHalka);

    const etiketOrt = new THREE.Mesh(
      new THREE.PlaneGeometry(0.24, 0.056),
      new THREE.MeshBasicMaterial({ map: metinTexture('Başlangıç (orta)', 'rgba(28,27,25,0.68)', '#f7f5f0'), transparent: true })
    );
    etiketOrt.rotation.x = -Math.PI / 2;
    etiketOrt.position.set(0, 0.004, 0.18);
    odaGrup.add(etiketOrt);

    // Bütünleşik görev planlı rota rehberi (mavi: eldivenle, yeşil: otonom IR)
    const rotaEldivenGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.0, 0.0035, 0.0),
      new THREE.Vector3(-0.34, 0.0035, -0.34),
      new THREE.Vector3(0.84, 0.0035, 0.25),
    ]);
    const rotaEldiven = new THREE.Line(
      rotaEldivenGeo,
      new THREE.LineDashedMaterial({ color: '#245a8a', dashSize: 0.045, gapSize: 0.03, transparent: true, opacity: 0.72 })
    );
    rotaEldiven.computeLineDistances();
    odaGrup.add(rotaEldiven);

    const rotaIrGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.84, 0.004, 0.25),
      new THREE.Vector3(ISTASYON_X - DOCK_MESAFE, 0.004, ISTASYON_Z),
    ]);
    const rotaIr = new THREE.Line(
      rotaIrGeo,
      new THREE.LineDashedMaterial({ color: '#2e6f4e', dashSize: 0.03, gapSize: 0.02, transparent: true, opacity: 0.85 })
    );
    rotaIr.computeLineDistances();
    odaGrup.add(rotaIr);

    // --- Şarj İstasyonu ---
    const dock = new THREE.Group();
    dock.position.set(ISTASYON_X, 0, ISTASYON_Z);
    scene.add(dock);

    const dockMat = new THREE.MeshStandardMaterial({ color: '#3b4048', roughness: 0.58, metalness: 0.12 });
    const dockTaban = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.014, 0.18), dockMat);
    dockTaban.position.set(0.01, 0.007, 0);
    dockTaban.castShadow = true;
    dockTaban.receiveShadow = true;
    dock.add(dockTaban);

    const dockDuvar = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.21, 0.178), dockMat);
    dockDuvar.position.set(0.028, 0.11, 0);
    dockDuvar.castShadow = true;
    dockDuvar.receiveShadow = true;
    dock.add(dockDuvar);

    // Pogo pinler
    const pinMat = new THREE.MeshStandardMaterial({ color: '#d4a644', metalness: 0.85, roughness: 0.25 });
    [-0.026, 0.026].forEach((z) => {
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.024, 12), pinMat);
      pin.rotation.z = Math.PI / 2;
      pin.position.set(-0.004, 0.036, z);
      dock.add(pin);
    });

    // İstasyon ArUco ID 2
    const dockAruco = new THREE.Mesh(
      new THREE.PlaneGeometry(0.068, 0.068),
      new THREE.MeshBasicMaterial({ map: arucoTexture(2) })
    );
    dockAruco.rotation.y = -Math.PI / 2;
    dockAruco.position.set(0.0038, 0.105, 0);
    dock.add(dockAruco);

    // İstasyon üstü şarj durum LED kulesi (her açıdan net görünür!)
    const ledKaide = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.02, 0.012, 20),
      new THREE.MeshStandardMaterial({ color: '#282c32', roughness: 0.4 })
    );
    ledKaide.position.set(0.024, 0.221, 0);
    dock.add(ledKaide);

    const ledMat = new THREE.MeshStandardMaterial({
      color: '#46524b', emissive: '#000000', emissiveIntensity: 0, roughness: 0.2,
    });
    const ledMesh = new THREE.Mesh(new THREE.SphereGeometry(0.018, 22, 18), ledMat);
    ledMesh.position.set(0.024, 0.24, 0);
    dock.add(ledMesh);

    const ledIsik = new THREE.PointLight('#4ae388', 0, 0.65);
    ledIsik.position.set(0.01, 0.26, 0);
    dock.add(ledIsik);

    // --- 2 Tekerlekli Denge Robotu ---
    const robot = new THREE.Group();
    scene.add(robot);

    // Tekerlekler (yere değer)
    const tekerGrup = [];
    const lastikMat = new THREE.MeshStandardMaterial({ color: '#1c1d20', roughness: 0.85 });
    const jantMat = new THREE.MeshStandardMaterial({ color: '#dfbc4a', roughness: 0.38, metalness: 0.1 });
    [-0.078, 0.078].forEach((z) => {
      const wg = new THREE.Group();
      wg.position.set(0, TEKER_R, z);
      const lastik = new THREE.Mesh(new THREE.CylinderGeometry(TEKER_R, TEKER_R, 0.025, 28), lastikMat);
      lastik.rotation.x = Math.PI / 2;
      lastik.castShadow = true;
      wg.add(lastik);
      const jant = new THREE.Mesh(new THREE.CylinderGeometry(TEKER_R * 0.62, TEKER_R * 0.62, 0.027, 16), jantMat);
      jant.rotation.x = Math.PI / 2;
      wg.add(jant);
      const cubuk = new THREE.Mesh(new THREE.BoxGeometry(TEKER_R * 1.15, 0.008, 0.029), new THREE.MeshStandardMaterial({ color: '#2b2b2b' }));
      wg.add(cubuk);
      robot.add(wg);
      tekerGrup.push(wg);
    });

    // Eğilen gövde (eksen tekerlek merkezinde!)
    const govde = new THREE.Group();
    govde.position.set(0, TEKER_R, 0);
    robot.add(govde);

    const plaMat = new THREE.MeshStandardMaterial({ color: '#5b4336', roughness: 0.62, metalness: 0.05 });
    const kolonMat = new THREE.MeshStandardMaterial({ color: '#a8aaaf', roughness: 0.35, metalness: 0.72 });
    [0.015, 0.068, 0.125].forEach((y) => {
      const kat = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.007, 0.132), plaMat);
      kat.position.set(0, y, 0);
      kat.castShadow = true;
      kat.receiveShadow = true;
      govde.add(kat);
    });
    [
      [-0.036, -0.056], [0.036, -0.056], [-0.036, 0.056], [0.036, 0.056],
    ].forEach(([x, z]) => {
      const k = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.114, 10), kolonMat);
      k.position.set(x, 0.07, z);
      k.castShadow = true;
      govde.add(k);
    });

    // Elektronik kartlar (ESP32 + L298N + pil)
    const pcb = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.012, 0.07),
      new THREE.MeshStandardMaterial({ color: '#235e3c', roughness: 0.55 })
    );
    pcb.position.set(0, 0.025, 0);
    govde.add(pcb);

    const espLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.0045, 10, 10),
      new THREE.MeshBasicMaterial({ color: '#4da3ff' })
    );
    espLed.position.set(0.026, 0.036, 0.02);
    govde.add(espLed);

    const pil = new THREE.Mesh(
      new THREE.BoxGeometry(0.052, 0.032, 0.074),
      new THREE.MeshStandardMaterial({ color: '#2e3540', roughness: 0.5 })
    );
    pil.position.set(-0.004, 0.088, 0);
    pil.castShadow = true;
    govde.add(pil);

    // Ön IR alıcı gözler (siyah bölücüyle)
    const irMat = new THREE.MeshStandardMaterial({ color: '#1b1b1d', roughness: 0.3 });
    [-0.022, 0.022].forEach((z) => {
      const ir = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.016, 0.014), irMat);
      ir.position.set(0.046, 0.046, z);
      govde.add(ir);
    });
    const bolucu = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.005), new THREE.MeshStandardMaterial({ color: '#111' }));
    bolucu.position.set(0.05, 0.046, 0);
    govde.add(bolucu);

    // Robot ArUco ID 0 (ön/yan yüzlerde — telefon yan açıdan rahat görsün)
    const rTex = arucoTexture(0);
    const rArucoYan = new THREE.Mesh(new THREE.PlaneGeometry(0.058, 0.058), new THREE.MeshBasicMaterial({ map: rTex }));
    rArucoYan.position.set(0, 0.095, 0.068);
    govde.add(rArucoYan);
    const rArucoArka = rArucoYan.clone();
    rArucoArka.rotation.y = Math.PI;
    rArucoArka.position.set(0, 0.095, -0.068);
    govde.add(rArucoArka);

    // İlaç kutusu (üst katta, düşebilir!)
    const kutu = new THREE.Group();
    const kutuMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.062, 0.036, 0.092),
      new THREE.MeshStandardMaterial({ color: '#faf8f5', roughness: 0.5 })
    );
    kutuMesh.castShadow = true;
    kutuMesh.receiveShadow = true;
    kutu.add(kutuMesh);
    const kutuSerit = new THREE.Mesh(
      new THREE.BoxGeometry(0.064, 0.011, 0.094),
      new THREE.MeshStandardMaterial({ color: '#245a8a', roughness: 0.45 })
    );
    kutuSerit.position.y = 0.004;
    kutu.add(kutuSerit);
    const kutuAruco = new THREE.Mesh(
      new THREE.PlaneGeometry(0.046, 0.046),
      new THREE.MeshBasicMaterial({ map: arucoTexture(1) })
    );
    kutuAruco.rotation.x = -Math.PI / 2;
    kutuAruco.position.y = 0.0185;
    kutu.add(kutuAruco);
    scene.add(kutu);

    // İstasyon 38 kHz IR yayın konisi (gerçek yönlü beacon etkisi)
    const beaconGeo = new THREE.CircleGeometry(0.46, 32, Math.PI - 0.52, 1.04);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: '#2e9f66', transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false,
    });
    const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
    beaconMesh.rotation.x = -Math.PI / 2;
    beaconMesh.position.set(ISTASYON_X - 0.02, 0.06, ISTASYON_Z);
    beaconMesh.visible = false;
    scene.add(beaconMesh);

    // Sol ve Sağ IR alıcı ışınları (ayrı renk: görüyorsa parlak yeşil, görmüyorsa soluk gri!)
    const irSolMat = new THREE.LineBasicMaterial({ color: '#9aa0a6', transparent: true, opacity: 0.55 });
    const irSolGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.078, -0.022), new THREE.Vector3(0.32, 0.078, -0.08),
    ]);
    const irSolIsin = new THREE.Line(irSolGeo, irSolMat);
    irSolIsin.visible = false;
    scene.add(irSolIsin);

    const irSagMat = new THREE.LineBasicMaterial({ color: '#9aa0a6', transparent: true, opacity: 0.55 });
    const irSagGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.078, 0.022), new THREE.Vector3(0.32, 0.078, 0.08),
    ]);
    const irSagIsin = new THREE.Line(irSagGeo, irSagMat);
    irSagIsin.visible = false;
    scene.add(irSagIsin);

    // Canlı hareket izi çizgisi
    const izNoktalari = [];
    const maxIz = 320;
    const izPositions = new Float32Array(maxIz * 3);
    const izGeo = new THREE.BufferGeometry();
    izGeo.setAttribute('position', new THREE.BufferAttribute(izPositions, 3));
    izGeo.setDrawRange(0, 0);
    const izCizgi = new THREE.Line(
      izGeo,
      new THREE.LineBasicMaterial({ color: '#245a8a', linewidth: 2 })
    );
    scene.add(izCizgi);

    let sonIzX = null;
    let sonIzZ = null;
    let tekerSolAci = 0;
    let tekerSagAci = 0;
    let oncekiX = 0;
    let oncekiZ = 0;
    let oncekiYaw = 0;
    let kameraModu = 'capraz';

    function izSifirla() {
      izNoktalari.length = 0;
      izGeo.setDrawRange(0, 0);
      sonIzX = null;
      sonIzZ = null;
    }

    function izEkle(x, z) {
      if (sonIzX !== null && Math.hypot(x - sonIzX, z - sonIzZ) < 0.012) return;
      if (izNoktalari.length >= maxIz) izNoktalari.shift();
      izNoktalari.push([x, z]);
      for (let i = 0; i < izNoktalari.length; i++) {
        izPositions[i * 3] = izNoktalari[i][0];
        izPositions[i * 3 + 1] = 0.005;
        izPositions[i * 3 + 2] = izNoktalari[i][1];
      }
      izGeo.attributes.position.needsUpdate = true;
      izGeo.setDrawRange(0, izNoktalari.length);
      sonIzX = x;
      sonIzZ = z;
    }

    function kameraModuAyarla(mod) {
      kameraModu = mod;
      if (mod === 'capraz') {
        camera.position.set(0.18, 1.38, 1.98);
        controls.target.set(0.18, 0.06, -0.14);
        controls.update();
      } else if (mod === 'ustten') {
        camera.position.set(0.22, 2.35, -0.10);
        controls.target.set(0.22, 0.0, -0.12);
        controls.update();
      } else if (mod === 'yakin') {
        controls.target.set(robot.position.x, 0.11, robot.position.z);
        camera.position.set(robot.position.x - 0.36, 0.34, robot.position.z + 0.56);
        controls.update();
      }
    }

    function boyutlandir() {
      const cw = container.clientWidth || 960;
      const ch = container.clientHeight || 540;
      camera.aspect = cw / ch;
      camera.updateProjectionMatrix();
      renderer.setSize(cw, ch);
    }

    function guncelle(s) {
      // Koridor ve ev içi oda/yatak gösterimi
      koridorGrup.visible = s.gorev === 'yon';
      odaGrup.visible = s.gorev === 'butun';
      if (s.gorev === 'yon' && s.beklenenYon === 'geri') {
        basCizgi.position.x = 1.0;
        etiket0.position.x = 1.0;
        bantMesh.position.x = 0.0;
        sinir1.position.x = -0.2;
        sinir2.position.x = 0.2;
        etiketHedef.position.x = 0.0;
      } else {
        basCizgi.position.x = 0.0;
        etiket0.position.x = 0.0;
        bantMesh.position.x = 1.0;
        sinir1.position.x = 0.8;
        sinir2.position.x = 1.2;
        etiketHedef.position.x = 1.0;
      }

      // Robot konumu ve diferansiyel tekerlek dönüşü
      const dx = s.x - oncekiX;
      const dz = s.z - oncekiZ;
      let dyaw = s.yaw - oncekiYaw;
      while (dyaw > Math.PI) dyaw -= 2 * Math.PI;
      while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
      const adim = Math.hypot(dx, dz);
      const ileriMi = Math.cos(s.yaw) * dx - Math.sin(s.yaw) * dz >= 0;
      const cizgiAdim = (ileriMi ? 1 : -1) * adim;
      const tekerArasi = 0.078;
      if (adim < 0.25 && Math.abs(dyaw) < 0.5) {
        tekerSolAci -= (cizgiAdim - dyaw * tekerArasi) / TEKER_R;
        tekerSagAci -= (cizgiAdim + dyaw * tekerArasi) / TEKER_R;
      }
      oncekiX = s.x;
      oncekiZ = s.z;
      oncekiYaw = s.yaw;

      robot.position.set(s.x, 0, s.z);
      robot.rotation.y = s.yaw;
      // İleri eğim (+pitchDeg -> -Z rotasyonu sağa yatış)
      govde.rotation.z = -s.egimDeg * Math.PI / 180;
      tekerGrup[0].rotation.z = tekerSolAci;
      tekerGrup[1].rotation.z = tekerSagAci;

      // İlaç kutusu konumu
      if (s.kutuDustu && s.kutuYerde !== undefined) {
        const p = s.kutuYerde;
        kutu.position.set(p.x, p.y, p.z);
        kutu.rotation.set(p.rx, p.ry, p.rz);
      } else {
        const offset = new THREE.Vector3(0, 0.147, 0);
        offset.applyAxisAngle(new THREE.Vector3(0, 0, 1), govde.rotation.z);
        offset.y += TEKER_R;
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw);
        kutu.position.set(s.x + offset.x, offset.y, s.z + offset.z);
        kutu.rotation.set(0, s.yaw, govde.rotation.z);
      }

      // Ayrı Sol / Sağ IR ışınları + istasyon 38 kHz konisi
      const irGorunsun = Boolean(s.irAktif || s.irSol || s.irSag);
      irSolIsin.visible = irGorunsun;
      irSagIsin.visible = irGorunsun;
      beaconMesh.visible = irGorunsun;
      if (irGorunsun) {
        const hedef = new THREE.Vector3(ISTASYON_X, 0.088, ISTASYON_Z);
        const solUc = new THREE.Vector3(0.055, 0.078, -0.022).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw).add(robot.position);
        const sagUc = new THREE.Vector3(0.055, 0.078, 0.022).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw).add(robot.position);
        const solIleri = new THREE.Vector3(0.36, 0.078, -0.10).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw).add(robot.position);
        const sagIleri = new THREE.Vector3(0.36, 0.078, 0.10).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw).add(robot.position);

        const pSol = irSolGeo.attributes.position.array;
        const solBitis = s.irSol ? hedef : solIleri;
        pSol[0] = solUc.x; pSol[1] = solUc.y; pSol[2] = solUc.z;
        pSol[3] = solBitis.x; pSol[4] = solBitis.y; pSol[5] = solBitis.z;
        irSolGeo.attributes.position.needsUpdate = true;
        irSolMat.color.set(s.irSol ? '#22c55e' : '#8c8880');
        irSolMat.opacity = s.irSol ? 0.95 : 0.42;

        const pSag = irSagGeo.attributes.position.array;
        const sagBitis = s.irSag ? hedef : sagIleri;
        pSag[0] = sagUc.x; pSag[1] = sagUc.y; pSag[2] = sagUc.z;
        pSag[3] = sagBitis.x; pSag[4] = sagBitis.y; pSag[5] = sagBitis.z;
        irSagGeo.attributes.position.needsUpdate = true;
        irSagMat.color.set(s.irSag ? '#22c55e' : '#8c8880');
        irSagMat.opacity = s.irSag ? 0.95 : 0.42;
      }

      // Şarj LED'i
      if (s.sarjAktif) {
        ledMat.color.set('#59eb94');
        ledMat.emissive.set('#2ecc71');
        ledMat.emissiveIntensity = 1.9;
        ledIsik.intensity = 1.6;
      } else {
        ledMat.color.set('#2d3832');
        ledMat.emissive.set('#000000');
        ledMat.emissiveIntensity = 0;
        ledIsik.intensity = 0;
      }

      // İz ekle
      if (s.izAktif) izEkle(s.x, s.z);

      // Takip kamerası
      if (kameraModu === 'yakin') {
        controls.target.lerp(new THREE.Vector3(s.x, 0.11, s.z), 0.12);
        const istenen = new THREE.Vector3(s.x - 0.34, 0.30, s.z + 0.52);
        camera.position.lerp(istenen, 0.08);
      }

      controls.update();
      renderer.render(scene, camera);
    }

    function goster(aktif) {
      renderer.domElement.hidden = !aktif;
      if (aktif) boyutlandir();
    }

    window.addEventListener('resize', boyutlandir);

    return {
      canvas: renderer.domElement,
      guncelle,
      izSifirla,
      kameraModuAyarla,
      boyutlandir,
      goster,
      ISTASYON_X,
      ISTASYON_Z,
      DOCK_MESAFE,
    };
  }

  return { olustur };
})();
