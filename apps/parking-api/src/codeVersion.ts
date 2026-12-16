/**
 * ST10c (review of PR 231): the version of the code that computes the values kept in the store
 * (`parking.kept`). A deploy that changes the ledger, parking use or report code must not serve
 * the months an older build computed: the stamp of a kept value carries this hash. It is the hash
 * of the parking sources (packages/parking/src, apps/parking-api/src), else PARKING_BUILD, else
 * the start time (nothing kept is reused).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let cached: string | null = null;

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|json)$/.test(name)) out.push(p);
  }
}

export function codeVersion(): string {
  if (cached) return cached;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const files: string[] = [];
    for (const d of [join(here, '../../../packages/parking/src'), here]) walk(d, files);
    const h = createHash('sha256');
    for (const f of files) h.update(f.slice(f.lastIndexOf('/src/'))).update(readFileSync(f));
    cached = h.digest('hex').slice(0, 16);
  } catch {
    cached = process.env.PARKING_BUILD || `start-${Date.now()}`;
  }
  return cached;
}
