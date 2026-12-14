/**
 * W4: writing the world's end state. `slimSnapshot` keeps everything the screens read and drops what only
 * bulks the file: notifications and e-mails older than 60 days (people read the recent ones) and the
 * "previous result" kept to undo a daily round's publish. `writeJsonGz` streams the JSON collection by
 * collection, so a big company (the hospital group, 4,000 staff) is not one string past V8's limit.
 */
import { createWriteStream } from 'node:fs';
import { createGzip } from 'node:zlib';

type Row = { id: string; at?: string; createdAt?: string; sentAt?: string };
export type Snapshot = { meta: { now: string } & Record<string, unknown>; collections: Record<string, Row[]> };

const when = (x: Row) => x.at ?? x.createdAt ?? x.sentAt ?? '';

/** Slims the snapshot in place; returns it. */
export function slimSnapshot<S extends Snapshot>(snap: S, keepDays = 60): S {
  const c = snap.collections;
  const cut = new Date(Date.parse(snap.meta.now) - keepDays * 86_400_000).toISOString();
  for (const k of ['notifications', 'outbox'] as const) c[k] = (c[k] ?? []).filter((x) => when(x) >= cut);
  const daily = new Set((c.rounds as unknown as { id: string; kind: string }[] | undefined ?? []).filter((r) => r.kind === 'daily').map((r) => r.id));
  c.roundHistory = (c.roundHistory ?? []).filter((x) => !daily.has(x.id));
  return snap;
}

/** Gzipped JSON of an object, written in pieces: top-level keys, then each array's rows (one level down). */
export async function writeJsonGz(path: string, value: unknown): Promise<void> {
  const gz = createGzip({ level: 9 });
  const file = createWriteStream(path);
  const done = new Promise<void>((ok, fail) => { file.on('finish', ok); file.on('error', fail); gz.on('error', fail); });
  gz.pipe(file);
  const put = async (s: string) => { if (!gz.write(s)) await new Promise((r) => gz.once('drain', r)); };
  const piece = async (v: unknown, depth: number): Promise<void> => {
    if (Array.isArray(v) && depth > 0) {
      await put('[');
      for (let i = 0; i < v.length; i++) await put((i ? ',' : '') + JSON.stringify(v[i] ?? null));
      await put(']');
    } else if (v && typeof v === 'object' && !Array.isArray(v) && depth > 0) {
      await put('{');
      let first = true;
      for (const [k, x] of Object.entries(v)) {
        if (x === undefined) continue;
        await put((first ? '' : ',') + JSON.stringify(k) + ':');
        first = false;
        await piece(x, depth - 1);
      }
      await put('}');
    } else await put(JSON.stringify(v));
  };
  await piece(value, 3);
  gz.end();
  await done;
}
