import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const web = fileURLToPath(new URL('../web', import.meta.url));

// The redesigned site, next to the current one (apps/web). It reuses that site's search form
// parts, map, method page, formatting and translations ("@web/…"), and its public files
// (pictograms, fonts, map style).
//   dev:   its own port, at the root, with the current site's public folder
//   build: served by the API under /next/, where the current site at / already has the public files
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/next/' : '/',
  publicDir: command === 'build' ? false : `${web}/public`,
  plugins: [react()],
  resolve: {
    alias: { '@web': `${web}/src` },
    dedupe: ['react', 'react-dom', 'maplibre-gl'],
  },
  server: { port: 5174, proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:8787' }, fs: { allow: ['../..'] } },
}));
