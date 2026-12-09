import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const web = fileURLToPath(new URL('../web', import.meta.url));

// Pendular's mobility desk. Dev on its own port; /api goes to the parking API (apps/parking-api).
// With ?mock=1 the page answers from data/demo/ in the browser and needs no API.
// Build: served under /desk/ (PARKING_DESK_BASE to change), fonts from the Pareto site's public folder.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? (process.env.PARKING_DESK_BASE ?? '/desk/') : '/',
  publicDir: `${web}/public`,
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { port: 5177, proxy: { '/api': process.env.PARKING_API_URL ?? 'http://127.0.0.1:8789' }, fs: { allow: ['../..'] } },
}));
