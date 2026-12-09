import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const web = fileURLToPath(new URL('../web', import.meta.url));

// Paths, the trip planner on a map, beside Pareto. It reuses the site's pictograms, fonts and
// map style (its public folder), and its line badges, formatting and translations ("@web/…").
//   dev:   its own port, at the root, with the site's public folder
//   build: served by the API under /paths/, where the site at / already has the public files;
//          or, with PATHS_BASE=/ (and PATHS_OUT_DIR), at the root of a host of its own
//          (paths.example.ch), the public files with it
const base = process.env.PATHS_BASE ?? '/paths/';

export default defineConfig(({ command }) => ({
  base: command === 'build' ? base : '/',
  publicDir: command === 'build' && base !== '/' ? false : `${web}/public`,
  build: { outDir: process.env.PATHS_OUT_DIR ?? 'dist' },
  plugins: [react()],
  resolve: {
    alias: { '@web': `${web}/src` },
    dedupe: ['react', 'react-dom', 'maplibre-gl'],
  },
  server: { port: 5175, proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:8787' }, fs: { allow: ['../..'] } },
}));
