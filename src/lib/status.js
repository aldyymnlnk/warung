// src/lib/status.js
// Menentukan warung sedang buka atau tutup.
// Pilihan manual dari halaman Pengelola ("buka" / "tutup") hanya berlaku pada hari
// yang sama (zona waktu Jakarta), lalu otomatis kembali mengikuti jam buka dan tutup.

export function hariIniJakarta(sekarang = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(sekarang);
}

export function hitungStatusToko(cfg, jam, hariIni = hariIniJakarta()) {
  const pengaturan = cfg || {};
  const buka = Number(pengaturan.buka ?? 6);
  const tutup = Number(pengaturan.tutup ?? 21);
  const bukaOtomatis = jam >= buka && jam < tutup;

  const mode = pengaturan.status_toko;
  const manual = (mode === 'buka' || mode === 'tutup') && pengaturan.status_tanggal === hariIni;

  return {
    open: manual ? mode === 'buka' : bukaOtomatis,
    manual,
    catatan: manual ? String(pengaturan.catatan_status || '') : '',
    buka,
    tutup,
  };
}
