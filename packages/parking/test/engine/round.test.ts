import { describe as group, expect, it } from 'vitest';
import { DESK_TIER_ID, diffResults, finalPlacements, NOTE, publishRound, runDailyRound, runTieredRound } from '../../src/process.js';
import type { Grant, ParkingRequest, Release } from '../../src/types.js';
import { ALL_DAILY, context, type Person, POOLS_ALL_HELD, request, round, tier } from './build.js';

/** n people with distinct ratios, best first: id P001 has the highest ratio. */
function crowd(prefix: string, n: number, top: number, extra: Partial<Person> = {}): Person[] {
  return Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i + 1).padStart(3, '0')}`, ratio: top - i * 0.001, ...extra }));
}

group('tiered round, the spec’s worked example', () => {
  // Tier 1 reduced mobility on its own pool; tiers 2 and 3 small; tier 4 of 200 people; the
  // general pool's capacity leaves 184 spaces for tier 4.
  const t1 = crowd('R', 2, 1.2, { declared: { reducedMobility: true } });
  const t2 = crowd('S', 10, 1.4, { shift: { start: '06:00', firstPt: '06:41' } });
  const t3 = crowd('C', 20, 1.2, { dept: 'Carpool' });
  const t4 = crowd('P', 200, 4);
  const people = [...t1, ...t2, ...t3, ...t4];
  const checked = Object.fromEntries(t1.map((p) => [p.id, { reducedMobility: true }]));
  const ctx = context({ people, checked });
  const tiers = [
    tier('t1', { who: { field: 'reducedMobility', op: 'isTrue' }, poolIds: ['g-reduced', 'g-yearly'], grantAll: true, rankedBy: [{ field: 'requestedAt', dir: 'asc' }] }),
    tier('t2', { who: { field: 'shiftGapMin', op: 'gt', value: 0 } }),
    tier('t3', { who: { field: 'department', op: 'eq', value: 'Carpool' } }),
    tier('t4', { who: { field: 'ptCarRatio', op: 'gte', value: 2 } }),
  ];
  const r = round(tiers, { capacity: 10 + 20 + 184 });
  const requests = people.map((p) => request(p.id, 'yearly'));
  const result = runTieredRound(r, requests, ctx);

  it('hands out spaces tier by tier, with each tier’s candidates, attributed and cut-off', () => {
    expect(result.tiers.map((t) => [t.tierId, t.candidates, t.granted, t.cutOffRank])).toEqual([
      ['t1', 2, 2, null],
      ['t2', 10, 10, null],
      ['t3', 20, 20, null],
      ['t4', 200, 184, 184],
    ]);
    expect(result.ownPools).toEqual({ 'g-reduced': 2 });
  });

  it('tells rank 191 of tier 4 where they stand: "rank 191 of 200; the spaces went to the first 184"', () => {
    const p = result.tiers[3]!.placements.find((x) => x.rank === 191)!;
    expect(p.employeeId).toBe('P191');
    expect(p.granted).toBe(false);
    expect(p.sentence.en).toBe('Tier 4, t4: rank 191 of 200; the spaces went to the first 184.');
    expect(p.sentence.fr).toBe('Palier 4, t4\u202f: rang 191 sur 200\u202f; les places sont allées aux 184 premiers.');
    expect(p.sentence.de).toBe('Stufe 4, t4: Rang 191 von 200; die Plätze gingen an die ersten 184.');
    expect(p.sentence.it).toBe('Livello 4, t4: posizione 191 su 200; i posti sono andati ai primi 184.');
    const w = finalPlacements(result).get('P191')!;
    expect(w.tierId).toBeNull();
    expect(w.rank).toBe(7);
    expect(w.fellFrom).toEqual(['t4']);
    expect(w.sentence.en).toBe('Tier 4, t4: rank 191 of 200; the spaces went to the first 184. On the waitlist, place 7.');
  });

  it('gives the attributed a sentence a person can check', () => {
    const p = result.tiers[3]!.placements[11]!;
    expect(p.granted).toBe(true);
    expect(p.key).toBe('3.99×');
    expect(p.sentence.en).toBe('Attributed: your PT trip takes 80 min vs 20 by car (ratio 4.0). Tier 4, t4: rank 12 of 200.');
  });

  it('keeps the waitlist in tier order', () => {
    expect(result.waitlist.map((p) => p.employeeId)).toEqual(t4.slice(184).map((p) => p.id));
  });
});

group('tiered round, mechanics', () => {
  it('falls through to the next tier the person qualifies for and is ranked again there', () => {
    const people = [
      { id: 'A', ratio: 3, dept: 'X' },
      { id: 'B', ratio: 2.5, dept: 'X' },
      { id: 'C', ratio: 2.8 },
    ];
    const ctx = context({ people });
    const tiers = [tier('t1', { who: { field: 'department', op: 'eq', value: 'X' }, cap: { spaces: 1 } }), tier('t2', { who: { field: 'ptCarRatio', op: 'gte', value: 2 } })];
    const res = runTieredRound(round(tiers, { capacity: 2 }), people.map((p) => request(p.id, 'yearly')), ctx);
    const t2 = res.tiers[1]!;
    expect(t2.placements.map((p) => [p.employeeId, p.rank, p.granted])).toEqual([
      ['C', 1, true],
      ['B', 2, false],
    ]);
    expect(t2.placements[1]!.fellFrom).toEqual(['t1']);
    expect(finalPlacements(res).get('B')!.fellFrom).toEqual(['t1', 't2']);
  });

  it('"if not attributed: waitlist" skips the later tiers', () => {
    const people = [{ id: 'A', ratio: 3, dept: 'X' }, { id: 'B', ratio: 2.5, dept: 'X' }];
    const ctx = context({ people });
    const tiers = [tier('t1', { who: { field: 'department', op: 'eq', value: 'X' }, cap: { spaces: 1 }, ifNotGranted: 'waitlist' }), tier('t2')];
    const res = runTieredRound(round(tiers, { capacity: 5 }), people.map((p) => request(p.id, 'yearly')), ctx);
    expect(res.tiers[1]!.candidates).toBe(0);
    expect(res.waitlist.map((p) => p.employeeId)).toEqual(['B']);
  });

  it('applies a cap in % of capacity', () => {
    const people = crowd('P', 10, 3);
    const res = runTieredRound(round([tier('t1', { cap: { pct: 30 } })], { capacity: 10 }), people.map((p) => request(p.id, 'yearly')), context({ people }));
    expect(res.tiers[0]!.granted).toBe(3);
    expect(res.tiers[0]!.cutOffRank).toBe(3);
  });

  it('draws from its own pool first, then the general one', () => {
    const people = crowd('R', 4, 2, { declared: { reducedMobility: true } });
    const ctx = context({ people, checked: Object.fromEntries(people.map((p) => [p.id, { reducedMobility: true }])) });
    const t1 = tier('t1', { who: { field: 'reducedMobility', op: 'isTrue' }, poolIds: ['g-reduced', 'g-yearly'] });
    const res = runTieredRound(round([t1], { capacity: 1 }), people.map((p) => request(p.id, 'yearly')), ctx);
    expect(res.tiers[0]!.placements.map((p) => p.poolId ?? null)).toEqual(['g-reduced', 'g-reduced', 'g-yearly', null]);
  });

  it('a "attribution everyone" tier never goes over capacity: past the spaces, first on the waitlist (Cyprien 14 Dec)', () => {
    // The 2 spaces of the older reduced-mobility pool, then 1 in the general capacity, then none left.
    const people = crowd('R', 4, 2, { declared: { reducedMobility: true } });
    const t1 = tier('t1', { who: { field: 'reducedMobility', op: 'isTrue' }, poolIds: ['g-yearly'], grantAll: true });
    const t2 = tier('t2', { who: { all: [] }, poolIds: ['g-yearly'] });
    const others = crowd('O', 2, 3);
    const all = [...people, ...others];
    const res = runTieredRound(round([t1, t2], { capacity: 1 }), all.map((p) => request(p.id, 'yearly')), context({ people: all, checked: Object.fromEntries(people.map((p) => [p.id, { reducedMobility: true }])) }));
    expect(res.tiers[0]!.granted).toBe(3);
    expect(res.tiers[0]!.placements.map((p) => p.note ?? null)).toEqual([null, null, null, NOTE.noSpaceLeft]);
    // The one left over leads the waitlist, ahead of the people of the next tier.
    expect(res.waitlist[0]!.employeeId).toBe(res.tiers[0]!.placements[3]!.employeeId);
  });

  it('notes who would sit higher once a declared field is checked', () => {
    const people = [{ id: 'M', ratio: 2, declared: { reducedMobility: true } }];
    const tiers = [tier('t1', { who: { field: 'reducedMobility', op: 'isTrue' } }), tier('t2')];
    const res = runTieredRound(round(tiers), [request('M', 'yearly')], context({ people }));
    const p = finalPlacements(res).get('M')!;
    expect(p.tierId).toBe('t2');
    expect(p.note).toContain(NOTE.onceChecked);
  });

  it('leaves out people not eligible for the offer, and puts eligible people in no tier on the final waitlist', () => {
    const people = [{ id: 'NEAR', homeKm: 1 }, { id: 'NOTIER', ratio: 1.1 }, { id: 'IN', ratio: 3 }];
    const res = runTieredRound(round([tier('t1', { who: { field: 'ptCarRatio', op: 'gte', value: 2 } })]), people.map((p) => request(p.id, 'yearly')), context({ people }));
    expect([...finalPlacements(res).keys()].sort()).toEqual(['IN', 'NOTIER']);
    expect(res.waitlist[0]!.sentence.en).toBe('On the waitlist, place 1.');
  });

  it('breaks ties with a seeded lottery: logged, repeatable, independent of the order requests came in', () => {
    const people = Array.from({ length: 6 }, (_, i) => ({ id: `T${i}`, ratio: 2 }));
    const ctx = context({ people });
    const reqs = people.map((p) => request(p.id, 'yearly'));
    const r = round([tier('t1')], { capacity: 3 });
    const a = runTieredRound(r, reqs, ctx);
    const b = runTieredRound(r, [...reqs].reverse(), ctx);
    const order = (x: typeof a) => x.tiers[0]!.placements.map((p) => p.employeeId);
    expect(order(a)).toEqual(order(b));
    expect(a.lottery).toEqual({ seed: 7, draws: [{ tierId: 't1', employeeIds: order(a) }] });
    const c = runTieredRound({ ...r, policy: { ...r.policy, lotterySeed: 8 } }, reqs, ctx);
    expect(order(c)).not.toEqual(order(a));
    // The tie straddles the cut-off: both sides are flagged for the desk.
    expect(a.tiers[0]!.placements[2]!.note).toBe(NOTE.tieAtCutOff);
    expect(a.tiers[0]!.placements[3]!.note).toBe(NOTE.tieAtCutOff);
  });

  it('uses tie-breakers before the lottery', () => {
    const people = [{ id: 'A', ratio: 2, seniority: 2 }, { id: 'B', ratio: 2, seniority: 9 }, { id: 'C', ratio: 2.5, seniority: 1 }];
    const t1 = tier('t1', { rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }, { field: 'seniorityYears', dir: 'desc' }] });
    const res = runTieredRound(round([t1]), people.map((p) => request(p.id, 'yearly')), context({ people }));
    expect(res.tiers[0]!.placements.map((p) => p.employeeId)).toEqual(['C', 'B', 'A']);
    expect(res.lottery.draws).toEqual([]);
  });

  it('ranks by a weighted score inside a tier when the desk wants one', () => {
    const people = [{ id: 'A', ratio: 3, seniority: 0 }, { id: 'B', ratio: 2, seniority: 10 }];
    const t1 = tier('t1', {
      rankedBy: [{ field: 'score', dir: 'desc' }],
      score: { parts: [{ field: 'ptCarRatio', weight: 50, full: 3, dir: 'desc' }, { field: 'seniorityYears', weight: 50, full: 10, dir: 'desc' }] },
    });
    const res = runTieredRound(round([t1], { capacity: 1 }), people.map((p) => request(p.id, 'yearly')), context({ people }));
    const [first, second] = res.tiers[0]!.placements;
    expect(first!.employeeId).toBe('B');
    expect(first!.score).toEqual({ total: 83.3, parts: [{ field: 'ptCarRatio', points: 33.3, max: 50 }, { field: 'seniorityYears', points: 50, max: 50 }] });
    expect(first!.sentence.en).toBe('Attributed. Tier 1, t1: rank 1 of 2.');
    expect(second!.sentence.en).toBe('Tier 1, t1: rank 2 of 2; the space went to the first.');
  });

  it('pin in, pin out and move car park', () => {
    const people = crowd('P', 5, 3);
    const ctx = context({ people });
    const by = { reason: 'test', by: 'desk-mobility', at: '2026-11-14T10:00:00+01:00' };
    const r = round([tier('t1')], {
      capacity: 2,
      overrides: [
        { employeeId: 'P005', action: 'pinIn', ...by },
        { employeeId: 'P001', action: 'pinOut', ...by },
        { employeeId: 'P004', action: 'moveCarPark', carParkId: 'h', ...by },
      ],
    });
    const res = runTieredRound(r, people.map((p) => request(p.id, 'yearly')), ctx);
    const f = finalPlacements(res);
    expect(f.get('P005')).toMatchObject({ granted: true, note: NOTE.pinnedIn });
    expect(f.get('P005')!.sentence.en).toBe('Attributed by the mobility desk. Tier 1, t1: rank 4 of 4.');
    expect(f.get('P004')).toMatchObject({ granted: true, carParkId: 'h', note: NOTE.moved });
    expect(f.get('P001')).toMatchObject({ granted: false, tierId: null, note: NOTE.pinnedOut });
    // The pin took one of the two spaces; the move took none: P002 is the only one ranked in.
    expect(f.get('P002')!.granted).toBe(true);
    expect(f.get('P003')!.granted).toBe(false);
  });

  it('a pin in overrides eligibility: attributed in the desk list, with a note saying so', () => {
    const people = [...crowd('P', 3, 3), { id: 'N001', ratio: 3, homeKm: 1 }];
    const ctx = context({ people });
    const by = { reason: 'medical, card pending', by: 'desk-mobility', at: '2026-11-14T10:00:00+01:00' };
    const reqs = people.map((p) => request(p.id, 'yearly'));
    // Without the pin, N001 (1 km from work) is not eligible and is not placed at all.
    expect(finalPlacements(runTieredRound(round([tier('t1')], { capacity: 2 }), reqs, ctx)).has('N001')).toBe(false);
    const res = runTieredRound(round([tier('t1')], { capacity: 2, overrides: [{ employeeId: 'N001', action: 'pinIn', ...by }] }), reqs, ctx);
    const desk = res.tiers.find((t) => t.tierId === DESK_TIER_ID)!;
    expect(desk.placements).toHaveLength(1);
    expect(desk.placements[0]).toMatchObject({ employeeId: 'N001', granted: true });
    expect(desk.placements[0]!.note).toContain(NOTE.ineligible);
    expect(desk.placements[0]!.sentence.en).toBe('Attributed by the mobility desk.');
    // The pin used one of the two spaces.
    expect(res.tiers[0]!.granted).toBe(1);
  });

  it('keeps someone eligible only once a declared field is checked on the waitlist, flagged', () => {
    const people = [...crowd('P', 3, 3), { id: 'N002', ratio: 1, homeKm: 1, declared: { reducedMobility: true } }];
    const ctx = context({ people });
    const yearly = ctx.offers.find((o) => o.id === 'yearly')!;
    const open = { ...ctx, offers: ctx.offers.map((o) => (o === yearly ? { ...o, eligibility: { any: [{ field: 'homeKm' as const, op: 'gt' as const, value: 3 }, { field: 'reducedMobility' as const, op: 'isTrue' as const }] } } : o)) };
    const res = runTieredRound(round([tier('t1')], { capacity: 2 }), people.map((p) => request(p.id, 'yearly')), open);
    const n = finalPlacements(res).get('N002')!;
    expect(n).toMatchObject({ granted: false, tierId: null, note: NOTE.eligibleOnceChecked });
    expect(res.tiers[0]!.candidates).toBe(3);
  });

  it('renewal tier (off by default): holders who still meet a tier keep their space', () => {
    const people = crowd('P', 4, 3);
    const held: Grant = { id: 'G-old', requestId: 'R-old', employeeId: 'P004', offerId: 'yearly', kind: 'permit', from: '2026-01-01', to: '2026-12-31' };
    const ctx = context({ people, grants: [held] });
    const reqs = people.map((p) => request(p.id, 'yearly'));
    const off = runTieredRound(round([tier('t1')], { capacity: 2 }), reqs, ctx);
    expect(finalPlacements(off).get('P004')!.granted).toBe(false);
    const on = runTieredRound(round([tier('t1')], { capacity: 2 }, { renewalTier: true }), reqs, ctx);
    expect(on.tiers[0]).toMatchObject({ tierId: 'renewal', candidates: 1, granted: 1 });
    expect(on.tiers[0]!.placements[0]!.sentence.en).toContain('Renewal tier: rank 1 of 1');
    expect(on.tiers[1]!.granted).toBe(1);
  });

  it('department floor (off by default): each department gets at least n% of the attributed', () => {
    const people = [...crowd('A', 6, 3, { dept: 'Sales' }), ...crowd('B', 2, 2, { dept: 'IT' })];
    const reqs = people.map((p) => request(p.id, 'yearly'));
    const ctx = context({ people });
    const off = runTieredRound(round([tier('t1')], { capacity: 4 }), reqs, ctx);
    expect([...finalPlacements(off).values()].filter((p) => p.granted).map((p) => p.employeeId)).toEqual(['A001', 'A002', 'A003', 'A004']);
    const on = runTieredRound(round([tier('t1')], { capacity: 4 }, { departmentFloorPct: 25 }), reqs, ctx);
    const granted = [...finalPlacements(on).values()].filter((p) => p.granted);
    expect(granted.map((p) => p.employeeId).sort()).toEqual(['A001', 'A002', 'A003', 'B001']);
    expect(finalPlacements(on).get('B001')!.note).toBe(NOTE.floorIn);
    expect(finalPlacements(on).get('A004')!.tierId).toBeNull();
    expect(on.tiers[0]!.granted).toBe(4);
  });
});

group('what if', () => {
  it('moving a tier up changes only the people whose outcome changes', () => {
    const shift = crowd('S', 5, 1.2, { shift: { start: '06:00', firstPt: '06:41' } });
    const pool = crowd('C', 5, 1.1, { dept: 'Carpool' });
    const people = [...shift, ...pool];
    const ctx = context({ people });
    const tS = tier('shift', { who: { field: 'shiftGapMin', op: 'gt', value: 0 } });
    const tC = tier('carpool', { who: { field: 'department', op: 'eq', value: 'Carpool' } });
    const reqs = people.map((p) => request(p.id, 'yearly'));
    const before = runTieredRound(round([tS, tC], { capacity: 6 }), reqs, ctx);
    const after = runTieredRound(round([tC, tS], { capacity: 6 }), reqs, ctx);
    const d = diffResults(before, after);
    expect(d.changed.map((c) => c.employeeId)).toEqual(['C002', 'C003', 'C004', 'C005', 'S002', 'S003', 'S004', 'S005']);
    expect(d.summary.en).toBe('Changes 8 people: 4 now attributed, 4 no longer attributed, 0 in another tier or car park.');
    expect(diffResults(before, before).summary.en).toBe('No change.');
  });
});

group('publish', () => {
  it('turns a result into attributions, waitlist statuses and refusals, each with its sentence', () => {
    const people = [{ id: 'A', ratio: 3 }, { id: 'B', ratio: 2.5 }, { id: 'NEAR', homeKm: 1 }];
    const ctx = context({ people });
    const reqs = people.map((p) => request(p.id, 'yearly'));
    const r = round([tier('t1')], { capacity: 1 });
    const out = publishRound({ ...r, result: runTieredRound(r, reqs, ctx) }, reqs, ctx);
    const by = Object.fromEntries(out.map((x) => [x.request.employeeId, x]));
    expect(by.A!.request.status).toBe('granted');
    expect(by.A!.grants[0]).toMatchObject({ kind: 'permit', carParkId: 'g', poolId: 'g-yearly', space: '-1/001', priceChf: 110, from: '2027-01-01', to: '2027-12-31' });
    // Q2 (process flows): a round result is not an offer to accept: no answer date.
    expect(by.A!.request.dueOn).toBeUndefined();
    expect(by.A!.request.decision!.sentence.en).toMatch(/^Attributed: your PT trip/);
    expect(by.B!.request.status).toBe('waitlisted');
    expect(by.B!.request.placement).toMatchObject({ tierId: null, rank: 1 });
    expect(by.NEAR!.request.status).toBe('refused');
    expect(by.NEAR!.request.decision!.sentence.en).toBe('Refused: Distance from home over 3 km (yours: 1 km).');
  });

  it('leaves a tie at the cut-off to the tie-break: noted on the placement, not in the inbox', () => {
    const people = [{ id: 'A', ratio: 2 }, { id: 'B', ratio: 2 }];
    const reqs = people.map((p) => request(p.id, 'yearly'));
    const out = publishRound(round([tier('t1')], { capacity: 1 }), reqs, context({ people }));
    expect(out.some((x) => x.request.inbox.includes('tieAtCutOff'))).toBe(false);
    expect(out.filter((x) => x.request.status === 'granted')).toHaveLength(1);
    expect(out.every((x) => (x.request.placement?.note ?? '').includes(NOTE.tieAtCutOff))).toBe(true);
  });
});

group('daily round', () => {
  const date = '2026-12-10';
  const r = round(
    [
      tier('d1', { who: { field: 'shiftWork', op: 'isTrue' }, poolIds: ['g-occasional'], poolPurposes: ALL_DAILY, releasedSpaces: true, rankedBy: [{ field: 'requestedAt', dir: 'asc' }] }),
      tier('d5', { poolIds: ['g-occasional'], poolPurposes: ALL_DAILY, releasedSpaces: true, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }], ifNotGranted: 'waitlist' }),
    ],
    { id: 'rd', kind: 'daily', offerId: 'occasional', capacity: 1, closesAt: '2026-12-09T15:00:00+01:00', covers: { from: date, to: date } },
  );
  const day = (id: string, part: ParkingRequest['part'], at = '2026-12-08T10:00:00+01:00') => request(id, 'occasional', { dates: [date], part, createdAt: at, roundId: 'rd' });
  const people = [{ id: 'F1', ratio: 3 }, { id: 'F2', ratio: 2.9 }, { id: 'AM', ratio: 2 }, { id: 'PM', ratio: 1.5 }, { id: 'LATE', ratio: 4 }, { id: 'H', ratio: 1 }];
  const release: Release = { id: 'L1', grantId: 'GH', employeeId: 'H', carParkId: 'g', date, part: 'am', createdAt: '2026-12-08T18:00:00+01:00' };
  const permit: Grant = { id: 'GH', requestId: 'RH', employeeId: 'H', offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31' };
  const reqs = [day('F1', 'full'), day('F2', 'full'), day('AM', 'am'), day('PM', 'pm'), day('LATE', 'full', '2026-12-09T15:30:00+01:00')];

  it('counts released days as capacity, fits half days, and ignores requests made after the round closed', () => {
    const ctx = { ...context({ people, grants: [permit], releases: [release], now: '2026-12-09T15:00:00+01:00' }), pools: POOLS_ALL_HELD };
    const res = runDailyRound(date, r, reqs, ctx);
    // am: 1 + 1 released = 2; pm: 1. F1 takes am+pm, F2 does not fit pm, AM takes the second am.
    expect(res.tiers[1]!.placements.map((p) => [p.employeeId, p.granted])).toEqual([
      ['F1', true],
      ['F2', false],
      ['AM', true],
      ['PM', false],
    ]);
    expect(finalPlacements(res).has('LATE')).toBe(false);
  });

  it('publishes bookings: the round’s spaces first, the released space last', () => {
    const ctx = { ...context({ people, grants: [permit], releases: [release], now: '2026-12-09T15:00:00+01:00' }), pools: POOLS_ALL_HELD };
    const out = publishRound({ ...r, result: runDailyRound(date, r, reqs, ctx) }, reqs, ctx);
    const bookings = out.flatMap((x) => x.bookings);
    expect(bookings.map((b) => [b.employeeId, b.part, b.releaseId ?? null])).toEqual([
      ['F1', 'full', null],
      ['AM', 'am', 'L1'],
    ]);
    expect(out.flatMap((x) => x.releases ?? [])).toEqual([{ ...release, rebookedBy: 'B-rd-AM' }]);
    expect(out.find((x) => x.request.employeeId === 'F2')!.request.status).toBe('waitlisted');
  });
});

group('desk moves never go over capacity (Cyprien 14 Dec)', () => {
  const by = { reason: 'test', by: 'desk-mobility', at: '2026-11-14T10:00:00+01:00' };
  const held = (n: number, poolId: string, cp: string, from = '2027-01-01', to = '2027-12-31'): Grant[] =>
    Array.from({ length: n }, (_, i) => ({ id: `GX${i}`, requestId: `RX${i}`, employeeId: `X${i}`, offerId: 'yearly', kind: 'permit' as const, carParkId: cp, poolId, from, to }));

  it('yearly: a move to a car park whose spaces are all held is not attributed there; the person is ranked as usual', () => {
    const people = crowd('P', 3, 3);
    const move = { employeeId: 'P003', action: 'moveCarPark' as const, carParkId: 'h', ...by };
    const reqs = people.map((p) => request(p.id, 'yearly'));
    // Annex h: 10 spaces. With 9 held the move takes the tenth, outside the round's capacity.
    const room = finalPlacements(runTieredRound(round([tier('t1')], { capacity: 2, overrides: [move] }), reqs, context({ people, grants: held(9, 'h-yearly', 'h') })));
    expect(room.get('P003')).toMatchObject({ granted: true, carParkId: 'h', note: NOTE.moved });
    expect([room.get('P001')!.granted, room.get('P002')!.granted]).toEqual([true, true]);
    // All 10 held: no move; P003 is ranked third for the 2 spaces of g and waits.
    const full = finalPlacements(runTieredRound(round([tier('t1')], { capacity: 2, overrides: [move] }), reqs, context({ people, grants: held(10, 'h-yearly', 'h') })));
    expect(full.get('P003')).toMatchObject({ granted: false, note: NOTE.moveNoSpace });
  });

  it('yearly: a move inside the round takes one of its spaces', () => {
    const people = crowd('P', 3, 3);
    const r = round([tier('t1')], { capacity: 2, overrides: [{ employeeId: 'P003', action: 'moveCarPark', carParkId: 'g', ...by }] });
    const f = finalPlacements(runTieredRound(r, people.map((p) => request(p.id, 'yearly')), context({ people })));
    expect(f.get('P003')).toMatchObject({ granted: true, carParkId: 'g' });
    expect([...f.values()].filter((x) => x.granted)).toHaveLength(2);
  });

  it('daily: a move to a car park with no day space free waits', () => {
    const date = '2026-12-10';
    const people = [{ id: 'A', ratio: 3 }, { id: 'B', ratio: 2 }];
    const r = round([tier('d', { poolIds: ['g-occasional'], poolPurposes: ALL_DAILY, ifNotGranted: 'waitlist' })], {
      id: 'rd', kind: 'daily', offerId: 'occasional', capacity: 1, closesAt: '2026-12-09T15:00:00+01:00', covers: { from: date, to: date },
      overrides: [{ employeeId: 'B', action: 'moveCarPark', carParkId: 'h', ...by }],
    });
    const reqs = people.map((p) => request(p.id, 'occasional', { dates: [date], part: 'full', createdAt: '2026-12-08T10:00:00+01:00', roundId: 'rd' }));
    const base = { ...context({ people, now: '2026-12-09T15:00:00+01:00' }), pools: POOLS_ALL_HELD };
    const ok = finalPlacements(runDailyRound(date, r, reqs, { ...base, grants: held(9, 'h-yearly', 'h', '2026-01-01', '2026-12-31'), pools: base.pools.map((p) => (p.id === 'h-yearly' ? { ...p, spaces: 10 } : p)) }));
    expect(ok.get('B')).toMatchObject({ granted: true, carParkId: 'h' });
    const full = finalPlacements(runDailyRound(date, r, reqs, { ...base, grants: held(10, 'h-yearly', 'h', '2026-01-01', '2026-12-31'), pools: base.pools.map((p) => (p.id === 'h-yearly' ? { ...p, spaces: 10 } : p)) }));
    expect(full.get('B')?.carParkId).not.toBe('h');
    expect(full.get('B')!.note).toContain(NOTE.moveNoSpace);
  });
});
