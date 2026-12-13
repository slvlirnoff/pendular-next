/**
 * W4: the run's audit trail as the demo loads it (audit.json.gz beside state.json.gz). The world's own
 * marks come out: its clock moves (in a real company time passes by itself) and the "world" reason it
 * sends on every write; each chain is hashed again in order, so the audit screen verifies it.
 *
 *   npx tsx src/audit.ts <raw audit.json.gz> <out audit.json.gz>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { chainLine, type AuditDraft, type AuditEvent } from '@pareto/parking/contract';

export async function cleanAudit(lines: AuditEvent[]): Promise<AuditEvent[]> {
  const out: AuditEvent[] = [];
  const tails: Record<string, AuditEvent | null> = {};
  for (const l of lines) {
    if (l.action === 'demo.clock') continue;
    const { seq: _s, id: _i, prev: _p, hash: _h, ...draft } = l as AuditEvent & { id: string; prev: string };
    if (draft.why?.reason === 'world') delete draft.why;
    const line = await chainLine(draft as AuditDraft, tails[`${l.company}|${l.stream}`] ?? null);
    tails[`${l.company}|${l.stream}`] = line;
    out.push(line);
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) throw new Error('usage: audit.ts <raw audit.json.gz> <out audit.json.gz>');
  const raw = readFileSync(from);
  const lines = JSON.parse((from.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8')) as AuditEvent[];
  const out = await cleanAudit(lines);
  writeFileSync(to, gzipSync(JSON.stringify(out)));
  console.log(`${lines.length} lines in, ${out.length} out`);
}
