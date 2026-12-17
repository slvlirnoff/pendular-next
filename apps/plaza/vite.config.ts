import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Plaza, the webshop, and Pocket (/pocket/), the traveller's wallet: two pages of one build.
// Dev on :5180 (5177/5178 are the parking apps, 5179 the Plaza admin), API on :8791.
export default defineConfig({
  base: process.env.PLAZA_BASE ?? '/',
  plugins: [react()],
  build: { rollupOptions: { input: { shop: fileURLToPath(new URL('index.html', import.meta.url)), pocket: fileURLToPath(new URL('pocket/index.html', import.meta.url)) } } },
  server: { port: 5180, strictPort: true, proxy: { '/api': process.env.PLAZA_API_URL ?? 'http://127.0.0.1:8791' } },
  preview: { port: 5180 },
});
