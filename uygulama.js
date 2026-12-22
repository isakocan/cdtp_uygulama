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
    kutuDustu: false,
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
    durtmeGoruldu: false,
    testteDustu: false,
    testteVeri: false,
    pkSifirlandi: false,
    konumGecmisi: [],       // [{ t, x, y, boyut }] şarj süresini ölçmek için
    sarjKapaliGoruldu: false,
    kutuGoruldu: false,
    kutuSonGorulmeMs: 0,
    kutuIlkOran: null,
    yolNokta: null,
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
    wifiNesil: 0,
    wifiYanitVerdi: false,
    wifiUrl: 'http://192.168.4.1',

    // Kamera / ArUco
    stream: null,
    isci: null,
    isciMesgul: false,
    algilaUzun: 1280,
    ledCv: null,
    kayitCv: null,
    pencere: [],            // son konumlar (metre), titremeyi süzmek için
    iz3: [],                // son 0,6 s hareket
    sonHareketS: 0,
    robotGorulenKare: 0,
    testKare: 0,
    sarjTespitS: null,
    ekranKilidi: null,
    isCanvas: null,
    isCtx: null,
    sonArucoMs: 0,
    sonVideoZaman: -1,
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
    el('tSarj').textContent = durum.bagli || durum.ledNokta ? (sarjAktif ? 'Var' : 'Yok') : '–';
    el('tSarj').style.color = sarjAktif ? 'var(--iyi)' : '';
    el('tSiklik').textContent = durum.bagli && durum.olcumHz > 0 ? `${bicim(durum.olcumHz, 1)} Hz` : '–';

    el('btnBasla').disabled = !durum.kaynak || durum.testAktif;
    el('btnBitir').disabled = !durum.testAktif;
    el('btnBitir').hidden = !durum.testAktif;
    el('btnBasla').hidden = durum.testAktif;
    el('btnLedSec').hidden = !(durum.kaynak === 'kamera' && !durum.testAktif && (durum.gorev === 'sarj' || durum.gorev === 'butun'));
    el('gorevListe').hidden = durum.testAktif;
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
      durum.testteVeri = true;
      if (durum.dustu) durum.testteDustu = true;
      if (Math.abs(egim) >= 7.5) durum.durtmeGoruldu = true;
      else if (durum.durtmeGoruldu && Math.abs(egim) <= 3.5) durum.toparlanmaGoruldu = true;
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
    simdenCik();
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
      donguyuBaslat();
      ustDurumGuncelle();
    } catch (hata) {
      el('baglantiNot').textContent = `Bluetooth bağlanamadı: ${hata.message || 'iptal edildi'}.`;
    }
  }

  // --- Wi-Fi (BalanceBot /api/status) ---
  function wifiKes() {
    durum.wifiNesil++;
    if (durum.wifiTimer) {
      clearTimeout(durum.wifiTimer);
      durum.wifiTimer = null;
    }
  }

  // Simülasyondan gerçek kameraya/robota geçerken sahte veriler kalmasın
  function simdenCik() {
    if (durum.kaynak !== 'sim' && durum.baglantiTipi !== 'sim') return;
    if (durum.testAktif) {
      durum.testAktif = false;
      el('rozetKayit').hidden = true;
      if (durum.mediaRecorder && durum.mediaRecorder.state !== 'inactive') durum.mediaRecorder.stop();
    }
    Object.assign(durum, {
      kaynak: null, baglantiTipi: null, bagli: false, simDonmus: false, simDuraklat: false,
      pikselBasinaMetre: null, ledNokta: null, ledAcik: false, sarjOluyor: false,
      robot: null, kutu: null, istasyon: null, egim: 0, egimGecmisi: [], pilYuzde: null, pilMv: null,
      dustu: false, istasyonda: false, sonPaketMs: 0, olcumHz: 0, paketZamanlari: [],
      irSolAktif: false, irSagAktif: false, eldivenKomut: 'dur', eldivenPitch: 0, eldivenRoll: 0,
      eldivenPaketNo: 0, enkSolHiz: 0, enkSagHiz: 0, pwmSol: 0, pwmSag: 0,
      sensorKarar: 'Bekleniyor', hareketDurumu: 'Beklemede', yonDurumu: '–', testSureS: 0,
    });
    izTemizle();
    if (durum.sim3d) durum.sim3d.goster(false);
    el('vizorKameralar').hidden = true;
    el('vizorAsama').hidden = true;
    el('simAyar').hidden = true;
    el('sahne').hidden = false;
    el('sahneBos').hidden = false;
    el('vizorUst').hidden = true;
    el('btnSim').classList.remove('secili');
    el('ayarDurum').textContent = 'Otomatik ölçek';
  }

  // HTTPS sayfadan robotun http adresine gitmek için Chrome'un yerel ağ izni gerekir
  function robotFetch(url, sureMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), sureMs);
    const ayar = { signal: ctrl.signal };
    if (!/\/\/(localhost|127\.)/.test(url)) ayar.targetAddressSpace = 'local';
    return fetch(url, ayar).finally(() => clearTimeout(t));
  }

  async function wifiDongu(nesil) {
    await wifiOku(nesil);
    if (nesil === durum.wifiNesil) durum.wifiTimer = setTimeout(() => wifiDongu(nesil), 200);
  }

  async function wifiOku(nesil) {
    const base = durum.wifiUrl.replace(/\/+$/, '');
    try {
      // İlk denemede izin penceresi çıkabilir, ona süre tanı
      const r = await robotFetch(`${base}/api/status`, durum.wifiYanitVerdi ? 900 : 30000);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      if (nesil !== durum.wifiNesil) return;
      durum.wifiYanitVerdi = true;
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
      if (d.pk !== undefined && durum.testAktif && durum.pkSifirlandi) durum.maxEgimDeg = Math.max(durum.maxEgimDeg, Math.abs(Number(d.pk) || 0));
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
      if (nesil !== durum.wifiNesil) return;
      durum.bagli = false;
      el('baglantiNot').textContent = 'Wi-Fi okunamadı. Telefon BalanceBot ağında mı, Chrome "yerel ağ" izni verildi mi, robotta CORS satırı var mı?';
    }
    ustDurumGuncelle();
  }

  function wifiBaglan() {
    if (durum.bleDevice && durum.bleDevice.gatt.connected) durum.bleDevice.gatt.disconnect();
    wifiKes();
    simdenCik();
    durum.wifiUrl = el('wifiUrl').value.trim() || 'http://192.168.4.1';
    durum.baglantiTipi = 'wifi';
    durum.paketZamanlari = [];
    el('baglantiNot').textContent = 'Wi-Fi robot aranıyor...';
    durum.wifiYanitVerdi = false;
    wifiDongu(durum.wifiNesil);
    donguyuBaslat();
  }

  // --- Kamera & ArUco ---
  function kameraAc() {
    simdenCik();
    simDurdur();
    return kameraStreamBaslat();
  }

  async function kameraStreamBaslat() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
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
      if (!durum.isCanvas) {
        durum.isCanvas = document.createElement('canvas');
        durum.isCtx = durum.isCanvas.getContext('2d', { willReadFrequently: true });
      }
      isciBaslat();
      if (navigator.wakeLock) navigator.wakeLock.request('screen').then((k) => { durum.ekranKilidi = k; }).catch(() => {});
      el('baglantiNot').textContent = 'Kamera açık.';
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
      el('videoKaynak').srcObject = null;
      const c = el('sahne');
      c.getContext('2d').clearRect(0, 0, c.width, c.height);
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

  function isciBaslat() {
    if (durum.isci) return;
    durum.isci = new Worker('algila_isci.js?v=6');
    durum.isci.onmessage = (e) => { durum.isciMesgul = false; etiketleriIsle(e.data); };
    durum.isci.onerror = () => {
      durum.isciMesgul = false;
      ipucuGoster('Etiket algılayıcı başlatılamadı, sayfayı yenile');
    };
  }

  // Kamera karesini algılayıcıya yollar. Algılayıcı meşgulse kare atlanır, görüntü beklemez.
  let gonderimMs = 0;
  function kareGonder(video) {
    if (!durum.isci || durum.isciMesgul) return;
    const olcek = Math.min(1, durum.algilaUzun / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoWidth * olcek);
    const h = Math.round(video.videoHeight * olcek);
    if (durum.isCanvas.width !== w || durum.isCanvas.height !== h) {
      durum.isCanvas.width = w;
      durum.isCanvas.height = h;
    }
    durum.isCtx.drawImage(video, 0, 0, w, h);
    const veri = durum.isCtx.getImageData(0, 0, w, h).data;
    durum.isciMesgul = true;
    gonderimMs = Date.now();
    durum.isci.postMessage({ veri, w, h }, [veri.buffer]);
  }

  function etiketleriIsle({ etiketler, w, sureMs }) {
    if (durum.kaynak !== 'kamera') return;
    // Telefon yavaşsa küçült, hızlıysa uzak menzil için büyüt
    if (sureMs > 140) durum.algilaUzun = 960;
    else if (sureMs < 60) durum.algilaUzun = 1280;
    const cv = el('sahne');
    const k = cv.width / w;
    const odak = 0.75 * Math.max(cv.width, cv.height);
    const bulunan = { [ID_ROBOT]: null, [ID_KUTU]: null, [ID_ISTASYON]: null };
    etiketler.forEach((m) => {
      const p = m.koseler.map((q) => ({ x: q.x * k, y: q.y * k }));
      const x = (p[0].x + p[1].x + p[2].x + p[3].x) / 4;
      const y = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
      const kenar = p.map((q, i) => mesafe(q, p[(i + 1) % 4]));
      const pxBoyut = Math.max(...kenar); // eğik bakışta kısalmayan kenar
      const gercekM = (m.id === ID_KUTU ? 35 : durum.etiketMm) / 1000;
      const zM = (odak * gercekM) / pxBoyut;
      // Ekranda yatay genişlik / yükseklik: robot kendi etrafında dönünce değişir
      const dx = Math.max(...p.map((q) => q.x)) - Math.min(...p.map((q) => q.x));
      const dy = Math.max(...p.map((q) => q.y)) - Math.min(...p.map((q) => q.y));
      bulunan[m.id] = {
        id: m.id, x, y, pxBoyut, koseler: p, sonMs: gonderimMs, en: dx / (dy || 1),
        xM: ((x - cv.width / 2) * gercekM) / pxBoyut,
        yM: ((cv.height / 2 - y) * gercekM) / pxBoyut,
        zM,
      };
    });
    const simdi = Date.now();
    const tut = (ad, id) => {
      if (bulunan[id]) durum[ad] = bulunan[id];
      else if (durum[ad] && simdi - durum[ad].sonMs > 700) durum[ad] = null;
    };
    tut('robot', ID_ROBOT);
    tut('kutu', ID_KUTU);
    tut('istasyon', ID_ISTASYON);
    if (bulunan[ID_KUTU]) {
      durum.kutuSonGorulmeMs = simdi;
      if (durum.testAktif) durum.kutuGoruldu = true;
    } else if (durum.testAktif && durum.gorev === 'butun' && durum.kutuGoruldu && bulunan[ID_ROBOT]
        && simdi - durum.kutuSonGorulmeMs > 1500) {
      // Robot görünürken kutu 1,5 s boyunca yoksa düşmüş say
      durum.kutuDustu = true;
    }
    if (durum.testAktif) {
      durum.testKare++;
      if (bulunan[ID_ROBOT]) durum.robotGorulenKare++;
    }
    if (!durum.kalibModu) {
      const ids = etiketler.map((m) => m.id);
      el('ayarDurum').textContent = ids.length ? `Görülen etiket: ${ids.join(', ')}` : 'Etiket aranıyor…';
    }
    if (bulunan[ID_ROBOT]) metrikleriGuncelle();
  }

  // Seçilen noktanın en parlak %10'u: küçük LED çevresindeki zeminden etkilenmez
  function ledParlakligi(video) {
    const cv = el('sahne');
    if (!durum.ledCv) {
      durum.ledCv = document.createElement('canvas');
      durum.ledCv.width = durum.ledCv.height = 24;
    }
    const c = durum.ledCv.getContext('2d', { willReadFrequently: true });
    const k = video.videoWidth / cv.width;
    c.drawImage(video, (durum.ledNokta.x - 12) * k, (durum.ledNokta.y - 12) * k, 24 * k, 24 * k, 0, 0, 24, 24);
    const d = c.getImageData(0, 0, 24, 24).data;
    const l = [];
    for (let i = 0; i < d.length; i += 4) l.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    l.sort((a, b) => b - a);
    return l.slice(0, 58).reduce((a, b) => a + b, 0) / 58;
  }

  function ledOku(video) {
    if (!durum.ledNokta) return;
    const p = ledParlakligi(video);
    if (durum.ledNokta.bazLuma === null) {
      durum.ledNokta.bazLuma = p;
      if (p > 215) ipucuGoster('Seçilen nokta çok parlak, LED sönükken koyu bir arka planda tekrar seç');
    }
    durum.ledAcik = (p - durum.ledNokta.bazLuma) > 40;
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

  // --- Hareket & metrik güncelleme (yeni etiket konumu geldikçe) ---
  const ortanca = (dizi) => [...dizi].sort((a, b) => a - b)[Math.floor(dizi.length / 2)];
  const onIsaret = () => (el('onYonu').value === 'sol' ? -1 : 1);

  function metrikleriGuncelle() {
    const rb = durum.robot;
    if (!rb) return;
    const t = rb.sonMs / 1000;
    // 1 m ayarı yapıldıysa yatay konum ondan, yoksa etiket boyutundan gelir
    const ham = durum.pikselBasinaMetre
      ? { X: rb.x * durum.pikselBasinaMetre, Z: 0 }
      : { X: rb.xM, Z: rb.zM };
    durum.pencere.push(ham);
    if (durum.pencere.length > 5) durum.pencere.shift();
    const k = { X: ortanca(durum.pencere.map((q) => q.X)), Z: ortanca(durum.pencere.map((q) => q.Z)) };
    durum.iz3.push({ t, ...k, en: rb.en });
    while (durum.iz3.length > 2 && t - durum.iz3[0].t > 0.7) durum.iz3.shift();
    const once = durum.iz3[0];
    const dX = k.X - once.X;
    const dZ = k.Z - once.Z;
    // Derinlik ölçümü daha gürültülü olduğu için daha az ağırlık alır
    const yerDegisim = Math.hypot(dX, dZ * 0.5);
    const donus = Math.abs(rb.en - once.en) > 0.18 || durum.eldivenKomut === 'sola' || durum.eldivenKomut === 'saga';

    let hareket = 'Statik denge';
    let yon = '–';
    if (durum.dustu || Math.abs(durum.egim) > 14) hareket = 'Düştü';
    else if (Math.abs(durum.egim) > 6) hareket = 'Toparlanıyor';
    else if (yerDegisim > 0.05) {
      hareket = 'Hareket ediyor';
      if (Math.abs(dX) >= Math.abs(dZ) * 0.5) yon = Math.sign(dX) === onIsaret() ? 'İleri' : 'Geri';
      else yon = (dZ < 0) === (onIsaret() > 0) ? 'Sağ' : 'Sol';
    } else if (donus) {
      hareket = 'Dönüyor';
      if (durum.eldivenKomut === 'sola') yon = 'Sol';
      if (durum.eldivenKomut === 'saga') yon = 'Sağ';
    }
    durum.hareketDurumu = hareket;
    durum.yonDurumu = yon;

    if (durum.testAktif) {
      const ppm = durum.pikselBasinaMetre ? 1 / durum.pikselBasinaMetre : rb.pxBoyut / (durum.etiketMm / 1000);
      const simdiki = { x: rb.x, y: rb.y, X: k.X, Z: k.Z, ppm };
      if (!durum.baslangicRobot) {
        durum.baslangicRobot = simdiki;
        durum.yolNokta = simdiki;
      }
      const adim = Math.hypot(k.X - durum.yolNokta.X, k.Z - durum.yolNokta.Z);
      if (adim > 0.04) {
        durum.alinanYolM += adim;
        durum.yolNokta = simdiki;
        durum.iz.push({ x: rb.x, y: rb.y });
        if (durum.iz.length > 260) durum.iz.shift();
      }
      durum.netYolM = Math.hypot(k.X - durum.baslangicRobot.X, k.Z - durum.baslangicRobot.Z);
      durum.oncekiRobot = simdiki;
      if (hareket === 'Hareket ediyor') durum.sonHareketS = durum.testSureS;
    }

    // Uzaklık robot etiketinin boyuna oranlanır, kameraya yaklaşmak düşme sayılmaz
    if (durum.testAktif && durum.kutu && durum.kutu.sonMs === rb.sonMs) {
      const oran = mesafe(rb, durum.kutu) / rb.pxBoyut;
      if (durum.kutuIlkOran === null) durum.kutuIlkOran = oran;
      else if (oran > durum.kutuIlkOran + 0.9) durum.kutuDustu = true;
    }
  }

  // Gerçek testte her karede: kopma, eldiven komutu, robot konumu, şarj başlangıcı
  function gercekTestIzle() {
    if (!durum.testAktif || durum.kaynak === 'sim') return;
    const simdi = Date.now();
    const kopma = (simdi - Math.max(durum.sonPaketMs, durum.testBaslangicMs)) / 1000;
    if (kopma > durum.maxKopmaS) durum.maxKopmaS = kopma;
    if (durum.bagli) durum.gorulenKomutlar.add(durum.eldivenKomut);

    const t = (simdi - durum.testBaslangicMs) / 1000;
    const g = durum.konumGecmisi;
    if (durum.robot && simdi - durum.robot.sonMs < 500 && durum.robot.sonMs !== durum.sonKonumMs) {
      durum.sonKonumMs = durum.robot.sonMs;
      g.push({ t, x: durum.robot.x, y: durum.robot.y, boyut: durum.robot.pxBoyut });
    }

    const sarj = durum.sarjOluyor || durum.ledAcik;
    if (!sarj) { durum.sarjKapaliGoruldu = true; return; }
    if (durum.sarjBaslamaS !== null || !durum.sarjKapaliGoruldu) return;
    const son = g[g.length - 1];
    if (!son || t - son.t > 2) return; // robot görünmüyorsa süre ölçülemez
    let varis = 0;
    for (let i = g.length - 1; i >= 0; i--) {
      if (mesafe(g[i], son) > son.boyut * 1.2) { varis = g[i + 1].t; break; }
    }
    durum.sarjBaslamaS = t - varis;
    durum.sarjTespitS = t;
    durum.olaylar.push({ t: Number(t.toFixed(2)), olay: 'sarj_basladi', varis: Number(varis.toFixed(2)) });
  }

  // Şartname: uygulama bitiş koşulunu kendisi de algılayabilmeli
  function otomatikBitir() {
    if (!durum.testAktif || durum.kaynak !== 'kamera') return;
    const t = durum.testSureS;
    const g = durum.gorev;
    const sarjBitti = durum.sarjTespitS !== null && t - durum.sarjTespitS >= 3;
    const bitti = (g === 'statik' && t >= 30.5)
      || (g === 'yon' && ((durum.netYolM >= 0.8 && durum.hareketDurumu === 'Statik denge' && t - durum.sonHareketS >= 3.5) || t >= 45))
      || (g === 'sarj' && (sarjBitti || t >= 90))
      || (g === 'butun' && (sarjBitti || t >= 300));
    if (bitti) testiBitir();
  }

  // Kayıt görüntüsü: kamera + etiket çerçeveleri + ölçülen değerler
  function kayitKaresiCiz() {
    if (!durum.testAktif || durum.kaynak !== 'kamera' || !durum.kayitCv) return;
    const cv = el('sahne');
    const c = durum.kayitCv.getContext('2d');
    const W = durum.kayitCv.width;
    const H = durum.kayitCv.height;
    c.drawImage(el('videoKaynak'), 0, 0, W, H);
    c.drawImage(cv, 0, 0, W, H);
    c.fillStyle = 'rgba(0,0,0,0.65)';
    c.fillRect(0, 0, W, 34);
    c.fillStyle = '#fff';
    c.font = '600 18px system-ui, sans-serif';
    const sarj = durum.sarjOluyor || durum.ledAcik ? 'şarj var' : 'şarj yok';
    c.fillText(`${GOREV_BILGI[durum.gorev].ad}  ${bicim(durum.testSureS, 1)} s  eğim ${bicim(durum.egim, 1)}°  ${sarj}  ${durum.hareketDurumu} ${durum.yonDurumu}  yol ${bicim(durum.netYolM, 2)} m  ${new Date().toLocaleString('tr-TR')}`, 10, 23, W - 20);
  }

  // --- HUD ve sahne çizimi ---
  function sahneCiz() {
    const cv = el('sahne');
    const ctx = cv.getContext('2d');
    const W = cv.width;
    const H = cv.height;

    ctx.clearRect(0, 0, W, H);

    // --- AR ölçüm katmanı (kamerada ve simülasyonda videoya gömülü!) ---
    if (durum.baslangicRobot && durum.gorev === 'yon') {
      const mPx = durum.baslangicRobot.ppm;
      const yon = onIsaret() * (durum.beklenenYon === 'geri' ? -1 : 1);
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
      const olcek = Math.max(1, W / (cv.clientWidth || W)); // küçük ekranda yazıyı büyüt
      ctx.strokeStyle = renk;
      ctx.lineWidth = 2 * olcek;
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

      // Etiket adı ve kameraya uzaklığı
      const yazi = `${ad} ${bicim(m.zM || 0, 1)} m`;
      ctx.font = `600 ${Math.round(11 * olcek)}px system-ui, sans-serif`;
      const wTxt = ctx.measureText(yazi).width + 8 * olcek;
      const bx = Math.max(4, Math.min(W - wTxt - 4, m.x - wTxt / 2));
      const by = Math.max(4, m.y - (m.pxBoyut / 2) - 22 * olcek);
      ctx.fillStyle = 'rgba(20, 21, 23, 0.85)';
      ctx.fillRect(bx, by, wTxt, 16 * olcek);
      ctx.fillStyle = renk;
      ctx.fillText(yazi, bx + 4 * olcek, by + 12 * olcek);
      ctx.restore();
    }

    if (durum.robot && durum.robot.koseler) arucoCerceveCiz(durum.robot, '#5bb0f0', 'Robot');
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
    el('gorevEtiket').textContent = GOREV_BILGI[durum.gorev].ad;
    el('cSure').textContent = durum.kaynak === 'sim'
      ? `${bicim(durum.testSureS, 1)} / ${hedefSure} s`
      : `${bicim(durum.testSureS, 1)} s`;
    const dolgu = el('ilerlemeDolgu');
    if (dolgu) {
      const hedef = durum.kaynak === 'sim' ? hedefSure : (durum.gorev === 'statik' ? 30 : 0);
      const yuzde = hedef ? Math.min(100, (durum.testSureS / hedef) * 100) : 0;
      dolgu.style.width = `${yuzde}%`;
    }
    el('kayitSure').textContent = saatStr(durum.testSureS);
    let uzaklik = '';
    if (durum.testAktif || durum.testSureS > 0) uzaklik = `Yol ${bicim(durum.netYolM, 2)} m`;
    else if (durum.kaynak === 'kamera' && durum.robot) uzaklik = `Robot ${bicim(durum.robot.zM, 1)} m uzakta`;
    else if (durum.kaynak === 'kamera') uzaklik = 'Robot etiketi aranıyor';
    el('cNet').textContent = uzaklik;
    el('cKutu').textContent = durum.kutuDustu ? 'Kutu düştü' : (durum.kutu ? 'Kutu yerinde' : '');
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
    el('eKomut').textContent = durum.eldivenPaketNo > 0 ? (komutAd[k] || 'Dur') : '–';
    el('eAcilar').textContent = `${Math.round(durum.eldivenPitch)}° / ${Math.round(durum.eldivenRoll)}°`;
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
    } else if (durum.kaynak === 'kamera') {
      const v = el('videoKaynak');
      if (v.readyState >= 2 && v.videoWidth) {
        const c = el('sahne');
        const olcek = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
        const cw = Math.round(v.videoWidth * olcek);
        const ch = Math.round(v.videoHeight * olcek);
        if (c.width !== cw || c.height !== ch) {
          c.width = cw;
          c.height = ch;
          durum.ledNokta = null;
          durum.pikselBasinaMetre = null;
        }
        if (durum.testAktif) durum.testSureS = (Date.now() - durum.testBaslangicMs) / 1000;
        if (v.currentTime !== durum.sonVideoZaman) {
          durum.sonVideoZaman = v.currentTime;
          ledOku(v);
          kareGonder(v);
        }
      }
      gercekTestIzle();
      sahneCiz();
      kayitKaresiCiz();
      otomatikBitir();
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
    durum.kutuIlkOran = null;
    durum.kutuGoruldu = false;
    durum.yolNokta = null;
    durum.pencere = [];
    durum.iz3 = [];
    durum.sonHareketS = 0;
    durum.robotGorulenKare = 0;
    durum.testKare = 0;
    durum.sarjTespitS = null;
    durum.sonKonumMs = 0;
    durum.konumGecmisi = [];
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
    if (durum.kaynak === 'kamera') {
      if (!durum.robot) { ipucuGoster('Robot etiketi görünmüyor, kadraja al'); return; }
      if ((durum.gorev === 'sarj' || durum.gorev === 'butun') && !durum.ledNokta) {
        ipucuGoster('Önce "LED seç" ile istasyondaki sönük LED’e dokun'); return;
      }
    }
    ipucuGoster('');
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
    durum.durtmeGoruldu = false;
    durum.testteDustu = false;
    durum.testteVeri = false;
    durum.sarjKapaliGoruldu = false;
    durum.pkSifirlandi = false;
    if (durum.baglantiTipi === 'wifi') {
      // Robotun tepe eğim sayacını sıfırla, önceki denemeler bu teste karışmasın
      robotFetch(`${durum.wifiUrl.replace(/\/+$/, '')}/api/cmd?c=pk0`, 1500)
        .then(() => { durum.pkSifirlandi = true; })
        .catch(() => {});
    }
    durum.olaylar = [{ t: 0, olay: 'test_basladi', gorev: durum.gorev }];
    durum.testSonuc = null;
    durum.hareketDurumu = 'Dengede';
    el('sonucKart').hidden = true;
    el('rozetKayit').hidden = false;

    // Video kaydı (3B simülasyonda WebGL canvas, kamerada 2D HUD canvas)
    durum.kayitParcalari = [];
    try {
      let hedefCv = durum.sim3d && durum.sim3d.canvas;
      if (durum.kaynak === 'kamera') {
        if (!durum.kayitCv) durum.kayitCv = document.createElement('canvas');
        durum.kayitCv.width = el('sahne').width;
        durum.kayitCv.height = el('sahne').height;
        hedefCv = durum.kayitCv;
      }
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
    const baglantiTamam = durum.testteVeri && durum.maxKopmaS <= 2.0;

    if (durum.baglantiTipi !== 'sim') {
      olcutler.push({
        ad: 'Kablosuz bağlantı (≤ 2 s kopma)',
        deger: durum.testteVeri ? `${bicim(durum.maxKopmaS, 1)} s` : 'Robottan veri gelmedi',
        tamam: baglantiTamam,
      });
    }

    if (g === 'statik') {
      const sureTamam = durum.testSureS >= 30.0;
      const veriVar = durum.baglantiTipi === 'sim' || durum.testteVeri;
      const dengeTamam = veriVar && !durum.testteDustu && durum.maxEgimDeg < 15;
      if (durum.kaynak === 'kamera') {
        const oran = durum.testKare ? durum.robotGorulenKare / durum.testKare : 0;
        olcutler.push({ ad: 'Robot kamerada izlendi', deger: `%${Math.round(oran * 100)}`, tamam: oran >= 0.5 });
      }
      olcutler.push({ ad: 'Süre (≥ 30 s)', deger: `${bicim(durum.testSureS, 1)} s`, tamam: sureTamam });
      olcutler.push({ ad: 'Devrilmeden denge', deger: `tepe ${bicim(durum.maxEgimDeg, 1)}°`, tamam: dengeTamam });
      olcutler.push({ ad: '±10° toparlanma', deger: durum.toparlanmaGoruldu ? 'Toparlandı' : 'Denenmedi', bilgi: true });
    } else if (g === 'yon') {
      // Simülasyon gidiş-dönüş yapar, gerçek testte tek yönde 0,8–1,2 m istenir
      const yol = durum.kaynak === 'sim' ? durum.alinanYolM : durum.netYolM;
      const mesafeTamam = yol >= 0.8 && yol <= (durum.kaynak === 'sim' ? 2.4 : 1.2);
      const sonKonum = durum.oncekiRobot;
      const yonTamam = durum.kaynak === 'sim'
        ? (durum.gorulenKomutlar.has('ileri') && durum.gorulenKomutlar.has('geri'))
        : (durum.netYolM >= 0.2 && Boolean(sonKonum)
          && Math.abs(sonKonum.X - durum.baslangicRobot.X) >= 0.5 * durum.netYolM
          && (Math.sign(sonKonum.X - durum.baslangicRobot.X) === onIsaret() ? 'ileri' : 'geri') === durum.beklenenYon);
      olcutler.push({ ad: durum.kaynak === 'sim' ? 'Gidiş-dönüş yolu' : 'Kat edilen mesafe (0,8–1,2 m)', deger: `${bicim(yol, 2)} m`, tamam: mesafeTamam });
      olcutler.push({ ad: 'İleri/geri yön kontrolü', deger: yonTamam ? 'Doğru' : 'Eksik', tamam: yonTamam });
    } else if (g === 'sarj') {
      const sarjSure = durum.sarjBaslamaS;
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
      const kutuGorulmedi = durum.kaynak !== 'sim' && !durum.kutuGoruldu;
      const kutuTamam = !durum.kutuDustu && !kutuGorulmedi;
      const yolTamam = durum.alinanYolM >= 0.8;
      const komutSayi = durum.gorulenKomutlar.size;
      const sarjSure = durum.sarjBaslamaS !== null && durum.simDockAn !== null
        ? Math.max(0.1, durum.sarjBaslamaS - durum.simDockAn)
        : durum.sarjBaslamaS;
      const sarjTamam = sarjSure !== null && sarjSure <= 5.0;
      const egimTamam = (durum.baglantiTipi === 'sim' || durum.testteVeri) && !durum.testteDustu && durum.maxEgimDeg < 15;
      olcutler.push({ ad: 'İlaç kutusu düşmedi', deger: durum.kutuDustu ? 'Düştü' : (kutuGorulmedi ? 'Görülmedi' : 'Sabit'), tamam: kutuTamam });
      olcutler.push({ ad: 'Toplam görev yolu (≥ 0,8 m)', deger: `${bicim(durum.alinanYolM, 2)} m`, tamam: yolTamam });
      olcutler.push({ ad: 'Eldiven komutları (5/5)', deger: `${komutSayi}/5 komut`, bilgi: true });
      olcutler.push({ ad: 'Şarj başlangıcı (≤ 5 s)', deger: sarjSure !== null ? `${bicim(sarjSure, 1)} s` : 'Başlamadı', tamam: sarjTamam });
      olcutler.push({ ad: 'Robot devrilmedi', deger: `tepe ${bicim(durum.maxEgimDeg, 1)}°`, tamam: egimTamam });
    }

    const gecti = olcutler.every((o) => o.bilgi || o.tamam);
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
      videoOzet: sonuc.videoOzet || null,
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
    gercekTestIzle();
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
    const mr = durum.mediaRecorder;
    if (mr && mr.state !== 'inactive') {
      await new Promise((bitti) => { mr.onstop = bitti; mr.stop(); });
      if (durum.kayitParcalari.length) {
        const blob = new Blob(durum.kayitParcalari, { type: 'video/webm' });
        const ozet = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
        tamSonuc.videoOzet = Array.from(new Uint8Array(ozet)).map((b) => b.toString(16).padStart(2, '0')).join('');
        if (durum.sonVideoUrl) URL.revokeObjectURL(durum.sonVideoUrl);
        durum.sonVideoUrl = URL.createObjectURL(blob);
        const a = el('btnVideoIndir');
        a.href = durum.sonVideoUrl;
        a.download = `cdtp_${tamSonuc.gorev}_${Date.now()}.webm`;
        a.hidden = false;
      }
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
      li.className = o.bilgi ? 'bilgi' : (o.tamam ? 'tamam' : 'eksik');
      li.innerHTML = `<span>${o.bilgi ? '•' : (o.tamam ? '✓' : '✗')} ${o.ad}</span><strong>${o.deger}</strong>`;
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
    const menu = el('menuDialog');
    el('btnWifi').addEventListener('click', () => { wifiBaglan(); menu.close(); });
    ['btnMenu', 'btnBaglanti', 'btnBosBaglan'].forEach((id) => el(id).addEventListener('click', () => menu.showModal()));
    el('btnMenuKapat').addEventListener('click', () => menu.close());
    ['btnKamera', 'btnSim', 'btnKalib', 'btnBle', 'btnWifiBaglan'].forEach((id) => el(id).addEventListener('click', () => menu.close()));
    el('btnSensor').addEventListener('click', () => { el('sensorPanel').hidden = !el('sensorPanel').hidden; });
    el('btnSonucKapat').addEventListener('click', () => { el('sonucKart').hidden = true; });
    el('onYonu').value = localStorage.getItem('cdtp_on_yonu') || 'sag';
    el('onYonu').addEventListener('change', () => localStorage.setItem('cdtp_on_yonu', el('onYonu').value));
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
        el('sonucKart').hidden = true;
        ipucuGoster('');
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
      if (durum.kaynak !== 'kamera') return;
      durum.kalibModu = 'kalib1';
      durum.kalibNokta1 = null;
      ipucuGoster('Yerdeki 1 m şeridin ilk ucuna dokun');
    });

    el('btnLedSec').addEventListener('click', () => {
      if (!durum.kaynak) return;
      durum.kalibModu = 'led';
      el('btnLedSec').classList.add('secili');
      ipucuGoster('İstasyondaki sönük şarj LED’ine dokun');
    });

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
    // Görüntü ekrana oranı korunarak sığdırılıyor, kenar boşluklarını hesaba kat
    const olcek = Math.min(r.width / cv.width, r.height / cv.height);
    const x = (ev.clientX - r.left - (r.width - cv.width * olcek) / 2) / olcek;
    const y = (ev.clientY - r.top - (r.height - cv.height * olcek) / 2) / olcek;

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
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  egimGrafigiCiz();
  eldivenPadCiz();
  kayitListesiniCiz();
  ustDurumGuncelle();
})();
