// scripts/buat-tema.mjs
// Membuat src/styles/tema-warna.css dari warna yang dipakai di folder src.
// Jalankan dari folder utama proyek:   node scripts/buat-tema.mjs
// Jalankan ulang kalau Bapak menambah halaman/komponen baru yang memakai warna palet
// (misalnya bg-[#0A66C2]) supaya warna itu ikut berganti saat tema aktif.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
const SRC = path.join(ROOT, 'src');
const KELUAR = path.join(SRC, 'styles', 'tema-warna.css');

// Warna bawaan website (tema Standar)
const DASAR = {
  roof: '#0A66C2', roofGelap: '#08529C', link: '#0A5BB0',
  trim: '#DE3E1E', btn: '#D8381C',
  dinding: '#F3D53B', dindingLembut: '#FBEFA6', latar: '#FBF6DF',
};

// Warna tiap tema. Hanya yang berbeda dari DASAR yang diganti.
const TEMA = {
  natal: {
    roof: '#166534', roofGelap: '#14532D', link: '#166534',
    trim: '#C62828', btn: '#B91C1C',
    dinding: '#F4DE9A', dindingLembut: '#FBEFC9', latar: '#FFF7EA',
    ucapanBg: '#14532D', ucapanFg: '#FFF8E1',
  },
  tahun_baru: {
    roof: '#14285E', roofGelap: '#0B1B45', link: '#1E3A8A',
    dinding: '#F5C84B', dindingLembut: '#FBE9A8', latar: '#F7F4EA',
    ucapanBg: '#0B1B45', ucapanFg: '#FFE08A',
  },
  idul_fitri: {
    roof: '#0F6B4B', roofGelap: '#0B5239', link: '#0F6B4B',
    trim: '#A16207', btn: '#A16207',
    dinding: '#F2E3AE', dindingLembut: '#F9F0CF', latar: '#FBF8EA',
    ucapanBg: '#0B5239', ucapanFg: '#FDE9A6',
  },
};

const VAR_CSS = { roof: '--roof', trim: '--trim', dinding: '--wall', dindingLembut: '--wall-soft', latar: '--bg', btn: '--btn', link: '--link' };

const PROPERTI = {
  bg: ['background-color'], text: ['color'], border: ['border-color'],
  'border-t': ['border-top-color'], 'border-b': ['border-bottom-color'],
  'border-l': ['border-left-color'], 'border-r': ['border-right-color'],
  ring: ['--tw-ring-color'], accent: ['accent-color'], fill: ['fill'], stroke: ['stroke'],
  outline: ['outline-color'],
};
const VARIAN = { '': '', hover: ':hover', focus: ':focus', file: '::file-selector-button' };

const peran = new Map(Object.entries(DASAR).map(([k, v]) => [v.toUpperCase(), k]));

function semuaBerkas(dir, hasil = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) semuaBerkas(p, hasil);
    else if (/\.(astro|js|ts|jsx|tsx|html)$/.test(e.name)) hasil.push(p);
  }
  return hasil;
}

const POLA = /(?:([a-z-]+):)?(bg|text|border-[tblr]|border|ring|accent|fill|stroke|outline)-\[(#[0-9A-Fa-f]{6})\](?:\/(\d{1,3}))?/g;
const token = new Map();
const dilewati = new Set();
for (const f of semuaBerkas(SRC)) {
  const isi = fs.readFileSync(f, 'utf8');
  for (const m of isi.matchAll(POLA)) {
    const [semua, varian = '', awalan, hex, opas] = m;
    if (!(varian in VARIAN)) { dilewati.add(semua); continue; }
    if (!peran.has(hex.toUpperCase())) continue;
    token.set(semua, { varian, awalan, hex: hex.toUpperCase(), opas });
  }
}

function nilai(hex, opas) {
  return opas ? `color-mix(in srgb, ${hex} ${opas}%, transparent)` : hex;
}

let css = '/* DIBUAT OTOMATIS oleh scripts/buat-tema.mjs. Jangan diubah tangan; ubah skripnya lalu jalankan ulang. */\n';
for (const [nama, warna] of Object.entries(TEMA)) {
  const pilih = `html[data-tema="${nama}"]`;
  const vars = [];
  for (const [kunci, varCss] of Object.entries(VAR_CSS)) if (warna[kunci]) vars.push(`${varCss}:${warna[kunci]}`);
  vars.push(`--tema-ucapan-bg:${warna.ucapanBg}`, `--tema-ucapan-fg:${warna.ucapanFg}`);
  css += `\n/* ===== ${nama} ===== */\n${pilih}{${vars.join(';')}}\n`;
  const aturan = [];
  for (const [tok, t] of [...token].sort((a, b) => a[0].localeCompare(b[0]))) {
    const baru = warna[peran.get(t.hex)];
    if (!baru || baru.toUpperCase() === t.hex) continue;
    const dekl = PROPERTI[t.awalan].map((p) => `${p}:${nilai(baru, t.opas)}`).join(';');
    aturan.push(`${pilih} [class~="${tok}" i]${VARIAN[t.varian]}{${dekl}}`);
  }
  css += aturan.join('\n') + '\n';
}
fs.mkdirSync(path.dirname(KELUAR), { recursive: true });
fs.writeFileSync(KELUAR, css);
console.log(`Selesai: ${token.size} warna ditemukan, ${css.split('\n').length} baris ditulis ke ${path.relative(ROOT, KELUAR)}`);
if (dilewati.size) console.log('Dilewati (varian belum didukung):', [...dilewati].join(', '));
