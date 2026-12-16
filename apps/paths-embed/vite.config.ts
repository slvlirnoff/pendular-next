import { defineConfig } from 'vite';

// The component alone, as one file a partner's page loads with a <script> tag:
//   dist/paths-embed.js      ES module (<script type="module">)
//   dist/paths-embed.iife.js plain script, for pages without modules (older CMS)
// No framework and no map library inside: MapLibre is fetched only when the map is switched on.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    lib: { entry: 'src/index.ts', name: 'PathsEmbed', formats: ['es', 'iife'], fileName: (f) => (f === 'es' ? 'paths-embed.js' : 'paths-embed.iife.js') },
  },
});
