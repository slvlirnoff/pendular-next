import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const web = fileURLToPath(new URL('../web', import.meta.url));

// Prisme, the reach of a site on a map, beside Pareto and Paths. Like Paths it reuses the site's
// pictograms, fonts, map style and design tokens ("@web/…").
//   dev:   its own port, at the root, with the site's public folder
//   build: served by the API under /prisme/, where the site at / already has the public files;
//          or, with PRISME_BASE=/ (and PRISME_OUT_DIR), at the root of a host of its own
const base = process.env.PRISME_BASE ?? '/prisme/';

export default defineConfig(({ command }) => ({
  base: command === 'build' ? base : '/',
  publicDir: command === 'build' && base !== '/' ? false : `${web}/public`,
  build: { outDir: process.env.PRISME_OUT_DIR ?? 'dist' },
  plugins: [react()],
  resolve: {
    alias: { '@web': `${web}/src` },
    dedupe: ['react', 'react-dom', 'maplibre-gl'],
  },
  server: { port: 5176, proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:8787' }, fs: { allow: ['../..'] } },
}));
