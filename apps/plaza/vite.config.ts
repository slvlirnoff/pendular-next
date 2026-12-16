import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Plaza, the webshop. Dev on :5180 (5177/5178 are the parking apps, 5179 the Plaza admin), API on :8791.
export default defineConfig({
  base: process.env.PLAZA_BASE ?? '/',
  plugins: [react()],
  server: { port: 5180, strictPort: true, proxy: { '/api': process.env.PLAZA_API_URL ?? 'http://127.0.0.1:8791' } },
  preview: { port: 5180 },
});
