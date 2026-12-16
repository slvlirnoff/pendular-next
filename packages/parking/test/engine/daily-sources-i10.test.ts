/**
 * I10 (Cyprien 14 Dec, Insights review Q3): released spaces of a site's car parks that have no daily
 * round of their own (a Park and Rail lot) go to the site's daily round and to first-come day
 * requests; visitor and reserve spaces nobody booked go to it once the desk opens their pool.
 */
import { describe as group, expect, it } from 'vitest';
import { publishRound, runDailyRound, runFirstCome } from '../../src/process.js';
import { dailyReleaseCarParks, dailySources, featuredFree, keptForSameDayOf, opensToDaily } from '../../src/engine/spaces.js';
import type { Grant, Release, SpacePool } from '../../src/types.js';
import { ALL_DAILY, context, POOLS_ALL_HELD, request, round, tier } from './build.js';

const date = '2026-12-14';
const people = [{ id: 'A' }, { id: 'H' }];
const permitH: Grant = { id: 'G-H', requestId: 'R-H', employeeId: 'H', offerId: 'yearly', kind: 'permit', carParkId: 'h', poolId: 'h-yearly', from: '2026-01-01', to: '2026-12-31' };
const releaseH: Release = { id: 'L1', grantId: 'G-H', employeeId: 'H', carParkId: 'h', date, part: 'full', createdAt: '2026-12-10T18:00:00+01:00' };
const ctx = { ...context({ people, grants: [permitH], releases: [releaseH], now: '2026-12-11T15:00:00+01:00' }), pools: POOLS_ALL_HELD };

group('I10: releases of the site’s car parks with no daily round', () => {
  it('the annex (no occasional pool) lends its releases to the garage’s round; a car park with its own round does not', () => {
    expect(dailyReleaseCarParks({ siteId: 'hq', carParkIds: ['g'] }, ctx)).toEqual(['g', 'h']);
    const withOwn = { ...ctx, pools: [...ctx.pools, { id: 'h-occasional', carParkId: 'h', category: 'occasional', spaces: 1 } as SpacePool] };
    expect(dailyReleaseCarParks({ siteId: 'hq', carParkIds: ['g'] }, withOwn)).toEqual(['g']);
  });

  it('the daily round books the annex release', () => {
    const r = round([tier('d', { poolIds: ['g-occasional'], poolPurposes: ALL_DAILY, releasedSpaces: true, ifNotGranted: 'waitlist' })], { id: 'rd', kind: 'daily', offerId: 'occasional', capacity: 0, siteId: 'hq', carParkIds: ['g'], closesAt: '2026-12-11T15:00:00+01:00', covers: { from: date, to: date } });
    const reqs = [request('A', 'occasional', { dates: [date], part: 'full', createdAt: '2026-12-10T10:00:00+01:00' })];
    const out = publishRound({ ...r, result: runDailyRound(date, r, reqs, ctx) }, reqs, ctx);
    expect(out.flatMap((x) => x.bookings).map((b) => [b.employeeId, b.carParkId, b.releaseId])).toEqual([['A', 'h', 'L1']]);
  });

  it('a first-come day request takes it once the garage is full', () => {
    const full = { ...ctx, pools: ctx.pools.map((p) => (p.category === 'occasional' ? { ...p, spaces: 0 } : p)) };
    const res = runFirstCome(request('A', 'occasional', { id: 'RA', carParkId: 'g', dates: [date], part: 'full' }), full);
    expect(res.bookings[0]).toMatchObject({ status: 'granted', carParkId: 'h', releaseId: 'L1' });
  });
});

group('I10: visitor and reserve pools the desk opened to the daily round', () => {
  const visitor: SpacePool = { id: 'v', carParkId: 'g', category: 'visitor', purpose: 'visitor', spaces: 3, openToDaily: true };
  const reserve: SpacePool = { id: 'r', carParkId: 'g', category: 'reserve', purpose: 'reserve', spaces: 2, openToDaily: true };
  it('visitor pools open by default (less the spaces kept for the day), the reserve closed until the desk opens it', () => {
    const { openToDaily: _v, ...defaultVisitor } = visitor;
    const { openToDaily: _r, ...closedReserve } = reserve;
    expect(opensToDaily(defaultVisitor)).toBe(true);
    expect(opensToDaily({ ...visitor, openToDaily: false })).toBe(false);
    expect(opensToDaily(closedReserve)).toBe(false);
    expect(opensToDaily(reserve)).toBe(true);
    // Cyprien 14 Dec: a quarter of the pool, rounded up, unless the pool says otherwise.
    expect(keptForSameDayOf(visitor)).toBe(1);
    expect(keptForSameDayOf({ ...visitor, spaces: 21 })).toBe(6);
    expect(keptForSameDayOf({ ...visitor, keptForSameDay: 0 })).toBe(0);
    expect(keptForSameDayOf(reserve)).toBe(0);
  });
  it('a tier taking released spaces takes them just before released ones; a tier that does not, does not', () => {
    expect(dailySources({ poolIds: [], poolPurposes: ['occasional'], releasedSpaces: true }, [visitor, reserve])).toEqual(['occasional', 'reserve', 'visitor', 'released']);
    expect(dailySources({ poolIds: [], poolPurposes: ['occasional'], releasedSpaces: true }, [{ ...visitor, openToDaily: false }])).toEqual(['occasional', 'released']);
    expect(dailySources({ poolIds: [], poolPurposes: ['occasional'] }, [visitor, reserve])).toEqual(['occasional']);
  });
});

group('I10: never over capacity (Cyprien: no path may overbook a car park)', () => {
  const people3 = [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'H' }];
  const pools: SpacePool[] = POOLS_ALL_HELD.map((p) => (p.category === 'occasional' ? { ...p, spaces: 0 } : p.category === 'visitor' ? { ...p, openToDaily: true } : p));
  const base = { ...context({ people: people3, grants: [permitH], releases: [], now: '2026-12-11T15:00:00+01:00' }), pools };
  const r = round([tier('d', { poolIds: ['g-occasional'], poolPurposes: ['occasional'], releasedSpaces: true, ifNotGranted: 'waitlist' })], { id: 'rv', kind: 'daily', offerId: 'occasional', capacity: 0, siteId: 'hq', carParkIds: ['g'], closesAt: '2026-12-11T15:00:00+01:00', covers: { from: date, to: date } });
  const reqs = ['A', 'B', 'C'].map((id) => request(id, 'occasional', { dates: [date], part: 'full', createdAt: '2026-12-10T10:00:00+01:00' }));

  it('a visitor pool of 2 keeps 1 for same-day visitors and lends 1; the others wait', () => {
    const out = publishRound({ ...r, result: runDailyRound(date, r, reqs, base) }, reqs, base);
    const granted = out.flatMap((x) => x.bookings).filter((b) => b.status === 'granted');
    expect(granted).toHaveLength(1);
    expect(granted.every((b) => b.poolId === 'g-visitor' && b.carParkId === 'g')).toBe(true);
    expect(out.filter((x) => x.request.status === 'waitlisted')).toHaveLength(2);
  });

  it('a visitor booked after the round gets the kept space; the next one waits (never over capacity)', () => {
    const out = publishRound({ ...r, result: runDailyRound(date, r, reqs, base) }, reqs, base);
    const after = { ...base, bookings: [...base.bookings, ...out.flatMap((x) => x.bookings)], now: '2026-12-11T16:00:00+01:00' };
    const res = runFirstCome(request('H', 'visitor', { carParkId: 'g', dates: [date], part: 'full' }), after);
    expect(res.bookings.filter((b) => b.status === 'granted')).toHaveLength(1);
    const after2 = { ...after, bookings: [...after.bookings, ...res.bookings] };
    const res2 = runFirstCome(request('A', 'visitor', { id: 'R-V2', carParkId: 'g', dates: [date], part: 'full' }), after2);
    expect(res2.bookings.filter((b) => b.status === 'granted')).toHaveLength(0);
  });

  it('one annex release goes to one person only, in the round and first come', () => {
    const ctx1 = { ...base, pools: pools.map((p) => (p.category === 'visitor' ? { ...p, openToDaily: false } : p)), releases: [releaseH] };
    const out = publishRound({ ...r, result: runDailyRound(date, r, reqs, ctx1) }, reqs, ctx1);
    const granted = out.flatMap((x) => x.bookings).filter((b) => b.status === 'granted');
    expect(granted.map((b) => [b.carParkId, b.releaseId])).toEqual([['h', 'L1']]);
    const consumed = out.flatMap((x) => x.releases ?? []);
    const after = { ...ctx1, bookings: [...ctx1.bookings, ...granted], releases: ctx1.releases.map((x) => consumed.find((c) => c.id === x.id) ?? x), now: '2026-12-11T16:00:00+01:00' };
    const late = runFirstCome(request('C', 'occasional', { carParkId: 'g', dates: [date], part: 'full', createdAt: '2026-12-11T16:00:00+01:00' }), after);
    expect(late.bookings.filter((b) => b.status === 'granted')).toHaveLength(0);
  });
});

group('EV spaces of a full pool (14 Dec)', () => {
  it('a pool whose holders fill it lends no EV space, even when no holder declared an EV', () => {
    const pool: SpacePool = { id: 'h-yearly', carParkId: 'h', category: 'yearly', purpose: 'yearly', spaces: 2, features: [{ feature: 'ev', spaces: 1, kw: 22 }] };
    const holder = (id: string): Grant => ({ ...permitH, id: `G-${id}`, requestId: `R-${id}`, employeeId: id });
    const base = { ...ctx, pools: [...ctx.pools.filter((p) => p.id !== 'h-yearly'), pool], releases: [] };
    expect(featuredFree({ ...base, grants: [holder('H')] }, ['h'], date).map((f) => f.poolId)).toEqual(['h-yearly']);
    expect(featuredFree({ ...base, grants: [holder('H'), holder('A')] }, ['h'], date)).toEqual([]);
  });
});
