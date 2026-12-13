/**
 * Db.by indexes are kept up to date on each put and remove (world run perf, 13 Dec). They must give
 * what a rebuild gives, and a list handed out before a write must not change under its holder.
 */
import { describe, expect, it } from 'vitest';
import { COLLECTIONS, Db, type Snapshot } from '../src/state.js';

const req = (id: string, employeeId: string, status = 'submitted') => ({ id, employeeId, status }) as never;

function db(): Db {
  const collections = Object.fromEntries(COLLECTIONS.map((c) => [c, []])) as unknown as Snapshot['collections'];
  (collections as Record<string, unknown[]>).requests = [req('R1', 'E1'), req('R2', 'E2'), req('R3', 'E1')];
  return new Db({ meta: {} as Snapshot['meta'], collections });
}
const byEmp = (d: Db) => d.by('requests', 'employee', (r) => r.employeeId);
const ids = (xs: { id: string }[] | undefined) => (xs ?? []).map((x) => x.id);
const rebuilt = (d: Db) => {
  const m = new Map<string, string[]>();
  for (const r of d.all('requests')) m.set(r.employeeId, [...(m.get(r.employeeId) ?? []), r.id]);
  return m;
};

describe('Db.by kept in place', () => {
  it('follows put (new, same key, key moved) and remove like a rebuild', () => {
    const d = db();
    expect(ids(byEmp(d).get('E1'))).toEqual(['R1', 'R3']);
    d.put('requests', req('R4', 'E2'));
    d.put('requests', req('R1', 'E1', 'cancelled'));
    expect(byEmp(d).get('E1')!.find((r) => r.id === 'R1')!.status).toBe('cancelled');
    d.put('requests', req('R3', 'E2'));
    d.remove('requests', 'R2');
    for (const [k, v] of rebuilt(d)) expect(ids(byEmp(d).get(k)).sort()).toEqual([...v].sort());
    expect(byEmp(d).get('E3')).toBeUndefined();
    d.remove('requests', 'R1');
    expect(byEmp(d).has('E1')).toBe(false);
  });

  it('does not change a list already handed out (looping while writing)', () => {
    const d = db();
    const held = byEmp(d).get('E1')!;
    const seen: string[] = [];
    for (const r of held) {
      seen.push(r.id);
      d.put('requests', req(`${r.id}-copy`, 'E1'));
      d.put('requests', req(r.id, 'E9'));
    }
    expect(seen).toEqual(['R1', 'R3']);
    expect(ids(held)).toEqual(['R1', 'R3']);
    expect(ids(byEmp(d).get('E1'))).toEqual(['R1-copy', 'R3-copy']);
    expect(ids(byEmp(d).get('E9'))).toEqual(['R1', 'R3']);
  });

  it('drops the index on rollback', () => {
    const d = db();
    d.commit();
    byEmp(d);
    d.put('requests', req('R5', 'E1'));
    d.rollback();
    expect(ids(byEmp(d).get('E1'))).toEqual(['R1', 'R3']);
  });
});
