// Writes apps/parking-desk/test/layout-inline-baseline.json: inline style={{…}} per .tsx file (layout review L0).
// Run after removing inline styles, never to allow more: `node scripts/inline-style-baseline.mjs`.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const DIRS = ['apps/parking-desk/src', 'apps/parking-me/src', 'packages/parking-ui/src'];
const files = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : []; });
const counts = {};
for (const d of DIRS) for (const f of files(join(root, d))) { const n = (readFileSync(f, 'utf8').match(/style=\{\{/g) ?? []).length; if (n) counts[relative(root, f)] = n; }
const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
const total = Object.values(sorted).reduce((a, b) => a + b, 0);
writeFileSync(join(root, 'apps/parking-desk/test/layout-inline-baseline.json'), JSON.stringify({ how: 'node scripts/inline-style-baseline.mjs (only after removing inline styles)', total, counts: sorted }, null, 1) + '\n');
console.log('inline styles:', total);
