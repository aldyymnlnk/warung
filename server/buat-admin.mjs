// server/buat-admin.mjs
// Membuat akun pengelola baru, atau mengatur ulang kata sandi akun yang sudah ada.
// Pakai:  node buat-admin.mjs email@contoh.com
// Kata sandi diketik di terminal (tidak disimpan di file mana pun).
import readline from 'node:readline/promises';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum diisi di file .env (folder server).');
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const email = (process.argv[2] || (await rl.question('Email pengelola: '))).trim().toLowerCase();
const password = await rl.question('Kata sandi baru: ');
rl.close();

if (!email || password.length < 8) {
  console.error('Email wajib diisi dan kata sandi minimal 8 karakter.');
  process.exit(1);
}

const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

// Cari akun yang sudah ada
let found = null;
for (let page = 1; page <= 20 && !found; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) { console.error('Gagal membaca daftar akun:', error.message); process.exit(1); }
  found = data.users.find((u) => (u.email || '').toLowerCase() === email) || null;
  if (data.users.length < 200) break;
}

if (found) {
  const { error } = await admin.auth.admin.updateUserById(found.id, { password, email_confirm: true });
  if (error) { console.error('Gagal mengubah kata sandi:', error.message); process.exit(1); }
  console.log(`Kata sandi akun ${email} berhasil diatur ulang.`);
} else {
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) { console.error('Gagal membuat akun:', error.message); process.exit(1); }
  console.log(`Akun ${email} berhasil dibuat.`);
}

const daftar = (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
if (!daftar.includes(email)) {
  console.log(`\nPENTING: tambahkan ${email} ke ADMIN_EMAILS di file .env, lalu jalankan ulang server.`);
}