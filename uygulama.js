/* ÇDTP İki Tekerlekli Denge Robotu — Değerlendirme Uygulaması
 * - Bağlantı: Web Bluetooth (BLE), Wi-Fi (BalanceBot /api/status), Simülasyon
 * - Görüntü: getUserMedia + js-aruco2 (ARUCO_4X4_1000) + Şarj LED algılayıcı
 * - Opsiyonel: WebXR (ARCore hit-test) ile zeminde 1 m ölçüm doğrulaması
 * - Kayıt: MediaRecorder (HUD gömülü WebM) + SHA-256 zincirli kayıtlar
 */

(() => {
  'use strict';

  const BLE_SERVIS = 'c0d70001-5a1e-4b6f-9c3e-2f6a1b7d0e01';
  const BLE_TELEMETRI = 'c0d70002-5a1e-4b6f-9c3e-2f6a1b7d0e01';
  const KAYIT_ANAHTAR = 'cdtp_degerlendirme_kayitlar_v1';

  const ID_ROBOT = 0;
  const ID_KUTU = 1;
  const ID_ISTASYON = 2;

  const GOREV_BILGI = {
    statik: { ad: 'Statik denge', kisa: '42 s, ±10° dürtme ve toparlanma', sure: 42 },
    yon: { ad: 'Robot yönlendirmesi', kisa: '28 s, 1 m ileri/geri ve duruş', sure: 28 },
    sarj: { ad: 'Şarj etme', kisa: '28 s, zigzag IR kilit, çekilme ve tekrar şarj', sure: 28 },
    butun: { ad: 'Bütünleşik görev', kisa: '64 s, orta → yatak → otonom IR şarj', sure: 64 },
  };

  const el = (id) => document.getElementById(id);

  // --- Uygulama durumu ---
  const durum = {
    kaynak: null,          // 'kamera' | 'sim' | null
    baglantiTipi: null,    // 'ble' | 'wifi' | 'sim' | null
    bagli: false,
    gorev: 'statik',
    beklenenYon: 'ileri',
    etiketMm: 50,
    pikselBasinaMetre: null,
    kalibModu: null,       // 'kalib1' | 'kalib2' | 'led' | null
    kalibNokta1: null,
    ledNokta: null,        // { x, y, bazLuma, acik }
    ledAcik: false,
    ledGecen: false,

    // Telemetri
    egim: 0,
    oncekiEgim: 0,
    pilYuzde: null,
    pilMv: null,
    sarjOluyor: false,
    dustu: false,
    istasyonda: false,
    sonPaketMs: 0,
    sonSira: null,
    paketKaybi: 0,
    olcumHz: 0,
    paketZamanlari: [],

    // Görsel takip
    robot: null,           // { x, y, aci, pxBoyut, guven }
    kutu: null,            // { x, y, aci, pxBoyut }
    istasyon: null,        // { x, y, aci, pxBoyut }
    iz: [],                // [{ x, y }]
    kutuIlkMesafePx: null,
    kutuDustu: false,
    kutuKayipSayaci: 0,
    sonKutuMesafeM: null,
    hareketDurumu: 'Beklemede',
    yonDurumu: '–',
    alinanYolM: 0,
    netYolM: 0,
    baslangicRobot: null,
    oncekiRobot: null,
    oncekiAci: null,

    // Aktif test
    testAktif: false,
    simDonmus: false,
    testBaslangicMs: 0,
    testBitisMs: 0,
    simZaman: 0,
    testSureS: 0,
    maxKopmaS: 0,
    sonKopmaKontrolMs: 0,
    sarjBaslamaS: null,
    toparlanmaGoruldu: false,
    maxEgimDeg: 0,
    olaylar: [],
    testSonuc: null,

    // Kayıt
    mediaRecorder: null,
    kayitParcalari: [],
    sonVideoUrl: null,
    sonRapor: null,

    // BLE / Wi-Fi
    bleDevice: null,
    bleChar: null,
    wifiTimer: null,
    wifiUrl: 'http://192.168.4.1',

    // Kamera / ArUco
    stream: null,
    detector: null,
    isCanvas: null,
    isCtx: null,
    sonArucoMs: 0,
    rafId: null,
    sonFrameMs: 0,

    // 3B simülasyon
    sim3d: null,
    simHiz: 1,
    simDuraklat: false,
    simState: { x: 0, z: 0, yaw: 0, egimDeg: 0, sarjAktif: false, irAktif: false, irSol: false, irSag: false, kutuDustu: false, kutuYerde: null, asama: 'Hazır' },
    simOncekiX: 0,
    simOncekiZ: 0,
    simOncekiYaw: 0,
    simKutuDusmeAn: null,
    simDockAn: null,

    // Sensör ve eldiven canlı telemetri
    egimGecmisi: [],
    sonGrafikMs: 0,
    hizMps: 0,
    enkSolHiz: 0,
    enkSagHiz: 0,
    pwmSol: 0,
    pwmSag: 0,
    sensorKarar: 'Bekleniyor',
    irSolAktif: false,
    irSagAktif: false,
    eldivenKomut: 'dur',     // 'dur' | 'ileri' | 'geri' | 'sola' | 'saga'
    eldivenPitch: 0,
    eldivenRoll: 0,
    eldivenRssi: -58,
    eldivenPaketNo: 0,
    eldivenKayip: 0,
    eldivenManuelTest: false,
    gorulenKomutlar: new Set(),
    sarjSonmeS: null,
    tekrarSarjS: null,
    ilkDockAn: null,
  };

  // --- Yardımcılar ---
  const bicim = (s, basamak = 1) => Number.isFinite(s) ? s.toFixed(basamak).replace('.', ',') : '–';
  const saatStr = (s) => {
    const t = Math.max(0, Math.floor(s));
    const dk = String(Math.floor(t / 60)).padStart(2, '0');
    const sn = String(t % 60).padStart(2, '0');
    return `${dk}:${sn}`;
  };
  const mesafe = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const aciFark = (a, b) => {
    let d = a - b;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  };

  function ipucuGoster(metin) {
    const k = el('vizorIpucu');
    if (!metin) { k.hidden = true; return; }
    k.textContent = metin;
    k.hidden = false;
  }

  function ustDurumGuncelle() {
    const nokta = el('bagNokta');
    const yazi = el('bagYazi');
    const kopuk = durum.bagli && durum.baglantiTipi !== 'sim' && durum.sonPaketMs > 0 && (Date.now() - durum.sonPaketMs > 2000);
    const duraklatBtn = el('btnDuraklat');
    if (duraklatBtn) {
      duraklatBtn.hidden = !(durum.kaynak === 'sim' && durum.testAktif);
      duraklatBtn.textContent = durum.simDuraklat ? 'Devam et' : 'Duraklat';
    }
    const kararEl = el('sensorKarar');
    if (kararEl) {
      kararEl.hidden = !durum.kaynak;
      kararEl.textContent = `Sensör kararı: ${durum.sensorKarar}`;
    }

    if (!durum.bagli) {
      nokta.className = 'nokta';
      yazi.textContent = 'Bağlı değil';
    } else if (kopuk) {
      nokta.className = 'nokta kotu';
      yazi.textContent = 'Sinyal kesildi';
    } else if (durum.baglantiTipi === 'sim') {
      nokta.className = 'nokta sim';
      yazi.textContent = 'Simülasyon';
    } else if (durum.baglantiTipi === 'ble') {
      nokta.className = 'nokta iyi';
      yazi.textContent = 'Bluetooth bağlı';
    } else if (durum.baglantiTipi === 'wifi') {
      nokta.className = 'nokta iyi';
      yazi.textContent = 'Wi-Fi bağlı';
    }

    el('tEgim').textContent = durum.bagli ? `${bicim(durum.egim, 1)}°` : '–';
    el('tPil').textContent = durum.pilYuzde !== null ? `%${Math.round(durum.pilYuzde)}` : '–';
    const sarjAktif = durum.sarjOluyor || durum.ledAcik;
    el('tSarj').textContent = durum.bagli || durum.ledNokta ? (sarjAktif ? 'Şarjda' : 'Bekliyor') : '–';
    el('tSarj').style.color = sarjAktif ? 'var(--iyi)' : '';
    el('tSiklik').textContent = durum.bagli && durum.olcumHz > 0 ? `${bicim(durum.olcumHz, 1)} Hz` : '–';

    el('btnBasla').disabled = !durum.kaynak || durum.testAktif;
    el('btnBitir').disabled = !durum.testAktif;
  }

  function telemetriIsle({ egim, pilYuzde, pilMv, sarjOluyor, dustu, istasyonda, sira }) {
    const simdi = Date.now();
    durum.oncekiEgim = durum.egim;
    durum.egim = egim;
    if (pilYuzde !== undefined) durum.pilYuzde = pilYuzde;
    if (pilMv !== undefined) durum.pilMv = pilMv;
    if (sarjOluyor !== undefined) durum.sarjOluyor = sarjOluyor;
    if (dustu !== undefined) durum.dustu = dustu;
    if (istasyonda !== undefined) durum.istasyonda = istasyonda;

    if (sira !== undefined && durum.sonSira !== null) {
      const fark = (sira - durum.sonSira + 65536) % 65536;
      if (fark > 1 && fark < 500) durum.paketKaybi += (fark - 1);
    }
    if (sira !== undefined) durum.sonSira = sira;

    durum.sonPaketMs = simdi;
    durum.paketZamanlari.push(simdi);
    while (durum.paketZamanlari.length && simdi - durum.paketZamanlari[0] > 5000) {
      durum.paketZamanlari.shift();
    }
    if (durum.paketZamanlari.length >= 2) {
      const dt = (durum.paketZamanlari[durum.paketZamanlari.length - 1] - durum.paketZamanlari[0]) / 1000;
      durum.olcumHz = dt > 0 ? (durum.paketZamanlari.length - 1) / dt : 0;
    }

    if (durum.testAktif) {
      durum.maxEgimDeg = Math.max(durum.maxEgimDeg, Math.abs(egim));
      if (Math.abs(durum.oncekiEgim) >= 7.5 && Math.abs(egim) <= 3.5) {
        durum.toparlanmaGoruldu = true;
      }
      if ((durum.sarjOluyor || durum.ledAcik) && durum.sarjBaslamaS === null) {
        durum.sarjBaslamaS = durum.testSureS;
        durum.olaylar.push({ t: Number(durum.testSureS.toFixed(2)), olay: 'sarj_basladi' });
      }
    }
  }

  // --- ArUco sözlüğü ve etiket üretimi ---
  let arucoDictObj = null;
  function arucoMatrisGetir(id) {
    if (typeof AR === 'undefined' || !AR.DICTIONARIES || !AR.DICTIONARIES.ARUCO_4X4_1000) return null;
    if (!arucoDictObj) arucoDictObj = new AR.Dictionary('ARUCO_4X4_1000');
    const dict = AR.DICTIONARIES.ARUCO_4X4_1000;
    const raw = dict.codeList[id];
    if (raw === undefined) return null;
    let bin = '';
    if (Array.isArray(raw)) {
      bin = arucoDictObj._bytes2bin(raw, dict.nBits);
    } else if (typeof raw === 'number') {
      bin = arucoDictObj._hex2bin(raw, dict.nBits);
    } else {
      bin = arucoDictObj._hex2bin(parseInt(raw, 16), dict.nBits);
    }
    const n = Math.sqrt(dict.nBits); // 4
    const boyut = n + 2; // 6 (siyah çerçeve dahil)
    const mat = [];
    for (let r = 0; r < boyut; r++) {
      const satir = [];
      for (let c = 0; c < boyut; c++) {
        if (r === 0 || c === 0 || r === boyut - 1 || c === boyut - 1) {
          satir.push(0);
        } else {
          satir.push(bin[(r - 1) * n + (c - 1)] === '1' ? 1 : 0);
        }
      }
      mat.push(satir);
    }
    return mat;
  }

  function arucoCiz(ctx, id, x, y, boyut, aci = 0) {
    const mat = arucoMatrisGetir(id);
    if (!mat) return;
    const n = mat.length;
    const dis = boyut * 1.18;
    const hucre = boyut / n;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(aci);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-dis / 2, -dis / 2, dis, dis);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        ctx.fillStyle = mat[r][c] ? '#ffffff' : '#111111';
        ctx.fillRect(-boyut / 2 + c * hucre, -boyut / 2 + r * hucre, hucre + 0.5, hucre + 0.5);
      }
    }
    ctx.restore();
  }

  function etiketModaliniDoldur() {
    const grid = el('etiketGrid');
    grid.innerHTML = '';
    const tanimlar = [
      { id: ID_ROBOT, ad: 'Robot gövdesi', aciklama: 'ID 0 — Arka veya üst yüz' },
      { id: ID_KUTU, ad: 'İlaç kutusu', aciklama: 'ID 1 — Kutu üst yüzü' },
      { id: ID_ISTASYON, ad: 'Şarj istasyonu', aciklama: 'ID 2 — Ön duvar' },
    ];
    tanimlar.forEach((t) => {
      const kart = document.createElement('div');
      kart.className = 'etiket-kart';
      const cv = document.createElement('canvas');
      cv.width = 240;
      cv.height = 240;
      const c = cv.getContext('2d');
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, 240, 240);
      arucoCiz(c, t.id, 120, 120, 190, 0);
      const b = document.createElement('strong');
      b.textContent = t.ad;
      const s = document.createElement('span');
      s.textContent = t.aciklama;
      kart.append(cv, b, s);
      grid.appendChild(kart);
    });
  }

  // --- Bluetooth (BLE) ---
  async function bleBaglan() {
    if (!navigator.bluetooth) {
      el('baglantiNot').textContent = 'Bu tarayıcı Web Bluetooth desteklemiyor. Android Chrome kullan ya da Wi-Fi seç.';
      return;
    }
    wifiKes();
    try {
      el('baglantiNot').textContent = 'CDTP-Robot aranıyor...';
      const dev = await navigator.bluetooth.requestDevice({
        filters: [{ services: [BLE_SERVIS] }],
        optionalServices: [BLE_SERVIS],
      });
      dev.addEventListener('gattserverdisconnected', () => {
        if (durum.baglantiTipi === 'ble') {
          durum.bagli = false;
          el('baglantiNot').textContent = 'Bluetooth bağlantısı koptu.';
          ustDurumGuncelle();
        }
      });
      const srv = await dev.gatt.connect();
      const service = await srv.getPrimaryService(BLE_SERVIS);
      const kar = await service.getCharacteristic(BLE_TELEMETRI);
      await kar.startNotifications();
      kar.addEventListener('characteristicvaluechanged', (ev) => {
        const dv = ev.target.value;
        if (dv.byteLength < 10) return;
        const sira = dv.getUint16(0, true);
        const egim = dv.getInt16(2, true) / 100;
        const pilMv = dv.getUint16(4, true);
        const pilYuzde = dv.getUint8(6);
        const bayrak = dv.getUint8(7);
        telemetriIsle({
          sira,
          egim,
          pilMv,
          pilYuzde,
          sarjOluyor: Boolean(bayrak & 0x01),
          dustu: Boolean(bayrak & 0x02),
          istasyonda: Boolean(bayrak & 0x04),
        });
      });
      durum.bleDevice = dev;
      durum.bleChar = kar;
      durum.baglantiTipi = 'ble';
      durum.bagli = true;
      durum.paketKaybi = 0;
      durum.sonSira = null;
      el('baglantiNot').textContent = `${dev.name || 'CDTP-Robot'} bağlandı (Bluetooth 1 Hz).`;
      ustDurumGuncelle();
    } catch (hata) {
      el('baglantiNot').textContent = `Bluetooth bağlanamadı: ${hata.message || 'iptal edildi'}.`;
    }
  }

  // --- Wi-Fi (BalanceBot /api/status) ---
  function wifiKes() {
    if (durum.wifiTimer) {
      clearInterval(durum.wifiTimer);
      durum.wifiTimer = null;
    }
  }

  async function wifiOku() {
    const base = durum.wifiUrl.replace(/\/+$/, '');
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 900);
      const r = await fetch(`${base}/api/status`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      durum.bagli = true;
      durum.baglantiTipi = 'wifi';
      const irStr = typeof d.ir === 'string' ? d.ir : '11';
      durum.irSolAktif = irStr[0] === '0';
      durum.irSagAktif = irStr[1] === '0';
      durum.hizMps = Number.isFinite(Number(d.v)) ? Number(d.v) * 0.008 : 0;
      if (d.el !== undefined) durum.enkSolHiz = Math.round(Number(d.el) || 0);
      if (d.er_t !== undefined) durum.enkSagHiz = Math.round(Number(d.er_t) || 0);
      if (d.pwml !== undefined) durum.pwmSol = Math.min(255, Math.max(0, Number(d.pwml) || 0));
      if (d.pwmr !== undefined) durum.pwmSag = Math.min(255, Math.max(0, Number(d.pwmr) || 0));
      if (d.pk !== undefined) durum.maxEgimDeg = Math.max(durum.maxEgimDeg, Math.abs(Number(d.pk) || 0));
      if (d.gc !== undefined) {
        const adlar = ['dur', 'ileri', 'geri', 'sola', 'saga'];
        durum.eldivenKomut = d.gact === 0 ? 'dur' : (adlar[Number(d.gc)] || 'dur');
      } else if (d.gcmd !== undefined) {
        const harita = { FORWARD: 'ileri', BACKWARD: 'geri', LEFT: 'sola', RIGHT: 'saga', STOP: 'dur', TIMEOUT: 'dur', NONE: 'dur' };
        durum.eldivenKomut = (d.gon === 0 || d.gen === 0) ? 'dur' : (harita[String(d.gcmd).toUpperCase()] || 'dur');
      }
      if (d.ep !== undefined) durum.eldivenPitch = Number(d.ep) || 0;
      if (d.er !== undefined) durum.eldivenRoll = Number(d.er) || 0;
      if (d.gon !== undefined) durum.eldivenPaketNo = d.gon ? 1 : 0;
      else if (d.gseq !== undefined) durum.eldivenPaketNo = Number(d.gseq) || 0;
      if (d.gdrop !== undefined) durum.eldivenKayip = Number(d.gdrop) || 0;
      if (d.rssi !== undefined) durum.eldivenRssi = Number(d.rssi) || 0;

      const irGoruyor = durum.irSolAktif || durum.irSagAktif;
      const eldivenAktif = (d.gon !== undefined) ? Boolean(d.gon) : Boolean(d.gact);
      if (d.home) {
        if (durum.irSolAktif && durum.irSagAktif) durum.sensorKarar = 'IR ikisi de gördü → düz yanaş';
        else if (durum.irSolAktif) durum.sensorKarar = 'Sol IR gördü → sola dön';
        else if (durum.irSagAktif) durum.sensorKarar = 'Sağ IR gördü → sağa dön';
        else durum.sensorKarar = 'IR arıyor → yerinde dön';
      } else if (eldivenAktif && durum.eldivenKomut !== 'dur') {
        durum.sensorKarar = `Eldiven: ${durum.eldivenKomut.toUpperCase()}`;
      } else {
        durum.sensorKarar = `Eğim ${bicim(Number(d.p) || 0, 1)}°, dengede`;
      }

      const batVal = Number(d.bat);
      telemetriIsle({
        egim: Number(d.p) || 0,
        pilYuzde: Number.isFinite(batVal) && batVal >= 0 ? batVal : null,
        sarjOluyor: Boolean(d.chg),
        dustu: d.arm === 0,
        istasyonda: Boolean(d.home) && irGoruyor,
      });
      el('baglantiNot').textContent = `Wi-Fi bağlı (${base}). Pil/şarj verisi yoksa şarj LED'ini kameradan seç.`;
    } catch (hata) {
      durum.bagli = false;
      el('baglantiNot').textContent = 'Wi-Fi okunamadı. BalanceBot ağına bağlı olduğundan ve CORS izninden emin ol.';
    }
    ustDurumGuncelle();
  }

  function wifiBaglan() {
    if (durum.bleDevice && durum.bleDevice.gatt.connected) durum.bleDevice.gatt.disconnect();
    wifiKes();
    durum.wifiUrl = el('wifiUrl').value.trim() || 'http://192.168.4.1';
    durum.baglantiTipi = 'wifi';
    durum.paketZamanlari = [];
    el('baglantiNot').textContent = 'Wi-Fi robot aranıyor...';
    wifiOku();
    durum.wifiTimer = setInterval(wifiOku, 500);
  }

  // --- Kamera & ArUco ---
  function kameraAc() {
    durum.kaynak = null;
    simDurdur();
    if (durum.sim3d) durum.sim3d.goster(false);
    el('vizorKameralar').hidden = true;
    el('vizorAsama').hidden = true;
    el('sahne').hidden = false;
    return kameraStreamBaslat();
  }

  async function kameraStreamBaslat() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      const video = el('videoKaynak');
      video.srcObject = stream;
      await video.play();
      durum.stream = stream;
      durum.kaynak = 'kamera';
      el('sahneBos').hidden = true;
      el('vizorUst').hidden = false;
      el('simAyar').hidden = true;
      el('btnKamera').classList.add('secili');
      el('btnSim').classList.remove('secili');
      if (!durum.isCanvas) {
        durum.isCanvas = document.createElement('canvas');
        durum.isCtx = durum.isCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (!durum.detector && typeof AR !== 'undefined') {
        durum.detector = new AR.Detector({ dictionaryName: 'ARUCO_4X4_1000', maxHammingDistance: 3 });
      }
      el('baglantiNot').textContent = 'Kamera açık. Etiketleri görüş alanına al ya da 1 m çizgisini kalibre et.';
      donguyuBaslat();
    } catch (hata) {
      el('baglantiNot').textContent = `Kamera açılamadı: ${hata.message || 'izin verilmedi'}. HTTPS gerekiyor olabilir.`;
    }
    ustDurumGuncelle();
  }

  function simDurdur() {
    if (durum.stream) {
      durum.stream.getTracks().forEach((t) => t.stop());
      durum.stream = null;
    }
  }

  function simulasyonBaslat() {
    simDurdur();
    if (durum.bleDevice && durum.bleDevice.gatt.connected) durum.bleDevice.gatt.disconnect();
    wifiKes();
    if (!durum.sim3d && window.CDTP3DSim) {
      durum.sim3d = window.CDTP3DSim.olustur(el('vizorKutu'));
    }
    if (durum.sim3d) {
      durum.sim3d.goster(true);
      durum.sim3d.izSifirla();
      durum.sim3d.kameraModuAyarla('capraz');
    }
    el('sahne').hidden = true;
    el('vizorKameralar').hidden = false;
    el('vizorAsama').hidden = false;
    el('vizorAsama').textContent = 'Hazır — görevi seçip "Testi başlat"a bas';

    durum.kaynak = 'sim';
    durum.baglantiTipi = 'sim';
    durum.bagli = true;
    durum.simZaman = 0;
    durum.simDonmus = false;
    durum.simKutuDusmeAn = null;
    durum.simDockAn = null;
    durum.paketKaybi = 0;
    durum.sonSira = null;
    durum.paketZamanlari = [];
    durum.pikselBasinaMetre = 1;
    durum.ledNokta = { x: 0, y: 0, bazLuma: 0 };
    durum.kutu = { x: 0, y: 0, aci: 0, pxBoyut: 46 };
    durum.robot = { x: 0, y: 0, aci: 0, pxBoyut: 56 };
    durum.ledAcik = false;
    durum.sarjOluyor = false;
    el('ayarDurum').textContent = '3B ölçek (1:1 metre)';
    el('sahneBos').hidden = true;
    el('vizorUst').hidden = false;
    el('simAyar').hidden = false;
    el('btnSim').classList.add('secili');
    el('btnKamera').classList.remove('secili');
    el('baglantiNot').textContent = '3B simülasyon hazır. Varsayılan hız gerçek zamanlı (1×).';
    izTemizle();
    donguyuBaslat();
    ustDurumGuncelle();
  }

  function arucoAlgila(video, cvW, cvH) {
    if (!durum.detector || !durum.isCanvas) return;
    // Video ile birebir ayni ortadan kirpma (etiket cercevesi tam ustune otursun!)
    const vw = video.videoWidth || cvW;
    const vh = video.videoHeight || cvH;
    const oran = Math.max(cvW / vw, cvH / vh);
    const sw = cvW / oran;
    const sh = cvH / oran;
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;

    const w = 512;
    const h = Math.round(cvH * (w / cvW));
    const scale = w / cvW;
    if (durum.isCanvas.width !== w || durum.isCanvas.height !== h) {
      durum.isCanvas.width = w;
      durum.isCanvas.height = h;
    }
    durum.isCtx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
    const img = durum.isCtx.getImageData(0, 0, w, h);
    const bulunan = durum.detector.detect(img);
    const ters = 1 / scale;
    const gorulenIds = bulunan.map((m) => m.id);
    if (!durum.kalibModu) {
      el('ayarDurum').textContent = gorulenIds.length
        ? `Görülen etiket: ${gorulenIds.join(', ')}`
        : 'Etiket aranıyor…';
    }

    let robot = null;
    let kutu = null;
    let istasyon = null;

    bulunan.forEach((m) => {
      const k = m.corners;
      const cx = (k[0].x + k[1].x + k[2].x + k[3].x) / 4 * ters;
      const cy = (k[0].y + k[1].y + k[2].y + k[3].y) / 4 * ters;
      const aci = Math.atan2(k[1].y - k[0].y, k[1].x - k[0].x);
      const kenar1 = Math.hypot(k[1].x - k[0].x, k[1].y - k[0].y) * ters;
      const kenar2 = Math.hypot(k[2].x - k[1].x, k[2].y - k[1].y) * ters;
      const pxBoyut = (kenar1 + kenar2) / 2;
      // Yaklasik x, y, z (metre) — telefon kamerasi ~64 derece yatay gorus acisi
      const gercekM = (m.id === ID_KUTU ? 35 : durum.etiketMm) / 1000;
      const odakPx = cvW * 0.80;
      const zM = pxBoyut > 4 ? (odakPx * gercekM) / pxBoyut : 0;
      const xM = zM > 0 ? ((cx - cvW / 2) * zM) / odakPx : 0;
      const yM = zM > 0 ? ((cvH / 2 - cy) * zM) / odakPx : 0;
      const bilgi = {
        id: m.id,
        x: cx,
        y: cy,
        aci,
        pxBoyut,
        xM,
        yM,
        zM,
        koseler: k.map((p) => ({ x: p.x * ters, y: p.y * ters })),
      };
      if (m.id === ID_ROBOT) robot = bilgi;
      else if (m.id === ID_KUTU) kutu = bilgi;
      else if (m.id === ID_ISTASYON) istasyon = bilgi;
    });

    if (robot) {
      durum.robot = { ...robot, sonMs: Date.now() };
      if (!durum.pikselBasinaMetre && robot.pxBoyut > 12) {
        durum.pikselBasinaMetre = (durum.etiketMm / 1000) / robot.pxBoyut;
        el('ayarDurum').textContent = `Otomatik (${durum.etiketMm} mm etiket)`;
      }
    } else if (durum.robot && durum.robot.sonMs && Date.now() - durum.robot.sonMs > 450) {
      durum.robot = null;
    }
    if (kutu) {
      durum.kutu = { ...kutu, sonMs: Date.now() };
      durum.kutuKayipSayaci = 0;
    } else {
      if (durum.kutu && durum.kutu.sonMs && Date.now() - durum.kutu.sonMs > 450) {
        durum.kutu = null;
      }
      if (durum.testAktif && (durum.gorev === 'butun')) {
        durum.kutuKayipSayaci++;
        if (durum.kutuKayipSayaci > 15) durum.kutuDustu = true;
      }
    }
    if (istasyon) durum.istasyon = { ...istasyon, sonMs: Date.now() };
    else if (durum.istasyon && durum.istasyon.sonMs && Date.now() - durum.istasyon.sonMs > 450) {
      durum.istasyon = null;
    }

    if (durum.ledNokta) {
      const lx = Math.max(8, Math.min(w - 9, Math.round(durum.ledNokta.x * scale)));
      const ly = Math.max(8, Math.min(h - 9, Math.round(durum.ledNokta.y * scale)));
      const alan = durum.isCtx.getImageData(lx - 6, ly - 6, 12, 12).data;
      let toplam = 0;
      for (let i = 0; i < alan.length; i += 4) {
        toplam += 0.299 * alan[i] + 0.587 * alan[i + 1] + 0.114 * alan[i + 2];
      }
      const ort = toplam / (alan.length / 4);
      if (durum.ledNokta.bazLuma === null) {
        durum.ledNokta.bazLuma = ort;
      }
      durum.ledAcik = (ort - durum.ledNokta.bazLuma) > 36;
      if (durum.ledAcik && durum.testAktif && durum.sarjBaslamaS === null) {
        durum.sarjBaslamaS = durum.testSureS;
        durum.olaylar.push({ t: Number(durum.testSureS.toFixed(2)), olay: 'sarj_led_yandi' });
      }
    }
  }

  // --- 3B Simülasyon fiziği ve gerçekçi görev zaman çizelgeleri ---
  function smoothstep(u) {
    const c = Math.max(0, Math.min(1, u));
    return c * c * (3 - 2 * c);
  }

  function simGuncelle(dt) {
    const hiz = durum.simHiz || 1;
    const sdt = dt * hiz;
    const g = durum.gorev;
    const dusur = el('chkKutuDusur').checked;
    const dockX = (durum.sim3d ? durum.sim3d.ISTASYON_X - durum.sim3d.DOCK_MESAFE : 1.09);
    const dockZ = (durum.sim3d ? durum.sim3d.ISTASYON_Z : 0.16);

    if (durum.testAktif && !durum.simDuraklat) {
      durum.simZaman += sdt;
      durum.testSureS = durum.simZaman;
    } else if (!durum.testAktif && !durum.simDonmus) {
      durum.simZaman += dt;
    }

    // Duraklatılmışsa fizik ilerlemez ama 3B sahne döndürülebilir!
    if (durum.testAktif && durum.simDuraklat) {
      if (durum.sim3d) {
        durum.sim3d.guncelle({
          ...durum.simState, gorev: g, beklenenYon: durum.beklenenYon, izAktif: false,
        });
      }
      return;
    }

    const t = durum.simZaman;
    let x = 0;
    let z = 0;
    let yaw = 0;
    let egimDeg = Math.sin(t * 2.5) * 1.1;
    let sarj = false;
    let irAktif = false;
    let asama = 'Hazır — görevi seçip "Testi başlat"a bas';
    let hareket = 'Dengede';
    let yon = '–';
    let kutuDustu = durum.kutuDustu;
    let kutuYerde = durum.simState.kutuYerde;

    let elP = 0;
    let elR = 0;
    let eKom = 'dur';
    let irL = false;
    let irR = false;

    if (!durum.testAktif) {
      if (durum.simDonmus) {
        if (durum.sim3d) {
          durum.sim3d.guncelle({
            ...durum.simState, gorev: g, beklenenYon: durum.beklenenYon, izAktif: false,
          });
        }
        return;
      }
      if (g === 'sarj') { x = dockX - 0.28; z = dockZ + 0.17; yaw = -0.48; irAktif = true; }
      else if (g === 'yon' && durum.beklenenYon === 'geri') x = 1.0;
      else if (g === 'statik') x = 0.52;
      else { x = 0.0; z = 0.0; }
      egimDeg = Math.sin(t * 2.4) * 1.1;
      elP = Math.sin(t * 1.2) * 2.0;
      elR = Math.cos(t * 0.9) * 1.6;
      hareket = 'Dengede';
    } else if (g === 'statik') {
      // 42 s: 16 s statik -> +9,5° öne dürtme & toparlanma -> denge -> -9,5° geriye dürtme -> denge
      x = 0.52 + Math.sin(t * 1.3) * 0.011;
      if (t < 16.0) {
        egimDeg = Math.sin(t * 2.6) * 1.2 + Math.sin(t * 5.8) * 0.3;
        asama = `1/3 Statik denge (${Math.floor(t)}/16 s)`;
        hareket = 'Dengede';
      } else if (t < 22.0) {
        const dt1 = t - 16.0;
        const darbe = 9.8 * Math.exp(-dt1 * 0.72) * Math.cos(dt1 * 3.1);
        egimDeg = darbe;
        x = 0.52 + 0.075 * Math.exp(-dt1 * 0.65) * Math.sin(dt1 * 2.0);
        asama = '2/3 +10° bozucu eğimden toparlanma';
        hareket = Math.abs(darbe) > 2.2 ? 'Toparlanıyor' : 'Dengede';
        if (Math.abs(darbe) < 2.2) durum.toparlanmaGoruldu = true;
      } else if (t < 28.0) {
        egimDeg = Math.sin(t * 2.5) * 1.1;
        asama = '2/3 Ara denge kontrolü';
        hareket = 'Dengede';
      } else if (t < 34.0) {
        const dt2 = t - 28.0;
        const darbe = -9.6 * Math.exp(-dt2 * 0.72) * Math.cos(dt2 * 3.0);
        egimDeg = darbe;
        x = 0.52 - 0.072 * Math.exp(-dt2 * 0.65) * Math.sin(dt2 * 2.0);
        asama = '3/3 −10° bozucu eğimden toparlanma';
        hareket = Math.abs(darbe) > 2.2 ? 'Toparlanıyor' : 'Dengede';
      } else {
        egimDeg = Math.sin(t * 2.4) * 1.0;
        asama = `3/3 Son statik denge (${Math.floor(t)}/42 s)`;
        hareket = 'Dengede';
      }
      if (t >= 42.0) {
        durum.testSureS = 42.0;
        testiBitir();
        return;
      }
    } else if (g === 'yon') {
      // 28 s: 3 s denge -> 8 s 1,0 m ileri -> 4 s dur -> 8 s 1,0 m geri -> 5 s dur
      const geriIlk = durum.beklenenYon === 'geri';
      const basX = geriIlk ? 1.0 : 0.0;
      const carpan = geriIlk ? -1 : 1;
      if (t < 3.0) {
        x = basX;
        egimDeg = Math.sin(t * 2.6) * 1.0;
        asama = '1/5 Başlangıç dengesi (0–3 s)';
        hareket = 'Dengede';
      } else if (t < 11.0) {
        const u = (t - 3.0) / 8.0;
        x = basX + carpan * 1.0 * smoothstep(u);
        egimDeg = carpan * (4.6 * Math.sin(u * Math.PI * 2) * (1 - 0.25 * u) + 1.5 * Math.sin(u * Math.PI));
        elP = carpan * (28 + Math.sin(t * 2.2) * 2.5);
        eKom = geriIlk ? 'geri' : 'ileri';
        asama = `2/5 1,0 m ${geriIlk ? 'geri' : 'ileri'} sürüş (3–11 s)`;
        hareket = 'Hareket ediyor';
        yon = geriIlk ? 'Geri' : 'İleri';
      } else if (t < 15.0) {
        x = basX + carpan * 1.0;
        const f = t - 11.0;
        egimDeg = -carpan * 3.8 * Math.exp(-f * 1.8) * Math.cos(f * 3.4) + Math.sin(t * 2.5) * 0.7;
        asama = '3/5 Hedefte duruş ve denge (11–15 s)';
        hareket = 'Dengede';
        yon = '–';
      } else if (t < 23.0) {
        const u = (t - 15.0) / 8.0;
        x = basX + carpan * (1.0 - 1.0 * smoothstep(u));
        egimDeg = -carpan * (4.2 * Math.sin(u * Math.PI * 2) * (1 - 0.25 * u) + 1.2 * Math.sin(u * Math.PI));
        elP = -carpan * (27 + Math.sin(t * 2.0) * 2.5);
        eKom = geriIlk ? 'ileri' : 'geri';
        asama = `4/5 Başlangıca ${geriIlk ? 'ileri' : 'geri'} dönüş (15–23 s)`;
        hareket = 'Hareket ediyor';
        yon = geriIlk ? 'İleri' : 'Geri';
      } else {
        x = basX;
        const f = t - 23.0;
        egimDeg = carpan * 3.4 * Math.exp(-f * 1.9) * Math.cos(f * 3.5) + Math.sin(t * 2.3) * 0.7;
        asama = '5/5 Son duruş ve doğrulama (23–28 s)';
        hareket = 'Dengede';
      }
      if (t >= 28.0) {
        durum.testSureS = 28.0;
        testiBitir();
        return;
      }
    } else if (g === 'sarj') {
      // 28 s (Ö3 tamamı): çapraz/yanlış açıdan başla -> IR tarama -> zigzag düzeltme -> kilit -> şarj -> çekilme -> tekrar şarj
      const basX = dockX - 0.28;
      const basZ = dockZ + 0.17;
      if (t < 3.5) {
        const u = t / 3.5;
        x = basX; z = basZ;
        yaw = -0.48 + 0.92 * smoothstep(u);
        irAktif = true; irL = false; irR = false;
        asama = '1/6 IR tarama — istasyon aranıyor (Sol 0, Sağ 0)';
        hareket = 'Dönüyor'; yon = 'Sol';
      } else if (t < 6.2) {
        const u = (t - 3.5) / 2.7;
        x = basX + 0.04 * smoothstep(u);
        z = basZ - 0.05 * smoothstep(u);
        yaw = 0.44 - 0.18 * smoothstep(u);
        irAktif = true; irL = false; irR = true;
        asama = '2/6 Yalnız SAĞ IR gördü → sağa düzeltiliyor';
        hareket = 'Dönüyor'; yon = 'Sağ';
      } else if (t < 8.8) {
        const u = (t - 6.2) / 2.6;
        x = basX + 0.04 + 0.05 * smoothstep(u);
        z = basZ - 0.05 - 0.09 * smoothstep(u);
        yaw = 0.26 - 0.46 * smoothstep(u);
        irAktif = true; irL = true; irR = false;
        asama = '2/6 Yalnız SOL IR gördü → sola düzeltiliyor';
        hareket = 'Dönüyor'; yon = 'Sol';
      } else if (t < 13.5) {
        const u = (t - 8.8) / 4.7;
        const s = smoothstep(u);
        x = (basX + 0.09) + (dockX - (basX + 0.09)) * s;
        z = (dockZ + 0.03 * (1 - s)) + Math.sin(u * Math.PI * 2) * 0.012 * (1 - u);
        yaw = -0.20 * (1 - s);
        egimDeg = 2.4 * Math.sin(u * Math.PI);
        irAktif = true; irL = true; irR = true;
        asama = '3/6 IR KİLİTLENDİ (Sol 1, Sağ 1) → yanaşılıyor';
        hareket = 'Hareket ediyor'; yon = 'İleri';
      } else if (t < 16.1) {
        x = dockX; z = dockZ; yaw = 0;
        egimDeg = Math.sin(t * 2.1) * 0.5;
        irAktif = true; irL = true; irR = true;
        if (durum.simDockAn === null) durum.simDockAn = t;
        asama = '4/6 Pogo teması, şarj bekleniyor (2,6 s ≤ 5 s)';
        hareket = 'Dengede';
      } else if (t < 19.5) {
        x = dockX; z = dockZ; yaw = 0;
        egimDeg = Math.sin(t * 1.8) * 0.35;
        sarj = true; irL = true; irR = true;
        asama = '4/6 İlk şarj aktif (LED yeşil)';
        hareket = 'Dengede';
      } else if (t < 22.0) {
        const u = (t - 19.5) / 2.5;
        x = dockX - 0.16 * smoothstep(u);
        z = dockZ + 0.02 * Math.sin(u * Math.PI);
        yaw = -0.09 * Math.sin(u * Math.PI);
        egimDeg = -2.4 * Math.sin(u * Math.PI);
        sarj = u < 0.36;
        if (!sarj && durum.sarjSonmeS === null) durum.sarjSonmeS = t - 19.5;
        irAktif = true; irL = u < 0.65; irR = true;
        asama = '5/6 Geri çekilme testi (LED ≤ 2 s söner)';
        hareket = 'Hareket ediyor'; yon = 'Geri';
      } else if (t < 25.2) {
        const u = (t - 22.0) / 3.2;
        x = (dockX - 0.16) + 0.16 * smoothstep(u);
        z = dockZ; yaw = 0;
        egimDeg = 2.0 * Math.sin(u * Math.PI);
        irAktif = true; irL = true; irR = true;
        asama = '6/6 Yeniden IR kilidiyle istasyona oturma';
        hareket = 'Hareket ediyor'; yon = 'İleri';
      } else if (t < 27.2) {
        x = dockX; z = dockZ; yaw = 0;
        egimDeg = Math.sin(t * 2.0) * 0.4;
        irAktif = true; irL = true; irR = true;
        asama = '6/6 Tekrar temas, şarj bekleniyor';
        hareket = 'Dengede';
      } else {
        x = dockX; z = dockZ; yaw = 0;
        egimDeg = Math.sin(t * 1.8) * 0.3;
        sarj = true; irL = true; irR = true;
        if (durum.tekrarSarjS === null) durum.tekrarSarjS = t - 25.2;
        asama = '6/6 Tekrar şarj aktif (tüm Ö3 doğrulandı)';
        hareket = 'Dengede';
      }
      if (t >= 28.0) {
        durum.testSureS = 28.0;
        testiBitir();
        return;
      }
    } else if (g === 'butun') {
      // 64 s gerçekçi ev içi senaryo:
      // 1) Oda ortasından (0,0) başlar
      // 2) Eldivenle sol-arka çaprazdaki hasta yatağına (-0.34, -0.34) gider, teslimat yapar
      // 3) Eldivenle karşı köşedeki şarj bölgesinin dışına (0.84, 0.25) gider
      // 4) Eldiven BIRAKILIR (DUR) -> Robot kendi başına IR tarayıp kilitlenerek şarja oturur!
      const yx = -0.34, yz = -0.34;
      const sx = 0.84, sz = 0.25;
      const yatakYaw = Math.atan2(-(yz - 0), yx - 0); // Three.js yaw: +yaw CCW -> x' = cos*dx - sin*dz
      const sarjYaw = Math.atan2(-(sz - yz), sx - yx);

      if (t < 5.0) {
        x = 0; z = 0; yaw = 0;
        egimDeg = Math.sin(t * 2.4) * 1.2;
        asama = '1/10 Oda ortasında kutuyla başlangıç dengesi (0–5 s)';
        hareket = 'Dengede';
      } else if (t < 11.0) {
        const u = (t - 5.0) / 6.0;
        x = 0; z = 0;
        yaw = yatakYaw * smoothstep(u);
        egimDeg = Math.sin(u * Math.PI * 2) * 1.3;
        elR = -29 - Math.sin(t * 2.0) * 2;
        eKom = 'sola';
        asama = '2/10 Eldiven SOLA — hasta yatağına dönülüyor';
        hareket = 'Dönüyor'; yon = 'Sol';
      } else if (t < 17.5) {
        const u = (t - 11.0) / 6.5;
        const s = smoothstep(u);
        x = yx * s; z = yz * s; yaw = yatakYaw;
        egimDeg = 4.0 * Math.sin(u * Math.PI * 2) * 0.65 + 1.3 * Math.sin(u * Math.PI);
        elP = 28 + Math.sin(t * 2.1) * 2.5;
        eKom = 'ileri';
        asama = '3/10 Eldiven İLERİ — yatağa ilaç taşınıyor';
        hareket = 'Hareket ediyor'; yon = 'İleri';
        if (dusur && u >= 0.55 && !kutuDustu) {
          kutuDustu = true;
          durum.kutuDustu = true;
          durum.simKutuDusmeAn = t;
          kutuYerde = { x: x - 0.02, y: 0.16, z: z + 0.05, rx: 0, ry: 0.3, rz: 0.4 };
        }
      } else if (t < 21.0) {
        x = yx; z = yz; yaw = yatakYaw;
        const f = t - 17.5;
        egimDeg = -3.4 * Math.exp(-f * 1.9) * Math.cos(f * 3.5) + Math.sin(t * 2.3) * 0.7;
        asama = '4/10 Yatak yanında teslimat duruşu (Eldiven DUR)';
        hareket = 'Dengede';
      } else if (t < 24.0) {
        // Küçük geri manevra (5/5 eldiven komutu eksiksiz!)
        const u = (t - 21.0) / 3.0;
        const d = -0.10 * smoothstep(u);
        x = yx + Math.cos(yatakYaw) * d;
        z = yz - Math.sin(yatakYaw) * d;
        yaw = yatakYaw;
        egimDeg = -2.8 * Math.sin(u * Math.PI);
        elP = -27 - Math.sin(t * 2.0) * 2;
        eKom = 'geri';
        asama = '5/10 Eldiven GERİ — yataktan geri çıkış';
        hareket = 'Hareket ediyor'; yon = 'Geri';
      } else if (t < 30.0) {
        const u = (t - 24.0) / 6.0;
        x = yx + Math.cos(yatakYaw) * (-0.10);
        z = yz - Math.sin(yatakYaw) * (-0.10);
        // En kısa yoldan saat yönünde (sağa) dön
        let diff = sarjYaw - yatakYaw;
        while (diff > 0) diff -= 2 * Math.PI;
        yaw = yatakYaw + diff * smoothstep(u);
        egimDeg = Math.sin(u * Math.PI * 2) * 1.2;
        elR = 29 + Math.sin(t * 2.0) * 2;
        eKom = 'saga';
        asama = '6/10 Eldiven SAĞA — şarj istasyonu köşesine dönüş';
        hareket = 'Dönüyor'; yon = 'Sağ';
      } else if (t < 41.0) {
        const u = (t - 30.0) / 11.0;
        const s = smoothstep(u);
        const bx = yx + Math.cos(yatakYaw) * (-0.10);
        const bz = yz - Math.sin(yatakYaw) * (-0.10);
        x = bx + (sx - bx) * s;
        z = bz + (sz - bz) * s;
        yaw = sarjYaw;
        egimDeg = 3.9 * Math.sin(u * Math.PI * 2) * 0.6 + 1.2 * Math.sin(u * Math.PI);
        elP = 28 + Math.sin(t * 2.0) * 2;
        eKom = 'ileri';
        asama = '7/10 Eldiven İLERİ — 30 cm şarj bölgesine gidiş';
        hareket = 'Hareket ediyor'; yon = 'İleri';
      } else if (t < 44.5) {
        x = sx; z = sz; yaw = sarjYaw;
        const f = t - 41.0;
        egimDeg = -3.0 * Math.exp(-f * 1.8) * Math.cos(f * 3.4) + Math.sin(t * 2.4) * 0.7;
        asama = '8/10 ELDİVEN BIRAKILDI — otonom IR devralıyor';
        hareket = 'Dengede';
        irAktif = true; irL = false; irR = false;
      } else if (t < 48.0) {
        // ELDİVEN YOK! Tamamen otonom IR tarama (Sol=0, Sağ=0 -> SAĞ -> SOL)
        const u = (t - 44.5) / 3.5;
        x = sx; z = sz;
        yaw = sarjYaw + (0.48 - sarjYaw) * smoothstep(u);
        irAktif = true;
        irL = false; irR = u > 0.55;
        asama = irR ? '9/10 OTONOM IR: SAĞ göz gördü → düzeltiliyor' : '9/10 OTONOM IR: istasyon aranıyor (eldiven YOK)';
        hareket = 'Dönüyor'; yon = irR ? 'Sağ' : 'Sol';
      } else if (t < 50.8) {
        const u = (t - 48.0) / 2.8;
        x = sx + 0.05 * smoothstep(u);
        z = sz - 0.06 * smoothstep(u);
        yaw = 0.48 - 0.68 * smoothstep(u); // -0.20 rad'a geçer
        irAktif = true; irL = u > 0.35; irR = u < 0.3;
        asama = '9/10 OTONOM IR: SOL göz gördü → sola düzeltme';
        hareket = 'Dönüyor'; yon = 'Sol';
      } else if (t < 56.5) {
        const u = (t - 50.8) / 5.7;
        const s = smoothstep(u);
        x = (sx + 0.05) + (dockX - (sx + 0.05)) * s;
        z = (sz - 0.06) + (dockZ - (sz - 0.06)) * s;
        yaw = -0.20 * (1 - s);
        egimDeg = 2.4 * Math.sin(u * Math.PI);
        irAktif = true; irL = true; irR = true;
        asama = '10/10 OTONOM IR KİLİTLENDİ (1,1) → eldivensiz yanaşma';
        hareket = 'Hareket ediyor'; yon = 'İleri';
      } else if (t < 59.1) {
        x = dockX; z = dockZ; yaw = 0;
        egimDeg = Math.sin(t * 2.0) * 0.45;
        irAktif = true; irL = true; irR = true;
        if (durum.simDockAn === null) durum.simDockAn = t;
        asama = '10/10 Pogo teması, şarj bekleniyor (2,6 s ≤ 5 s)';
        hareket = 'Dengede';
      } else {
        x = dockX; z = dockZ; yaw = 0;
        egimDeg = Math.sin(t * 1.8) * 0.3;
        sarj = true; irL = true; irR = true;
        asama = '10/10 Otomatik şarjda (LED yeşil, görev tamam)';
        hareket = 'Dengede';
      }
      if (t >= 64.0) {
        durum.testSureS = 64.0;
        testiBitir();
        return;
      }
    }

    if (kutuDustu && kutuYerde) {
      const dtDus = Math.max(0, t - (durum.simKutuDusmeAn || t));
      const yHedef = 0.018;
      if (kutuYerde.y > yHedef) {
        kutuYerde.y = Math.max(yHedef, 0.16 - 0.5 * 4.2 * dtDus * dtDus);
        kutuYerde.z += sdt * 0.14;
        kutuYerde.rx = Math.min(Math.PI / 2, dtDus * 4.5);
      }
    }

    if (durum.testAktif) {
      const adim = Math.hypot(x - durum.simOncekiX, z - durum.simOncekiZ);
      if (adim < 0.25) durum.alinanYolM += adim;
      if (durum.baslangicRobot) {
        durum.netYolM = Math.hypot(x - durum.baslangicRobot.x, z - durum.baslangicRobot.y);
      } else {
        durum.baslangicRobot = { x, y: z, aci: yaw };
        durum.netYolM = 0;
      }
      durum.robot = { x, y: z, aci: yaw };
      durum.hareketDurumu = hareket;
      durum.yonDurumu = yon;
      durum.maxEgimDeg = Math.max(durum.maxEgimDeg, Math.abs(egimDeg));
      if (sarj && durum.sarjBaslamaS === null) {
        durum.sarjBaslamaS = g === 'sarj' ? Math.max(0.1, t - (durum.simDockAn || 4.5)) : t;
      }
    } else {
      durum.hareketDurumu = hareket;
      durum.yonDurumu = yon;
    }

    const anlikAdim = Math.hypot(x - durum.simOncekiX, z - durum.simOncekiZ);
    let dyaw = yaw - durum.simOncekiYaw;
    while (dyaw > Math.PI) dyaw -= 2 * Math.PI;
    while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
    const anlikDt = Math.max(0.001, durum.testAktif ? sdt : dt);
    const linV = anlikAdim < 0.25 ? (Math.cos(yaw) * (x - durum.simOncekiX) - Math.sin(yaw) * (z - durum.simOncekiZ)) / anlikDt : 0;
    const angV = Math.abs(dyaw) < 0.5 ? dyaw / anlikDt : 0;
    durum.hizMps = Math.min(0.45, Math.abs(linV));
    // 20 yarıklı disk, 20,4 cm çevre -> 1 m/s ≈ 98 yarık/s
    durum.enkSolHiz = Math.round((linV - angV * 0.08) * 98);
    durum.enkSagHiz = Math.round((linV + angV * 0.08) * 98);
    // Gerçek PID mantığına benzer PWM kestirimi (Kp*pitch + ölü bölge)
    const uBal = egimDeg * 14 + linV * 180;
    const uTurn = angV * 68;
    durum.pwmSol = Math.min(255, Math.round(Math.abs(uBal - uTurn) + (Math.abs(uBal - uTurn) > 6 ? 78 : 0)));
    durum.pwmSag = Math.min(255, Math.round(Math.abs(uBal + uTurn) + (Math.abs(uBal + uTurn) > 6 ? 78 : 0)));

    // Açık sensör → karar açıklaması
    if (irAktif) {
      if (irL && irR) durum.sensorKarar = 'IR: Sol=1 Sağ=1 (KİLİTLENDİ) → düz yanaş';
      else if (irL) durum.sensorKarar = 'IR: yalnız SOL görüyor → sola dön';
      else if (irR) durum.sensorKarar = 'IR: yalnız SAĞ görüyor → sağa dön';
      else durum.sensorKarar = 'IR: Sol=0 Sağ=0 → yerinde tara';
    } else if (eKom !== 'dur') {
      durum.sensorKarar = `Eldiven: pitch ${Math.round(elP)}° roll ${Math.round(elR)}° (>15° eşik) → ${eKom.toUpperCase()}`;
    } else if (Math.abs(egimDeg) > 3.2) {
      durum.sensorKarar = `IMU: gövde ${bicim(egimDeg, 1)}° eğildi → PID denge torku veriyor (PWM ${Math.max(durum.pwmSol, durum.pwmSag)})`;
    } else if (sarj) {
      durum.sensorKarar = 'Şarj kontağı aktif → voltaj artıyor, tepe LED yeşil';
    } else {
      durum.sensorKarar = 'IMU: ±2° içinde → mikro dengeleme sürüyor';
    }

    durum.simOncekiX = x;
    durum.simOncekiZ = z;
    durum.simOncekiYaw = yaw;
    durum.ledAcik = sarj;
    durum.sarjOluyor = sarj;
    durum.egim = egimDeg;

    // Aşamaya göre gerçekçi IR sensör ve eldiven hareket verisi
    if (!durum.eldivenManuelTest) {
      durum.eldivenPitch = elP;
      durum.eldivenRoll = elR;
      durum.eldivenKomut = eKom;
      durum.irSolAktif = irL;
      durum.irSagAktif = irR;
      if (durum.testAktif) durum.gorulenKomutlar.add(eKom);
      if (Date.now() % 200 < 35) {
        durum.eldivenPaketNo++;
        durum.eldivenRssi = -56 - Math.round(Math.abs(Math.sin(t * 0.7)) * 7);
      }
    }

    durum.simState = {
      x, z, yaw, egimDeg, sarjAktif: sarj, irAktif, irSol: irL, irSag: irR, kutuDustu, kutuYerde, asama,
    };

    el('vizorAsama').textContent = asama;

    if (durum.sim3d) {
      durum.sim3d.guncelle({
        ...durum.simState,
        gorev: g,
        beklenenYon: durum.beklenenYon,
        izAktif: durum.testAktif,
      });
    }

    if (Date.now() - durum.sonPaketMs >= 950) {
      telemetriIsle({
        sira: Math.floor(t),
        egim: egimDeg,
        pilMv: 7620 + (sarj ? 85 : 0),
        pilYuzde: sarj ? 78 : 74,
        sarjOluyor: sarj,
        dustu: false,
        istasyonda: sarj,
      });
    }
  }

  // --- Hareket & metrik güncelleme ---
  function metrikleriGuncelle(dt) {
    if (!durum.robot) return;

    if (durum.testAktif && !durum.baslangicRobot) {
      durum.baslangicRobot = { ...durum.robot };
      durum.oncekiRobot = { ...durum.robot };
      durum.oncekiAci = durum.robot.aci;
      if (durum.kutu) {
        durum.kutuIlkMesafePx = mesafe(durum.robot, durum.kutu);
      }
    }

    if (durum.testAktif && durum.oncekiRobot && durum.pikselBasinaMetre) {
      const dPx = mesafe(durum.robot, durum.oncekiRobot);
      const dM = dPx * durum.pikselBasinaMetre;
      const hizMps = dt > 0 ? dM / dt : 0;

      if (dPx > 1.2) {
        durum.alinanYolM += dM;
        durum.iz.push({ x: durum.robot.x, y: durum.robot.y });
        if (durum.iz.length > 260) durum.iz.shift();
      }
      durum.netYolM = mesafe(durum.robot, durum.baslangicRobot) * durum.pikselBasinaMetre;

      const dX = durum.robot.x - durum.oncekiRobot.x;
      const dY = durum.robot.y - durum.oncekiRobot.y;
      const aciDeg = Math.abs(aciFark(durum.robot.aci, durum.oncekiAci || 0)) * (180 / Math.PI);

      if (durum.dustu || Math.abs(durum.egim) > 25) {
        durum.hareketDurumu = 'Düştü';
      } else if (Math.abs(durum.egim) > 7.0) {
        durum.hareketDurumu = 'Toparlanıyor';
      } else if (aciDeg > 2.2) {
        durum.hareketDurumu = 'Dönüyor';
        durum.yonDurumu = aciFark(durum.robot.aci, durum.oncekiAci || 0) > 0 ? 'Sağ' : 'Sol';
      } else if (hizMps > 0.04 || dPx > 1.4) {
        durum.hareketDurumu = 'Hareket ediyor';
        if (Math.abs(dX) >= Math.abs(dY)) {
          durum.yonDurumu = dX >= 0 ? 'İleri' : 'Geri';
        } else {
          durum.yonDurumu = dY < 0 ? 'Sol' : 'Sağ';
        }
      } else {
        durum.hareketDurumu = 'Dengede';
        if (durum.alinanYolM < 0.05) durum.yonDurumu = '–';
      }

      durum.oncekiRobot = { ...durum.robot };
      durum.oncekiAci = durum.robot.aci;
    }

    if (durum.kutu && durum.robot) {
      const mPx = mesafe(durum.robot, durum.kutu);
      const ref = durum.kutuIlkMesafePx || mPx;
      if (durum.testAktif && mPx > ref + 34) {
        durum.kutuDustu = true;
      }
      durum.sonKutuMesafeM = durum.pikselBasinaMetre ? mPx * durum.pikselBasinaMetre : null;
    }

    // Kopma süresi izle
    if (durum.testAktif && durum.baglantiTipi !== 'sim' && durum.sonPaketMs > 0) {
      const kopma = (Date.now() - durum.sonPaketMs) / 1000;
      if (kopma > durum.maxKopmaS) durum.maxKopmaS = kopma;
    }
  }

  // --- HUD ve sahne çizimi ---
  function sahneCiz() {
    const cv = el('sahne');
    const ctx = cv.getContext('2d');
    const W = cv.width;
    const H = cv.height;

    ctx.clearRect(0, 0, W, H);

    if (durum.kaynak === 'kamera') {
      const v = el('videoKaynak');
      if (v.readyState >= 2) {
        const vw = v.videoWidth;
        const vh = v.videoHeight;
        const oran = Math.max(W / vw, H / vh);
        const dw = vw * oran;
        const dh = vh * oran;
        ctx.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
    } else if (durum.kaynak === 'sim') {
      // Sakin stüdyo zemini
      const gr = ctx.createLinearGradient(0, 0, 0, H);
      gr.addColorStop(0, '#1e2126');
      gr.addColorStop(0.66, '#262a31');
      gr.addColorStop(0.661, '#31353d');
      gr.addColorStop(1, '#23262c');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, W, H);

      // Perspektif zemin çizgileri
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let x = 80; x < W; x += 70) {
        ctx.beginPath();
        ctx.moveTo(x, H * 0.66);
        ctx.lineTo((x - W / 2) * 1.45 + W / 2, H);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(0, H * 0.66);
      ctx.lineTo(W, H * 0.66);
      ctx.stroke();

      // İstasyon gövdesi + şarj LED'i
      const ix = 842;
      const iy = 290;
      ctx.fillStyle = '#3b414c';
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(ix - 30, iy - 68, 72, 134, 8);
      ctx.fill();
      ctx.stroke();
      arucoCiz(ctx, ID_ISTASYON, ix + 6, iy + 22, 42, 0);

      // Şarj LED'i
      ctx.save();
      ctx.beginPath();
      ctx.arc(ix, iy - 24, 9, 0, Math.PI * 2);
      ctx.fillStyle = durum.ledAcik ? '#49d17f' : '#26302a';
      ctx.fill();
      if (durum.ledAcik) {
        ctx.shadowColor = '#49d17f';
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.arc(ix, iy - 24, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#9ef3be';
        ctx.fill();
      }
      ctx.restore();

      // Simüle robot + tekerlekler + kutu
      if (durum.robot) {
        const r = durum.robot;
        const egRad = durum.egim * Math.PI / 180;
        ctx.save();
        ctx.translate(r.x, r.y + 42);
        ctx.rotate(egRad * 0.7);
        // Gövde
        ctx.fillStyle = '#d9d5cc';
        ctx.strokeStyle = '#181a1d';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-24, -104, 48, 92, 7);
        ctx.fill();
        ctx.stroke();
        // ArUco (robot)
        arucoCiz(ctx, ID_ROBOT, 0, -48, 40, 0);
        // Teker
        ctx.fillStyle = '#17191c';
        ctx.beginPath();
        ctx.arc(0, 0, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#d9b54a';
        ctx.beginPath();
        ctx.arc(0, 0, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      if (durum.kutu) {
        const k = durum.kutu;
        ctx.save();
        ctx.translate(k.x, k.y);
        ctx.rotate(k.aci);
        ctx.fillStyle = '#f8f7f4';
        ctx.strokeStyle = durum.kutuDustu ? '#d9534f' : '#245a8a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-22, -16, 44, 32, 4);
        ctx.fill();
        ctx.stroke();
        arucoCiz(ctx, ID_KUTU, 0, 0, 24, 0);
        ctx.restore();
      }
    }

    // --- AR ölçüm katmanı (kamerada ve simülasyonda videoya gömülü!) ---
    if (durum.baslangicRobot && durum.pikselBasinaMetre && (durum.gorev === 'yon' || durum.gorev === 'butun')) {
      const mPx = 1 / durum.pikselBasinaMetre;
      const yon = durum.gorev === 'yon' && durum.beklenenYon === 'geri' ? -1 : 1;
      const x0 = durum.baslangicRobot.x;
      const x08 = x0 + yon * mPx * 0.8;
      const x12 = x0 + yon * mPx * 1.2;
      const minX = Math.min(x08, x12);
      const maxX = Math.max(x08, x12);

      // 0,8–1,2 m hedef bandı
      ctx.fillStyle = 'rgba(46, 159, 102, 0.16)';
      ctx.fillRect(minX, H * 0.28, maxX - minX, H * 0.52);
      ctx.strokeStyle = 'rgba(110, 224, 162, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(x0, H * 0.28); ctx.lineTo(x0, H * 0.80);
      ctx.moveTo(x08, H * 0.28); ctx.lineTo(x08, H * 0.80);
      ctx.moveTo(x12, H * 0.28); ctx.lineTo(x12, H * 0.80);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = 'rgba(235, 248, 240, 0.92)';
      ctx.fillText('0 m', x0 - 10, H * 0.255);
      ctx.fillText('0,8–1,2 m hedef', minX + 10, H * 0.255);
    }

    // Hareket izi
    if (durum.iz.length > 1) {
      ctx.strokeStyle = 'rgba(99, 179, 237, 0.9)';
      ctx.lineWidth = 2.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      durum.iz.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    }

    // Kalibrasyon çizgisi
    if (durum.kalibNokta1) {
      ctx.fillStyle = '#5bb0f0';
      ctx.beginPath();
      ctx.arc(durum.kalibNokta1.x, durum.kalibNokta1.y, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Gerçek ArUco çerçeveleri + ID + x, y, z koordinatları
    function arucoCerceveCiz(m, renk, ad) {
      if (!m || !m.koseler || m.koseler.length < 4) return;
      ctx.save();
      ctx.strokeStyle = renk;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(m.koseler[0].x, m.koseler[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(m.koseler[i].x, m.koseler[i].y);
      ctx.closePath();
      ctx.stroke();

      // Merkez nokta
      ctx.fillStyle = renk;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 4, 0, Math.PI * 2);
      ctx.fill();

      // Etiket + x, y, z kutusu
      const ust = `${ad} (ID ${m.id})`;
      const alt = `x:${bicim(m.xM || 0, 2)}  y:${bicim(m.yM || 0, 2)}  z:${bicim(m.zM || 0, 2)} m`;
      ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif';
      const wTxt = Math.max(ctx.measureText(ust).width, ctx.measureText(alt).width) + 14;
      const bx = Math.max(6, Math.min(W - wTxt - 6, m.x - wTxt / 2));
      const by = Math.max(6, m.y - (m.pxBoyut / 2) - 42);
      ctx.fillStyle = 'rgba(20, 21, 23, 0.84)';
      ctx.beginPath();
      ctx.roundRect(bx, by, wTxt, 36, 6);
      ctx.fill();
      ctx.fillStyle = renk;
      ctx.fillText(ust, bx + 7, by + 14);
      ctx.fillStyle = '#f4f3f0';
      ctx.font = '500 11px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(alt, bx + 7, by + 29);
      ctx.restore();
    }

    if (durum.robot && durum.robot.koseler) arucoCerceveCiz(durum.robot, '#5bb0f0', 'Robot');
    else if (durum.robot) {
      ctx.save();
      ctx.strokeStyle = durum.dustu ? '#f06c64' : '#7ac0f8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(durum.robot.x, durum.robot.y, 34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    if (durum.kutu && durum.kutu.koseler) arucoCerceveCiz(durum.kutu, '#f59e0b', 'Kutu');
    if (durum.istasyon && durum.istasyon.koseler) arucoCerceveCiz(durum.istasyon, '#4ade80', 'İstasyon');

    if (durum.kutu && durum.robot) {
      ctx.strokeStyle = durum.kutuDustu ? 'rgba(240, 108, 100, 0.95)' : 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(durum.robot.x, durum.robot.y);
      ctx.lineTo(durum.kutu.x, durum.kutu.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Şarj LED izleme halkası
    if (durum.ledNokta) {
      ctx.save();
      ctx.strokeStyle = durum.ledAcik ? '#68e39a' : 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(durum.ledNokta.x, durum.ledNokta.y, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = durum.ledAcik ? '#9ff4c0' : '#f4f3f0';
      ctx.fillText(durum.ledAcik ? 'LED açık' : 'LED', durum.ledNokta.x + 20, durum.ledNokta.y + 4);
      ctx.restore();
    }

    // Minimal eğim ufuk göstergesi (sağ alt)
    if (durum.bagli) {
      const gx = W - 78;
      const gy = H - 68;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.fillStyle = 'rgba(20, 21, 23, 0.62)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, 38, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Sabit +10 / -10 derece çizgileri
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      [-10, 10].forEach((d) => {
        ctx.save();
        ctx.rotate(d * Math.PI / 180);
        ctx.beginPath();
        ctx.moveTo(-30, 0); ctx.lineTo(-22, 0);
        ctx.moveTo(22, 0); ctx.lineTo(30, 0);
        ctx.stroke();
        ctx.restore();
      });

      // Canlı eğim çizgisi
      const aci = Math.max(-35, Math.min(35, durum.egim)) * Math.PI / 180;
      ctx.rotate(aci);
      ctx.strokeStyle = Math.abs(durum.egim) > 10 ? '#f0867f' : '#8fd9ae';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-24, 0);
      ctx.lineTo(24, 0);
      ctx.stroke();
      ctx.restore();

      ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = '#f4f3f0';
      ctx.textAlign = 'center';
      ctx.fillText(`${bicim(durum.egim, 1)}°`, gx, gy + 50);
      ctx.textAlign = 'left';
    }
  }

  function egimGrafigiCiz() {
    const cv = el('egimGrafik');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const W = cv.width;
    const H = cv.height;
    ctx.clearRect(0, 0, W, H);

    const mid = H / 2;
    const maxDeg = 14;
    const yOf = (deg) => mid - (Math.max(-maxDeg, Math.min(maxDeg, deg)) / maxDeg) * (H * 0.42);

    // ±10° güvenlik sınırları
    ctx.strokeStyle = 'rgba(169, 59, 50, 0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    [10, -10].forEach((d) => {
      const y = yOf(d);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // 0° çizgisi
    ctx.strokeStyle = 'rgba(110, 106, 99, 0.26)';
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(W, mid);
    ctx.stroke();

    ctx.fillStyle = '#8a857d';
    ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('+10°', 4, yOf(10) - 3);
    ctx.fillText('−10°', 4, yOf(-10) + 10);

    const g = durum.egimGecmisi;
    if (g.length < 2) return;
    ctx.strokeStyle = '#245a8a';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    g.forEach((v, i) => {
      const x = (i / Math.max(1, 90 - 1)) * W;
      const y = yOf(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Son nokta
    const lx = ((g.length - 1) / Math.max(1, 90 - 1)) * W;
    const ly = yOf(g[g.length - 1]);
    ctx.fillStyle = Math.abs(g[g.length - 1]) > 10 ? '#a93b32' : '#245a8a';
    ctx.beginPath();
    ctx.arc(lx, ly, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  function eldivenPadCiz() {
    const cv = el('eldivenPad');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const W = cv.width;
    const H = cv.height;
    const cx = W / 2;
    const cy = H / 2;
    const R = 62;
    ctx.clearRect(0, 0, W, H);

    // Dış çerçeve
    ctx.fillStyle = '#f5f3ee';
    ctx.strokeStyle = '#d9d4c9';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Eksen çizgileri
    ctx.strokeStyle = 'rgba(110, 106, 99, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
    ctx.stroke();

    // Ölü bölge (±15° / ±40°)
    const rOlu = (15 / 40) * R;
    ctx.fillStyle = 'rgba(110, 106, 99, 0.1)';
    ctx.strokeStyle = 'rgba(110, 106, 99, 0.42)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(cx, cy, rOlu, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    // El eğim noktası (roll → X, pitch → -Y)
    const nx = cx + Math.max(-1, Math.min(1, durum.eldivenRoll / 40)) * (R - 7);
    const ny = cy - Math.max(-1, Math.min(1, durum.eldivenPitch / 40)) * (R - 7);
    const aktif = durum.eldivenKomut !== 'dur';

    ctx.strokeStyle = aktif ? 'rgba(36, 90, 138, 0.45)' : 'rgba(110, 106, 99, 0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(nx, ny);
    ctx.stroke();

    ctx.fillStyle = aktif ? '#245a8a' : '#6e6a63';
    ctx.beginPath();
    ctx.arc(nx, ny, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function yanPanelGuncelle() {
    const hedefSure = GOREV_BILGI[durum.gorev].sure || 30;
    el('cSure').textContent = durum.kaynak === 'sim'
      ? `${bicim(durum.testSureS, 1)} / ${hedefSure} s`
      : `${bicim(durum.testSureS, 1)} s`;
    const dolgu = el('ilerlemeDolgu');
    if (dolgu) {
      const yuzde = durum.kaynak === 'sim'
        ? Math.min(100, (durum.testSureS / hedefSure) * 100)
        : 0;
      dolgu.style.width = `${yuzde}%`;
    }
    el('kayitSure').textContent = saatStr(durum.testSureS);
    el('cHareket').textContent = durum.hareketDurumu;
    el('cYon').textContent = durum.yonDurumu;
    el('cYol').textContent = durum.pikselBasinaMetre ? `${bicim(durum.alinanYolM, 2)} m` : '–';
    el('cNet').textContent = durum.pikselBasinaMetre ? `${bicim(durum.netYolM, 2)} m` : '–';
    el('cKutu').textContent = durum.kutuDustu ? 'Düştü' : (durum.kutu ? 'Sabit' : 'Görünmüyor');
    el('cKutu').style.color = durum.kutuDustu ? 'var(--kotu)' : (durum.kutu ? 'var(--iyi)' : '');
    const sarjAktif = durum.sarjOluyor || durum.ledAcik;
    el('cLed').textContent = durum.ledNokta || durum.bagli ? (sarjAktif ? (durum.sarjBaslamaS !== null ? `Açık (${bicim(durum.sarjBaslamaS, 1)} s)` : 'Açık') : 'Kapalı') : '–';

    el('rozetHareket').textContent = durum.hareketDurumu;
    el('rozetYon').textContent = durum.yonDurumu === '–' ? 'Yön –' : `Yön: ${durum.yonDurumu}`;

    // Canlı sensör paneli
    const simdi = Date.now();
    if (durum.bagli && simdi - durum.sonGrafikMs >= 100) {
      durum.sonGrafikMs = simdi;
      durum.egimGecmisi.push(durum.egim);
      if (durum.egimGecmisi.length > 90) durum.egimGecmisi.shift();
    }
    el('sKaynak').textContent = !durum.bagli ? 'Bekleniyor' : (durum.baglantiTipi === 'sim' ? 'Simülasyon' : (durum.baglantiTipi === 'ble' ? 'BLE' : 'Wi-Fi'));
    el('sEgim').textContent = durum.bagli ? `${bicim(durum.egim, 1)}°` : '–';
    el('sHiz').textContent = `${durum.enkSolHiz} / ${durum.enkSagHiz} yarık/s`;
    const ps = el('pwmSolBar');
    const pr = el('pwmSagBar');
    if (ps && pr) {
      ps.style.width = `${Math.round((durum.pwmSol / 255) * 100)}%`;
      pr.style.width = `${Math.round((durum.pwmSag / 255) * 100)}%`;
      el('pwmSolVal').textContent = String(durum.pwmSol);
      el('pwmSagVal').textContent = String(durum.pwmSag);
    }
    el('sPil').textContent = durum.pilMv ? `%${Math.round(durum.pilYuzde || 0)} (${bicim(durum.pilMv / 1000, 2)} V)` : (durum.pilYuzde !== null ? `%${Math.round(durum.pilYuzde)}` : '–');
    el('sTepe').textContent = `${bicim(durum.maxEgimDeg, 1)}°`;
    el('irSol').classList.toggle('aktif', Boolean(durum.irSolAktif));
    el('irSag').classList.toggle('aktif', Boolean(durum.irSagAktif));
    egimGrafigiCiz();

    // Eldiven paneli
    const komutAd = { dur: 'Dur', ileri: 'İleri', geri: 'Geri', sola: 'Sola', saga: 'Sağa' };
    const k = durum.eldivenKomut || 'dur';
    el('eKomut').textContent = komutAd[k] || 'Dur';
    el('eKomut').classList.toggle('aktif', k !== 'dur');
    el('ekDur').classList.toggle('aktif', k === 'dur');
    el('ekIleri').classList.toggle('aktif', k === 'ileri');
    el('ekGeri').classList.toggle('aktif', k === 'geri');
    el('ekSola').classList.toggle('aktif', k === 'sola');
    el('ekSaga').classList.toggle('aktif', k === 'saga');
    el('eAcilar').textContent = `${Math.round(durum.eldivenPitch)}° / ${Math.round(durum.eldivenRoll)}°`;
    if (el('ePaket')) el('ePaket').textContent = durum.eldivenPaketNo > 0 ? `#${durum.eldivenPaketNo}` : '–';
    el('eSinyal').textContent = durum.eldivenPaketNo > 0 ? 'Bağlı' : 'Bekleniyor';
    eldivenPadCiz();

    ustDurumGuncelle();
  }

  function dongu(simdi) {
    if (!durum.sonFrameMs) durum.sonFrameMs = simdi;
    const dt = Math.min(0.1, (simdi - durum.sonFrameMs) / 1000);
    durum.sonFrameMs = simdi;

    if (durum.kaynak === 'sim') {
      simGuncelle(dt);
    } else if (durum.kaynak === 'kamera' && simdi - durum.sonArucoMs > 120) {
      durum.sonArucoMs = simdi;
      const v = el('videoKaynak');
      if (v.readyState >= 2) {
        arucoAlgila(v, el('sahne').width, el('sahne').height);
      }
      if (durum.testAktif) {
        durum.testSureS = (Date.now() - durum.testBaslangicMs) / 1000;
      }
      metrikleriGuncelle(dt);
      sahneCiz();
    } else if (durum.kaynak === 'kamera') {
      sahneCiz();
    }

    yanPanelGuncelle();

    durum.rafId = requestAnimationFrame(dongu);
  }

  function donguyuBaslat() {
    if (durum.rafId) return;
    durum.sonFrameMs = 0;
    durum.rafId = requestAnimationFrame(dongu);
  }

  function izTemizle() {
    durum.iz = [];
    durum.alinanYolM = 0;
    durum.netYolM = 0;
    durum.baslangicRobot = null;
    durum.oncekiRobot = null;
    durum.kutuIlkMesafePx = null;
    durum.kutuDustu = false;
    durum.simState.kutuDustu = false;
    durum.simState.kutuYerde = null;
    durum.simKutuDusmeAn = null;
    durum.simDockAn = null;
    durum.sarjSonmeS = null;
    durum.tekrarSarjS = null;
    durum.gorulenKomutlar = new Set();
    if (durum.sim3d) durum.sim3d.izSifirla();
  }

  // --- Test başlat / bitir / otomatik değerlendirme ---
  function testiBaslat() {
    if (!durum.kaynak) return;
    izTemizle();
    durum.testAktif = true;
    durum.simDonmus = false;
    durum.simDuraklat = false;
    durum.testBaslangicMs = Date.now();
    durum.simZaman = 0;
    durum.simDonmus = false;
    durum.testSureS = 0;
    durum.maxKopmaS = 0;
    durum.sarjBaslamaS = null;
    durum.maxEgimDeg = 0;
    durum.toparlanmaGoruldu = false;
    durum.olaylar = [{ t: 0, olay: 'test_basladi', gorev: durum.gorev }];
    durum.testSonuc = null;
    durum.hareketDurumu = 'Dengede';
    el('sonucKart').hidden = true;
    el('rozetKayit').hidden = false;

    // Video kaydı (3B simülasyonda WebGL canvas, kamerada 2D HUD canvas)
    durum.kayitParcalari = [];
    try {
      const hedefCv = (durum.kaynak === 'sim' && durum.sim3d) ? durum.sim3d.canvas : el('sahne');
      const st = hedefCv.captureStream(25);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
      const mr = new MediaRecorder(st, { mimeType: mime });
      mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) durum.kayitParcalari.push(e.data); };
      mr.start();
      durum.mediaRecorder = mr;
    } catch (_) {
      durum.mediaRecorder = null;
    }

    ustDurumGuncelle();
  }

  function degerlendir() {
    const g = durum.gorev;
    const olcutler = [];
    const baglantiTamam = durum.baglantiTipi === 'sim' || durum.maxKopmaS <= 2.0;

    if (durum.baglantiTipi !== 'sim') {
      olcutler.push({
        ad: 'Kablosuz bağlantı (≤ 2 s kopma)',
        deger: `${bicim(durum.maxKopmaS, 1)} s`,
        tamam: baglantiTamam,
      });
    }

    if (g === 'statik') {
      const sureTamam = durum.testSureS >= 28.0;
      const dengeTamam = !durum.dustu && durum.maxEgimDeg < 15;
      olcutler.push({ ad: 'Süre (≥ 30 s)', deger: `${bicim(durum.testSureS, 1)} s`, tamam: sureTamam });
      olcutler.push({ ad: 'Devrilmeden denge', deger: `tepe ${bicim(durum.maxEgimDeg, 1)}°`, tamam: dengeTamam });
      olcutler.push({ ad: '±10° toparlanma', deger: durum.toparlanmaGoruldu ? 'Toparlandı' : 'Test edilmedi', tamam: durum.toparlanmaGoruldu || durum.baglantiTipi !== 'sim' });
    } else if (g === 'yon') {
      const mesafeTamam = durum.alinanYolM >= 0.8 && durum.alinanYolM <= 2.4;
      const yonTamam = durum.kaynak === 'sim'
        ? (durum.gorulenKomutlar.has('ileri') && durum.gorulenKomutlar.has('geri'))
        : ((durum.baslangicRobot && durum.robot ? ((durum.robot.x - durum.baslangicRobot.x) >= 0 ? 'ileri' : 'geri') : '') === durum.beklenenYon);
      olcutler.push({ ad: 'Kat edilen mesafe', deger: `${bicim(durum.alinanYolM, 2)} m`, tamam: mesafeTamam });
      olcutler.push({ ad: 'İleri/geri yön kontrolü', deger: yonTamam ? 'Doğru' : 'Eksik', tamam: yonTamam });
    } else if (g === 'sarj') {
      const sarjSure = durum.sarjBaslamaS !== null ? (durum.simDockAn !== null ? durum.sarjBaslamaS : durum.sarjBaslamaS) : null;
      const sarjTamam = sarjSure !== null && sarjSure <= 5.0;
      olcutler.push({
        ad: 'İlk şarj başlangıcı (≤ 5 s)',
        deger: sarjSure !== null ? `${bicim(sarjSure, 1)} s` : 'Başlamadı',
        tamam: sarjTamam,
      });
      if (durum.kaynak === 'sim') {
        olcutler.push({
          ad: 'Çekilince LED sönmesi (≤ 2 s)',
          deger: durum.sarjSonmeS !== null ? `${bicim(durum.sarjSonmeS, 1)} s` : '–',
          tamam: durum.sarjSonmeS !== null && durum.sarjSonmeS <= 2.0,
        });
        olcutler.push({
          ad: 'Yeniden oturunca şarj (≤ 5 s)',
          deger: durum.tekrarSarjS !== null ? `${bicim(durum.tekrarSarjS, 1)} s` : '–',
          tamam: durum.tekrarSarjS !== null && durum.tekrarSarjS <= 5.0,
        });
      }
    } else if (g === 'butun') {
      const kutuTamam = !durum.kutuDustu;
      const yolTamam = durum.alinanYolM >= 1.2;
      const komutSayi = durum.gorulenKomutlar.size;
      const komutTamam = durum.kaynak !== 'sim' || komutSayi >= 5;
      const sarjSure = durum.sarjBaslamaS !== null && durum.simDockAn !== null
        ? Math.max(0.1, durum.sarjBaslamaS - durum.simDockAn)
        : durum.sarjBaslamaS;
      const sarjTamam = sarjSure !== null && sarjSure <= 5.0;
      const egimTamam = durum.maxEgimDeg < 12.0;
      olcutler.push({ ad: 'İlaç kutusu düşmedi', deger: kutuTamam ? 'Sabit' : 'Düştü', tamam: kutuTamam });
      olcutler.push({ ad: 'Toplam görev yolu (≥ 1,2 m)', deger: `${bicim(durum.alinanYolM, 2)} m`, tamam: yolTamam });
      olcutler.push({ ad: 'Eldiven komutları (5/5)', deger: `${komutSayi}/5 komut`, tamam: komutTamam });
      olcutler.push({ ad: 'Şarj başlangıcı (≤ 5 s)', deger: sarjSure !== null ? `${bicim(sarjSure, 1)} s` : 'Başlamadı', tamam: sarjTamam });
      olcutler.push({ ad: 'Denge güvenliği (< 12°)', deger: `tepe ${bicim(durum.maxEgimDeg, 1)}°`, tamam: egimTamam });
    }

    const gecti = olcutler.every((o) => o.tamam);
    return { gecti, olcutler };
  }

  async function sha256(metin) {
    const veri = new TextEncoder().encode(metin);
    const ozet = await crypto.subtle.digest('SHA-256', veri);
    return Array.from(new Uint8Array(ozet)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function kayitlariOku() {
    try {
      return JSON.parse(localStorage.getItem(KAYIT_ANAHTAR) || '[]');
    } catch (_) {
      return [];
    }
  }

  function kayitlariYaz(liste) {
    localStorage.setItem(KAYIT_ANAHTAR, JSON.stringify(liste));
  }

  async function kayitEkle(sonuc) {
    const liste = kayitlariOku();
    const oncekiOzet = liste.length ? liste[liste.length - 1].ozet : '0'.repeat(64);
    const govde = {
      sira: liste.length + 1,
      zaman: new Date().toISOString(),
      gorev: sonuc.gorev,
      gorevAd: sonuc.gorevAd,
      kaynak: durum.baglantiTipi || durum.kaynak || 'bilinmiyor',
      sureS: Number(durum.testSureS.toFixed(2)),
      yolM: Number(durum.alinanYolM.toFixed(2)),
      yon: durum.yonDurumu,
      sarjBaslamaS: durum.sarjBaslamaS !== null ? Number(durum.sarjBaslamaS.toFixed(2)) : null,
      kutuDustu: durum.kutuDustu,
      maxEgimDeg: Number(durum.maxEgimDeg.toFixed(2)),
      gecti: sonuc.gecti,
      olcutler: sonuc.olcutler,
      oncekiOzet,
    };
    const ozet = await sha256(JSON.stringify(govde));
    const kayit = { ...govde, ozet };
    liste.push(kayit);
    kayitlariYaz(liste);
    kayitListesiniCiz();
    return kayit;
  }

  async function zinciriDogrula() {
    const liste = kayitlariOku();
    const kutu = el('dogrulaSonuc');
    kutu.hidden = false;
    if (!liste.length) {
      kutu.className = 'dogrula-not iyi';
      kutu.textContent = 'Doğrulanacak kayıt yok.';
      return;
    }
    let beklenenOnceki = '0'.repeat(64);
    for (let i = 0; i < liste.length; i++) {
      const k = liste[i];
      const { ozet, ...govde } = k;
      if (govde.oncekiOzet !== beklenenOnceki) {
        kutu.className = 'dogrula-not kotu';
        kutu.textContent = `Kayıt #${i + 1} bağlantısı bozulmuş (zincir kırık).`;
        return;
      }
      const hesaplanan = await sha256(JSON.stringify(govde));
      if (hesaplanan !== ozet) {
        kutu.className = 'dogrula-not kotu';
        kutu.textContent = `Kayıt #${i + 1} içeriği değiştirilmiş.`;
        return;
      }
      beklenenOnceki = ozet;
    }
    kutu.className = 'dogrula-not iyi';
    kutu.textContent = `${liste.length} kayıt doğrulandı. Değişiklik yok.`;
  }

  function raporIndir(kayit) {
    const blob = new Blob([JSON.stringify(kayit, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cdtp_${kayit.gorev}_${kayit.sira}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function kayitListesiniCiz() {
    const liste = kayitlariOku();
    const alan = el('kayitlar');
    if (!liste.length) {
      alan.textContent = 'Henüz kayıt yok.';
      return;
    }
    alan.innerHTML = '';
    liste.slice().reverse().forEach((k) => {
      const oge = document.createElement('div');
      oge.className = 'kayit-oge';
      const sol = document.createElement('div');
      const ust = document.createElement('div');
      ust.className = 'kayit-ust';
      ust.innerHTML = `<span>#${k.sira} ${k.gorevAd}</span><span class="rozet ${k.gecti ? 'gecti' : 'kaldi'}">${k.gecti ? 'Geçti' : 'Kaldı'}</span>`;
      const alt = document.createElement('div');
      alt.className = 'kayit-alt';
      const tarih = new Date(k.zaman).toLocaleString('tr-TR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
      alt.textContent = `${tarih}, ${bicim(k.sureS, 1)} s, ${bicim(k.yolM, 2)} m, ${k.ozet.slice(0, 12)}…`;
      sol.append(ust, alt);

      const sag = document.createElement('div');
      sag.className = 'kayit-linkler';
      const btn = document.createElement('button');
      btn.textContent = 'JSON';
      btn.addEventListener('click', () => raporIndir(k));
      sag.appendChild(btn);

      oge.append(sol, sag);
      alan.appendChild(oge);
    });
  }

  async function testiBitir() {
    if (!durum.testAktif) return;
    durum.testAktif = false;
    durum.simDonmus = durum.kaynak === 'sim';
    durum.testBitisMs = Date.now();
    el('rozetKayit').hidden = true;

    const yolDeger = Number(durum.alinanYolM.toFixed(2));
    durum.alinanYolM = yolDeger;
    const sonuc = degerlendir();
    const tamSonuc = {
      ...sonuc,
      gorev: durum.gorev,
      gorevAd: GOREV_BILGI[durum.gorev].ad,
    };

    if (durum.kayitParcalari.length === 0) {
      el('btnVideoIndir').hidden = true;
    }
    if (durum.mediaRecorder && durum.mediaRecorder.state !== 'inactive') {
      durum.mediaRecorder.onstop = () => {
        if (durum.sonVideoUrl) URL.revokeObjectURL(durum.sonVideoUrl);
        if (durum.kayitParcalari.length) {
          const blob = new Blob(durum.kayitParcalari, { type: 'video/webm' });
          durum.sonVideoUrl = URL.createObjectURL(blob);
          const a = el('btnVideoIndir');
          a.href = durum.sonVideoUrl;
          a.download = `cdtp_${durum.gorev}_${Date.now()}.webm`;
          a.hidden = false;
        }
      };
      durum.mediaRecorder.stop();
    }

    const kayit = await kayitEkle(tamSonuc);
    durum.sonRapor = kayit;
    el('dogrulaSonuc').hidden = true;

    const kart = el('sonucKart');
    kart.hidden = false;
    kart.className = `kart sonuc-kart ${tamSonuc.gecti ? 'gecti' : 'kaldi'}`;
    el('sonucKarar').textContent = tamSonuc.gecti ? 'GEÇTİ' : 'KALDI';
    el('sonucKarar').className = `karar ${tamSonuc.gecti ? 'gecti' : 'kaldi'}`;
    el('btnRaporIndir').hidden = false;

    const ul = el('sonucOlcutler');
    ul.innerHTML = '';
    tamSonuc.olcutler.forEach((o) => {
      const li = document.createElement('li');
      li.className = o.tamam ? 'tamam' : 'eksik';
      li.innerHTML = `<span>${o.tamam ? '✓' : '✗'} ${o.ad}</span><strong>${o.deger}</strong>`;
      ul.appendChild(li);
    });
    el('sonucOzet').textContent = `SHA-256: ${kayit.ozet}`;
    ustDurumGuncelle();
  }

  function olaylariBagla() {
    el('btnBosKamera').addEventListener('click', kameraAc);
    el('btnKamera').addEventListener('click', kameraAc);
    el('btnBosSim').addEventListener('click', simulasyonBaslat);
    el('btnSim').addEventListener('click', simulasyonBaslat);

    el('btnBle').addEventListener('click', bleBaglan);
    el('btnWifi').addEventListener('click', () => {
      el('wifiSatir').hidden = !el('wifiSatir').hidden;
    });
    el('btnWifiBaglan').addEventListener('click', wifiBaglan);

    el('btnBasla').addEventListener('click', testiBaslat);
    el('btnDuraklat').addEventListener('click', () => {
      durum.simDuraklat = !durum.simDuraklat;
      ustDurumGuncelle();
    });
    el('btnBitir').addEventListener('click', testiBitir);
    el('btnRaporIndir').addEventListener('click', () => { if (durum.sonRapor) raporIndir(durum.sonRapor); });
    el('btnDogrula').addEventListener('click', zinciriDogrula);

    el('gorevListe').querySelectorAll('.gorev-secim').forEach((btn) => {
      btn.addEventListener('click', () => {
        el('gorevListe').querySelectorAll('.gorev-secim').forEach((b) => b.classList.remove('aktif'));
        btn.classList.add('aktif');
        durum.gorev = btn.dataset.gorev;
        el('gorevEtiket').textContent = GOREV_BILGI[durum.gorev].ad;
        el('yonSecimi').hidden = durum.gorev !== 'yon';
        durum.simDonmus = false;
        durum.simDuraklat = false;
        durum.simZaman = 0;
        durum.testSureS = 0;
        durum.ledAcik = false;
        durum.sarjOluyor = false;
        durum.irSolAktif = false;
        durum.irSagAktif = false;
        el('vizorAsama').textContent = 'Hazır — görevi seçip "Testi başlat"a bas';
        izTemizle();
      });
    });

    el('yonSecimi').querySelectorAll('.hap').forEach((btn) => {
      btn.addEventListener('click', () => {
        el('yonSecimi').querySelectorAll('.hap').forEach((b) => b.classList.remove('aktif'));
        btn.classList.add('aktif');
        durum.beklenenYon = btn.dataset.yon;
      });
    });

    el('btnKalib').addEventListener('click', () => {
      if (!durum.kaynak) return;
      durum.kalibModu = 'kalib1';
      durum.kalibNokta1 = null;
      el('btnKalib').classList.add('secili');
      el('btnLedSec').classList.remove('secili');
      ipucuGoster('Yerdeki 1 m şeridin ilk ucuna dokun');
    });

    el('btnLedSec').addEventListener('click', () => {
      if (!durum.kaynak) return;
      durum.kalibModu = 'led';
      el('btnLedSec').classList.add('secili');
      el('btnKalib').classList.remove('secili');
      ipucuGoster('İstasyondaki şarj LED noktasına dokun');
    });

    el('btnIzTemizle').addEventListener('click', izTemizle);
    el('etiketMm').addEventListener('change', (e) => {
      const v = Math.max(20, Math.min(200, Number(e.target.value) || 60));
      durum.etiketMm = v;
      durum.pikselBasinaMetre = null;
      el('ayarDurum').textContent = `Otomatik (${v} mm etiket)`;
    });

    el('sahne').addEventListener('pointerdown', sahneyeDokun);

    el('btnEtiketModal').addEventListener('click', () => {
      etiketModaliniDoldur();
      el('etiketDialog').showModal();
    });
    el('btnModalKapat').addEventListener('click', () => el('etiketDialog').close());
    el('btnYazdir').addEventListener('click', () => window.print());

    el('simHizGrup').querySelectorAll('.hap').forEach((btn) => {
      btn.addEventListener('click', () => {
        el('simHizGrup').querySelectorAll('.hap').forEach((b) => b.classList.remove('aktif'));
        btn.classList.add('aktif');
        durum.simHiz = Number(btn.dataset.hiz) || 1;
      });
    });

    el('vizorKameralar').querySelectorAll('.kam-hap').forEach((btn) => {
      btn.addEventListener('click', () => {
        el('vizorKameralar').querySelectorAll('.kam-hap').forEach((b) => b.classList.remove('aktif'));
        btn.classList.add('aktif');
        if (durum.sim3d) durum.sim3d.kameraModuAyarla(btn.dataset.kam);
      });
    });

    // İnteraktif eldiven eğim testi (fare/parmakla sürükleyince eşiği test et!)
    const pad = el('eldivenPad');
    if (pad) {
      let surukle = false;
      const padGuncelle = (ev) => {
        const r = pad.getBoundingClientRect();
        const dx = ((ev.clientX - r.left) / r.width - 0.5) * 2;
        const dy = ((ev.clientY - r.top) / r.height - 0.5) * 2;
        const roll = Math.max(-40, Math.min(40, dx * 42));
        const pitch = Math.max(-40, Math.min(40, -dy * 42));
        durum.eldivenRoll = roll;
        durum.eldivenPitch = pitch;
        if (Math.abs(pitch) < 15 && Math.abs(roll) < 15) durum.eldivenKomut = 'dur';
        else if (Math.abs(pitch) >= Math.abs(roll)) durum.eldivenKomut = pitch > 0 ? 'ileri' : 'geri';
        else durum.eldivenKomut = roll > 0 ? 'saga' : 'sola';
        durum.eldivenPaketNo++;
        eldivenPadCiz();
      };
      pad.style.cursor = 'grab';
      pad.style.touchAction = 'none';
      pad.addEventListener('pointerdown', (e) => {
        surukle = true;
        durum.eldivenManuelTest = true;
        pad.setPointerCapture(e.pointerId);
        padGuncelle(e);
      });
      pad.addEventListener('pointermove', (e) => { if (surukle) padGuncelle(e); });
      const birak = () => {
        if (!surukle) return;
        surukle = false;
        durum.eldivenManuelTest = false;
        durum.eldivenRoll = 0;
        durum.eldivenPitch = 0;
        durum.eldivenKomut = 'dur';
        eldivenPadCiz();
      };
      pad.addEventListener('pointerup', birak);
      pad.addEventListener('pointercancel', birak);
    }
  }

  function sahneyeDokun(ev) {
    if (!durum.kalibModu) return;
    const cv = el('sahne');
    const r = cv.getBoundingClientRect();
    const x = (ev.clientX - r.left) * (cv.width / r.width);
    const y = (ev.clientY - r.top) * (cv.height / r.height);

    if (durum.kalibModu === 'kalib1') {
      durum.kalibNokta1 = { x, y };
      durum.kalibModu = 'kalib2';
      ipucuGoster('Şimdi 1 m şeridin ikinci ucuna dokun');
    } else if (durum.kalibModu === 'kalib2') {
      const px = mesafe(durum.kalibNokta1, { x, y });
      if (px > 20) {
        durum.pikselBasinaMetre = 1 / px;
        el('ayarDurum').textContent = `Elle kalibre (${Math.round(px)} px = 1 m)`;
      }
      durum.kalibNokta1 = null;
      durum.kalibModu = null;
      el('btnKalib').classList.remove('secili');
      ipucuGoster('');
    } else if (durum.kalibModu === 'led') {
      durum.ledNokta = { x, y, bazLuma: null };
      durum.ledAcik = false;
      durum.kalibModu = null;
      el('btnLedSec').classList.remove('secili');
      el('ayarDurum').textContent = 'Şarj LED noktası seçildi';
      ipucuGoster('');
    }
  }

  olaylariBagla();
  egimGrafigiCiz();
  eldivenPadCiz();
  kayitListesiniCiz();
  ustDurumGuncelle();
})();
