import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TripIds } from '../src/tripIds.js';

// Service 0:A runs 1 and 3 December 2026 (bits 0 and 2), 0:B on 2 December, 1:A from 13 December daily for 8 days.
const table = [
  'S\t0:A\t20261201\t05',
  'S\t0:B\t20261202\t01',
  'S\t1:A\t20261213\tff',
  'T\tch:1:sjyid:1:1-001\t.ojp-a.j26\t0:A',
  'T\tch:1:sjyid:1:1-001\t.ojp-a2.j26\t0:B',
  'T\tch:1:sjyid:1:1-001\t.ojp-a.j27\t1:A',
  'T\tch:1:sjyid:2:2-001\t.ojp-b.j26\t0:A',
].join('\n') + '\n';

function file(content: string) {
  const path = join(mkdtempSync(join(tmpdir(), 'trip-ids-')), 'trip-ids.tsv');
  writeFileSync(path, content);
  return path;
}

describe('TripIds', () => {
  it('gives the trips of a journey that run on the date', async () => {
    const t = await new TripIds(file(table), () => {}).lookup(['ch:1:sjyid:1:1-001', 'ch:1:sjyid:9:9-001', '.ojp-a.j26']);
    expect(t('ch:1:sjyid:1:1-001', '20261201')).toEqual(['.ojp-a.j26']);
    expect(t('ch:1:sjyid:1:1-001', '20261202')).toEqual(['.ojp-a2.j26']);
    expect(t('ch:1:sjyid:1:1-001', '20261204')).toEqual([]);
    expect(t('ch:1:sjyid:1:1-001', '20261220')).toEqual(['.ojp-a.j27']);
    expect(t('ch:1:sjyid:1:1-001')).toEqual(['.ojp-a.j26', '.ojp-a2.j26', '.ojp-a.j27']);
    expect(t('ch:1:sjyid:9:9-001', '20261201')).toBeUndefined();
    expect(t('.ojp-a.j26', '20261201')).toBeUndefined();
  });

  it('reads the file again when it changes', async () => {
    const path = file(table);
    const ids = new TripIds(path, () => {});
    await ids.lookup(['ch:1:sjyid:2:2-001']);
    writeFileSync(path, 'S\t0:Z\t20261201\t01\nT\tch:1:sjyid:2:2-001\t.ojp-z.j26\t0:Z\n');
    const t = await ids.lookup(['ch:1:sjyid:2:2-001']);
    expect(t('ch:1:sjyid:2:2-001', '20261201')).toEqual(['.ojp-z.j26']);
  });

  it('passes everything on when there is no file', async () => {
    const t = await new TripIds('/nonexistent/trip-ids.tsv', () => {}).lookup(['x']);
    expect(t('x', '20261201')).toBeUndefined();
  });
});
