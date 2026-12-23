/* 3B eldiven: robotun gönderdiği eğim açılarıyla döner. */
'use strict';
window.Eldiven3D = (() => {
  let cizici, sahne, kamera, el, hedefX = 0, hedefZ = 0, donuyor = false;

  function kur(tuval) {
    cizici = new THREE.WebGLRenderer({ canvas: tuval, antialias: true, preserveDrawingBuffer: true, alpha: true });
    cizici.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    cizici.setSize(tuval.clientWidth || 110, tuval.clientHeight || 96, false);
    sahne = new THREE.Scene();
    kamera = new THREE.PerspectiveCamera(32, (tuval.clientWidth || 110) / (tuval.clientHeight || 96), 0.1, 30);
    kamera.position.set(0.5, 5.3, 2.7);
    kamera.lookAt(0, 0, -0.08);
    sahne.add(new THREE.HemisphereLight(0xffffff, 0x8a9bb5, 0.9));
    const isik = new THREE.DirectionalLight(0xffffff, 0.45);
    isik.position.set(-2, 4, 2);
    sahne.add(isik);

    el = new THREE.Group();
    sahne.add(el);
    // Tek parça el: dış çizgi çizilir, kalınlık verilip kenarları yuvarlatılır
    const c = new THREE.Shape();
    c.moveTo(-0.5, -0.95);
    c.bezierCurveTo(-0.52, -0.6, -0.72, -0.5, -0.86, -0.28);
    c.lineTo(-1.14, 0.12);
    c.bezierCurveTo(-1.3, 0.4, -0.98, 0.56, -0.82, 0.34);
    c.lineTo(-0.63, 0.06);
    // dört parmak: [sol, sağ, uç]
    [[-0.63, -0.34, 0.98], [-0.29, 0.02, 1.2], [0.07, 0.37, 1.1], [0.42, 0.67, 0.82]].forEach(([sol, sag, uc]) => {
      const r = (sag - sol) / 2;
      c.lineTo(sol, 0.22);
      c.lineTo(sol, uc);
      c.absarc(sol + r, uc, r, Math.PI, 0, true);
      c.lineTo(sag, 0.22);
    });
    c.bezierCurveTo(0.7, -0.35, 0.52, -0.6, 0.5, -0.95);
    c.closePath();
    const mat = (renk) => new THREE.MeshStandardMaterial({ color: renk, roughness: 0.55 });
    const yassi = (sekil, kalinlik, yuvarlak, renk) => {
      const geo = new THREE.ExtrudeGeometry(sekil, { depth: kalinlik, bevelThickness: yuvarlak, bevelSize: yuvarlak * 0.35, bevelSegments: 5, curveSegments: 24 });
      const o = new THREE.Mesh(geo, mat(renk));
      o.rotation.x = -Math.PI / 2;
      o.position.y = -kalinlik / 2;
      el.add(o);
      return o;
    };
    yassi(c, 0.12, 0.09, 0x3b6cf0);
    const bilek = new THREE.Shape();
    bilek.moveTo(-0.54, -1.32);
    bilek.lineTo(0.54, -1.32);
    bilek.lineTo(0.52, -0.9);
    bilek.lineTo(-0.52, -0.9);
    bilek.closePath();
    yassi(bilek, 0.16, 0.09, 0x172a52);
    const sensor = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 32), mat(0xffffff));
    sensor.position.set(0, 0.17, 0.2);
    el.add(sensor);
  }

  function adim() {
    el.rotation.x += (hedefX - el.rotation.x) * 0.22;
    el.rotation.z += (hedefZ - el.rotation.z) * 0.22;
    cizici.render(sahne, kamera);
    donuyor = Math.abs(hedefX - el.rotation.x) + Math.abs(hedefZ - el.rotation.z) > 0.004;
    if (donuyor) requestAnimationFrame(adim);
  }

  return {
    // on: + öne eğik (derece), yan: + sağa yatık (derece)
    ayarla(tuval, on, yan) {
      try { if (!cizici) kur(tuval); } catch (_) { return; }
      const x = (-on * Math.PI) / 180, z = (-yan * Math.PI) / 180;
      if (x === hedefX && z === hedefZ && el.userData.cizildi) return;
      hedefX = x;
      hedefZ = z;
      el.userData.cizildi = true;
      if (!donuyor) { donuyor = true; requestAnimationFrame(adim); }
    },
  };
})();
