/**
 * Cyprien 14 Dec: the tool never goes over parking capacity, whatever path books the space (the
 * desk included). Atelier Nord's demo showed Wed 9 Dec at 21 of 15: three paths let it through.
 */
import { describe, expect, it } from 'vitest';
import { featuredFree, freeDaySpace, permitStartIn } from '../../src/process.js';
import type { Booking, Grant, Release, SpacePool } from '../../src/types.js';
import { context, type Person } from './build.js';

const DAY = '2026-12-10';
const people: Person[] = [{ id: 'E1', ratio: 2 }];
const day = (id: string, poolId: string, extra: Partial<Booking> = {}): Booking => ({ id, employeeId: 'E1', carParkId: 'g', poolId, date: DAY, slotId: 'full', part: 'full', status: 'granted', createdAt: '2026-12-09T10:00:00+01:00', ...extra });
const permit = (id: string, poolId: string, from = '2026-01-01', to = '2026-12-31'): Grant => ({ id, requestId: `R-${id}`, employeeId: id, offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId, from, to });

describe('never over capacity (Cyprien 14 Dec)', () => {
  it('ordinary days past the standard spaces stand on the featured ones: the daily round sees none free', () => {
    // A small lot's day pool: 2 spaces, one accessible and one EV (Atelier Nord).
    const pools: SpacePool[] = [{ id: 'g-occasional', carParkId: 'g', category: 'occasional', spaces: 2, features: [{ feature: 'accessible', spaces: 1 }, { feature: 'ev', spaces: 1, kw: 11 }] }];
    const empty = { ...context({ people }), pools };
    expect(featuredFree(empty, ['g'], DAY).map((f) => f.feature).sort()).toEqual(['accessible', 'ev']);
    const one = { ...empty, bookings: [day('B1', 'g-occasional')] };
    // One ordinary day: it stands on a space open to anyone (the EV one); the kept accessible space stays free.
    expect(featuredFree(one, ['g'], DAY).map((f) => f.feature)).toEqual(['accessible']);
    const two = { ...empty, bookings: [day('B1', 'g-occasional'), day('B2', 'g-occasional')] };
    expect(featuredFree(two, ['g'], DAY)).toEqual([]);
  });

  it('a day booked by hand with the pool full takes a free release, so the round cannot give it again', () => {
    const pools: SpacePool[] = [
      { id: 'g-yearly', carParkId: 'g', category: 'yearly', spaces: 1 },
      { id: 'g-occasional', carParkId: 'g', category: 'occasional', spaces: 1 },
    ];
    const rel: Release = { id: 'L1', grantId: 'P1', employeeId: 'P1', carParkId: 'g', date: DAY, slotId: 'full', part: 'full', createdAt: '2026-12-08T10:00:00+01:00' };
    const ctx = { ...context({ people, grants: [permit('P1', 'g-yearly')], releases: [rel], bookings: [day('B1', 'g-occasional')] }), pools };
    const got = freeDaySpace(ctx, ['g'], DAY, { slotId: 'full', part: 'full' }, 'occasional', 'B2');
    expect(got).toMatchObject({ carParkId: 'g', releaseId: 'L1' });
    expect(got!.releases[0]).toMatchObject({ id: 'L1', rebookedBy: 'B2' });
    // Pool full and the release taken: nothing left.
    const after = { ...ctx, releases: got!.releases, bookings: [...ctx.bookings, day('B2', 'g-occasional', { releaseId: 'L1' })] };
    expect(freeDaySpace(after, ['g'], DAY, { slotId: 'full', part: 'full' }, 'occasional', 'B3')).toBeNull();
  });

  it('a new permit starts after the days already booked on the pool spare spaces', () => {
    const pools: SpacePool[] = [{ id: 'g-carpool', carParkId: 'g', category: 'carpool', spaces: 2 }];
    // One crew holds a space; the daily round gave the other one for 10 Dec.
    const ctx = { ...context({ people, grants: [permit('C1', 'g-carpool')], bookings: [day('B1', 'g-carpool')] }), pools };
    expect(permitStartIn(pools[0]!, '2026-12-11', '2026-12-31', ctx)).toBe('2026-12-11');
    expect(permitStartIn(pools[0]!, '2026-12-09', '2026-12-31', ctx)).toBe('2026-12-11');
    // Permits alone fill it: no start at all.
    const full = { ...ctx, grants: [permit('C1', 'g-carpool'), permit('C2', 'g-carpool')] };
    expect(permitStartIn(pools[0]!, '2026-12-10', '2026-12-31', full)).toBeNull();
  });
});

describe('a first-come permit that starts later (review of PR 204)', () => {
  it('ends what it replaces the day before it really starts, not before the day asked', async () => {
    const { OFFERS } = await import('./build.js');
    const { runFirstCome } = await import('../../src/process.js');
    const { request } = await import('./build.js');
    const offers = OFFERS.map((o) => (o.id === 'yearly' ? { ...o, process: 'firstCome' as const } : o));
    const pools: SpacePool[] = [{ id: 'g-yearly', carParkId: 'g', category: 'yearly', spaces: 1 }];
    const pt: Grant = { id: 'G-PT', requestId: 'R-PT', employeeId: 'E1', offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2026-12-31' };
    // The pool's one space is given to a day on 10 Dec: the permit can only start on 11 Dec.
    const ctx = { ...context({ people, grants: [pt], bookings: [day('B1', 'g-yearly', { employeeId: 'X' })] }), pools, offers };
    const res = runFirstCome(request('E1', 'yearly', { period: { from: DAY, to: '2026-12-31' } }), ctx);
    expect(res.grants[0]).toMatchObject({ kind: 'permit', from: '2026-12-11' });
    expect(res.ended?.find((g) => g.id === 'G-PT')?.endedOn).toBe(DAY);
  });
});
