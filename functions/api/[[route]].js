import { createClient } from '@supabase/supabase-js';

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function getSupabase(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum diatur di Cloudflare.');
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getAdminEmails(env) {
  return (env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function isValidPhotoUrl(url, supabaseUrl) {
  if (!url) return true;
  const expectedPrefix = `${supabaseUrl}/storage/v1/object/public/produk/`;
  return typeof url === 'string' && url.startsWith(expectedPrefix);
}

async function verifyAdmin(request, supabase, env) {
  const admins = getAdminEmails(env);
  if (admins.length === 0) {
    return { error: json({ error: 'Daftar admin (ADMIN_EMAILS) belum dikonfigurasi.' }, 403) };
  }
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!token) {
    return { error: json({ error: 'Sesi tidak ditemukan. Silakan masuk kembali.' }, 401) };
  }
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user?.email) {
    return { error: json({ error: 'Sesi kedaluwarsa. Silakan masuk kembali.' }, 401) };
  }
  if (!admins.includes(data.user.email.toLowerCase())) {
    return { error: json({ error: 'Akun ini tidak memiliki izin pengelola.' }, 403) };
  }
  return { user: data.user };
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const method = request.method.toUpperCase();

  let supabase;
  try {
    supabase = getSupabase(env);
  } catch (err) {
    return json({ error: err.message }, 500);
  }

  try {
    // ==================== ENDPOINT PUBLIK ====================
    if (method === 'GET' && path === '/api/katalog') {
      const [setRes, katRes, prodRes] = await Promise.all([
        supabase.from('pengaturan').select('nilai').eq('kunci', 'utama').maybeSingle(),
        supabase.from('kategori').select('*').order('urutan', { ascending: true }),
        supabase.from('produk').select('*').order('urutan', { ascending: true }),
      ]);
      if (katRes.error) throw katRes.error;
      if (prodRes.error) throw prodRes.error;

      return json(
        {
          pengaturan: setRes.data?.nilai || {},
          kategori: katRes.data || [],
          produk: prodRes.data || [],
        },
        200,
        { 'Cache-Control': 'no-store, no-cache, must-revalidate' }
      );
    }

    // ==================== AUTH PENGELOLA ====================
    if (method === 'POST' && path === '/api/admin/login') {
      const { email, password } = await request.json().catch(() => ({}));
      if (!email || !password) {
        return json({ error: 'Email dan kata sandi wajib diisi.' }, 400);
      }
      if (!getAdminEmails(env).includes(String(email).trim().toLowerCase())) {
        return json({ error: 'Email tidak terdaftar sebagai pengelola.' }, 403);
      }
      const { data, error } = await supabase.auth.signInWithPassword({
        email: String(email).trim(),
        password: String(password),
      });
      if (error || !data.session) {
        return json({ error: 'Email atau kata sandi belum sesuai.' }, 401);
      }
      return json({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        user: { email: data.user.email },
      });
    }

    if (method === 'POST' && path === '/api/admin/refresh') {
      const { refresh_token } = await request.json().catch(() => ({}));
      if (!refresh_token) return json({ error: 'Token tidak ada.' }, 400);

      const { data, error } = await supabase.auth.refreshSession({ refresh_token });
      if (error || !data.session) {
        return json({ error: 'Gagal memperbarui sesi.' }, 401);
      }
      return json({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
    }

    // ==================== ROUTE ADMIN TERPROTEKSI ====================
    if (path.startsWith('/api/admin/')) {
      const auth = await verifyAdmin(request, supabase, env);
      if (auth.error) return auth.error;

      // Ringkasan
      if (method === 'GET' && path === '/api/admin/ringkasan') {
        const [katRes, prodRes] = await Promise.all([
          supabase.from('kategori').select('id', { count: 'exact' }),
          supabase.from('produk').select('id, tersedia, unggulan'),
        ]);
        if (katRes.error) throw katRes.error;
        if (prodRes.error) throw prodRes.error;
        const produk = prodRes.data || [];
        return json({
          total_produk: produk.length,
          produk_habis: produk.filter((p) => !p.tersedia).length,
          produk_unggulan: produk.filter((p) => Boolean(p.unggulan)).length,
          total_kategori: katRes.count || 0,
        });
      }

      // Tambah Produk
      if (method === 'POST' && path === '/api/admin/produk') {
        const body = await request.json();
        const { kategori_id, nama, deskripsi, satuan, harga, foto_url, tersedia, unggulan, hanya_minggu, urutan } = body;
        if (!kategori_id || !nama || !satuan) {
          return json({ error: 'Kategori, nama, dan satuan wajib diisi.' }, 400);
        }
        if (!isValidPhotoUrl(foto_url, env.SUPABASE_URL)) {
          return json({ error: 'URL foto tidak valid.' }, 400);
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
        return json(data);
      }

      // Ubah / Toggle Stok / Hapus Produk (/api/admin/produk/:id atau /api/admin/produk/:id/tersedia)
      const prodMatch = path.match(/^\/api\/admin\/produk\/([^/]+)(\/tersedia)?$/);
      if (prodMatch) {
        const id = prodMatch[1];
        const isTersediaSub = Boolean(prodMatch[2]);

        if (method === 'PATCH' && isTersediaSub) {
          const { tersedia } = await request.json();
          const { data, error } = await supabase
            .from('produk')
            .update({ tersedia: Boolean(tersedia) })
            .eq('id', id)
            .select()
            .single();
          if (error) throw error;
          return json(data);
        }

        if (method === 'PUT' && !isTersediaSub) {
          const body = await request.json();
          const { kategori_id, nama, deskripsi, satuan, harga, foto_url, tersedia, unggulan, hanya_minggu, urutan } = body;
          if (!isValidPhotoUrl(foto_url, env.SUPABASE_URL)) {
            return json({ error: 'URL foto tidak valid.' }, 400);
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
          return json(data);
        }

        if (method === 'DELETE' && !isTersediaSub) {
          const { error } = await supabase.from('produk').delete().eq('id', id);
          if (error) throw error;
          return json({ ok: true });
        }
      }

      // Tambah Kategori
      if (method === 'POST' && path === '/api/admin/kategori') {
        const { nama, halaman, urutan } = await request.json();
        if (!nama || !String(nama).trim()) {
          return json({ error: 'Nama kategori wajib diisi.' }, 400);
        }
        if (!['sarapan', 'ikan', 'warung', 'acara'].includes(halaman)) {
          return json({ error: 'Halaman tujuan kategori tidak valid.' }, 400);
        }
        const { data, error } = await supabase
          .from('kategori')
          .insert([{ nama: String(nama).trim(), halaman, urutan: parseInt(urutan, 10) || 0 }])
          .select()
          .single();
        if (error) throw error;
        return json(data);
      }

      // Ubah / Hapus Kategori (/api/admin/kategori/:id)
      const katMatch = path.match(/^\/api\/admin\/kategori\/([^/]+)$/);
      if (katMatch) {
        const id = katMatch[1];
        if (method === 'PUT') {
          const { nama, halaman, urutan } = await request.json();
          const { data, error } = await supabase
            .from('kategori')
            .update({ nama: String(nama).trim(), halaman, urutan: parseInt(urutan, 10) || 0 })
            .eq('id', id)
            .select()
            .single();
          if (error) throw error;
          return json(data);
        }
        if (method === 'DELETE') {
          const { count } = await supabase
            .from('produk')
            .select('id', { count: 'exact', head: true })
            .eq('kategori_id', id);
          if (count && count > 0) {
            return json({ error: `Kategori masih berisi ${count} produk dan tidak bisa dihapus.` }, 400);
          }
          const { error } = await supabase.from('kategori').delete().eq('id', id);
          if (error) throw error;
          return json({ ok: true });
        }
      }

      // Pengaturan
      if (path === '/api/admin/pengaturan') {
        if (method === 'GET') {
          const { data } = await supabase.from('pengaturan').select('nilai').eq('kunci', 'utama').maybeSingle();
          return json(data?.nilai || {});
        }
        if (method === 'PUT') {
          const nilai = await request.json().catch(() => ({}));
          if (nilai.foto_rumah && !isValidPhotoUrl(nilai.foto_rumah, env.SUPABASE_URL)) {
            return json({ error: 'URL foto rumah tidak valid.' }, 400);
          }
          const { data, error } = await supabase
            .from('pengaturan')
            .upsert({ kunci: 'utama', nilai })
            .select()
            .single();
          if (error) throw error;
          return json(data.nilai);
        }
      }

      // Upload Foto (Web FormData bawaan Cloudflare Workers, tanpa Multer)
      if (method === 'POST' && path === '/api/admin/upload') {
        const formData = await request.formData();
        const file = formData.get('foto');
        if (!file || typeof file === 'string') {
          return json({ error: 'File foto tidak ditemukan.' }, 400);
        }
        const allowed = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowed.includes(file.type)) {
          return json({ error: 'Format foto harus JPG, PNG, atau WebP.' }, 400);
        }
        if (file.size > 3 * 1024 * 1024) {
          return json({ error: 'Ukuran foto maksimal 3 MB.' }, 400);
        }

        const ext = file.type === 'image/webp' ? 'webp' : file.type === 'image/png' ? 'png' : 'jpg';
        const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const buffer = await file.arrayBuffer();

        const { error } = await supabase.storage
          .from('produk')
          .upload(fileName, buffer, {
            contentType: file.type,
            upsert: false,
          });
        if (error) throw error;

        const { data: pub } = supabase.storage.from('produk').getPublicUrl(fileName);
        return json({ foto_url: pub.publicUrl, url: pub.publicUrl });
      }
    }

    return json({ error: 'Endpoint tidak ditemukan.' }, 404);
  } catch (err) {
    console.error('[Cloudflare API Error]', err);
    return json({ error: err.message || 'Terjadi gangguan pada server.' }, 500);
  }
}