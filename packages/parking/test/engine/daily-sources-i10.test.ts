/**
 * I10 (Cyprien 14 Dec, Insights review Q3): released spaces of a site's car parks that have no daily
 * round of their own (a Park and Rail lot) go to the site's daily round and to first-come day
 * requests; visitor and reserve spaces nobody booked are open to the daily round by default.
 */
import { describe as group, expect, it } from 'vitest';
import { publishRound, runDailyRound, runFirstCome } from '../../src/process.js';
import { dailyReleaseCarParks, dailySources, opensToDaily } from '../../src/engine/spaces.js';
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
  it('closed until the desk opens them (same-day visitors, reserve for appeals)', () => {
    const { openToDaily: _v, ...closedVisitor } = visitor;
    const { openToDaily: _r, ...closedReserve } = reserve;
    expect(opensToDaily(closedVisitor)).toBe(false);
    expect(opensToDaily(closedReserve)).toBe(false);
    expect(opensToDaily(visitor)).toBe(true);
  });
  it('a tier taking released spaces takes them just before released ones; a tier that does not, does not', () => {
    expect(dailySources({ poolIds: [], poolPurposes: ['occasional'], releasedSpaces: true }, [visitor, reserve])).toEqual(['occasional', 'reserve', 'visitor', 'released']);
    expect(dailySources({ poolIds: [], poolPurposes: ['occasional'], releasedSpaces: true }, [{ ...visitor, openToDaily: false }])).toEqual(['occasional', 'released']);
    expect(dailySources({ poolIds: [], poolPurposes: ['occasional'] }, [visitor, reserve])).toEqual(['occasional']);
  });
});
