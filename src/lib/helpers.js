// server/helpers.js
// Fungsi bantu untuk: status buka/tutup, ganti nomor WhatsApp dengan kode email, dan
// pembersihan data pengaturan.
import crypto from 'node:crypto';

// ---------- Tanggal ----------
export function hariIniJakarta(sekarang = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(sekarang);
}

// ---------- Nomor WhatsApp ----------
// Menerima 0812..., 62812..., +62 812..., dengan spasi/strip. Hasil: 62812... atau null.
export function normalisasiWa(input) {
  let d = String(input ?? '').replace(/[\s\-().+]/g, '');
  if (!/^\d+$/.test(d)) return null;
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  if (!/^628\d{8,11}$/.test(d)) return null;
  return d;
}

// 6282113866887 -> 0821-1386-6887
export function formatWaTampil(wa62) {
  const lokal = '0' + String(wa62).slice(2);
  return `${lokal.slice(0, 4)}-${lokal.slice(4, 8)}-${lokal.slice(8)}`;
}

export function samarkanEmail(email) {
  const [nama = '', domain = ''] = String(email).split('@');
  return `${nama.slice(0, 2)}***@${domain}`;
}

// ---------- Kode verifikasi ganti nomor ----------
const MASA_BERLAKU_MS = 10 * 60 * 1000;
const MAKS_SALAH = 5;
const menunggu = new Map(); // idAdmin -> { salt, hash, waBaru, kedaluwarsa, salah }

function hashKode(salt, kode) {
  return crypto.createHash('sha256').update(`${salt}:${kode}`).digest();
}

export function buatPermintaanGantiWa(idAdmin, waBaru, sekarang = Date.now()) {
  for (const [k, v] of menunggu) {
    if (v.kedaluwarsa <= sekarang) menunggu.delete(k);
  }
  const kode = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const salt = crypto.randomBytes(8).toString('hex');
  menunggu.set(idAdmin, {
    salt,
    hash: hashKode(salt, kode),
    waBaru,
    kedaluwarsa: sekarang + MASA_BERLAKU_MS,
    salah: 0,
  });
  return { kode, berlakuMenit: MASA_BERLAKU_MS / 60000 };
}

// Batas permintaan kode: 3 email terkirim per jam per pengelola.
// Hanya email yang benar-benar terkirim yang dihitung (salah ketik nomor tidak mengurangi jatah).
const riwayatKirim = new Map(); // idAdmin -> [waktu kirim]
const MAKS_KIRIM = 3;
const JENDELA_KIRIM_MS = 60 * 60 * 1000;

export function bolehMintaKode(idAdmin, sekarang = Date.now()) {
  const daftar = (riwayatKirim.get(idAdmin) || []).filter((t) => sekarang - t < JENDELA_KIRIM_MS);
  riwayatKirim.set(idAdmin, daftar);
  if (daftar.length >= MAKS_KIRIM) {
    return { ok: false, tungguMenit: Math.ceil((daftar[0] + JENDELA_KIRIM_MS - sekarang) / 60000) };
  }
  return { ok: true };
}

export function catatKodeTerkirim(idAdmin, sekarang = Date.now()) {
  const daftar = riwayatKirim.get(idAdmin) || [];
  daftar.push(sekarang);
  riwayatKirim.set(idAdmin, daftar);
}

export function batalkanPermintaanGantiWa(idAdmin) {
  menunggu.delete(idAdmin);
}

export function periksaKodeGantiWa(idAdmin, kodeInput, sekarang = Date.now()) {
  const p = menunggu.get(idAdmin);
  if (!p) return { ok: false, alasan: 'tidak_ada' };
  if (p.kedaluwarsa <= sekarang) {
    menunggu.delete(idAdmin);
    return { ok: false, alasan: 'kedaluwarsa' };
  }
  const kode = String(kodeInput ?? '').replace(/\s/g, '');
  const cocok = /^\d{6}$/.test(kode) && crypto.timingSafeEqual(hashKode(p.salt, kode), p.hash);
  if (!cocok) {
    p.salah += 1;
    if (p.salah >= MAKS_SALAH) {
      menunggu.delete(idAdmin);
      return { ok: false, alasan: 'terlalu_banyak' };
    }
    return { ok: false, alasan: 'salah', sisa: MAKS_SALAH - p.salah };
  }
  menunggu.delete(idAdmin);
  return { ok: true, waBaru: p.waBaru };
}

// ---------- Kirim email lewat Resend ----------
export async function kirimEmailKode({ apiKey, dari, ke, kode, waBaru, berlakuMenit = 10, fetchImpl = fetch }) {
  const teks = [
    'Ada permintaan mengganti nomor WhatsApp tujuan pesanan Warung Dian Manullang.',
    '',
    `Nomor baru : ${formatWaTampil(waBaru)}`,
    `Kode       : ${kode}`,
    '',
    `Kode berlaku ${berlakuMenit} menit. Masukkan kode ini di halaman Pengelola untuk menyetujui.`,
    'Jika Bapak/Ibu tidak merasa meminta ini, abaikan email ini dan segera ganti kata sandi pengelola.',
  ].join('\n');

  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: dari,
      to: [ke],
      subject: 'Kode verifikasi ganti nomor WhatsApp warung',
      text: teks,
    }),
  });
  if (!res.ok) {
    const rincian = await res.text().catch(() => '');
    throw new Error(`Layanan email menolak permintaan (${res.status}): ${rincian.slice(0, 300)}`);
  }
}

// ---------- Tema tampilan ----------
export const DAFTAR_TEMA = ['standar', 'natal', 'tahun_baru', 'idul_fitri'];

export function tanggalValid(teks) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(teks)) return false;
  const d = new Date(`${teks}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === teks;
}

// ---------- Pembersihan input pengaturan ----------
// Hanya kolom di bawah ini yang boleh diubah lewat "Simpan Pengaturan".
// Nomor WhatsApp dan status buka/tutup sengaja TIDAK termasuk (punya jalur sendiri).
export function bersihkanPengaturan(body) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  const teks = (kunci, maks) => {
    if (kunci in b) out[kunci] = String(b[kunci] ?? '').trim().slice(0, maks);
  };
  teks('nama', 80);
  teks('desa', 80);
  teks('pengumuman', 300);
  teks('patokan_alamat', 300);
  teks('tentang_teks', 3000);
  teks('foto_rumah', 500);

  const angka = (kunci, min, maks) => {
    if (!(kunci in b)) return;
    const n = parseInt(b[kunci], 10);
    if (Number.isInteger(n) && n >= min && n <= maks) out[kunci] = n;
  };
  angka('buka', 0, 23);
  angka('tutup', 0, 23);
  angka('batas_hari_acara', 0, 14);

  if ('tampil_segera_hadir' in b) out.tampil_segera_hadir = Boolean(b.tampil_segera_hadir);

  if ('tema' in b && DAFTAR_TEMA.includes(b.tema)) out.tema = b.tema;
  if ('tema_sampai' in b) {
    const v = String(b.tema_sampai ?? '').trim();
    if (v === '' || tanggalValid(v)) out.tema_sampai = v;
  }
  if ('tema_animasi' in b) out.tema_animasi = Boolean(b.tema_animasi);
  return out;
}

export function bersihkanStatus(body) {
  const mode = body?.status_toko;
  if (!['otomatis', 'buka', 'tutup'].includes(mode)) return null;
  return { mode, catatan: String(body?.catatan_status ?? '').trim().slice(0, 160) };
}
