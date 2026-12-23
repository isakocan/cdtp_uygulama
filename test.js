/* Test ekranı: eldiven ve düğmeyle sürüş denemesi. Ana ölçümden bağımsız. */
(() => {
  const $ = (id) => document.getElementById(id);
  const AD = { STOP: 'Dur', FORWARD: 'İleri', BACKWARD: 'Geri', LEFT: 'Sol', RIGHT: 'Sağ' };
  let acik = false, istendi = false, veri = null, kuyruk = Promise.resolve();

  function iste(yol, sure) {
    const url = ($('adres').value.trim() || 'http://192.168.4.1').replace(/\/+$/, '') + yol;
    const ctrl = new AbortController();
    const z = setTimeout(() => ctrl.abort(), sure);
    const ayar = { signal: ctrl.signal };
    if (!/\/\/(localhost|127\.)/.test(url)) ayar.targetAddressSpace = 'local';
    return fetch(url, ayar).finally(() => clearTimeout(z));
  }
  // Komutlar sırayla gider: "dur" hiçbir zaman "ileri"den önce varmasın
  const komut = (c) => { kuyruk = kuyruk.then(() => iste('/api/cmd?c=' + c, 2000)).catch(() => {}); };

  function ciz() {
    const d = veri;
    const eldiven = d && d.gon && d.gact;
    $('tKomut').textContent = !d ? '–' : eldiven ? (AD[d.gcmd] || 'Dur') : 'Eldiven yok';
    $('tKomut').classList.toggle('soluk', !eldiven);
    $('tDurum').textContent = !d ? 'Robot yanıt vermiyor' : d.kal ? 'Kalibre ediyorum, dokunma' : d.arm ? `Motor açık · eğim ${d.p.toFixed(0)}°`
      : istendi ? `Dik ve sabit tut: ${d.p.toFixed(0)}°` : `Motor kapalı · eğim ${d.p.toFixed(0)}°`;
    $('tEldiven').textContent = d && !d.gon ? 'Eldiven kapalı' : 'Eldiven açık';
  }
  async function dongu() {
    if (!acik) return;
    try { veri = await (await iste('/api/status', 1500)).json(); } catch (_) { veri = null; }
    ciz();
    setTimeout(dongu, 250);
  }

  $('btnTest').onclick = () => { $('testDialog').showModal(); acik = true; ciz(); dongu(); };
  $('testDialog').addEventListener('close', () => { acik = false; komut('x'); });
  document.addEventListener('visibilitychange', () => { if (acik && document.hidden) komut('x'); });
  for (const b of document.querySelectorAll('[data-sur]')) {
    let basili = false;
    const birak = () => { if (basili) { basili = false; komut('x'); } };
    b.addEventListener('pointerdown', (e) => { basili = true; b.setPointerCapture(e.pointerId); komut(b.dataset.sur); });
    b.addEventListener('pointerup', birak);
    b.addEventListener('pointercancel', birak);
    b.addEventListener('lostpointercapture', birak);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  $('tAc').onclick = () => { istendi = true; komut('arm'); ciz(); };
  $('tKapat').onclick = () => { istendi = false; komut('e'); ciz(); };
  $('tEldiven').onclick = () => komut('glove');
})();
