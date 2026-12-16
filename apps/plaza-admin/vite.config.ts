import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const web = fileURLToPath(new URL('../web', import.meta.url));

// Plaza Admin. Dev on :5179; /admin/api goes to the admin API (apps/plaza-admin-api, :8792).
// Build: served under /admin/ (PLAZA_ADMIN_BASE to change), fonts from the Pareto site's public folder.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? (process.env.PLAZA_ADMIN_BASE ?? '/admin/') : '/',
  publicDir: `${web}/public`,
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { port: 5179, proxy: { '/admin/api': process.env.PLAZA_ADMIN_API_URL ?? 'http://127.0.0.1:8792' }, fs: { allow: ['../..'] } },
}));
