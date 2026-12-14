/**
 * W4: the world's end state as the demo's start state (data/demo/world/state.json.gz). Keeps everything
 * the screens read; drops what only bulks the file: notifications and e-mails older than 60 days
 * (people read the recent ones) and the "previous result" kept to undo a daily round's publish.
 *   npx tsx src/slim.ts <state.json> <out.json.gz>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { slimSnapshot, type Snapshot } from './snapshot.js';

const [, , from, to] = process.argv;
if (!from || !to) throw new Error('usage: slim.ts <state.json> <out.json.gz>');
const snap = JSON.parse(readFileSync(from, 'utf8')) as Snapshot;
const c = snap.collections;
const kb = (v: unknown) => Math.round(JSON.stringify(v).length / 1024);
const before = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, kb(v)]));
slimSnapshot(snap);
const text = JSON.stringify(snap);
writeFileSync(to, gzipSync(text, { level: 9 }));
for (const [k, v] of Object.entries(c)) if (before[k] !== kb(v)) console.log(`${k}: ${before[k]} KB -> ${kb(v)} KB`);
console.log(`state ${Math.round(text.length / 1048576)} MB, ${to} written`);
