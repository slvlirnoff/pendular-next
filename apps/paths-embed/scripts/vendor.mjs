// MapLibre beside the widget (dist/vendor/), so that a Paths server serves the map library itself
// and its own pages need no third-party script. Sites that load the widget from elsewhere fall
// back to unpkg (src/map.ts).
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const dir = join(dirname(require.resolve('maplibre-gl/package.json')), 'dist');
mkdirSync('dist/vendor', { recursive: true });
for (const f of ['maplibre-gl.js', 'maplibre-gl.css']) copyFileSync(join(dir, f), join('dist/vendor', f));
console.log('dist/vendor: maplibre-gl.js, maplibre-gl.css');
