export const API_BASE = import.meta.env.PUBLIC_API_URL || '';
export const GAS_URL =
  import.meta.env.PUBLIC_GAS_URL ||
  'https://script.google.com/macros/s/AKfycbxDCoy1KhlZz8MSHGTUvP8Z4_o4QQzC05kdRGixvXwtBZoAV3sVDXfr5211aUMCvaRA/exec';

/**
 * Mengubah angka biasa menjadi format mata uang Rupiah (contoh: 15000 -> Rp 15.000)
 */
export function formatRupiah(n) {
  return 'Rp ' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Mencegah karakter berbahaya (<, >, &, dll) merusak tampilan HTML
 */
export function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[m]));
}

/**
 * Mengecek hari (apakah Minggu) dan jam saat ini di zona waktu Jakarta (WIB)
 */
export function getJakartaTime() {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      weekday: 'short',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const map = {};
    parts.forEach((p) => (map[p.type] = p.value));
    return {
      isSunday: map.weekday === 'Sun',
      hour: parseInt(map.hour, 10) % 24,
    };
  } catch {
    const d = new Date();
    return { isSunday: d.getDay() === 0, hour: d.getHours() };
  }
}

/**
 * Mengambil seluruh data katalog (pengaturan, kategori, produk) dari backend Express
 */
export async function fetchKatalog() {
  const res = await fetch(`${API_BASE}/api/katalog`);
  if (!res.ok) throw new Error('Gagal mengambil katalog');
  return res.json();
}

/**
 * Mengirim catatan pesanan ke Google Spreadsheet via Google Apps Script (non-blocking)
 */
export function logOrderToSpreadsheet(payload) {
  if (!GAS_URL) return;
  try {
    fetch(GAS_URL, {
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    // Abaikan error jaringan agar pembukaan WhatsApp tetap berjalan lancar
  }
}