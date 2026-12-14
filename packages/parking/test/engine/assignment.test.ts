/**
 * K1: which space. Tiers decide who; the assignment pass decides which space (accessible, EV,
 * car park wishes, any). Featured spaces nobody holds go to the daily round per `unusedGoesTo`;
 * ties use the seeded lottery unless the company chose seniority.
 */
import { describe as group, expect, it } from 'vitest';
import { prepublishCheck } from '../../src/contract/prepublish.js';
import { featuredFree, finalPlacements, lotteryNumber, type ProcessContext, publishRound, runDailyRound, runTieredRound, seedForRound, spareFree, tierPurposes } from '../../src/process.js';
import type { Grant, ParkingRequest, Release, SpacePool } from '../../src/types.js';
import { ALL_DAILY, context, type Person, POOLS, request, round, tier, type World } from './build.js';

/** HQ garage: 6 yearly spaces of which 2 accessible (kept) and 2 EV; annex: 3 yearly spaces. */
const FEATURED: SpacePool[] = [
  {
    id: 'g-yearly',
    carParkId: 'g',
    category: 'yearly',
    purpose: 'yearly',
    spaces: 6,
    namedSpaces: ['A1', 'A2', 'A3', 'A4', 'E1', 'E2'],
    features: [
      { feature: 'accessible', spaces: 2, namedSpaces: ['A3', 'A4'] },
      { feature: 'ev', spaces: 2, kw: 11, namedSpaces: ['E1', 'E2'] },
    ],
  },
  { id: 'g-occasional', carParkId: 'g', category: 'occasional', spaces: 2 },
  { id: 'h-yearly', carParkId: 'h', category: 'yearly', purpose: 'yearly', spaces: 3 },
];

const ctxWithPools = (w: World, pools: SpacePool[] = FEATURED, config?: Partial<ProcessContext['config']>) => {
  const ctx = { ...context(w), pools };
  if (config) ctx.config = { ...ctx.config, ...config };
  return ctx;
};
const ctxWith = ctxWithPools;
const rm = (id: string, ratio = 3): Person => ({ id, ratio, declared: { reducedMobility: true } });
const checkedRm = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { reducedMobility: true }]));
const yearly = (id: string, extra: Partial<ParkingRequest> = {}) => request(id, 'yearly', { id: `R-${id}`, ...extra });
const siteRound = (capacity: number, tiers = [tier('t1', { poolIds: [], poolPurposes: ['yearly'] })]) => round(tiers, { capacity, siteId: 'hq', carParkIds: [] });

group('assignment pass (K1): which space, after who', () => {
  it('gives accessible spaces to checked reduced mobility, EV spaces to EV wishes, then car park wishes, then any space', () => {
    const people: Person[] = [rm('R1', 1.1), { id: 'EV1', ratio: 4 }, { id: 'H1', ratio: 3.5 }, { id: 'P1', ratio: 3 }, { id: 'P2', ratio: 2.9 }];
    const ctx = ctxWith({ people, checked: checkedRm('R1') });
    const reqs = [yearly('R1'), yearly('EV1', { wishes: { ev: true } }), yearly('H1', { wishes: { carParkPrefs: ['h', 'g'] } }), yearly('P1'), yearly('P2')];
    const res = runTieredRound(siteRound(9), reqs, ctx);
    const f = finalPlacements(res);
    expect(f.get('R1')!.assigned).toMatchObject({ carParkId: 'g', features: ['accessible'], space: 'A3' });
    expect(f.get('EV1')!.assigned).toMatchObject({ carParkId: 'g', features: ['ev'], ev: 'met' });
    expect(f.get('H1')!.assigned).toMatchObject({ carParkId: 'h', poolId: 'h-yearly', prefRank: 1 });
    // No wish: a standard space, in the round's car parks in order (the garage first).
    expect(f.get('P1')!.assigned).toMatchObject({ carParkId: 'g', features: [], space: 'A1' });
    expect(f.get('P2')!.assigned).toMatchObject({ carParkId: 'g', features: [], space: 'A2' });
    expect(f.get('P2')!.carParkId).toBe('g');
    expect(res.assignment).toEqual({ accessibleOverflow: [], evList: [] });
  });

  it('a wish never changes who is granted: same people with and without wishes', () => {
    const people: Person[] = Array.from({ length: 12 }, (_, i) => ({ id: `P${i + 10}`, ratio: 4 - i * 0.1 }));
    const plain = people.map((p) => yearly(p.id));
    const wishing = people.map((p, i) => yearly(p.id, { wishes: { ev: i % 2 === 0, carParkPrefs: i % 3 === 0 ? ['h'] : [] } }));
    const granted = (reqs: ParkingRequest[]) => [...finalPlacements(runTieredRound(siteRound(7), reqs, ctxWith({ people }))).values()].filter((p) => p.granted).map((p) => p.employeeId).sort();
    expect(granted(wishing)).toEqual(granted(plain));
  });

  it('keeps accessible spaces for reduced mobility: a standard holder never takes one', () => {
    // 6 + 3 spaces, 2 of them kept accessible; one reduced-mobility holder, capacity 9.
    const people: Person[] = [rm('R1', 1), ...Array.from({ length: 9 }, (_, i) => ({ id: `P${i + 10}`, ratio: 4 - i * 0.1 }))];
    const res = runTieredRound(siteRound(9), people.map((p) => yearly(p.id)), ctxWith({ people, checked: checkedRm('R1') }));
    const granted = [...finalPlacements(res).values()].filter((p) => p.granted);
    expect(granted).toHaveLength(8);
    expect(granted.filter((p) => p.assigned!.features.includes('accessible')).map((p) => p.employeeId)).toEqual(['R1']);
    expect(finalPlacements(res).get('P18')!.granted).toBe(false);
  });

  it('the pool says when accessible spaces join the general pool: then anyone may hold them', () => {
    const pools = FEATURED.map((p) => (p.id === 'g-yearly' ? { ...p, unusedGoesTo: { accessible: 'general' as const } } : p));
    const people: Person[] = Array.from({ length: 9 }, (_, i) => ({ id: `P${i + 10}`, ratio: 4 - i * 0.1 }));
    const res = runTieredRound(siteRound(9), people.map((p) => yearly(p.id)), ctxWith({ people }, pools));
    expect([...finalPlacements(res).values()].filter((p) => p.granted)).toHaveLength(9);
  });

  it('lists reduced mobility over the accessible supply and EV wishes over the EV supply for the pre-publish check', () => {
    const people: Person[] = [rm('R1', 1.3), rm('R2', 1.2), rm('R3', 1.1), { id: 'E1', ratio: 4 }, { id: 'E2', ratio: 3.9 }, { id: 'E3', ratio: 3.8 }];
    const ctx = ctxWith({ people, checked: checkedRm('R1', 'R2', 'R3') });
    const tiers = [
      tier('t1', { who: { field: 'reducedMobility', op: 'isTrue' }, poolIds: [], poolPurposes: ['yearly'], grantAll: true, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }] }),
      tier('t2', { poolIds: [], poolPurposes: ['yearly'] }),
    ];
    const reqs = [...['R1', 'R2', 'R3'].map((id) => yearly(id)), ...['E1', 'E2', 'E3'].map((id) => yearly(id, { wishes: { ev: true } }))];
    const r = siteRound(9, tiers);
    const res = runTieredRound(r, reqs, ctx);
    const f = finalPlacements(res);
    expect(res.assignment).toEqual({ accessibleOverflow: ['R3'], evList: ['E3'] });
    expect(f.get('R3')!.assigned).toMatchObject({ accessibleOverflow: true, features: [] });
    expect(f.get('E3')!.assigned).toMatchObject({ ev: 'listed' });
    const check = prepublishCheck({ ...r, result: res }, reqs.map((x) => ({ ...x, roundId: r.id })), (id) => id);
    expect(check.assignment).toMatchObject({ accessibleOverflow: 1, evList: 1 });
    expect(check.assignment!.text.map((t) => t.key)).toEqual(['prepublish.accessibleOverflow', 'prepublish.evList']);
    // Not an item to clear: the desk may publish as is.
    expect(check.clear).toBe(true);
  });

  it('car park wishes in order: the first with room at their rank', () => {
    const people: Person[] = Array.from({ length: 5 }, (_, i) => ({ id: `H${i + 1}`, ratio: 4 - i * 0.1 }));
    const res = runTieredRound(siteRound(5), people.map((p) => yearly(p.id, { wishes: { carParkPrefs: ['h', 'g'] } })), ctxWith({ people }));
    const at = [...finalPlacements(res).values()].map((p) => [p.employeeId, p.assigned!.carParkId, p.assigned!.prefRank]);
    expect(at).toEqual([
      ['H1', 'h', 1],
      ['H2', 'h', 1],
      ['H3', 'h', 1],
      ['H4', 'g', 2],
      ['H5', 'g', 2],
    ]);
  });

  it('publishes the assigned space and its features on the grant', () => {
    const people: Person[] = [{ id: 'EV1', ratio: 4 }];
    const ctx = ctxWith({ people });
    const reqs = [yearly('EV1', { wishes: { ev: true } })];
    const r = siteRound(5);
    const out = publishRound({ ...r, result: runTieredRound(r, reqs, ctx) }, reqs, ctx);
    expect(out[0]!.grants[0]).toMatchObject({ poolId: 'g-yearly', space: 'E1', features: ['ev'], carParkId: 'g' });
  });
});

group('one yearly round per site, tiers name purposes (K1)', () => {
  it('a site round covers every car park of the site', () => {
    const people: Person[] = Array.from({ length: 9 }, (_, i) => ({ id: `P${i + 10}`, ratio: 4 - i * 0.1 }));
    const pools = FEATURED.map((p) => (p.id === 'g-yearly' ? { ...p, features: [] } : p));
    const res = runTieredRound(siteRound(9), people.map((p) => yearly(p.id)), ctxWith({ people }, pools));
    const byCp = [...finalPlacements(res).values()].reduce<Record<string, number>>((a, p) => ({ ...a, [p.carParkId!]: (a[p.carParkId!] ?? 0) + 1 }), {});
    expect(byCp).toEqual({ g: 6, h: 3 });
  });

  it('reads purposes from older pool ids: a feature pool is a feature, not a purpose', () => {
    expect(tierPurposes({ poolIds: ['g-reduced', 'g-yearly'] }, 'yearly', POOLS)).toEqual(['yearly']);
    expect(tierPurposes({ poolIds: ['g-carpool', 'g-yearly'] }, 'yearly', POOLS)).toEqual(['carpool', 'yearly']);
    expect(tierPurposes({ poolIds: ['g-reduced', 'g-occasional'] }, 'occasional', POOLS)).toEqual(['occasional']);
    // Pool ids of another car park (a policy shared by several daily rounds) still name purposes.
    expect(tierPurposes({ poolIds: ['other-occasional'] }, 'occasional', POOLS)).toEqual(['occasional']);
    expect(tierPurposes({ poolIds: [], poolPurposes: ['carpool', 'yearly'] }, 'yearly', POOLS)).toEqual(['carpool', 'yearly']);
  });
});

group('ties (K1)', () => {
  const people: Person[] = [
    { id: 'A', ratio: 2, seniority: 1 },
    { id: 'B', ratio: 2, seniority: 9 },
    { id: 'C', ratio: 2, seniority: 5 },
  ];
  const reqs = people.map((p) => yearly(p.id));
  const r = round([tier('t1')], { capacity: 3 });

  it('breaks ties with the seeded lottery by default, and logs the draw', () => {
    const res = runTieredRound(r, reqs, ctxWith({ people }, POOLS));
    const byLottery = ['A', 'B', 'C'].sort((x, y) => lotteryNumber(7, 't1', x) - lotteryNumber(7, 't1', y));
    expect(res.tiers[0]!.placements.map((p) => p.employeeId)).toEqual(byLottery);
    expect(res.lottery).toEqual({ seed: 7, draws: [{ tierId: 't1', employeeIds: byLottery }] });
  });

  it('seniority first when the company chose it, the lottery only after', () => {
    const res = runTieredRound(r, reqs, ctxWith({ people }, POOLS, { tieBreak: 'seniority' }));
    expect(res.tiers[0]!.placements.map((p) => p.employeeId)).toEqual(['B', 'C', 'A']);
    expect(res.lottery.draws).toEqual([]);
    // The round's own choice wins over the company's.
    const own = runTieredRound({ ...r, policy: { ...r.policy, tieBreak: 'lottery' } }, reqs, ctxWith({ people }, POOLS, { tieBreak: 'seniority' }));
    expect(own.lottery.draws).toHaveLength(1);
  });

  it('daily rounds get a seed of their own per day and car park', () => {
    expect(seedForRound('round-daily-2026-12-10', 15)).toBe(seedForRound('round-daily-2026-12-10', 15));
    expect(seedForRound('round-daily-2026-12-10', 15)).not.toBe(seedForRound('round-daily-2026-12-11', 15));
  });
});

group('reduced mobility from the source the company names (K1)', () => {
  const t1 = tier('t1', { who: { field: 'reducedMobility', op: 'isTrue' }, poolIds: [], poolPurposes: ['yearly'], grantAll: true, ifNotGranted: 'waitlist' });
  const people: Person[] = [
    { id: 'HR', ratio: 2, hrReducedMobility: true },
    { id: 'DECL', ratio: 2, declared: { reducedMobility: true } },
  ];
  const run = (source: 'hr' | 'declaredProof' | 'both') =>
    [...finalPlacements(runTieredRound(round([t1], { capacity: 5, siteId: 'hq', carParkIds: [] }), people.map((p) => yearly(p.id)), ctxWith({ people, checked: checkedRm('DECL') }, FEATURED, { reducedMobility: { source } }))).values()]
      .filter((p) => p.granted)
      .map((p) => [p.employeeId, p.assigned!.features.includes('accessible')]);

  it('declared and checked by the desk (default)', () => expect(run('declaredProof')).toEqual([['DECL', true]]));
  it('HR field only: a declaration counts for nothing', () => expect(run('hr')).toEqual([['HR', true]]));
  it('either', () => expect(run('both').map((x) => x[0]).sort()).toEqual(['DECL', 'HR']));
});

group('daily round: featured spaces nobody holds (K1)', () => {
  const date = '2026-12-10';
  // Only the four featured spaces in the garage's yearly pool, so no standard space is spare.
  const DAILY: SpacePool[] = [{ ...FEATURED[0]!, spaces: 4, namedSpaces: ['A3', 'A4', 'E1', 'E2'] }, FEATURED[1]!];
  const ctxWith = (w: World) => ctxWithPools(w, DAILY);
  const r = round(
    [tier('d1', { poolIds: ['g-occasional'], poolPurposes: ALL_DAILY, releasedSpaces: true, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }] })],
    {},
    {},
  );
  const daily = { ...r, id: 'rd', kind: 'daily' as const, offerId: 'occasional', capacity: 1, carParkIds: ['g'], closesAt: '2026-12-09T15:00:00+01:00', covers: { from: date, to: date } };
  const day = (id: string) => request(id, 'occasional', { id: `D-${id}`, dates: [date], part: 'full', createdAt: '2026-12-08T10:00:00+01:00', roundId: 'rd' });
  // Holders of A3 (accessible) and E1 (EV); A4 and E2 nobody holds.
  const holds = (id: string, emp: string, space: string, features: Grant['features']): Grant => ({ id, requestId: `R${id}`, employeeId: emp, offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', space, features, from: '2026-01-01', to: '2026-12-31' });
  const grants = [holds('GA', 'HA', 'A3', ['accessible']), holds('GE', 'HE', 'E1', ['ev'])];

  it('rank first (Cyprien, 11 Dec): an unused EV space is an ordinary space in rank order; an accessible one only to reduced mobility (keep)', () => {
    const people: Person[] = [{ id: 'TOP', ratio: 4 }, { id: 'NEXT', ratio: 3.5 }, { id: 'EVD', ratio: 1.2, vehicles: [{ plate: 'VD 1', kind: 'ev' }] }, { id: 'LAST', ratio: 1 }, { id: 'HA' }, { id: 'HE' }];
    const ctx = ctxWith({ people, grants, now: '2026-12-09T15:00:00+01:00' });
    const res = runDailyRound(date, daily, ['TOP', 'NEXT', 'EVD', 'LAST'].map(day), ctx);
    const f = finalPlacements(res);
    // TOP takes the one occasional space; NEXT, ranked above the EV driver, the free EV space.
    expect(f.get('TOP')).toMatchObject({ granted: true, poolId: 'g-occasional' });
    expect(f.get('NEXT')).toMatchObject({ granted: true, poolId: 'g-yearly', assigned: { features: ['ev'] } });
    // The kept accessible space A4 stays free for reduced mobility; nothing left for the others.
    expect(f.get('EVD')!.granted).toBe(false);
    expect(f.get('LAST')!.granted).toBe(false);
  });

  it('an EV driver ranked high enough is put on the EV space, the others on plain spaces', () => {
    const people: Person[] = [{ id: 'EVD', ratio: 4, vehicles: [{ plate: 'VD 1', kind: 'ev' }] }, { id: 'NEXT', ratio: 3.5 }, { id: 'HA' }, { id: 'HE' }];
    const ctx = ctxWith({ people, grants, now: '2026-12-09T15:00:00+01:00' });
    const f = finalPlacements(runDailyRound(date, daily, ['EVD', 'NEXT'].map(day), ctx));
    expect(f.get('EVD')).toMatchObject({ granted: true, assigned: { features: ['ev'] } });
    expect(f.get('NEXT')).toMatchObject({ granted: true, poolId: 'g-occasional' });
  });

  it('with no EV driver asking, the EV space goes to the next person on the list', () => {
    const people: Person[] = [{ id: 'TOP', ratio: 4 }, { id: 'NEXT', ratio: 3.5 }, { id: 'LAST', ratio: 1 }, { id: 'HA' }, { id: 'HE' }];
    const ctx = ctxWith({ people, grants, now: '2026-12-09T15:00:00+01:00' });
    const res = runDailyRound(date, daily, ['TOP', 'NEXT', 'LAST'].map(day), ctx);
    const f = finalPlacements(res);
    expect(f.get('NEXT')).toMatchObject({ granted: true, assigned: { features: ['ev'] } });
    expect(f.get('LAST')!.granted).toBe(false);
    // The booking says it sits on a featured space, so the next day's count leaves it out.
    const out = publishRound({ ...daily, result: res }, ['TOP', 'NEXT', 'LAST'].map(day), ctx);
    expect(out.flatMap((x) => x.bookings).map((b) => [b.employeeId, b.poolId, b.id])).toEqual([
      ['TOP', 'g-occasional', 'B-rd-TOP'],
      ['NEXT', 'g-yearly', 'B-rd-NEXT~ev'],
    ]);
  });

  it('a released accessible space goes to reduced mobility first', () => {
    const people: Person[] = [{ id: 'TOP', ratio: 4 }, { id: 'NEXT', ratio: 3.5 }, rm('R1', 1), { id: 'HA' }, { id: 'HE' }];
    // Both accessible spaces held; the holder of A3 releases tomorrow.
    const all = [...grants, holds('GA2', 'HE', 'A4', ['accessible'])];
    const release: Release = { id: 'L1', grantId: 'GA', employeeId: 'HA', carParkId: 'g', date, part: 'full', createdAt: '2026-12-08T18:00:00+01:00' };
    const ctx = ctxWith({ people, grants: all, releases: [release], checked: checkedRm('R1'), now: '2026-12-09T15:00:00+01:00' });
    const reqs = ['TOP', 'NEXT', 'R1'].map(day);
    const res = runDailyRound(date, daily, reqs, ctx);
    const f = finalPlacements(res);
    expect(f.get('R1')).toMatchObject({ granted: true, assigned: { features: ['accessible'] } });
    // The released accessible space did not add to everyone's capacity: NEXT gets the free EV space E2, not it.
    expect(f.get('NEXT')).toMatchObject({ granted: true, assigned: { features: ['ev'] } });
    const out = publishRound({ ...daily, result: res }, reqs, ctx);
    expect(out.flatMap((x) => x.bookings).find((b) => b.employeeId === 'R1')).toMatchObject({ releaseId: 'L1', id: 'B-rd-R1~accessible' });
  });

  it('gives the accessible space nobody holds before a holder’s release (released spaces last)', () => {
    const people: Person[] = [{ id: 'TOP', ratio: 4 }, rm('R1', 2), rm('R2', 1), { id: 'HA' }, { id: 'HE' }];
    // A3 held and released tomorrow, A4 held by nobody.
    const release: Release = { id: 'L1', grantId: 'GA', employeeId: 'HA', carParkId: 'g', date, part: 'full', createdAt: '2026-12-08T18:00:00+01:00' };
    const ctx = ctxWith({ people, grants, releases: [release], checked: checkedRm('R1', 'R2'), now: '2026-12-09T15:00:00+01:00' });
    const one = ['TOP', 'R1'].map(day);
    const first = publishRound({ ...daily, result: runDailyRound(date, daily, one, ctx) }, one, ctx).flatMap((x) => x.bookings);
    // One reduced-mobility request: the unheld space, the release stays free (the desk can still cancel it).
    expect(first.find((b) => b.employeeId === 'R1')).toMatchObject({ poolId: 'g-yearly', id: 'B-rd-R1~accessible' });
    expect(first.find((b) => b.employeeId === 'R1')!.releaseId).toBeUndefined();
    // Two: the unheld space to the first, the release to the second.
    const two = ['TOP', 'R1', 'R2'].map(day);
    const both = publishRound({ ...daily, result: runDailyRound(date, daily, two, ctx) }, two, ctx).flatMap((x) => x.bookings);
    expect(both.filter((b) => b.employeeId.startsWith('R')).map((b) => [b.employeeId, b.releaseId ?? null])).toEqual([
      ['R1', null],
      ['R2', 'L1'],
    ]);
  });
});

group('daily round: yearly and carpool spaces nobody holds (K1, Cyprien 9 Dec)', () => {
  const date = '2026-12-10';
  const pools: SpacePool[] = [
    { id: 'g-yearly', carParkId: 'g', category: 'yearly', spaces: 2 },
    { id: 'g-carpool', carParkId: 'g', category: 'carpool', spaces: 1 },
    { id: 'g-occasional', carParkId: 'g', category: 'occasional', spaces: 1 },
  ];
  const daily = { ...round([tier('d1', { poolIds: ['g-occasional'], poolPurposes: ALL_DAILY, releasedSpaces: true })]), id: 'rd', kind: 'daily' as const, offerId: 'occasional', capacity: 1, carParkIds: ['g'], closesAt: '2026-12-09T15:00:00+01:00', covers: { from: date, to: date } };
  const day = (id: string) => request(id, 'occasional', { id: `D-${id}`, dates: [date], part: 'full', createdAt: '2026-12-08T10:00:00+01:00', roundId: 'rd' });
  // One yearly space held (and released tomorrow), one nobody holds; the carpool space nobody holds.
  const permit: Grant = { id: 'GH', requestId: 'RH', employeeId: 'H', offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31' };
  const release: Release = { id: 'L1', grantId: 'GH', employeeId: 'H', carParkId: 'g', date, part: 'full', createdAt: '2026-12-08T18:00:00+01:00' };
  const people: Person[] = [{ id: 'A', ratio: 4 }, { id: 'B', ratio: 3 }, { id: 'C', ratio: 2 }, { id: 'D', ratio: 1.5 }, { id: 'E', ratio: 1 }, { id: 'H' }];
  const ctx = ctxWithPools({ people, grants: [permit], releases: [release], now: '2026-12-09T15:00:00+01:00' }, pools);
  const reqs = ['A', 'B', 'C', 'D', 'E'].map(day);

  it('the occasional pool first, then unclaimed yearly and carpool spaces, the released space last', () => {
    const res = runDailyRound(date, daily, reqs, ctx);
    expect(res.capacity).toBe(1 + 2 + 1);
    const out = publishRound({ ...daily, result: res }, reqs, ctx);
    expect(out.flatMap((x) => x.bookings).map((b) => [b.employeeId, b.poolId, b.releaseId ?? null])).toEqual([
      ['A', 'g-occasional', null],
      ['B', 'g-yearly', null],
      ['C', 'g-carpool', null],
      ['D', 'g-occasional', 'L1'],
    ]);
    expect(finalPlacements(res).get('E')!.granted).toBe(false);
  });

  it('takes only what the tier ticks: nothing is added by code (Cyprien, 11 Dec)', () => {
    const only = (t: Partial<Parameters<typeof tier>[1]>) => ({ ...daily, policy: { ...daily.policy, tiers: [tier('d1', { poolIds: [], ...t })] } });
    const booked = (r: typeof daily) => publishRound({ ...r, result: runDailyRound(date, r, reqs, ctx) }, reqs, ctx).flatMap((x) => x.bookings).map((b) => [b.employeeId, b.poolId, b.releaseId ?? null]);
    // Only the occasional pool: one space, no yearly, carpool or released space.
    const occ = only({ poolPurposes: ['occasional'] });
    expect(runDailyRound(date, occ, reqs, ctx).capacity).toBe(1);
    expect(booked(occ)).toEqual([['A', 'g-occasional', null]]);
    // Yearly spaces nobody holds, then the occasional pool, in the order ticked; no carpool, no release.
    expect(booked(only({ poolPurposes: ['yearly', 'occasional'] }))).toEqual([
      ['A', 'g-yearly', null],
      ['B', 'g-occasional', null],
    ]);
    // Released spaces alone.
    expect(booked(only({ poolPurposes: [], releasedSpaces: true }))).toEqual([['A', 'g-occasional', 'L1']]);
  });

  it('each tier draws from its own sources: a later tier’s ticks do not open them to an earlier tier', () => {
    const tiers = [
      tier('top', { who: { field: 'ptCarRatio', op: 'gte', value: 3 }, poolIds: [], poolPurposes: ['occasional'], ifNotGranted: 'waitlist' }),
      tier('rest', { poolIds: [], poolPurposes: ['occasional', 'yearly', 'carpool'], releasedSpaces: true, ifNotGranted: 'waitlist' }),
    ];
    const r = { ...daily, policy: { ...daily.policy, tiers } };
    const f = finalPlacements(runDailyRound(date, r, reqs, ctx));
    // A takes the occasional space; B (also in the first tier) waits although yearly spaces are free.
    expect(f.get('A')).toMatchObject({ granted: true, poolId: 'g-occasional' });
    expect(f.get('B')!.granted).toBe(false);
    // C, D and E are in the last tier: the yearly and carpool spaces nobody holds, then the release.
    expect(['C', 'D', 'E'].map((id) => f.get(id)!.granted)).toEqual([true, true, true]);
  });

  it('a booking on an unclaimed space counts the next time', () => {
    const out = publishRound({ ...daily, result: runDailyRound(date, daily, reqs, ctx) }, reqs, ctx);
    const after = { ...ctx, bookings: out.flatMap((x) => x.bookings) };
    expect(spareFree(after, ['g'], date)).toEqual([]);
  });
});

group('features per pool, what happens when nobody with the need takes them (Cyprien, 10 Dec)', () => {
  const plain = (n: number): Person[] => Array.from({ length: n }, (_, i) => ({ id: `P${i + 10}`, ratio: 4 - i * 0.1 }));
  const withEv = (to?: 'keep' | 'daily' | 'general') => FEATURED.map((p) => (p.id === 'g-yearly' && to ? { ...p, unusedGoesTo: { ev: to } } : p));
  const grantedSpaces = (pools: SpacePool[]) => {
    const people = plain(9);
    const res = runTieredRound(siteRound(9), people.map((p) => yearly(p.id)), ctxWith({ people }, pools));
    return [...finalPlacements(res).values()].filter((p) => p.granted).map((p) => p.assigned!);
  };

  it('EV spaces of a yearly pool are ordinary spaces by default: anyone in the yearly round gets them once EV wishes are served', () => {
    const got = grantedSpaces(withEv());
    // 9 spaces, the 2 accessible ones kept free: 7 granted, the 2 EV spaces among them.
    expect(got).toHaveLength(7);
    expect(got.filter((a) => a.features.includes('ev'))).toHaveLength(2);
    expect(got.some((a) => a.features.includes('accessible'))).toBe(false);
  });

  it('"daily round" keeps them out of the yearly round for anyone without the wish; the daily round then books them, EV drivers first', () => {
    const got = grantedSpaces(withEv('daily'));
    expect(got).toHaveLength(5);
    expect(got.some((a) => a.features.includes('ev'))).toBe(false);
    // An EV wish still takes one in the yearly round.
    const people = plain(9);
    const res = runTieredRound(siteRound(9), people.map((p, i) => yearly(p.id, i === 8 ? { wishes: { ev: true } } : {})), ctxWith({ people }, withEv('daily')));
    expect(finalPlacements(res).get('P18')).toMatchObject({ granted: true, assigned: { features: ['ev'], ev: 'met' } });
    // On a day, the EV spaces nobody holds are open to anyone after EV drivers.
    const free = featuredFree(ctxWith({ people: plain(1) }, withEv('daily')), ['g'], '2026-12-10', ['ev']);
    expect(free.map((f) => [f.poolId, f.openToAll])).toEqual([['g-yearly', true]]);
  });

  it('"kept free" leaves them to EV drivers only, in the yearly and the daily round', () => {
    expect(grantedSpaces(withEv('keep'))).toHaveLength(5);
    const free = featuredFree(ctxWith({ people: plain(1) }, withEv('keep')), ['g'], '2026-12-10', ['ev']);
    expect(free.map((f) => [f.poolId, f.openToAll])).toEqual([['g-yearly', false]]);
  });

  it('a motorbike pool never holds a car', () => {
    const pools = [...FEATURED, { id: 'g-moto', carParkId: 'g', category: 'motorbike' as const, purpose: 'yearly' as const, spaces: 4, features: [{ feature: 'motorbike' as const, spaces: 4 }] }];
    const got = grantedSpaces(pools);
    expect(got.some((a) => a.poolId === 'g-moto')).toBe(false);
  });
});

group('daily round: whole pools open to it, own featured spaces counted once (Cyprien, 10 Dec)', () => {
  const date = '2026-12-10';
  const day = (id: string) => request(id, 'occasional', { id: `D-${id}`, dates: [date], part: 'full', createdAt: '2026-12-08T10:00:00+01:00', roundId: 'rd' });
  const daily = { ...round([tier('d1', { poolIds: ['g-occasional'], poolPurposes: ALL_DAILY, releasedSpaces: true })]), id: 'rd', kind: 'daily' as const, offerId: 'occasional', capacity: 2, carParkIds: ['g'], closesAt: '2026-12-09T15:00:00+01:00', covers: { from: date, to: date } };
  const people: Person[] = ['A', 'B', 'C', 'D', 'E'].map((id, i) => ({ id, ratio: 4 - i * 0.5 }));
  const reqs = people.map((p) => day(p.id));
  const base: SpacePool[] = [
    { id: 'g-occasional', carParkId: 'g', category: 'occasional', purpose: 'occasional', spaces: 2, features: [{ feature: 'ev', spaces: 1 }] },
    { id: 'g-visitor', carParkId: 'g', category: 'visitor', purpose: 'visitor', spaces: 2, features: [{ feature: 'ev', spaces: 1 }], openToDaily: false },
    { id: 'g-reserve', carParkId: 'g', category: 'reserve', purpose: 'reserve', spaces: 2, openToDaily: false },
  ];
  const run = (pools: SpacePool[]) => {
    const ctx = ctxWithPools({ people, now: '2026-12-09T15:00:00+01:00' }, pools);
    const res = runDailyRound(date, daily, reqs, ctx);
    return { res, bookings: publishRound({ ...daily, result: res }, reqs, ctx).flatMap((x) => x.bookings) };
  };

  it('the occasional pool’s EV space is one of its spaces, not one more; visitor and reserve pools closed to it stay out', () => {
    const { bookings } = run(base);
    expect(bookings.map((b) => [b.employeeId, b.poolId])).toEqual([
      ['A', 'g-occasional'],
      ['B', 'g-occasional'],
    ]);
  });

  it('the occasional pool’s own EV space goes before a holder’s release (released spaces last)', () => {
    const pools: SpacePool[] = [base[0]!, { id: 'g-yearly', carParkId: 'g', category: 'yearly', purpose: 'yearly', spaces: 1 }];
    const permit: Grant = { id: 'GH', requestId: 'RH', employeeId: 'H', offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31' };
    const release: Release = { id: 'L1', grantId: 'GH', employeeId: 'H', carParkId: 'g', date, part: 'full', createdAt: '2026-12-08T18:00:00+01:00' };
    const ctx = ctxWithPools({ people: [...people, { id: 'H' }], grants: [permit], releases: [release], now: '2026-12-09T15:00:00+01:00' }, pools);
    const two = reqs.slice(0, 2);
    const bookings = publishRound({ ...daily, result: runDailyRound(date, daily, two, ctx) }, two, ctx).flatMap((x) => x.bookings);
    expect(bookings.map((b) => [b.employeeId, b.poolId, b.releaseId ?? null, b.id.endsWith('~ev')])).toEqual([
      ['A', 'g-occasional', null, false],
      ['B', 'g-occasional', null, true],
    ]);
    // Three: the release is needed too.
    const three = reqs.slice(0, 3);
    const all = publishRound({ ...daily, result: runDailyRound(date, daily, three, ctx) }, three, ctx).flatMap((x) => x.bookings);
    expect(all).toHaveLength(3);
    expect(all.filter((b) => b.releaseId === 'L1')).toHaveLength(1);
    expect(all.filter((b) => b.id.endsWith('~ev'))).toHaveLength(1);
  });

  it('a reserve pool open to the daily round lends its spaces nobody holds or booked that day', () => {
    const open = base.map((p) => (p.id === 'g-reserve' ? { ...p, openToDaily: true } : p));
    // I10 (Cyprien 14 Dec): open is the default for visitor and reserve pools too.
    const byDefault = base.map(({ openToDaily: _o, ...p }) => p);
    expect(run(byDefault).bookings.map((b) => b.poolId).sort()).toEqual(['g-occasional', 'g-occasional', 'g-reserve', 'g-reserve', 'g-visitor']);
    const { res, bookings } = run(open);
    expect(res.capacity).toBe(1 + 2);
    expect(bookings.map((b) => b.poolId).sort()).toEqual(['g-occasional', 'g-occasional', 'g-reserve', 'g-reserve']);
    // A reserve space the desk already gave (an upheld appeal) is not lent.
    const held: Grant = { id: 'GR', requestId: 'RR', employeeId: 'X', offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-reserve', from: '2026-01-01', to: '2026-12-31' };
    const ctx = ctxWithPools({ people: [...people, { id: 'X' }], grants: [held], now: '2026-12-09T15:00:00+01:00' }, open);
    expect(spareFree(ctx, ['g'], date).map((x) => [x.poolId, Math.min(...Object.values(x.free))])).toEqual([['g-reserve', 1]]);
  });
});
