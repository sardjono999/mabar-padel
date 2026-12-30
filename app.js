'use strict';

const API = String(window.MABAR_API || '').trim();
const $ = (id) => document.getElementById(id);
const simpan = {
  get(k, awal) { try { return JSON.parse(localStorage.getItem('mabar.' + k)) ?? awal; } catch { return awal; } },
  set(k, v) { try { localStorage.setItem('mabar.' + k, JSON.stringify(v)); } catch { /* penyimpanan penuh/diblokir */ } }
};

let state = simpan.get('state', null);
let pin = simpan.get('pin', '');
// Skor yang sudah diketik tapi belum sampai ke Sheet: { idMatch: { a, b } }
let draft = simpan.get('draft', {});
let antrean = Promise.resolve();
let jumlahTulis = 0;
let urutanBaca = 0;
let installPrompt = null;

const esc = (s) => String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const rp = (n) => 'Rp ' + (Number(n) || 0).toLocaleString('id-ID');

// ---------- Komunikasi dengan Apps Script ----------

async function panggil(body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 30000);
  let hasil;
  try {
    // Body dikirim sebagai text/plain (bawaan fetch) karena Apps Script tidak melayani preflight CORS.
    const res = await fetch(API, body
      ? { method: 'POST', body: JSON.stringify(body), signal: ctl.signal }
      : { cache: 'no-store', signal: ctl.signal });
    hasil = await res.json();
  } catch {
    const err = new Error(navigator.onLine ? 'Server tidak merespons. Coba lagi.' : 'Lagi offline. Coba lagi kalau sudah ada sinyal.');
    err.jaringan = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!hasil.ok) {
    const err = new Error(hasil.error || 'Gagal.');
    err.code = hasil.code;
    throw err;
  }
  return hasil.data;
}

function pakai(data) {
  state = data;
  simpan.set('state', data);
  render();
}

async function muat(diam) {
  if (!API) return;
  const nomor = ++urutanBaca;
  if (!diam) loading('Memuat data terbaru...');
  try {
    const data = await panggil();
    // Abaikan jawaban lama kalau sudah ada baca atau tulis yang lebih baru.
    if (nomor === urutanBaca && jumlahTulis === 0) pakai(data);
    notice('');
    kirimDraft();
  } catch (err) {
    notice(state ? 'Data terakhir yang tersimpan di HP ini. ' + err.message : err.message);
  } finally {
    if (!diam) loading('');
  }
}

/** Semua perubahan dikirim berurutan. Mengembalikan true kalau tersimpan. */
function tulis(body, teks, pesanGagal = toast) {
  jumlahTulis++;
  urutanBaca++;
  const kerja = antrean.then(async () => {
    if (teks) loading(teks);
    try {
      pakai(await panggil(ADMIN.has(body.action) ? { pin, ...body } : body));
      return true;
    } catch (err) {
      if (err.code === 'PIN' && body.action !== 'checkPin') keluarAdmin();
      pesanGagal(err.message, err);
      return false;
    } finally {
      jumlahTulis--;
      if (teks) loading('');
    }
  });
  antrean = kerja;
  // Kalau gagal, bisa jadi server sudah menyimpan: ambil keadaan sebenarnya.
  kerja.then((ok) => { if (!ok && body.action !== 'checkPin' && body.action !== 'setScore') muat(true); });
  return kerja;
}
const ADMIN = new Set(['checkPin', 'setPaid', 'removePlayer', 'resetSession', 'updateSettings', 'generateMatches']);

// ---------- Tampilan ----------

function loading(teks) {
  $('loadingText').textContent = teks;
  $('loadingBar').classList.toggle('hidden', !teks);
}

function notice(teks) {
  $('notice').textContent = teks;
  $('notice').classList.toggle('hidden', !teks);
}

let toastTimer;
function toast(teks) {
  $('toast').textContent = teks;
  $('toast').classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 4500);
}

function pemain() {
  const n = state.settings.maxSlots;
  return { utama: state.players.slice(0, n), cadangan: state.players.slice(n) };
}

function render() {
  const admin = !!pin;
  document.querySelectorAll('[data-admin]').forEach((el) => {
    el.classList.toggle('hidden', !admin);
    if (el.id === 'formGen') el.classList.toggle('flex', admin);
  });
  $('btnAdmin').textContent = admin ? '🔓 Keluar Admin' : '🔒 Admin';
  if (!state) return;

  const s = state.settings;
  const { utama, cadangan } = pemain();
  $('dispTitle').textContent = s.title || 'Mabar Padel';
  $('dispVenue').textContent = s.venue || '-';
  $('dispDate').textContent = s.date || '-';
  $('dispCourt').textContent = s.court || '-';
  $('dispFee').textContent = rp(s.fee);
  $('dispPayment').textContent = s.paymentInfo || '-';
  $('dispSlots').textContent = `${utama.length} / ${s.maxSlots}`;
  const lunas = utama.filter((p) => p.paid).length;
  $('dispCash').textContent = `${rp(lunas * s.fee)} (${lunas}/${utama.length} Lunas)`;

  $('listMain').innerHTML = utama.length
    ? utama.map((p, i) => barisPemain(p, i + 1, false, admin)).join('')
    : '<p class="text-sm text-slate-500 py-4 text-center">Belum ada pemain terdaftar. Jadilah yang pertama!</p>';
  $('wlWrapper').classList.toggle('hidden', !cadangan.length);
  $('listWL').innerHTML = cadangan.map((p, i) => barisPemain(p, i + 1, true, admin)).join('');
  renderJadwal();
}

function barisPemain(p, no, wl, admin) {
  const warna = p.paid ? 'bg-emerald-100 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200';
  const teks = p.paid ? '✅ Lunas' : '⏳ Belum Bayar';
  const badge = `text-xs font-semibold px-2.5 rounded-lg border ${warna}`;
  return `
    <div class="py-3 flex items-center justify-between gap-2">
      <div class="flex items-center gap-3 min-w-0">
        <span class="w-6 h-6 rounded-full ${wl ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'} text-xs font-bold flex items-center justify-center shrink-0">${no}</span>
        <div class="min-w-0">
          <div class="font-semibold text-sm truncate">${esc(p.name)}</div>
          <div class="text-xs text-slate-500">${esc(p.level)}</div>
        </div>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        ${admin
    ? `<button data-paid="${esc(p.id)}" class="${badge} py-2.5">${teks}</button>
           <button data-remove="${esc(p.id)}" aria-label="Hapus ${esc(p.name)}" class="text-slate-500 hover:text-rose-600 px-3 py-2.5 text-sm">✕</button>`
    : `<span class="${badge} py-1">${teks}</span>`}
      </div>
    </div>`;
}

const kunciNama = (arr) => [...new Set(arr)].sort().join('\n');

function skorMatch(m) {
  const d = draft[m.id];
  return d ? [d.a, d.b] : [m.scoreA ?? '', m.scoreB ?? ''];
}

function renderJadwal() {
  const { utama } = pemain();
  const ms = state.matches;
  const perRonde = Math.min(state.courts.length, Math.floor(utama.length / 4));
  $('genHint').textContent = perRonde
    ? `${utama.length} pemain, ${perRonde} match per ronde (${state.courts.slice(0, perRonde).join(', ')}).`
    : 'Butuh minimal 4 pemain utama.';

  if (!ms.length) {
    $('matchInfo').textContent = '';
    $('matchContainer').innerHTML = `<p class="text-sm text-slate-500">${utama.length < 4
      ? 'Butuh minimal 4 pemain utama untuk bikin jadwal.' : 'Jadwal belum dibuat. Admin tinggal tekan "Acak Jadwal".'}</p>`;
    $('leaderboard').innerHTML = '<p class="text-sm text-slate-500 py-2">Belum ada skor.</p>';
    return;
  }

  const semua = ms.flatMap((m) => [...m.teamA, ...m.teamB]);
  // Nama kembar dari link lama diberi nomor di jadwal, jadi buang nomornya saat membandingkan.
  const berubah = kunciNama(utama.map((p) => p.name.trim())) !== kunciNama(namaTerjadwal(ms, utama));
  $('matchInfo').textContent = berubah
    ? '⚠️ Daftar pemain berubah sejak jadwal dibuat. Acak ulang kalau mau disesuaikan (skor akan terhapus).'
    : 'Isi skor kedua tim, otomatis tersimpan dan kelihatan di semua HP.';

  // Jangan gambar ulang selagi ada yang mengetik skor, supaya keyboard tidak tertutup.
  if (!$('matchContainer').contains(document.activeElement)) {
    const ronde = [...new Set(ms.map((m) => m.round))];
    $('matchContainer').innerHTML = ronde.map((r) => {
      const list = ms.filter((m) => m.round === r);
      const main = new Set(list.flatMap((m) => [...m.teamA, ...m.teamB]));
      const duduk = [...new Set(semua)].filter((n) => !main.has(n));
      return `<div class="border border-slate-200 rounded-xl p-3 bg-slate-50">
        <h3 class="text-xs font-bold text-emerald-700">RONDE ${r}</h3>
        ${list.map(kartuMatch).join('')}
        ${duduk.length ? `<p class="text-xs text-slate-500 mt-2">Istirahat: ${esc(duduk.join(', '))}</p>` : ''}
      </div>`;
    }).join('');
  }
  ms.forEach((m) => tandaiDraft(m.id));
  renderKlasemen();
}

function namaTerjadwal(ms, utama) {
  const asli = new Set(utama.map((p) => p.name.trim()));
  return ms.flatMap((m) => [...m.teamA, ...m.teamB]).map((n) => (asli.has(n) ? n : n.replace(/ \(\d+\)$/, '')))
    // Dengan ronde sedikit, sebagian pemain memang belum kebagian main.
    .concat(ms.length * 4 < utama.length ? [...asli] : []);
}

function kartuMatch(m) {
  const [a, b] = skorMatch(m);
  const input = (tim, v, orang) => `<input data-skor="${tim}" type="number" inputmode="numeric" min="0" max="99" value="${esc(v)}"
    aria-label="Skor ${esc(orang.join(' dan '))}" class="w-12 text-center border border-slate-300 rounded-lg py-2 text-base font-bold bg-white">`;
  return `<div data-match="${esc(m.id)}" class="mt-2 pt-2 border-t border-slate-200">
      <div class="text-xs text-slate-500 mb-1">${esc(m.court)} <span data-status class="text-amber-700 font-semibold"></span></div>
      <div class="flex items-center justify-between gap-2 text-sm">
        <div class="flex-1 min-w-0 font-medium break-words">${m.teamA.map(esc).join('<br>')}</div>
        <div class="flex items-center gap-1.5">${input('a', a, m.teamA)}<span class="text-slate-400 font-bold">:</span>${input('b', b, m.teamB)}</div>
        <div class="flex-1 min-w-0 font-medium text-right break-words">${m.teamB.map(esc).join('<br>')}</div>
      </div>
    </div>`;
}

function tandaiDraft(id) {
  const el = document.querySelector(`[data-match="${CSS.escape(id)}"] [data-status]`);
  if (!el) return;
  const d = draft[id];
  el.textContent = !d ? '' : (d.a === '') !== (d.b === '') ? '• isi skor kedua tim' : '• belum tersimpan';
}

function renderKlasemen() {
  const poin = {};
  state.matches.forEach((m) => {
    [...m.teamA, ...m.teamB].forEach((n) => { poin['#' + n] ??= { nama: n, total: 0, main: 0 }; });
    const [a, b] = skorMatch(m);
    if (a === '' || b === '') return;
    m.teamA.forEach((n) => { poin['#' + n].total += Number(a); poin['#' + n].main++; });
    m.teamB.forEach((n) => { poin['#' + n].total += Number(b); poin['#' + n].main++; });
  });
  const rata = (x) => (x.main ? x.total / x.main : 0);
  $('leaderboard').innerHTML = Object.values(poin)
    .sort((x, y) => y.total - x.total || rata(y) - rata(x) || x.nama.localeCompare(y.nama))
    .map((x, i) => `<div class="py-2 flex justify-between items-center gap-2">
        <span class="min-w-0 break-words"><strong>#${i + 1}</strong> ${esc(x.nama)}</span>
        <span class="shrink-0 text-right"><span class="font-bold text-emerald-700">${x.total} poin</span>
          <span class="text-xs text-slate-500">· ${x.main} main</span></span>
      </div>`).join('');
}

// ---------- Skor ----------

function ubahDraft(id, d) {
  if (d) draft[id] = d; else delete draft[id];
  simpan.set('draft', draft);
}

const sedangKirim = new Set();

async function kirimSkor(id) {
  const d = draft[id];
  if (!d || sedangKirim.has(id) || (d.a === '') !== (d.b === '')) return;
  sedangKirim.add(id);
  let jaringan = false;
  const ok = await tulis({ action: 'setScore', id, scoreA: d.a === '' ? null : Number(d.a), scoreB: d.b === '' ? null : Number(d.b) }, 'Menyimpan skor...',
    (pesan, err) => { jaringan = !!err.jaringan; toast(jaringan ? 'Skor belum terkirim, nanti dicoba lagi otomatis.' : pesan); });
  sedangKirim.delete(id);
  const baru = draft[id];
  const berubah = baru && (baru.a !== d.a || baru.b !== d.b);
  if (berubah) { if (!jaringan) kirimSkor(id); return; }
  // Ditolak server (misalnya jadwal sudah diganti): skor ini tidak akan pernah masuk, jadi dibuang.
  if (ok || !jaringan) ubahDraft(id, null);
  if (!ok && !jaringan) muat(true);
  render();
}

function kirimDraft() {
  Object.keys(draft).forEach(kirimSkor);
}

$('matchContainer').addEventListener('input', (e) => {
  const kartu = e.target.closest('[data-match]');
  if (!kartu) return;
  const v = (t) => kartu.querySelector(`[data-skor="${t}"]`).value.trim();
  ubahDraft(kartu.dataset.match, { a: v('a'), b: v('b') });
  tandaiDraft(kartu.dataset.match);
  renderKlasemen();
});

$('matchContainer').addEventListener('change', (e) => {
  const kartu = e.target.closest('[data-match]');
  if (!kartu) return;
  if (!e.target.checkValidity()) {
    ubahDraft(kartu.dataset.match, null);
    e.target.blur();
    toast('Skor harus angka 0 sampai 99.');
    render();
    return;
  }
  kirimSkor(kartu.dataset.match);
});

$('matchContainer').addEventListener('focusout', () => setTimeout(() => { if (state) renderJadwal(); }, 0));

// ---------- Aksi ----------

$('formAdd').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('inpName').value.trim();
  const btn = e.submitter || e.target.querySelector('button');
  if (!name || btn.disabled) return;
  btn.disabled = true;
  if (await tulis({ action: 'addPlayer', name, level: $('inpLevel').value }, 'Mendaftarkan pemain...')) {
    $('inpName').value = '';
    toast(name + ' sudah masuk daftar.');
  }
  btn.disabled = false;
});

$('panelReg').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const p = state && state.players.find((x) => x.id === (btn.dataset.paid || btn.dataset.remove));
  if (!p) return;
  if (btn.dataset.paid) tulis({ action: 'setPaid', id: p.id, paid: !p.paid }, 'Memperbarui status bayar...');
  else if (confirm(`Hapus ${p.name} dari daftar?`)) tulis({ action: 'removePlayer', id: p.id }, 'Menghapus pemain...');
});

$('btnReset').addEventListener('click', () => {
  if (confirm('Kosongkan semua pemain, jadwal, dan skor untuk sesi baru?')) tulis({ action: 'resetSession' }, 'Mereset sesi...');
});

$('formGen').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!state) return;
  const adaSkor = state.matches.some((m) => m.scoreA !== null) || Object.keys(draft).length;
  if (adaSkor && !confirm('Jadwal baru akan menghapus semua skor yang sudah masuk. Lanjut?')) return;
  tulis({ action: 'generateMatches', rounds: Number($('inpRounds').value) }, 'Mengacak jadwal...');
});

// ---------- Admin ----------

function keluarAdmin() {
  pin = '';
  simpan.set('pin', '');
  render();
}

$('btnAdmin').addEventListener('click', () => {
  if (pin) { keluarAdmin(); return; }
  $('inpPin').value = '';
  $('pinError').textContent = '';
  $('dlgPin').showModal();
});

$('formPin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector('[type=submit]');
  if (btn.disabled) return;
  btn.disabled = true;
  $('pinError').textContent = 'Mengecek PIN...';
  const coba = $('inpPin').value;
  if (await tulis({ action: 'checkPin', pin: coba }, '', (p) => { $('pinError').textContent = p; })) {
    pin = coba;
    simpan.set('pin', pin);
    $('dlgPin').close();
    render();
  }
  btn.disabled = false;
});

$('btnEdit').addEventListener('click', () => {
  if (!state) return;
  for (const el of $('formEdit').elements) if (el.name) el.value = state.settings[el.name] ?? '';
  $('courtHint').textContent = 'Pisahkan pakai "dan" atau koma, misalnya "VIP dan Court 3" dihitung 2 lapangan.';
  $('dlgEdit').showModal();
});

$('formEdit').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector('[type=submit]');
  if (btn.disabled) return;
  btn.disabled = true;
  if (await tulis({ action: 'updateSettings', settings: Object.fromEntries(new FormData(e.target)) }, 'Menyimpan pengaturan sesi...')) $('dlgEdit').close();
  btn.disabled = false;
});

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

// ---------- Salin ----------

async function salin(teks, pesan) {
  try {
    await navigator.clipboard.writeText(teks);
    toast(pesan);
  } catch {
    toast('Browser ini tidak mengizinkan salin otomatis.');
  }
}

$('btnCopyPay').addEventListener('click', () => { if (state) salin(state.settings.paymentInfo, 'Info rekening disalin.'); });

$('btnCopyWA').addEventListener('click', () => {
  if (!state) return;
  const s = state.settings;
  const { utama, cadangan } = pemain();
  let t = `🎾 *${s.title}*\n📍 ${s.venue} (${s.court})\n🗓️ ${s.date}\n💰 Patungan: ${rp(s.fee)}/org\n💳 Transfer: ${s.paymentInfo}\n\n`;
  t += `*Daftar Pemain (${utama.length}/${s.maxSlots}):*\n`;
  for (let i = 0; i < s.maxSlots; i++) {
    const p = utama[i];
    t += p ? `${i + 1}. ${p.name} (${p.level}) ${p.paid ? '✅' : '⏳'}\n` : `${i + 1}. ...\n`;
  }
  if (cadangan.length) t += '\n*Waiting List:*\n' + cadangan.map((p, i) => `${i + 1}. ${p.name} (${p.level})\n`).join('');
  salin(t, 'List WhatsApp disalin. Tinggal paste di grup.');
});

// ---------- Tab, pasang aplikasi, sinkronisasi ----------

function bukaTab(match) {
  $('panelReg').classList.toggle('hidden', match);
  $('panelMatch').classList.toggle('hidden', !match);
  $('tabReg').setAttribute('aria-pressed', String(!match));
  $('tabMatch').setAttribute('aria-pressed', String(match));
}
$('tabReg').addEventListener('click', () => bukaTab(false));
$('tabMatch').addEventListener('click', () => bukaTab(true));
$('btnRefresh').addEventListener('click', () => muat());

const terpasang = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
if (!terpasang && !sessionStorage.getItem('mabar.banner')) $('pwaBanner').classList.remove('hidden');
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
window.addEventListener('appinstalled', () => $('pwaBanner').classList.add('hidden'));
$('btnInstall').addEventListener('click', () => {
  if (installPrompt) { installPrompt.prompt(); installPrompt = null; } else $('dlgInstall').showModal();
});
$('btnBannerClose').addEventListener('click', () => {
  $('pwaBanner').classList.add('hidden');
  sessionStorage.setItem('mabar.banner', '1');
});

window.addEventListener('online', () => muat(true));
window.addEventListener('offline', () => notice('Lagi offline. Yang tampil data terakhir di HP ini.'));
document.addEventListener('visibilitychange', () => { if (!document.hidden) muat(true); });
// Skor dari HP lain ikut muncul tanpa perlu refresh.
setInterval(() => { if (!document.hidden && navigator.onLine && jumlahTulis === 0) muat(true); }, 30000);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

render();
if (API) muat(); else notice('Belum tersambung: isi alamat Apps Script di config.js dulu.');
