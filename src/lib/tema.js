// src/lib/tema.js
// Tema tampilan: standar, natal, tahun_baru, idul_fitri.
// Pilihan tema disimpan di pengaturan (tema, tema_sampai, tema_animasi) dan diatur dari halaman Pengelola.

export const DAFTAR_TEMA = ['standar', 'natal', 'tahun_baru', 'idul_fitri'];

export function hariIniJakarta(sekarang = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(sekarang);
}

// Tema yang sedang berlaku. Lewat tanggal "tema_sampai" otomatis kembali ke standar.
export function temaAktif(cfg, hariIni = hariIniJakarta()) {
  const t = cfg && cfg.tema;
  if (!DAFTAR_TEMA.includes(t) || t === 'standar') return 'standar';
  const sampai = String((cfg && cfg.tema_sampai) || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(sampai) && hariIni > sampai) return 'standar';
  return t;
}

// Saran tanggal berakhir saat pengelola memilih tema di halaman Pengelola
export function saranTanggalSampai(tema, hariIni = hariIniJakarta()) {
  const [th, bl, tg] = hariIni.split('-').map(Number);
  const fmt = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (tema === 'natal') return hariIni > fmt(th, 12, 26) ? fmt(th + 1, 12, 26) : fmt(th, 12, 26);
  if (tema === 'tahun_baru') return bl === 12 ? fmt(th + 1, 1, 2) : hariIni > fmt(th, 1, 2) ? fmt(th + 1, 1, 2) : fmt(th, 1, 2);
  if (tema === 'idul_fitri') {
    const d = new Date(Date.UTC(th, bl - 1, tg + 7));
    return fmt(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  return '';
}

function acak(a, b) {
  return a + Math.random() * (b - a);
}

const WARNA_KONFETI = ['#f5c84b', '#ef4444', '#3b82f6', '#22c55e', '#ec4899', '#a855f7'];

// Memasang / melepas hiasan bergerak (salju, konfeti, bintang)
export function pasangHiasan(nama, aktif = true) {
  const lama = document.getElementById('tema-hiasan');
  const kurangiGerak = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (nama === 'standar' || !aktif || kurangiGerak) {
    if (lama) lama.remove();
    return;
  }
  if (lama && lama.dataset.tema === nama) return; // sudah terpasang, jangan diulang
  if (lama) lama.remove();

  const wadah = document.createElement('div');
  wadah.id = 'tema-hiasan';
  wadah.dataset.tema = nama;
  wadah.setAttribute('aria-hidden', 'true');
  const jumlah = window.innerWidth < 640 ? 14 : 26;

  for (let i = 0; i < jumlah; i++) {
    const p = document.createElement('span');
    p.className = 'tema-partikel';
    const s = p.style;
    s.setProperty('--x', acak(0, 100).toFixed(1) + '%');
    if (nama === 'idul_fitri') {
      s.setProperty('--u', acak(10, 18).toFixed(0) + 'px');
      s.setProperty('--y', acak(2, 55).toFixed(0) + '%');
      s.setProperty('--d', acak(2.5, 5).toFixed(1) + 's');
      s.setProperty('--w', '-' + acak(0, 5).toFixed(1) + 's');
    } else {
      s.setProperty('--u', (nama === 'natal' ? acak(5, 10) : acak(5, 8)).toFixed(1) + 'px');
      s.setProperty('--d', acak(9, 18).toFixed(1) + 's');
      s.setProperty('--w', '-' + acak(0, 14).toFixed(1) + 's');
      s.setProperty('--g', acak(-40, 40).toFixed(0) + 'px');
      s.setProperty('--r', acak(180, 540).toFixed(0) + 'deg');
      s.setProperty('--warna', WARNA_KONFETI[i % WARNA_KONFETI.length]);
    }
    wadah.appendChild(p);
  }
  document.body.appendChild(wadah);
}

// Dipanggil setelah pengaturan dari server tiba
export function terapkanTema(cfg) {
  const diAdmin = location.pathname.startsWith('/pengelola'); // halaman pengelola selalu tampil standar
  const nama = diAdmin ? 'standar' : temaAktif(cfg);
  const html = document.documentElement;
  if (nama === 'standar') html.removeAttribute('data-tema');
  else html.setAttribute('data-tema', nama);
  try {
    localStorage.setItem('wdm_tema', JSON.stringify({ tema: (cfg && cfg.tema) || 'standar', sampai: (cfg && cfg.tema_sampai) || '' }));
  } catch (e) { /* penyimpanan peramban boleh gagal */ }
  pasangHiasan(nama, !cfg || cfg.tema_animasi !== false);
  return nama;
}
