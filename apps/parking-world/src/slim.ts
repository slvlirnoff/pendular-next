/**
 * W4: the world's end state as the demo's start state (data/demo/world/state.json.gz). Keeps everything
 * the screens read; drops what only bulks the file: notifications and e-mails older than 60 days
 * (people read the recent ones) and the "previous result" kept to undo a daily round's publish.
 *   npx tsx src/slim.ts <state.json> <out.json.gz>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const [, , from, to] = process.argv;
if (!from || !to) throw new Error('usage: slim.ts <state.json> <out.json.gz>');
const snap = JSON.parse(readFileSync(from, 'utf8')) as { meta: { now: string }; collections: Record<string, { id: string; at?: string; createdAt?: string; sentAt?: string }[]> };
const c = snap.collections;
const cut = new Date(Date.parse(snap.meta.now) - 60 * 86_400_000).toISOString();
const when = (x: { at?: string; createdAt?: string; sentAt?: string }) => x.at ?? x.createdAt ?? x.sentAt ?? '';
const kb = (v: unknown) => Math.round(JSON.stringify(v).length / 1024);
const before = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, kb(v)]));
for (const k of ['notifications', 'outbox'] as const) c[k] = (c[k] ?? []).filter((x) => when(x) >= cut);
const daily = new Set((c.rounds as unknown as { id: string; kind: string }[]).filter((r) => r.kind === 'daily').map((r) => r.id));
c.roundHistory = (c.roundHistory ?? []).filter((x) => !daily.has(x.id));
const text = JSON.stringify(snap);
writeFileSync(to, gzipSync(text, { level: 9 }));
for (const [k, v] of Object.entries(c)) if (before[k] !== kb(v)) console.log(`${k}: ${before[k]} KB -> ${kb(v)} KB`);
console.log(`state ${Math.round(text.length / 1048576)} MB, ${to} written`);
