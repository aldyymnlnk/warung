import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';
import {
  hariIniJakarta,
  normalisasiWa,
  formatWaTampil,
  samarkanEmail,
  buatPermintaanGantiWa,
  batalkanPermintaanGantiWa,
  bolehMintaKode,
  catatKodeTerkirim,
  periksaKodeGantiWa,
  kirimEmailKode,
  bersihkanPengaturan,
  bersihkanStatus,
} from './helpers.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

// Verifikasi ganti nomor WhatsApp: kode 6 angka dikirim ke email ini (lewat Resend)
const EMAIL_VERIFIKASI = (process.env.EMAIL_VERIFIKASI || 'xiaorybisnis@gmail.com').trim().toLowerCase();
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const EMAIL_DARI = process.env.EMAIL_DARI || 'Warung Dian Manullang <onboarding@resend.dev>';

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('ERROR: SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib diisi di .env');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Rate limiter login: max 10 percobaan per 15 menit
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Terlalu banyak percobaan masuk. Mohon tunggu 15 menit.' },
});

// Batas percobaan konfirmasi kode: 20 per 15 menit per pengelola
const konfirmasiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => (req.adminUser && req.adminUser.id) || 'anon',
  message: { error: 'Terlalu banyak percobaan. Mohon tunggu beberapa menit.' },
});

// Multer untuk upload gambar max 3MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Format foto harus JPG, PNG, atau WebP.'));
  },
});

// Middleware verifikasi admin (Fail-closed jika ADMIN_EMAILS kosong)
async function requireAdmin(req, res, next) {
  try {
    if (ADMIN_EMAILS.length === 0) {
      return res.status(403).json({ error: 'Daftar admin (ADMIN_EMAILS) belum dikonfigurasi di .env.' });
    }
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk kembali.' });

    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user?.email) {
      return res.status(401).json({ error: 'Sesi kedaluwarsa. Silakan masuk kembali.' });
    }

    if (!ADMIN_EMAILS.includes(data.user.email.toLowerCase())) {
      return res.status(403).json({ error: 'Akun ini tidak memiliki izin pengelola.' });
    }

    req.adminUser = data.user;
    next();
  } catch (err) {
    console.error('[requireAdmin]', err);
    res.status(500).json({ error: 'Terjadi gangguan verifikasi sesi.' });
  }
}

// Validasi URL foto harus dari bucket proyek ini atau kosong
function isValidPhotoUrl(url) {
  if (!url) return true;
  const expectedPrefix = `${SUPABASE_URL}/storage/v1/object/public/produk/`;
  return typeof url === 'string' && url.startsWith(expectedPrefix);
}

// Baca & simpan pengaturan utama (selalu digabung agar kolom lain tidak hilang)
async function ambilPengaturan() {
  const { data, error } = await supabase
    .from('pengaturan')
    .select('nilai')
    .eq('kunci', 'utama')
    .maybeSingle();
  if (error) throw error;
  return data?.nilai || {};
}

async function simpanPengaturan(nilai) {
  const { data, error } = await supabase
    .from('pengaturan')
    .upsert({ kunci: 'utama', nilai })
    .select()
    .single();
  if (error) throw error;
  return data.nilai;
}

// ==================== ENDPOINT PUBLIK ====================
app.get('/api/katalog', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  try {
    const [setRes, katRes, prodRes] = await Promise.all([
      supabase.from('pengaturan').select('nilai').eq('kunci', 'utama').maybeSingle(),
      supabase.from('kategori').select('*').order('urutan', { ascending: true }),
      supabase.from('produk').select('*').order('urutan', { ascending: true }),
    ]);

    if (katRes.error) throw katRes.error;
    if (prodRes.error) throw prodRes.error;

    res.json({
      pengaturan: setRes.data?.nilai || {},
      kategori: katRes.data || [],
      produk: prodRes.data || [],
    });
  } catch (err) {
    console.error('[GET /api/katalog]', err);
    res.status(500).json({ error: err.message || 'Gagal memuat data katalog warung.' });
  }
});

// ==================== ENDPOINT AUTH PENGELOLA ====================
app.post('/api/admin/login', loginLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email dan kata sandi wajib diisi.' });
  }
  if (!ADMIN_EMAILS.includes(String(email).trim().toLowerCase())) {
    return res.status(403).json({ error: 'Email tidak terdaftar sebagai pengelola.' });
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(email).trim(),
    password: String(password),
  });

  if (error || !data.session) {
    return res.status(401).json({ error: 'Email atau kata sandi belum sesuai.' });
  }

  res.json({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    user: { email: data.user.email },
  });
});

app.post('/api/admin/refresh', async (req, res) => {
  const { refresh_token } = req.body || {};
  if (!refresh_token) return res.status(400).json({ error: 'Token tidak ada.' });

  const { data, error } = await supabase.auth.refreshSession({ refresh_token });
  if (error || !data.session) {
    return res.status(401).json({ error: 'Gagal memperbarui sesi.' });
  }
  res.json({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
});

// ==================== ENDPOINT PENGELOLA (PROTECTED) ====================
app.get('/api/admin/ringkasan', requireAdmin, async (req, res) => {
  try {
    const [katRes, prodRes] = await Promise.all([
      supabase.from('kategori').select('id', { count: 'exact' }),
      supabase.from('produk').select('id, tersedia, unggulan'),
    ]);
    if (katRes.error) throw katRes.error;
    if (prodRes.error) throw prodRes.error;

    const produk = prodRes.data || [];
    res.json({
      total_produk: produk.length,
      produk_habis: produk.filter((p) => !p.tersedia).length,
      produk_unggulan: produk.filter((p) => Boolean(p.unggulan)).length,
      total_kategori: katRes.count || 0,
    });
  } catch (err) {
    console.error('[GET /api/admin/ringkasan]', err);
    res.status(500).json({ error: err.message || 'Gagal memuat ringkasan.' });
  }
});

// CRUD Produk
app.post('/api/admin/produk', requireAdmin, async (req, res) => {
  try {
    const { kategori_id, nama, deskripsi, satuan, harga, foto_url, tersedia, unggulan, hanya_minggu, urutan } = req.body;
    if (!kategori_id || !nama || !satuan) {
      return res.status(400).json({ error: 'Kategori, nama, dan satuan wajib diisi.' });
    }
    if (!isValidPhotoUrl(foto_url)) {
      return res.status(400).json({ error: 'URL foto tidak valid.' });
    }

    const { data, error } = await supabase
      .from('produk')
      .insert([{
        kategori_id,
        nama: String(nama).trim(),
        deskripsi: String(deskripsi || '').trim(),
        satuan: String(satuan).trim(),
        harga: Math.max(0, parseInt(harga, 10) || 0),
        foto_url: foto_url || '',
        tersedia: tersedia !== false,
        unggulan: Boolean(unggulan),
        hanya_minggu: Boolean(hanya_minggu),
        urutan: parseInt(urutan, 10) || 0,
      }])
      .select()
      .single();

    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('[POST /api/admin/produk]', err);
    res.status(500).json({ error: err.message || 'Gagal menambah produk.' });
  }
});

app.put('/api/admin/produk/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { kategori_id, nama, deskripsi, satuan, harga, foto_url, tersedia, unggulan, hanya_minggu, urutan } = req.body;
    if (!isValidPhotoUrl(foto_url)) {
      return res.status(400).json({ error: 'URL foto tidak valid.' });
    }

    const { data, error } = await supabase
      .from('produk')
      .update({
        kategori_id,
        nama: String(nama).trim(),
        deskripsi: String(deskripsi || '').trim(),
        satuan: String(satuan).trim(),
        harga: Math.max(0, parseInt(harga, 10) || 0),
        foto_url: foto_url || '',
        tersedia: Boolean(tersedia),
        unggulan: Boolean(unggulan),
        hanya_minggu: Boolean(hanya_minggu),
        urutan: parseInt(urutan, 10) || 0,
      })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('[PUT /api/admin/produk]', err);
    res.status(500).json({ error: err.message || 'Gagal memperbarui produk.' });
  }
});

app.patch('/api/admin/produk/:id/tersedia', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { tersedia } = req.body;
    const { data, error } = await supabase
      .from('produk')
      .update({ tersedia: Boolean(tersedia) })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('[PATCH /api/admin/produk/tersedia]', err);
    res.status(500).json({ error: err.message || 'Gagal mengubah status stok.' });
  }
});

app.delete('/api/admin/produk/:id', requireAdmin, async (req, res) => {
  try {
    const { error } = await supabase.from('produk').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/admin/produk]', err);
    res.status(500).json({ error: err.message || 'Gagal menghapus produk.' });
  }
});

// CRUD Kategori
app.post('/api/admin/kategori', requireAdmin, async (req, res) => {
  try {
    const { nama, halaman, urutan } = req.body;
    if (!nama || !String(nama).trim()) {
      return res.status(400).json({ error: 'Nama kategori wajib diisi.' });
    }
    if (!['sarapan', 'ikan', 'warung', 'acara'].includes(halaman)) {
      return res.status(400).json({ error: 'Halaman tujuan kategori tidak valid.' });
    }
    const { data, error } = await supabase
      .from('kategori')
      .insert([{ nama: String(nama).trim(), halaman, urutan: parseInt(urutan, 10) || 0 }])
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('[POST /api/admin/kategori]', err);
    res.status(500).json({ error: err.message || 'Gagal menambah kategori.' });
  }
});

app.put('/api/admin/kategori/:id', requireAdmin, async (req, res) => {
  try {
    const { nama, halaman, urutan } = req.body;
    const { data, error } = await supabase
      .from('kategori')
      .update({ nama: String(nama).trim(), halaman, urutan: parseInt(urutan, 10) || 0 })
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('[PUT /api/admin/kategori]', err);
    res.status(500).json({ error: err.message || 'Gagal mengubah kategori.' });
  }
});

app.delete('/api/admin/kategori/:id', requireAdmin, async (req, res) => {
  try {
    const { count } = await supabase
      .from('produk')
      .select('id', { count: 'exact', head: true })
      .eq('kategori_id', req.params.id);

    if (count && count > 0) {
      return res.status(400).json({ error: `Kategori masih berisi ${count} produk dan tidak bisa dihapus.` });
    }
    const { error } = await supabase.from('kategori').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/admin/kategori]', err);
    res.status(500).json({ error: err.message || 'Gagal menghapus kategori.' });
  }
});

// Pengaturan
app.get('/api/admin/pengaturan', requireAdmin, async (req, res) => {
  const { data } = await supabase.from('pengaturan').select('nilai').eq('kunci', 'utama').maybeSingle();
  res.json(data?.nilai || {});
});

app.put('/api/admin/pengaturan', requireAdmin, async (req, res) => {
  try {
    // Hanya kolom yang diizinkan. Nomor WhatsApp dan status buka/tutup tidak bisa diubah lewat sini.
    const perubahan = bersihkanPengaturan(req.body);
    if (perubahan.foto_rumah && !isValidPhotoUrl(perubahan.foto_rumah)) {
      return res.status(400).json({ error: 'URL foto rumah tidak valid.' });
    }
    const lama = await ambilPengaturan();
    const gabung = { ...lama, ...perubahan };
    if (Number(gabung.tutup ?? 21) <= Number(gabung.buka ?? 6)) {
      return res.status(400).json({ error: 'Jam tutup harus lebih besar dari jam buka.' });
    }
    if (
      ('tema' in perubahan || 'tema_sampai' in perubahan) &&
      gabung.tema && gabung.tema !== 'standar' &&
      gabung.tema_sampai && gabung.tema_sampai < hariIniJakarta()
    ) {
      return res.status(400).json({ error: 'Tanggal berakhir tema sudah lewat. Mohon pilih tanggal hari ini atau sesudahnya.' });
    }
    res.json(await simpanPengaturan(gabung));
  } catch (err) {
    console.error('[PUT /api/admin/pengaturan]', err);
    res.status(500).json({ error: err.message || 'Gagal menyimpan pengaturan.' });
  }
});

// Status buka/tutup manual. Berlaku sampai tengah malam (Jakarta), lalu kembali otomatis.
app.put('/api/admin/status', requireAdmin, async (req, res) => {
  try {
    const status = bersihkanStatus(req.body);
    if (!status) return res.status(400).json({ error: 'Pilihan status tidak valid.' });
    const lama = await ambilPengaturan();
    const otomatis = status.mode === 'otomatis';
    const gabung = {
      ...lama,
      status_toko: status.mode,
      status_tanggal: otomatis ? '' : hariIniJakarta(),
      catatan_status: otomatis ? '' : status.catatan,
    };
    res.json(await simpanPengaturan(gabung));
  } catch (err) {
    console.error('[PUT /api/admin/status]', err);
    res.status(500).json({ error: err.message || 'Gagal mengubah status warung.' });
  }
});

// Ganti nomor WhatsApp tujuan pesanan: langkah 1, minta kode (dikirim ke EMAIL_VERIFIKASI)
app.post('/api/admin/wa/minta-kode', requireAdmin, async (req, res) => {
  try {
    const waBaru = normalisasiWa(req.body?.wa_baru);
    if (!waBaru) {
      return res.status(400).json({ error: 'Nomor belum benar. Contoh penulisan: 0812 3456 7890.' });
    }
    if (!RESEND_API_KEY) {
      return res.status(503).json({ error: 'Pengiriman email verifikasi belum diatur di server (RESEND_API_KEY).' });
    }
    const lama = await ambilPengaturan();
    if (normalisasiWa(lama.wa) === waBaru) {
      return res.status(400).json({ error: 'Nomor itu sudah menjadi nomor tujuan pesanan saat ini.' });
    }

    const izin = bolehMintaKode(req.adminUser.id);
    if (!izin.ok) {
      return res.status(429).json({
        error: `Kode sudah diminta 3 kali dalam satu jam. Mohon coba lagi sekitar ${izin.tungguMenit} menit lagi.`,
      });
    }

    const { kode, berlakuMenit } = buatPermintaanGantiWa(req.adminUser.id, waBaru);
    try {
      await kirimEmailKode({
        apiKey: RESEND_API_KEY,
        dari: EMAIL_DARI,
        ke: EMAIL_VERIFIKASI,
        kode,
        waBaru,
        berlakuMenit,
      });
    } catch (errEmail) {
      batalkanPermintaanGantiWa(req.adminUser.id);
      console.error('[POST /api/admin/wa/minta-kode] gagal kirim email:', errEmail.message);
      return res.status(502).json({ error: 'Email verifikasi gagal dikirim. Mohon coba lagi sebentar lagi.' });
    }
    catatKodeTerkirim(req.adminUser.id);
    res.json({ ok: true, kirim_ke: samarkanEmail(EMAIL_VERIFIKASI), berlaku_menit: berlakuMenit });
  } catch (err) {
    console.error('[POST /api/admin/wa/minta-kode]', err);
    res.status(500).json({ error: 'Gagal memproses permintaan ganti nomor.' });
  }
});

// Ganti nomor WhatsApp: langkah 2, konfirmasi kode dari email
app.post('/api/admin/wa/konfirmasi', requireAdmin, konfirmasiLimiter, async (req, res) => {
  try {
    const hasil = periksaKodeGantiWa(req.adminUser.id, req.body?.kode);
    if (!hasil.ok) {
      const pesan = {
        tidak_ada: 'Belum ada permintaan kode. Mohon kirim kode terlebih dahulu.',
        kedaluwarsa: 'Kode sudah kedaluwarsa. Mohon minta kode baru.',
        terlalu_banyak: 'Terlalu banyak salah memasukkan kode. Mohon minta kode baru.',
        salah: `Kode belum sesuai. Sisa percobaan: ${hasil.sisa}.`,
      }[hasil.alasan];
      return res.status(400).json({ error: pesan || 'Kode tidak valid.' });
    }
    const lama = await ambilPengaturan();
    const baru = await simpanPengaturan({
      ...lama,
      wa: hasil.waBaru,
      wa_tampil: formatWaTampil(hasil.waBaru),
    });
    res.json({ ok: true, wa: baru.wa, wa_tampil: baru.wa_tampil });
  } catch (err) {
    console.error('[POST /api/admin/wa/konfirmasi]', err);
    res.status(500).json({ error: 'Gagal menyimpan nomor baru. Mohon minta kode baru dan coba lagi.' });
  }
});

// Upload Foto ke Supabase Storage
app.post('/api/admin/upload', requireAdmin, upload.single('foto'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'File foto tidak ditemukan.' });
    const ext = req.file.mimetype === 'image/webp' ? 'webp' : req.file.mimetype === 'image/png' ? 'png' : 'jpg';
    const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error } = await supabase.storage
      .from('produk')
      .upload(fileName, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: false,
      });

    if (error) throw error;

    const { data: pub } = supabase.storage.from('produk').getPublicUrl(fileName);
    // Mengembalikan foto_url & url sekaligus agar kompatibel dengan pengelola.astro
    res.json({ foto_url: pub.publicUrl, url: pub.publicUrl });
  } catch (err) {
    console.error('[POST /api/admin/upload]', err);
    res.status(500).json({ error: err.message || 'Gagal mengunggah foto.' });
  }
});

// Global Error Handler (menangkap error Multer agar tetap JSON)
app.use((err, req, res, next) => {
  console.error('[Express Error]', err);
  res.status(400).json({ error: err.message || 'Permintaan tidak valid.' });
});

app.listen(PORT, () => {
  console.log(`Server API Warung Dian Manullang berjalan di http://localhost:${PORT}`);
});