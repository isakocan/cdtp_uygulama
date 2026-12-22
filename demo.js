/* Demo: gerçek ölçüm zincirini robotsuz gösterir.
 * Yandan görünen bir sahne çizilir ve kamera yerine verilir. Etiketler, LED ve karar
 * gerçek kamerayla aynı kodla okunur. Robot verisi /api/status biçiminde üretilir. */
'use strict';
window.Demo = (() => {
  const PPM = 800; // 1 m = 800 piksel
  const ZEMIN = 590;
  const LED = { x: 1195, y: 556 };
  let zamanlayici = null;
  let gorev = 'denge';
  let t0 = null;
  let tuval = null;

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

  // Etiket görselleri gerçek sözlükten üretilir. Görselin 8 biriminin 6'sı siyah karedir.
  const gorsel = [];
  async function etiketleriHazirla() {
    if (gorsel.length) return;
    const sozluk = new AR.Dictionary('ARUCO_4X4_1000');
    for (const id of [0, 1, 2]) {
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sozluk.generateSVG(id).replace('<svg', '<svg width="240" height="240"'));
      await img.decode();
      gorsel[id] = img;
    }
  }
  function etiket(c, id, x, y, kenar) {
    const s = (kenar * 8) / 6;
    c.fillStyle = '#fff';
    c.fillRect(x - s * 0.55, y - s * 0.55, s * 1.1, s * 1.1);
    c.drawImage(gorsel[id], x - s / 2, y - s / 2, s, s);
  }

  function kutu(c, x, y, w, h, r, renk) {
    c.fillStyle = renk;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }

  function ciz() {
    const c = tuval.getContext('2d');
    const d = durumAl();
    c.fillStyle = '#d9d4cb'; c.fillRect(0, 0, 1280, 720);
    c.fillStyle = '#a98f6f'; c.fillRect(0, ZEMIN, 1280, 130);
    c.fillStyle = '#967d5f';
    for (let x = 0; x < 1280; x += 160) c.fillRect(x, ZEMIN, 3, 130);

    // Şarj istasyonu
    kutu(c, 1135, 400, 120, 190, 10, '#46525a');
    etiket(c, 2, 1195, 500, 40);
    c.fillStyle = d.led ? '#c8ffd9' : '#20352a';
    c.beginPath(); c.arc(LED.x, LED.y, 12, 0, 7); c.fill();

    // Robot (yandan)
    c.save();
    c.translate(d.x, ZEMIN - 26);
    c.rotate((d.egim * Math.PI) / 180);
    c.fillStyle = '#d99a1c';
    [-78, -138, -196].forEach((y) => kutu(c, -45, y, 90, 12, 4, '#e8a422'));
    c.fillRect(-38, -196, 9, 190); c.fillRect(29, -196, 9, 190);
    kutu(c, -34, -262, 68, 62, 6, '#f7f7f5');
    etiket(c, 1, 0, -231, 28);
    etiket(c, 0, 0, -108, 40);
    // Teker
    c.fillStyle = '#1d2226'; c.beginPath(); c.arc(0, 0, 28, 0, 7); c.fill();
    c.strokeStyle = '#e8c33c'; c.lineWidth = 5;
    const aci = d.x / 28;
    for (let i = 0; i < 3; i++) {
      const a = aci + (i * Math.PI) / 3;
      c.beginPath(); c.moveTo(Math.cos(a) * 17, Math.sin(a) * 17); c.lineTo(-Math.cos(a) * 17, -Math.sin(a) * 17); c.stroke();
    }
    c.restore();
  }

  return {
    async baslat(g) {
      this.durdur();
      await etiketleriHazirla();
      gorev = g;
      t0 = null;
      if (!tuval) { tuval = document.createElement('canvas'); tuval.width = 1280; tuval.height = 720; }
      ciz();
      zamanlayici = setInterval(ciz, 33);
      return { stream: tuval.captureStream(30), led: { ...LED } };
    },
    testBasladi() { t0 = Date.now(); },
    telemetri() {
      const d = durumAl();
      return { p: d.egim, pk: Math.abs(d.egim), arm: 1, ir: '11', chg: 0, bat: 76, home: 0, gen: 1, gon: 1, gcmd: d.komut, pwml: d.komut === 'STOP' ? 34 : 148, pwmr: d.komut === 'STOP' ? 32 : 146 };
    },
    durdur() { clearInterval(zamanlayici); zamanlayici = null; },
  };
})();
