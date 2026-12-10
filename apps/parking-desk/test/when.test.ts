import { describe, expect, it } from 'vitest';
import { fmtWhen, relDay } from '../src/lib/format.js';

// A daily round for Thu 10 Dec runs Wed 9 Dec at 15:00: the run time must read against the demo clock, apart from the day it is for.
const t = (k: string, v: Record<string, string | number> = {}) => `${k}|${Object.values(v).join('|')}`;

describe('round run time in words (Cyprien 10 Dec)', () => {
  it('names today, tomorrow and yesterday against the demo day, at the site time', () => {
    expect(relDay('2026-12-09T15:00:00+01:00', '2026-12-09')).toBe('today');
    expect(relDay('2026-12-10T15:00:00+01:00', '2026-12-09')).toBe('tomorrow');
    expect(relDay('2026-12-08T15:00:00+01:00', '2026-12-09')).toBe('yesterday');
    expect(relDay('2026-12-09T23:30:00Z', '2026-12-09')).toBe('tomorrow'); // 00:30 in Zurich
    expect(relDay('2026-12-14T15:00:00+01:00', '2026-12-09')).toBeNull();
  });
  it('gives the time, and the day only when it is not near', () => {
    expect(fmtWhen('2026-12-09T15:00:00+01:00', 'en', t, '2026-12-09')).toBe('d.when.today|15:00');
    expect(fmtWhen('2026-12-14T15:00:00+01:00', 'en', t, '2026-12-09')).toMatch(/^d\.when\.on\|Mon,? 14 Dec\|15:00$/);
  });
});

import { notGivenOf } from '../src/lib/spaces.js';

describe('yearly round: why spaces are not given (Cyprien 10 Dec, "Not given 2")', () => {
  const pool = { id: 'y', category: 'yearly' as const, spaces: 10, features: [{ feature: 'accessible' as const, spaces: 3 }], unusedGoesTo: { accessible: 'keep' as const } };
  const g = (acc: boolean) => ({ granted: true, poolId: 'y', assigned: { poolId: 'y', features: acc ? ['accessible' as const] : [] } });
  it('names the accessible spaces kept free, then what is left', () => {
    expect(notGivenOf(3, [g(true), ...Array(6).fill(g(false))], [pool])).toEqual({ kept: [{ feature: 'accessible', n: 2 }], other: 1 });
  });
  it('says nothing kept when the pool gives unused accessible spaces to anyone', () => {
    expect(notGivenOf(2, [g(false)], [{ ...pool, unusedGoesTo: { accessible: 'general' as const } }])).toEqual({ kept: [], other: 2 });
  });
});
