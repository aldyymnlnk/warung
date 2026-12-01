import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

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
    const nilai = req.body || {};
    if (nilai.foto_rumah && !isValidPhotoUrl(nilai.foto_rumah)) {
      return res.status(400).json({ error: 'URL foto rumah tidak valid.' });
    }
    const { data, error } = await supabase
      .from('pengaturan')
      .upsert({ kunci: 'utama', nilai })
      .select()
      .single();
    if (error) throw error;
    res.json(data.nilai);
  } catch (err) {
    console.error('[PUT /api/admin/pengaturan]', err);
    res.status(500).json({ error: err.message || 'Gagal menyimpan pengaturan.' });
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