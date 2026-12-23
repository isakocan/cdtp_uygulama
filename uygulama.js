/* Robot hakemi: kamerayla ArUco takibi, robottan Wi-Fi verisi, görev kararı ve kayıt. */
'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const ID_ROBOT = 0, ID_KUTU = 1, ID_ISTASYON = 2;
  const ETIKET_M = { 0: 0.05, 1: 0.04, 2: 0.05 };
  const LED_YERI = { u: 0, v: 1 }; // çıktıdaki kart: LED, istasyon etiketinin merkezinden bir etiket boyu aşağıda
  const KAYIT_ANAHTAR = 'cdtp_hakem_kayitlari';
  const GOREV = {
    denge: { ad: 'Denge', kayit: 'statik' },
    yon: { ad: 'Yön', kayit: 'yon' },
    sarj: { ad: 'Şarj', kayit: 'sarj' },
    tam: { ad: 'Tam görev', kayit: 'butun' },
  };

  const video = $('video');
  const katman = $('katman');
  const bicim = (s, b = 1) => (Number.isFinite(s) ? s.toFixed(b).replace('.', ',') : '–');
  const mesafe = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const ortanca = (d) => [...d].sort((a, b) => a - b)[Math.floor(d.length / 2)];

  const durum = {
    gorev: 'denge', demo: false, kamera: false, stream: null,
    wifiUrl: 'http://192.168.4.1', wifiNesil: 0, bagli: false, sonPaketMs: 0, paketler: [],
    veri: {}, egim: 0, egimIzi: [], sarjVerisi: false,
    robot: null, kutu: null, istasyon: null,
    ledNokta: null, ledAcik: false, ledSayac: 0,
    test: null,
    onYonu: localStorage.getItem('cdtp_on_yonu') || 'sag', hedefYon: 'ileri',
  };

  const sarjVar = () => durum.sarjVerisi || durum.ledAcik;
  const bagliMi = () => durum.bagli && Date.now() - durum.sonPaketMs < 2500;
  const onIsaret = () => (durum.demo || durum.onYonu === 'sag' ? 1 : -1);
  const hedefYon = () => (durum.demo ? 'ileri' : durum.hedefYon);

  /* ---------------- Robot verisi ---------------- */
  function veriIsle(d) {
    const simdi = Date.now();
    durum.veri = d;
    durum.egim = Number(d.p) || 0;
    durum.sarjVerisi = Boolean(d.chg);
    durum.bagli = true;
    durum.sonPaketMs = simdi;
    durum.paketler.push(simdi);
    while (simdi - durum.paketler[0] > 4000) durum.paketler.shift();
    durum.egimIzi.push(durum.egim);
    if (durum.egimIzi.length > 90) durum.egimIzi.shift();

    const t = durum.test;
    if (!t) return;
    t.veriGeldi = true;
    let tepe = Math.abs(durum.egim);
    if (t.pkSifir && d.pk !== undefined) tepe = Math.max(tepe, Math.abs(Number(d.pk) || 0));
    t.tepeEgim = Math.max(t.tepeEgim, tepe);
    if (d.arm === 0) t.dustu = true;
    if (Math.abs(durum.egim) >= 7.5) t.itildi = true;
    else if (t.itildi && Math.abs(durum.egim) <= 3.5) t.toparlandi = true;
  }

  // HTTPS sayfadan robotun http adresine gitmek için Chrome'un yerel ağ izni gerekir
  function robotFetch(yol, sureMs) {
    const url = durum.wifiUrl.replace(/\/+$/, '') + yol;
    const ctrl = new AbortController();
    const z = setTimeout(() => ctrl.abort(), sureMs);
    const ayar = { signal: ctrl.signal };
    if (!/\/\/(localhost|127\.)/.test(url)) ayar.targetAddressSpace = 'local';
    return fetch(url, ayar).finally(() => clearTimeout(z));
  }

  async function wifiDongu(nesil, ilk) {
    try {
      const r = await robotFetch('/api/status', ilk ? 30000 : 900); // ilk istekte izin penceresi çıkabilir
      if (!r.ok) throw new Error('http');
      const d = await r.json();
      if (nesil !== durum.wifiNesil) return;
      veriIsle(d);
      $('baglanNot').textContent = '';
      if ($('baglanDialog').open) $('baglanDialog').close();
      ilk = false;
    } catch (_) {
      if (nesil !== durum.wifiNesil) return;
      durum.bagli = false;
      $('baglanNot').textContent = 'Robot yanıt vermiyor. Telefon BalanceBot ağında mı, izin verildi mi?';
    }
    setTimeout(() => { if (nesil === durum.wifiNesil) wifiDongu(nesil, ilk); }, 200);
  }

  function wifiBaglan() {
    durum.wifiNesil++;
    durum.wifiUrl = $('adres').value.trim() || 'http://192.168.4.1';
    $('baglanNot').textContent = 'Robot aranıyor…';
    wifiDongu(durum.wifiNesil, true);
  }

  function verileriTemizle() {
    Object.assign(durum, { veri: {}, egim: 0, egimIzi: [], sarjVerisi: false, bagli: false, sonPaketMs: 0, paketler: [] });
  }

  /* ---------------- Kamera ve etiketler ---------------- */
  let isci = null, isciMesgul = false, algilaUzun = 1280, gonderimMs = 0, ekranKilidi = null;
  const isTuvali = document.createElement('canvas');
  const isCtx = isTuvali.getContext('2d', { willReadFrequently: true });
  const kare = document.createElement('canvas'); // algılayıcıya giden karenin kopyası
  const kareCtx = kare.getContext('2d');
  const ledTuvali = document.createElement('canvas');
  ledTuvali.width = ledTuvali.height = 24;
  const ledCtx = ledTuvali.getContext('2d', { willReadFrequently: true });

  function isciBaslat() {
    if (isci) return;
    isci = new Worker('algila_isci.js?v=12');
    isci.onmessage = (e) => { isciMesgul = false; etiketleriIsle(e.data); };
    isci.onerror = () => { isciMesgul = false; };
  }

  async function akisBagla(stream) {
    durum.stream = stream;
    video.srcObject = stream;
    await video.play();
    durum.kamera = true;
    isciBaslat();
  }

  async function kameraAc() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      if ($('ekranOlcum').hidden || durum.demo) { stream.getTracks().forEach((t) => t.stop()); return; }
      await akisBagla(stream);
      durum.kameraHatasi = false;
      if (navigator.wakeLock) navigator.wakeLock.request('screen').then((k) => { ekranKilidi = k; }).catch(() => {});
    } catch (_) {
      durum.kameraHatasi = true;
    }
  }

  function kameraKapat() {
    if (durum.stream) durum.stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    Object.assign(durum, { stream: null, kamera: false, robot: null, kutu: null, istasyon: null, ledNokta: null, ledAcik: false, ledSayac: 0 });
    if (ekranKilidi) { ekranKilidi.release().catch(() => {}); ekranKilidi = null; }
    katman.getContext('2d').clearRect(0, 0, katman.width, katman.height);
  }

  // Algılayıcı meşgulse kare atlanır, görüntü beklemez
  function kareGonder() {
    if (!isci || isciMesgul) return;
    const olcek = Math.min(1, algilaUzun / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoWidth * olcek);
    const h = Math.round(video.videoHeight * olcek);
    if (isTuvali.width !== w || isTuvali.height !== h) { isTuvali.width = w; isTuvali.height = h; }
    if (kare.width !== katman.width || kare.height !== katman.height) { kare.width = katman.width; kare.height = katman.height; }
    kareCtx.drawImage(video, 0, 0, kare.width, kare.height);
    isCtx.drawImage(kare, 0, 0, w, h);
    const veri = isCtx.getImageData(0, 0, w, h).data;
    isciMesgul = true;
    gonderimMs = Date.now();
    isci.postMessage({ veri, w, h }, [veri.buffer]);
  }

  function etiketleriIsle({ etiketler, w, sureMs }) {
    if (!durum.kamera) return;
    if (sureMs > 140) algilaUzun = 960;
    else if (sureMs < 60) algilaUzun = 1280;
    const k = katman.width / w;
    const odak = 0.75 * Math.max(katman.width, katman.height);
    const bulunan = {};
    etiketler.forEach((m) => {
      const p = m.koseler.map((q) => ({ x: q.x * k, y: q.y * k }));
      const x = (p[0].x + p[1].x + p[2].x + p[3].x) / 4;
      const y = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
      const boy = Math.max(...p.map((q, i) => mesafe(q, p[(i + 1) % 4]))); // eğik bakışta kısalmayan kenar
      const dx = Math.max(...p.map((q) => q.x)) - Math.min(...p.map((q) => q.x));
      const dy = Math.max(...p.map((q) => q.y)) - Math.min(...p.map((q) => q.y));
      const olcek = ETIKET_M[m.id] / boy;
      if (bulunan[m.id] && bulunan[m.id].boy >= boy) return;
      bulunan[m.id] = { x, y, boy, kose: p, sonMs: gonderimMs, en: dx / (dy || 1), X: (x - katman.width / 2) * olcek, Z: odak * olcek };
    });
    const simdi = Date.now();
    [['robot', ID_ROBOT], ['kutu', ID_KUTU], ['istasyon', ID_ISTASYON]].forEach(([ad, id]) => {
      if (bulunan[id]) durum[ad] = bulunan[id];
      else if (durum[ad] && simdi - durum[ad].sonMs > 700) durum[ad] = null;
    });

    // LED'in yeri kendiliğinden bulunur. Başka yere takıldıysa görüntüde üstüne dokunmak yeterlidir
    if (!durum.ledNokta && durum.istasyon) durum.ledNokta = { ...LED_YERI, baz: null };
    ledOku();
    cizim();

    const t = durum.test;
    if (!t) return;
    t.kare++;
    const rb = bulunan[ID_ROBOT];
    if (rb) { t.robotKare++; robotOlc(t, rb); }
    const kutu = bulunan[ID_KUTU];
    if (kutu) {
      t.kutuGorulduMs = simdi;
      if (rb) {
        // Uzaklık robot etiketinin boyuna oranlanır, kameraya yaklaşmak düşme sayılmaz
        const oran = mesafe(rb, kutu) / rb.boy;
        if (t.kutuOran === null) t.kutuOran = oran;
        else if (oran > t.kutuOran + 0.9) t.kutuDustu = true;
      }
    } else if (rb && t.kutuGorulduMs && simdi - t.kutuGorulduMs > 2500) {
      t.kutuDustu = true;
    }
  }

  function robotOlc(t, rb) {
    const s = (rb.sonMs - t.baslangicMs) / 1000;
    if (s < 0) return;
    t.pencere.push({ X: rb.X, Z: rb.Z, en: rb.en });
    if (t.pencere.length > 5) t.pencere.shift();
    const k = { X: ortanca(t.pencere.map((q) => q.X)), Z: ortanca(t.pencere.map((q) => q.Z)), en: ortanca(t.pencere.map((q) => q.en)) };
    t.iz.push({ s, ...k });
    while (t.iz.length > 2 && s - t.iz[0].s > 1.5) t.iz.shift(); // robot saniyede 6 cm gider, kısa pencerede duruyor sanılır
    const once = t.iz[0];
    const dX = k.X - once.X;
    // Derinlik, etiket boyundan hesaplanır ve gürültülüdür: küçük değişim yok sayılır
    const dZ = Math.abs(k.Z - once.Z) > 0.065 ? k.Z - once.Z : 0;
    let hareket = 'Dik duruyor';
    if (t.dustu || Math.abs(durum.egim) > 14) hareket = 'Devrildi';
    else if (Math.abs(durum.egim) > 6) hareket = 'Toparlanıyor';
    else if (['LEFT', 'RIGHT'].includes(durum.veri.gcmd)) hareket = 'Dönüyor';
    else if (Math.hypot(dX, dZ) > 0.07) {
      if (Math.abs(dX) * 1.5 >= Math.abs(dZ)) hareket = Math.sign(dX) === onIsaret() ? 'İleri gidiyor' : 'Geri gidiyor';
      else hareket = (dZ < 0) === (onIsaret() > 0) ? 'Sağa gidiyor' : 'Sola gidiyor';
    } else if (Math.abs(k.en - once.en) > 0.18) hareket = 'Dönüyor';

    const yuruyor = hareket.endsWith('gidiyor');
    if (yuruyor) {
      // Hedefte bekleme: yol aldıktan sonra en az 4,5 s durup tekrar yürümek
      if (t.yol >= 0.3 && s - t.sonHareket >= 4.5) t.hedefBekledi = Math.max(t.hedefBekledi, s - t.sonHareket);
      t.sonHareket = s;
    }
    t.hareket = hareket;

    if (!t.ilk) { t.ilk = { ...k, x: rb.x, y: rb.y, ppm: rb.boy / ETIKET_M[0] }; t.adim = k; }
    // Yerinde dönerken görünen etiket yüzü değişir, bu yol sayılmaz
    if (hareket === 'Dönüyor') t.adim = k;
    else if (Math.hypot(k.X - t.adim.X, k.Z - t.adim.Z) > 0.04) {
      t.yol += Math.hypot(k.X - t.adim.X, k.Z - t.adim.Z);
      t.adim = k;
      t.cizgi.push({ x: rb.x, y: rb.y });
      if (t.cizgi.length > 200) t.cizgi.shift();
    }
    t.net = Math.hypot(k.X - t.ilk.X, k.Z - t.ilk.Z);
    t.dX = k.X - t.ilk.X;
    t.konumlar.push({ s, x: rb.x, y: rb.y, boy: rb.boy });
  }

  // Robot şu anki yerine ne zaman geldi?
  function varisAni(t) {
    const g = t.konumlar;
    const son = g[g.length - 1];
    if (!son) return null;
    for (let i = g.length - 1; i >= 0; i--) {
      if (mesafe(g[i], son) > son.boy * 1.2) return g[i + 1].s;
    }
    return 0;
  }
  // İstasyona gidiş bölümü: şarj görevinin tamamı, tam görevde hedefte bekledikten sonra istasyona 35 cm kalınca başlar
  function istasyonBolumu() {
    if (durum.gorev === 'sarj') return true;
    const t = durum.test;
    if (!t || t.gorev !== 'tam') return false;
    if (!t.istasyonBolumu && t.hedefBekledi && durum.robot && durum.istasyon) {
      t.istasyonBolumu = mesafe(durum.robot, durum.istasyon) / durum.robot.boy * ETIKET_M[0] < 0.35;
    }
    return Boolean(t.istasyonBolumu);
  }
  const eldivenKomutu = () => (istasyonBolumu() || !KOMUT[durum.veri.gcmd] ? 'STOP' : durum.veri.gcmd);
  const istasyonda = () => durum.robot && durum.istasyon && mesafe(durum.robot, durum.istasyon) < durum.robot.boy * 4.5;

  // LED'in yeri istasyon etiketine göre tutulur: istasyon ya da telefon kayarsa okuma noktası da kayar
  function ledSec(p) {
    const s = durum.istasyon;
    if (!s) return;
    const [a, b, , d] = s.kose;
    const ex = { x: b.x - a.x, y: b.y - a.y }, ey = { x: d.x - a.x, y: d.y - a.y };
    const det = ex.x * ey.y - ex.y * ey.x;
    const dx = p.x - s.x, dy = p.y - s.y;
    durum.ledNokta = { u: (dx * ey.y - dy * ey.x) / det, v: (dy * ex.x - dx * ex.y) / det, baz: null, x: p.x, y: p.y };
    durum.ledAcik = false;
    durum.ledSayac = 0;
  }

  function ledKonum(s, u, v) {
    const [a, b, , d] = s.kose;
    return { x: s.x + u * (b.x - a.x) + v * (d.x - a.x), y: s.y + u * (b.y - a.y) + v * (d.y - a.y) };
  }

  function parlaklik(p, kenar) {
    ledCtx.drawImage(kare, p.x - kenar / 2, p.y - kenar / 2, kenar, kenar, 0, 0, 24, 24);
    const d = ledCtx.getImageData(0, 0, 24, 24).data;
    const l = [];
    for (let i = 0; i < d.length; i += 4) l.push(Math.max(d[i], d[i + 1], d[i + 2])); // renkli LED de parlak sayılır
    l.sort((a, b) => b - a);
    return l.slice(0, 29).reduce((a, b) => a + b, 0) / 29; // en parlak %5: küçük LED kaybolmaz
  }

  function ledOku() {
    const n = durum.ledNokta, s = durum.istasyon;
    if (!n) return;
    if (s) Object.assign(n, ledKonum(s, n.u, n.v), { boy: s.boy, beyaz: ledKonum(s, 0, -0.58) });
    if (!n.boy) return;
    const kenar = Math.max(8, n.boy * 0.36); // siyah dairenin içinde kalır
    // Robot LED'in önünden geçerken son durum korunur
    if (durum.robot && mesafe(durum.robot, n) < durum.robot.boy * 0.8) return;
    const p = parlaklik(n, kenar);
    const ref = parlaklik(n.beyaz, Math.max(4, n.boy * 0.12)); // etiketin beyaz kenarı: ortam ışığı ölçüsü
    if (n.baz === null) { n.baz = p; n.refBaz = ref; }
    const acik = (p - n.baz) - (ref - n.refBaz) > 40;
    // Tek karelik parlamaya kanma. Süre ölçümü ilk yandığı karenin saatine göre yapılır
    if (acik === durum.ledAcik) { durum.ledSayac = 0; return; }
    if (durum.ledSayac === 0) durum.ledDegisimMs = gonderimMs;
    durum.ledSayac++;
    if (durum.ledSayac >= 2 && gonderimMs - durum.ledDegisimMs >= 200) {
      durum.ledAcik = acik;
      durum.ledAnMs = durum.ledDegisimMs;
      durum.ledSayac = 0;
    }
  }

  /* ---------------- Test akışı ---------------- */
  function hazirlik() {
    if (durum.demo) return [];
    const liste = [
      { ad: 'Robot bağlı', tamam: bagliMi(), soz: 'Önce robota bağlan', dugme: 'Robota bağlan', eylem: () => $('baglanDialog').showModal() },
      { ad: 'Kamera açık', tamam: durum.kamera, soz: durum.kameraHatasi ? 'Kameraya izin ver' : 'Kamerayı aç', dugme: 'Kamerayı aç', eylem: kameraAc },
      { ad: 'Robot görünüyor', tamam: Boolean(durum.robot), soz: 'Robotu kadraja al' },
    ];
    if (durum.gorev === 'sarj' || durum.gorev === 'tam') {
      liste.push({ ad: 'İstasyon görünüyor', tamam: Boolean(durum.ledNokta && durum.ledNokta.boy), soz: 'İstasyon etiketini kadraja al' });
    }
    if (durum.gorev === 'tam') liste.push({ ad: 'Kutu görünüyor', tamam: Boolean(durum.kutu), soz: 'İlaç kutusunu robota koy' });
    return liste;
  }

  function testiBaslat() {
    const t = {
      gorev: durum.gorev, demo: durum.demo, baslangicMs: Date.now(), sure: 0,
      kare: 0, robotKare: 0, pencere: [], iz: [], konumlar: [], cizgi: [], ilk: null,
      yol: 0, net: 0, dX: 0, hareket: 'Dik duruyor', sonHareket: 0, hedefBekledi: 0,
      tepeEgim: 0, dustu: false, itildi: false, toparlandi: false, veriGeldi: false, kopma: 0, pkSifir: false,
      sarjKapaliydi: !sarjVar(), sarjSure: null, sarjAni: null,
      kutuOran: null, kutuGorulduMs: 0, kutuDustu: false, parcalar: [], kaydedici: null,
    };
    durum.test = t;
    if (durum.ledNokta) Object.assign(durum.ledNokta, { baz: null });
    durum.ledAcik = false;
    if (durum.demo) Demo.testBasladi();
    else robotFetch('/api/cmd?c=pk0', 1500).then(() => { t.pkSifir = true; }).catch(() => {});
    try {
      t.tuval = document.createElement('canvas');
      t.tuval.width = katman.width + KAYIT_PANEL;
      t.tuval.height = Math.max(720, katman.height);
      kayitKaresi(t);
      const tur = ['video/mp4;codecs=avc1.640028', 'video/webm;codecs=vp9', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x));
      t.videoTuru = tur.split(';')[0];
      t.kaydedici = new MediaRecorder(t.tuval.captureStream(25), { mimeType: tur, videoBitsPerSecond: 6e6 });
      t.kaydedici.ondataavailable = (e) => { if (e.data.size) t.parcalar.push(e.data); };
      t.kaydedici.start();
    } catch (_) { t.kaydedici = null; }
  }

  function testiIzle() {
    const t = durum.test;
    const simdi = Date.now();
    t.sure = (simdi - t.baslangicMs) / 1000;
    t.kopma = Math.max(t.kopma, (simdi - Math.max(durum.sonPaketMs, t.baslangicMs)) / 1000);

    // Şarj süresi: robot istasyona vardıktan sonra şarjın başlaması
    if (!sarjVar()) t.sarjKapaliydi = true;
    else if (t.sarjAni === null && t.sarjKapaliydi) {
      const son = t.konumlar[t.konumlar.length - 1];
      if (son && t.sure - son.s < 2) {
        const an = durum.ledAcik ? (durum.ledAnMs - t.baslangicMs) / 1000 : t.sure;
        t.sarjSure = Math.max(0, an - varisAni(t));
        t.sarjAni = t.sure;
      }
    }

    const sarjBitti = t.sarjAni !== null && t.sure - t.sarjAni >= 2.5;
    const bitti = t.dustu
      || (t.gorev === 'denge' && t.sure >= 30.5)
      || (t.gorev === 'yon' && ((t.net >= 0.8 && t.hareket === 'Dik duruyor' && t.sure - t.sonHareket >= 3.5) || t.sure >= 45))
      || (t.gorev === 'sarj' && (sarjBitti || t.sure >= 90))
      || (t.gorev === 'tam' && (sarjBitti || t.sure >= 300));
    if (bitti) testiBitir();
  }

  function olcutler(t) {
    const o = [];
    const ekle = (ad, deger, tamam) => o.push({ ad, deger, tamam });
    const dik = t.veriGeldi && !t.dustu && t.tepeEgim < 15;
    ekle('Bağlantı kopmadı (en çok 2 s)', t.veriGeldi ? `${bicim(t.kopma)} s` : 'veri yok', t.veriGeldi && t.kopma <= 2);
    if (t.gorev === 'denge') {
      const oran = t.kare ? t.robotKare / t.kare : 0;
      ekle('Robot kamerada izlendi', `%${Math.round(oran * 100)}`, oran >= 0.5);
      ekle('30 saniye tamamlandı', `${bicim(t.sure)} s`, t.sure >= 30);
      ekle('Devrilmedi', `en çok ${bicim(t.tepeEgim)}°`, dik);
      if (t.toparlandi) ekle('İtilince toparlandı', 'evet', true);
    } else if (t.gorev === 'yon') {
      const yon = Math.sign(t.dX) === onIsaret() ? 'ileri' : 'geri';
      ekle('Gidilen mesafe (0,8–1,2 m)', `${bicim(t.net, 2)} m`, t.net >= 0.8 && t.net <= 1.2);
      ekle(`Yön ${hedefYon()}`, t.net >= 0.2 ? yon : 'gitmedi', t.net >= 0.2 && Math.abs(t.dX) >= 0.5 * t.net && yon === hedefYon());
      ekle('Devrilmedi', `en çok ${bicim(t.tepeEgim)}°`, dik);
    } else {
      if (t.gorev === 'tam') {
        const kutuYok = !t.kutuGorulduMs;
        ekle('Kutu düşmedi', kutuYok ? 'görülmedi' : (t.kutuDustu ? 'düştü' : 'yerinde'), !kutuYok && !t.kutuDustu);
        ekle('Hedefte 5 s bekledi', t.hedefBekledi ? `${bicim(t.hedefBekledi)} s` : 'beklemedi', t.hedefBekledi >= 4.5);
        ekle('Yol (en az 0,8 m)', `${bicim(t.yol, 2)} m`, t.yol >= 0.8);
        ekle('Devrilmedi', `en çok ${bicim(t.tepeEgim)}°`, dik);
      }
      ekle('Şarj 5 saniyede başladı', t.sarjSure === null ? 'başlamadı' : `${bicim(t.sarjSure)} s`, t.sarjSure !== null && t.sarjSure <= 5);
    }
    return o;
  }

  let videoUrl = null, sonKayit = null;
  async function testiBitir() {
    const t = durum.test;
    if (!t) return;
    t.sure = (Date.now() - t.baslangicMs) / 1000;
    durum.test = null;
    const liste = olcutler(t);
    const gecti = liste.every((x) => x.tamam);

    $('karar').textContent = gecti ? 'Geçti' : 'Kaldı';
    $('karar').className = `karar ${gecti ? 'gecti' : 'kaldi'}`;
    $('kararAlt').textContent = `${GOREV[t.gorev].ad}, ${bicim(t.sure)} saniye${t.demo ? '. Demo sonucu, kaydedilmez.' : ''}`;
    $('olcutler').replaceChildren(...liste.map((x) => {
      const li = document.createElement('li');
      li.className = x.tamam ? '' : 'eksik';
      const ad = document.createElement('span'); ad.textContent = x.ad;
      const deger = document.createElement('b'); deger.textContent = x.deger;
      li.append(ad, deger);
      return li;
    }));
    $('videoIndir').hidden = true;
    $('raporIndir').hidden = true;
    $('sonuc').hidden = false;

    let videoOzet = null;
    if (t.kaydedici && t.kaydedici.state !== 'inactive') {
      // Videonun sonunda sonuç 3 saniye görünür
      const son = { liste, gecti };
      for (let i = 0; i < 30; i++) { kayitKaresi(t, son); await new Promise((r) => setTimeout(r, 100)); }
      await new Promise((r) => { t.kaydedici.onstop = r; t.kaydedici.stop(); });
      if (t.parcalar.length) {
        const blob = new Blob(t.parcalar, { type: t.videoTuru });
        videoOzet = await ozetle(await blob.arrayBuffer());
        if (videoUrl) URL.revokeObjectURL(videoUrl);
        videoUrl = URL.createObjectURL(blob);
        Object.assign($('videoIndir'), { href: videoUrl, download: `hakem_${GOREV[t.gorev].kayit}_${Date.now()}.${t.videoTuru.slice(6)}`, hidden: false });
      }
    }
    if (t.demo) return;
    sonKayit = await kayitEkle({
      gorev: GOREV[t.gorev].kayit, gorevAd: GOREV[t.gorev].ad, sureS: Number(t.sure.toFixed(2)),
      yolM: Number(t.yol.toFixed(2)), maxEgimDeg: Number(t.tepeEgim.toFixed(2)), gecti, olcutler: liste, videoOzet,
    });
    $('raporIndir').hidden = false;
  }

  /* ---------------- Kayıtlar (SHA-256 zinciri) ---------------- */
  async function ozetle(veri) {
    const h = await crypto.subtle.digest('SHA-256', typeof veri === 'string' ? new TextEncoder().encode(veri) : veri);
    return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const kayitlar = () => { try { return JSON.parse(localStorage.getItem(KAYIT_ANAHTAR) || '[]'); } catch (_) { return []; } };

  async function kayitEkle(govde) {
    const liste = kayitlar();
    const tam = { sira: liste.length + 1, zaman: new Date().toISOString(), ...govde, oncekiOzet: liste.length ? liste[liste.length - 1].ozet : '0'.repeat(64) };
    const kayit = { ...tam, ozet: await ozetle(JSON.stringify(tam)) };
    liste.push(kayit);
    localStorage.setItem(KAYIT_ANAHTAR, JSON.stringify(liste));
    return kayit;
  }

  async function zinciriDogrula() {
    let onceki = '0'.repeat(64);
    const liste = kayitlar();
    for (const k of liste) {
      const { ozet, ...govde } = k;
      if (govde.oncekiOzet !== onceki || (await ozetle(JSON.stringify(govde))) !== ozet) {
        $('dogrulaNot').textContent = `${k.sira} numaralı kayıt değiştirilmiş.`;
        return;
      }
      onceki = ozet;
    }
    $('dogrulaNot').textContent = liste.length ? `${liste.length} kayıt kontrol edildi, hepsi sağlam.` : 'Kontrol edilecek kayıt yok.';
  }

  function raporIndir(k) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(k, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `hakem_${k.gorev}_${k.sira}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function kayitListesi() {
    const liste = kayitlar().reverse();
    if (!liste.length) { $('kayitlar').textContent = 'Henüz sonuç yok. Bir görevi tamamlayınca burada görünür.'; return; }
    $('kayitlar').replaceChildren(...liste.map((k) => {
      const satir = document.createElement('div');
      satir.className = 'kayit';
      const sol = document.createElement('div');
      sol.innerHTML = `<b class="${k.gecti ? 'gecti' : 'kaldi'}">${k.gecti ? 'Geçti' : 'Kaldı'}</b> ${k.gorevAd}<small>${new Date(k.zaman).toLocaleString('tr-TR')}</small>`;
      const indir = Object.assign(document.createElement('button'), { className: 'link', textContent: 'Raporu indir' });
      indir.onclick = () => raporIndir(k);
      satir.append(sol, indir);
      return satir;
    }));
  }

  /* ---------------- Ekran ---------------- */
  function cetvel(deger, max, hedefBas, hedefSon, sol, sag, sayi, birim) {
    $('olcu').hidden = false;
    $('sayi').textContent = sayi;
    $('birim').textContent = birim;
    $('dolu').style.width = `${Math.min(100, (deger / max) * 100)}%`;
    $('hedef').style.left = `${(hedefBas / max) * 100}%`;
    $('hedef').style.width = `${((hedefSon - hedefBas) / max) * 100}%`;
    $('cetvelSol').textContent = sol;
    $('cetvelSag').textContent = sag;
  }

  function panelGuncelle() {
    const t = durum.test;
    const g = durum.gorev;
    const liste = t ? [] : hazirlik();
    const eksik = liste.find((x) => !x.tamam);
    $('hazirlik').replaceChildren(...liste.map((x) => {
      const li = document.createElement('li');
      li.textContent = x.ad;
      li.className = x.tamam ? 'tamam' : '';
      return li;
    }));
    $('btnBitir').hidden = !t;
    $('btnBaslat').hidden = Boolean(t);
    $('yonAyar').hidden = Boolean(t) || g !== 'yon' || durum.demo;
    $('btnYon').textContent = `Gideceği yön: ${durum.hedefYon}`;
    $('btnOnYon').textContent = `Robotun önü: ${durum.onYonu === 'sag' ? 'sağda' : 'solda'}`;
    $('egimCip').textContent = bagliMi() || durum.demo ? `${bicim(durum.egim)}°` : 'Sensör';
    $('hareket').hidden = !t;
    $('demoRozet').hidden = !durum.demo;
    $('btnBakis').hidden = !durum.demo;

    eldivenGuncelle();
    cizelgeGuncelle();

    if (!t) {
      $('olcu').hidden = true;
      $('talimat').textContent = durum.demo ? Demo.adimAdi() : (eksik ? eksik.soz : 'Hazır. Testi başlat');
      $('btnBaslat').textContent = durum.demo ? 'Baştan oynat' : (eksik && eksik.dugme ? eksik.dugme : 'Testi başlat');
      $('btnBaslat').disabled = Boolean(eksik && !eksik.dugme);
      return;
    }

    $('hareket').textContent = t.hareket;
    let soz;
    if (g === 'denge') {
      soz = t.toparlandi ? 'Toparlandı, dik duruyor' : (t.sure > 10 ? 'İstersen hafifçe it, toparlanmasını ölçeyim' : 'Dokunma, dik dursun');
      cetvel(t.sure, 30, 29.6, 30, '0 s', '30 s', String(Math.floor(t.sure)), '/ 30 saniye');
    } else if (g === 'yon') {
      soz = t.net > 1.2 ? 'Fazla gitti, geri al' : (t.net >= 0.8 ? 'Yeşil bölgede, şimdi dur' : `${hedefYon() === 'ileri' ? 'İleri' : 'Geri'} sür`);
      cetvel(t.net, 1.5, 0.8, 1.2, '0', '1,5 m', bicim(t.net, 2), 'metre');
    } else if (g === 'sarj') {
      const bekleme = t.sarjSure !== null ? t.sarjSure : (istasyonda() ? t.sure - varisAni(t) : null);
      if (t.sarjSure !== null) soz = 'Şarj başladı';
      else soz = bekleme !== null ? 'Şarj bekleniyor' : 'İstasyona gidiyor';
      cetvel(bekleme || 0, 10, 0, 5, 'vardı', '10 s', bekleme === null ? '–' : bicim(bekleme), 'saniye, en çok 5 olmalı');
    } else {
      const durdu = !KOMUT[durum.veri.gcmd] && t.yol >= 0.3 && t.sure - t.sonHareket > 1 && !istasyonda();
      if (t.sarjSure !== null) soz = 'Şarj başladı';
      else if (istasyonda()) soz = 'Şarj bekleniyor';
      else if (istasyonBolumu()) soz = 'İstasyona gidiyor';
      else if (t.hedefBekledi) soz = 'Şimdi istasyona sür';
      else if (durdu) soz = t.sure - t.sonHareket >= 5 ? 'Tamam, istasyona sür' : `Bekle: ${Math.ceil(5 - (t.sure - t.sonHareket))} saniye`;
      else soz = 'Kutuyla hedefe sür';
      cetvel(t.yol, 1.5, 0.8, 1.5, '0', '1,5 m', bicim(t.yol, 2), 'metre yol');
    }
    if (!durum.robot) soz = 'Robot kadrajdan çıktı';
    else if (t.kutuDustu) soz = 'Kutu düştü';
    if ($('talimat').textContent !== soz) $('talimat').textContent = soz;
  }

  const KOMUT = { FORWARD: ['İleri', 'El öne eğik'], BACKWARD: ['Geri', 'El arkaya eğik'], LEFT: ['Sola dön', 'El sola yatık'], RIGHT: ['Sağa dön', 'El sağa yatık'] };
  function eldivenGuncelle() {
    const d = durum.veri;
    const goster = durum.demo || (bagliMi() && Boolean(d.gon));
    $('eldiven').hidden = !goster;
    if (!goster) return;
    const otomatik = Boolean(d.home);
    const komut = otomatik ? 'STOP' : eldivenKomutu();
    const [ad, soz] = otomatik ? ['Otomatik', 'Robot istasyonu kendisi arıyor'] : (KOMUT[komut] || ['Dur', 'El düz']);
    $('eKomut').textContent = ad;
    $('eSoz').textContent = soz;
    const one = { FORWARD: 1, BACKWARD: -1 }[komut] || 0;
    const yan = { LEFT: -1, RIGHT: 1 }[komut] || 0;
    const aci = (deger, yon) => (yon ? Math.sign(yon) * Math.min(45, Math.abs(Number(deger)) || 30) : 0);
    Eldiven3D.ayarla($('eEl'), aci(d.ep, one), aci(d.er, yan));
  }

  function cizelgeGuncelle() {
    $('cizelge').hidden = !durum.demo;
    if (!durum.demo) return;
    const t = Demo.saat();
    if (document.activeElement !== $('sar')) $('sar').value = t;
    [...$('adimlar').children].forEach((b) => b.classList.toggle('simdi', t >= Number(b.dataset.bas) && t < Number(b.dataset.son)));
  }

  // Çubuğu kaydırınca ölçüm durur, o an incelenir
  function demoSar(t) {
    const test = durum.test;
    durum.test = null;
    if (test && test.kaydedici && test.kaydedici.state !== 'inactive') test.kaydedici.stop();
    Demo.sar(t);
    veriIsle(Demo.telemetri());
    panelGuncelle();
  }

  function sensorGuncelle() {
    if ($('sensor').hidden) return;
    const veriVar = bagliMi() || durum.demo;
    $('sensorYok').hidden = veriVar;
    $('grafik').hidden = !veriVar;
    $('sensor').querySelector('dl').hidden = !veriVar;
    const d = durum.veri;
    const komut = { FORWARD: 'ileri', BACKWARD: 'geri', LEFT: 'sola', RIGHT: 'sağa' }[eldivenKomutu()] || 'dur';
    $('sEgim').textContent = `${bicim(durum.egim)}°`;
    $('sSarj').textContent = sarjVar() ? 'var' : 'yok';
    $('sPil').textContent = Number(d.bat) >= 0 && d.bat !== undefined ? `%${d.bat}` : '–';
    $('sPwm').textContent = `${d.pwml ?? '–'} / ${d.pwmr ?? '–'}`;
    $('sEldiven').textContent = d.gon ? komut : 'bağlı değil';
    const p = durum.paketler;
    $('sHz').textContent = p.length > 1 ? `${bicim((p.length - 1) / ((p[p.length - 1] - p[0]) / 1000))} Hz` : '–';
    const c = $('grafik').getContext('2d');
    c.clearRect(0, 0, 480, 110);
    c.fillStyle = '#e4efe9'; c.fillRect(0, 55 - 30, 480, 60); // ±10°
    c.strokeStyle = '#1652f0'; c.lineWidth = 3; c.beginPath();
    durum.egimIzi.forEach((e, i) => c[i ? 'lineTo' : 'moveTo']((i / 89) * 480, 55 - Math.max(-18, Math.min(18, e)) * 3));
    c.stroke();
  }

  function cizim() {
    const c = katman.getContext('2d');
    const W = katman.width, H = katman.height;
    c.drawImage(kare, 0, 0, W, H);
    const kucuk = (katman.clientWidth || W) < 200; // köşedeki küçük görüntüde yazı yazılmaz
    const olcek = W / (katman.clientWidth || W);
    const t = durum.test;
    if (t && t.gorev === 'yon' && t.ilk) {
      const yon = onIsaret() * (hedefYon() === 'geri' ? -1 : 1);
      const a = t.ilk.x + yon * t.ilk.ppm * 0.8, b = t.ilk.x + yon * t.ilk.ppm * 1.2;
      c.fillStyle = 'rgba(20,190,110,.28)';
      c.fillRect(Math.min(a, b), H * 0.15, Math.abs(b - a), H * 0.75);
    }
    if (t && t.cizgi.length > 1) {
      c.strokeStyle = 'rgba(22,82,240,.8)'; c.lineWidth = 3 * olcek; c.beginPath();
      t.cizgi.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](p.x, p.y));
      c.stroke();
    }
    [['robot', 'Robot', '#1652f0'], ['kutu', 'Kutu', '#e08600'], ['istasyon', 'İstasyon', '#08804f']].forEach(([ad, yazi, renk]) => {
      const m = durum[ad];
      if (!m) return;
      c.strokeStyle = renk; c.lineWidth = 2.5 * olcek; c.beginPath();
      m.kose.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](p.x, p.y));
      c.closePath(); c.stroke();
      if (kucuk) return;
      c.font = `600 ${11 * olcek}px system-ui, sans-serif`;
      const w = c.measureText(yazi).width + 8 * olcek;
      const x = Math.min(W - w, Math.max(0, m.x - w / 2));
      // Robot adı altta: üstteki kutu etiketini kapatmasın
      const y = ad === 'robot' ? m.y + m.boy * 0.9 : Math.max(0, m.y - m.boy - 16 * olcek);
      c.fillStyle = renk; c.fillRect(x, y, w, 15 * olcek);
      c.fillStyle = '#fff'; c.fillText(yazi, x + 4 * olcek, y + 11.5 * olcek);
    });
    if (durum.ledNokta && durum.ledNokta.boy) {
      c.strokeStyle = durum.ledAcik ? '#14be6e' : '#fff'; c.lineWidth = 2 * olcek;
      c.beginPath(); c.arc(durum.ledNokta.x, durum.ledNokta.y, Math.max(10, durum.ledNokta.boy * 0.45), 0, 7); c.stroke();
      if (kucuk) return;
      c.fillStyle = c.strokeStyle; c.font = `600 ${10 * olcek}px system-ui, sans-serif`;
      c.fillText(durum.ledAcik ? 'LED yanıyor' : 'LED sönük', durum.ledNokta.x - 26 * olcek, durum.ledNokta.y + durum.ledNokta.boy * 0.45 + 12 * olcek);
    }
  }

  /* Videoya uygulama ekranı kaydedilir: solda kamera, sağda ölçüm paneli */
  const KAYIT_PANEL = 336; // toplam genişlik 16'nın katı kalsın, telefonun kodlayıcısı öyle ister
  function kayitKaresi(t = durum.test, son = null) {
    if (!t || !t.tuval) return;
    const c = t.tuval.getContext('2d');
    const W = t.tuval.width, H = t.tuval.height, sol = W - KAYIT_PANEL, x = sol + 20, en = KAYIT_PANEL - 40;
    const yaz = (metin, px, py, boy, renk = '#122129', kalin = 400, hiza = 'left') => {
      c.font = `${kalin} ${boy}px system-ui, sans-serif`; c.fillStyle = renk; c.textAlign = hiza;
      c.fillText(metin, px, py, en);
      c.textAlign = 'left';
    };
    const sar = (metin, py, boy, renk, kalin) => {
      c.font = `${kalin} ${boy}px system-ui, sans-serif`;
      let satir = '';
      for (const k of metin.split(' ')) {
        if (satir && c.measureText(`${satir} ${k}`).width > en) { yaz(satir, x, py, boy, renk, kalin); py += boy * 1.25; satir = k; } else satir = satir ? `${satir} ${k}` : k;
      }
      yaz(satir, x, py, boy, renk, kalin);
      return py;
    };
    c.fillStyle = '#0f1a20'; c.fillRect(0, 0, sol, H);
    if (!son || durum.kamera) c.drawImage(katman, 0, (H - katman.height) / 2);
    c.fillStyle = '#f3f6f7'; c.fillRect(sol, 0, KAYIT_PANEL, H);
    yaz(GOREV[t.gorev].ad, x, 44, 24, '#122129', 700);
    if (t.demo) yaz('Demo', W - 20, 44, 16, '#5d6d75', 600, 'right');

    if (son) {
      yaz(son.gecti ? 'Geçti' : 'Kaldı', x, 122, 64, son.gecti ? '#08804f' : '#c9342a', 800);
      let y = 172;
      son.liste.forEach((o) => {
        y = sar(`${o.tamam ? '✓' : '✕'} ${o.ad}`, y, 17, o.tamam ? '#122129' : '#c9342a', 500) + 24;
        yaz(o.deger, x + 20, y, 17, '#5d6d75', 600);
        y += 34;
      });
    } else {
      sar($('talimat').textContent, 88, 25, '#122129', 700);
      if (!$('eldiven').hidden) {
        c.fillStyle = '#fff'; c.beginPath(); c.roundRect(x, 160, en, 120, 14); c.fill();
        const el = $('eEl');
        if (el.width) c.drawImage(el, x + 10, 170, 100 * Math.min(1.1, el.width / el.height), 100);
        yaz($('eKomut').textContent, x + 130, 216, 24, '#122129', 700);
        yaz($('eSoz').textContent, x + 130, 242, 16, '#5d6d75');
      }
      yaz($('sayi').textContent, x, 356, 60, '#122129', 750);
      yaz($('birim').textContent, x, 384, 17, '#5d6d75');
      const oran = (ad) => parseFloat($('hedef').style[ad]) / 100 || 0;
      c.fillStyle = '#dfe6e9'; c.fillRect(x, 398, en, 14);
      c.fillStyle = '#b9dccb'; c.fillRect(x + en * oran('left'), 398, en * oran('width'), 14);
      c.fillStyle = '#1652f0'; c.fillRect(x, 402, en * (parseFloat($('dolu').style.width) / 100 || 0), 6);
      [['Süre', `${bicim(t.sure)} s`], ['Eğim', `${bicim(durum.egim)}°`], ['Şarj', sarjVar() ? 'var' : 'yok'], ['Hareket', t.hareket], ['Yol', `${bicim(t.yol, 2)} m`]].forEach(([ad, deger], i) => {
        yaz(ad, x, 452 + i * 29, 18, '#5d6d75');
        yaz(deger, W - 20, 452 + i * 29, 18, '#122129', 600, 'right');
      });
      c.strokeStyle = '#1652f0'; c.lineWidth = 2; c.beginPath();
      durum.egimIzi.forEach((e, i) => c[i ? 'lineTo' : 'moveTo'](x + (i / 89) * en, 636 - Math.max(-15, Math.min(15, e)) * 2));
      c.stroke();
    }
    yaz(new Date().toLocaleString('tr-TR'), x, H - 20, 15, '#5d6d75');
  }

  let sonKare = 0, sonPanel = 0, sonDemo = 0;
  function dongu(simdi) {
    requestAnimationFrame(dongu);
    const bag = durum.bagli && !durum.demo;
    const yazi = bag ? 'Robot bağlı' : 'Robota bağlan';
    if ($('anaBaglanti').textContent !== yazi) $('anaBaglanti').textContent = yazi;
    $('anaBaglanti').classList.toggle('iyi', bag);
    if ($('ekranOlcum').hidden || !$('sonuc').hidden) return;
    if (durum.demo && simdi - sonDemo > 200) { sonDemo = simdi; veriIsle(Demo.telemetri()); }
    if (durum.kamera && video.videoWidth && simdi - sonKare > 30) {
      sonKare = simdi;
      // Katman kamerayla aynı orandadır, böylece etiketler tam üstüne çizilir
      const k = 1280 / Math.max(video.videoWidth, video.videoHeight);
      const w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
      if (katman.width !== w || katman.height !== h) {
        katman.width = w; katman.height = h; durum.ledNokta = null;
        document.querySelector('.sahne').style.setProperty('--oran', `${w}/${h}`);
      }
      kareGonder();
      kayitKaresi();
    }
    if (durum.test) testiIzle();
    if (simdi - sonPanel > 150) { sonPanel = simdi; if (durum.test || $('sonuc').hidden) { panelGuncelle(); sensorGuncelle(); } }
  }

  /* ---------------- Gezinme ---------------- */
  function goreveGir(gorev) {
    durum.gorev = gorev;
    $('gorevAd').textContent = GOREV[gorev].ad;
    $('talimat').textContent = '';
    $('sonuc').hidden = true;
    $('ekranAna').hidden = true;
    $('ekranOlcum').hidden = false;
    panelGuncelle();
  }

  async function demoBaslat(gorev) {
    durum.wifiNesil++; // demo sırasında gerçek robot okunmaz
    kameraKapat();
    verileriTemizle();
    durum.demo = true;
    goreveGir(gorev);
    const { stream } = await Demo.baslat(gorev);
    $('sar').max = Demo.sure();
    $('adimlar').replaceChildren(...Demo.adimlar().map((a) => {
      const b = document.createElement('button');
      b.style.flexGrow = a.sure;
      b.className = a.tur;
      b.title = a.ad;
      b.setAttribute('aria-label', a.ad);
      Object.assign(b.dataset, { bas: a.bas, son: a.bas + a.sure });
      b.onclick = () => demoSar(a.bas + a.sure * 0.6);
      return b;
    }));
    katman.width = 1280; katman.height = 720;
    await akisBagla(stream);
    durum.ledNokta = null;
    document.querySelector('.sahne').style.setProperty('--oran', '1280/720');
  }

  function serbestBakis(acik) {
    const sahneKutu = document.querySelector('.sahne');
    sahneKutu.classList.toggle('serbest', acik);
    $('btnBakis').textContent = acik ? 'Telefonun gördüğü' : 'Serbest bak';
    Demo.serbest(acik ? $('serbest') : null);
    $('serbest').hidden = !acik;
  }

  function cik() {
    const t = durum.test;
    durum.test = null;
    if (t && t.kaydedici && t.kaydedici.state !== 'inactive') t.kaydedici.stop();
    kameraKapat();
    serbestBakis(false);
    if (durum.demo) { Demo.durdur(); durum.demo = false; verileriTemizle(); }
    $('sonuc').hidden = true;
    $('sensor').hidden = true;
    $('ekranOlcum').hidden = true;
    $('ekranAna').hidden = false;
  }

  $('gorevler').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    goreveGir(b.dataset.gorev);
    kameraAc();
  });
  $('btnDemo').onclick = () => $('demoSec').showModal();
  $('demoSec').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-gorev]');
    if (!b) return;
    $('demoSec').close();
    demoBaslat(b.dataset.gorev).then(() => setTimeout(testiBaslat, 900));
  });
  $('btnGeri').onclick = cik;
  $('btnBakis').onclick = () => serbestBakis($('serbest').hidden);
  $('btnGorevler').onclick = cik;
  $('sar').oninput = () => demoSar(Number($('sar').value));
  $('btnBaslat').onclick = () => {
    if (durum.demo) { demoBaslat(durum.gorev).then(() => setTimeout(testiBaslat, 900)); return; }
    const eksik = hazirlik().find((x) => !x.tamam);
    if (eksik) { if (eksik.eylem) eksik.eylem(); } else testiBaslat();
  };
  $('btnBitir').onclick = testiBitir;
  $('btnTekrar').onclick = () => {
    $('sonuc').hidden = true;
    if (durum.demo) demoBaslat(durum.gorev).then(() => setTimeout(testiBaslat, 900));
    else { $('talimat').textContent = ''; if (durum.ledNokta) durum.ledNokta.baz = null; }
  };
  $('raporIndir').onclick = () => sonKayit && raporIndir(sonKayit);
  $('anaBaglanti').onclick = () => $('baglanDialog').showModal();
  $('btnBaglan').onclick = wifiBaglan;
  $('btnYardim').onclick = () => $('yardimDialog').showModal();
  $('btnGecmis').onclick = () => { kayitListesi(); $('dogrulaNot').textContent = ''; $('gecmisDialog').showModal(); };
  $('btnDogrula').onclick = zinciriDogrula;
  $('btnSensor').onclick = () => { $('sensor').hidden = !$('sensor').hidden; };
  $('btnYon').onclick = () => { durum.hedefYon = durum.hedefYon === 'ileri' ? 'geri' : 'ileri'; };
  $('btnOnYon').onclick = () => { durum.onYonu = durum.onYonu === 'sag' ? 'sol' : 'sag'; localStorage.setItem('cdtp_on_yonu', durum.onYonu); };
  katman.addEventListener('click', (e) => {
    if (durum.demo || durum.test || (durum.gorev !== 'sarj' && durum.gorev !== 'tam')) return;
    const r = katman.getBoundingClientRect();
    const k = Math.min(r.width / katman.width, r.height / katman.height);
    const x = (e.clientX - r.left - (r.width - katman.width * k) / 2) / k;
    const y = (e.clientY - r.top - (r.height - katman.height * k) / 2) / k;
    if (x < 0 || y < 0 || x > katman.width || y > katman.height) return;
    ledSec({ x, y });
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  requestAnimationFrame(dongu);
})();
