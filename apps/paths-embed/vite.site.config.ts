import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The configurator and the three example sites, as static pages beside the component.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist/site',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: {
        configurator: resolve(__dirname, 'index.html'),
        hotel: resolve(__dirname, 'examples/hotel.html'),
        tourism: resolve(__dirname, 'examples/tourism.html'),
        transit: resolve(__dirname, 'examples/transit.html'),
      },
    },
  },
  server: { port: 5178, proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:8787' } },
});
