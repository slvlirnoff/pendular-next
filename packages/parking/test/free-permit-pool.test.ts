/** Cyprien 13 Dec: a permit the desk grants by hand never goes over capacity; the reserve takes it, else nothing. */
import { describe, expect, it } from 'vitest';
import { freePermitPool, peakHeld } from '../src/contract/index.js';
import type { Grant, SpacePool } from '../src/types.js';

const pools = [
  { id: 'p-yearly', carParkId: 'p', category: 'yearly', purpose: 'yearly', spaces: 2 },
  { id: 'p-reserve', carParkId: 'p', category: 'reserve', purpose: 'reserve', spaces: 1 },
] as SpacePool[];
const g = (id: string, poolId: string, from: string, to: string, endedOn?: string) => ({ id, requestId: id, employeeId: id, offerId: 'o', kind: 'permit', poolId, carParkId: 'p', from, to, ...(endedOn ? { endedOn } : {}) }) as Grant;

describe('freePermitPool', () => {
  it('counts the busiest day of the period', () => {
    expect(peakHeld([g('a', 'p-yearly', '2026-01-01', '2026-12-31'), g('b', 'p-yearly', '2026-06-01', '2026-12-31')], 'p-yearly', '2026-03-01', '2026-12-31')).toBe(2);
    expect(peakHeld([g('a', 'p-yearly', '2026-01-01', '2026-12-31', '2026-04-30'), g('b', 'p-yearly', '2026-06-01', '2026-12-31')], 'p-yearly', '2026-03-01', '2026-12-31')).toBe(1);
  });
  it('takes the pool, then the reserve, then nothing', () => {
    const one = [g('a', 'p-yearly', '2026-01-01', '2026-12-31')];
    expect(freePermitPool(pools, one, 'p-yearly', 'p', '2026-03-01', '2026-12-31')).toBe('p-yearly');
    const full = [...one, g('b', 'p-yearly', '2026-06-01', '2026-12-31')];
    expect(freePermitPool(pools, full, 'p-yearly', 'p', '2026-03-01', '2026-12-31')).toBe('p-reserve');
    expect(freePermitPool(pools, [...full, g('c', 'p-reserve', '2026-01-01', '2026-12-31')], 'p-yearly', 'p', '2026-03-01', '2026-12-31')).toBeNull();
  });
});
