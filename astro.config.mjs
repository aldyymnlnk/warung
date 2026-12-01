import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  output: 'static',
  redirects: {
    '/ikan': '/ikan-bumbu',
    '/acara': '/pesan-acara',
  },
  vite: {
    plugins: [tailwindcss()],
    server: {
      port: 4321,
      proxy: {
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
      },
    },
  },
});