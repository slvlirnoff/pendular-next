/** The stand-ins the API uses until W2's engine lands: small hand-written cases. */
import { describe, expect, it } from 'vitest';
import type { ProcessContext } from '@pareto/parking';
import type { CommuteRecord } from '@pareto/parking/fixtures';
import type { Booking, CompanySettings, Employee, Grant, Offer, ParkingRequest, Release, Round, SpacePool } from '@pareto/parking/types';
import { localEvaluate } from '../src/domain/rules.js';
import { localDiffResults, localPublishRound, localRunTieredRound } from '../src/domain/rounds.js';
import { localLedgerForMonth, localPayrollRows } from '../src/domain/ledger.js';
import { localOccupancy } from '../src/domain/occupancy.js';
import { engine } from '../src/domain/engine.js';
import { vaudHolidays, zurichOffset } from '../src/util.js';

const emp = (id: string, over: Partial<Employee> = {}): Employee => ({
  id,
  firstName: id,
  lastName: 'Test',
  email: '',
  language: 'fr',
  siteId: 's',
  department: 'IT',
  costCentre: 'CC-1',
  contractPct: 100,
  workPattern: { weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '08:00', end: '17:00' },
  home: { address: '', postcode: '', town: '', quality: 'exact', location: { lat: 46.6, lon: 6.6 } },
  hr: { grade: 'G5', seniorityYears: 3, hiredOn: '2020-01-01', onCall: false, shiftWork: false, companyCar: false },
  declared: {},
  ...over,
});

const commute = (employeeId: string, pt: number, car: number): CommuteRecord => ({
  employeeId,
  siteId: 's',
  arrivalWindow: { from: '07:30', to: '08:00' },
  homeKm: 12,
  modes: { pt: { minutes: pt, changes: 1, km: 14, yearlyChf: 1200, co2KgPerYear: 100 }, car: { minutes: car, changes: 0, km: 13, yearlyChf: 6000, co2KgPerYear: 1500 }, bike: null, ebike: null, parkRail: null, walk: null },
  ptCarRatio: Math.round((pt / car) * 100) / 100,
  segment: pt / car > 1.5 ? 'noAlternative' : 'goodPt',
  firstPtArrival: '06:30',
  bikeClimbM: 100,
  carRoute: { coordinates: [], km: 13, minutes: car },
});

const settings = { releaseCreditChf: 4, releaseCreditOnlyWhenRebooked: true, ptSubsidyPct: 50, ptSubsidyCapChf: 600 } as CompanySettings;
const pools: SpacePool[] = [
  { id: 'cp-yearly', carParkId: 'cp', category: 'yearly', spaces: 2 },
  { id: 'cp-rm', carParkId: 'cp', category: 'reducedMobility', spaces: 1 },
  { id: 'cp-occasional', carParkId: 'cp', category: 'occasional', spaces: 1 },
];
const offer = { id: 'permit', type: 'yearlyPermit', eligibility: null, price: { unit: 'month', chf: 100 } } as unknown as Offer;

function ctxOf(people: { e: Employee; c: CommuteRecord }[], extra: Partial<ProcessContext> = {}): ProcessContext {
  const by = new Map(people.map((p) => [p.e.id, p]));
  return {
    now: '2026-11-15T06:00:00+01:00',
    settings,
    offers: [offer],
    carParks: [],
    pools,
    grants: [],
    bookings: [],
    releases: [],
    subject: (id) => ({ employee: by.get(id)!.e, commute: by.get(id)!.c, grants: [], checked: {} }),
    ...extra,
  };
}

const req = (employeeId: string, createdAt = '2026-10-01T09:00:00+01:00'): ParkingRequest => ({ id: `R-${employeeId}`, employeeId, offerId: 'permit', status: 'submitted', createdAt, declared: {}, proofs: [], inbox: [], history: [], carParkId: 'cp' });

const round = (capacity: number): Round => ({
  id: 'r',
  kind: 'yearly',
  offerId: 'permit',
  name: { fr: 'r' },
  carParkIds: ['cp'],
  opensAt: '',
  closesAt: '',
  runsAt: '',
  covers: { from: '2027-01-01', to: '2027-12-31' },
  status: 'open',
  capacity,
  overrides: [],
  policy: {
    id: 'p',
    name: { fr: 'p' },
    lotterySeed: 7,
    renewalTier: false,
    departmentFloorPct: null,
    waitlistRankedBy: [{ field: 'ptCarRatio', dir: 'desc' }],
    tiers: [
      { id: 'rm', name: { fr: 'rm' }, who: { field: 'reducedMobility', op: 'isTrue' }, rankedBy: [{ field: 'requestedAt', dir: 'asc' }], poolIds: ['cp-rm', 'cp-yearly'], ifNotGranted: 'nextTier', grantAll: true },
      { id: 'bad', name: { fr: 'bad' }, who: { field: 'ptCarRatio', op: 'gte', value: 2 }, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }], poolIds: ['cp-yearly'], ifNotGranted: 'nextTier' },
      { id: 'kids', name: { fr: 'kids' }, who: { field: 'dependants', op: 'gt', value: 0 }, rankedBy: [{ field: 'ptMin', dir: 'desc' }], poolIds: ['cp-yearly'], ifNotGranted: 'waitlist' },
    ],
  },
});

describe('stand-in rules', () => {
  it('fails a declared field until it is checked, and says why', () => {
    const e = emp('A', { declared: { reducedMobility: true } });
    const s = { employee: e, commute: commute('A', 60, 20), grants: [], checked: {} };
    expect(localEvaluate({ field: 'reducedMobility', op: 'isTrue' }, s).pass).toBe(true);
    const unchecked = localEvaluate({ field: 'reducedMobility', op: 'isTrue' }, { ...s, checked: { reducedMobility: false } });
    expect(unchecked).toMatchObject({ pass: false, needsCheck: ['reducedMobility'] });
    const ratio = localEvaluate({ all: [{ field: 'ptCarRatio', op: 'gte', value: 4 }] }, s);
    expect(ratio.failing[0]!.en).toBe('PT/car ratio at least 4 (yours: 3)');
  });
});

describe('stand-in tiered round', () => {
  const people = [
    { e: emp('RM', { declared: { reducedMobility: true } }), c: commute('RM', 25, 20) },
    { e: emp('B1'), c: commute('B1', 90, 30) },
    { e: emp('B2'), c: commute('B2', 80, 30) },
    { e: emp('B3', { declared: { dependants: 2 } }), c: commute('B3', 70, 30) },
    { e: emp('N'), c: commute('N', 30, 25) },
  ];

  it('grants by tier, falls through, cuts off, waitlists the rest', () => {
    const res = localRunTieredRound(round(2), people.map((p) => req(p.e.id)), ctxOf(people));
    const t = Object.fromEntries(res.tiers.map((x) => [x.tierId, x]));
    // Reduced mobility takes its own pool, the two worst PT trips the general spaces.
    expect(t.rm!.placements.map((p) => [p.employeeId, p.granted, p.poolId])).toEqual([['RM', true, 'cp-rm']]);
    expect(t.bad!.placements.filter((p) => p.granted).map((p) => p.employeeId)).toEqual(['B1', 'B2']);
    // B3 qualifies for "bad" and "kids": not granted in "bad", falls to "kids", waitlisted there.
    expect(t.kids!.placements[0]).toMatchObject({ employeeId: 'B3', granted: false, fellFrom: ['bad'] });
    expect(res.waitlist.map((p) => p.employeeId)).toEqual(['B3', 'N']);
    expect(res.waitlist[1]!.tierId).toBeNull();
    expect(res.ownPools).toEqual({ 'cp-rm': 1 });
  });

  it('pins in and out', () => {
    const r = round(2);
    r.overrides = [
      { employeeId: 'N', action: 'pinIn', reason: 'x', by: 'd', at: '' },
      { employeeId: 'B1', action: 'pinOut', reason: 'y', by: 'd', at: '' },
    ];
    const res = localRunTieredRound(r, people.map((p) => req(p.e.id)), ctxOf(people));
    const all = res.tiers.flatMap((t) => t.placements);
    expect(all.find((p) => p.employeeId === 'N')).toMatchObject({ granted: true });
    expect(all.find((p) => p.employeeId === 'B1')).toBeUndefined();
    expect(res.waitlist.at(-1)).toMatchObject({ employeeId: 'B1', note: 'pinned out by the desk: y' });
  });

  it('diffs two results and publishes grants', () => {
    const ctx = ctxOf(people);
    const reqs = people.map((p) => req(p.e.id));
    const a = localRunTieredRound(round(2), reqs, ctx);
    const b = localRunTieredRound(round(1), reqs, ctx);
    const d = localDiffResults(a, b);
    expect(d.changed.map((c) => c.employeeId)).toEqual(['B2']);
    expect(d.summary.en).toBe('1 person changes: 0 gain a space, 1 lose one');
    const pub = localPublishRound({ ...round(2), result: a }, reqs, ctx);
    expect(pub.filter((p) => p.grants.length).map((p) => [p.request.employeeId, p.grants[0]!.poolId, p.grants[0]!.priceChf])).toEqual([
      ['RM', 'cp-rm', 100],
      ['B1', 'cp-yearly', 100],
      ['B2', 'cp-yearly', 100],
    ]);
    expect(pub.find((p) => p.request.employeeId === 'B3')!.request.status).toBe('waitlisted');
  });
});

describe('stand-in occupancy and ledger', () => {
  const grants: Grant[] = [{ id: 'G1', requestId: 'R1', employeeId: 'A', offerId: 'permit', kind: 'permit', carParkId: 'cp', poolId: 'cp-yearly', from: '2026-01-01', to: '2026-12-31', priceChf: 100 }];
  const releases: Release[] = [{ id: 'L1', grantId: 'G1', employeeId: 'A', carParkId: 'cp', date: '2026-12-09', part: 'full', createdAt: '', rebookedBy: 'B1' }];
  const bookings: Booking[] = [
    { id: 'B1', employeeId: 'B', carParkId: 'cp', poolId: 'cp-yearly', releaseId: 'L1', date: '2026-12-09', part: 'full', status: 'granted', createdAt: '' },
    { id: 'B2', employeeId: 'C', carParkId: 'cp', poolId: 'cp-occasional', date: '2026-12-09', part: 'am', status: 'granted', createdAt: '' },
  ];
  const ctx = { ...ctxOf([]), grants, releases, bookings, offers: [offer, { id: 'occ', type: 'occasional', price: { unit: 'day', chf: 8 } } as unknown as Offer] };

  it('counts a rebooked release in the holder’s pool', () => {
    const cells = localOccupancy('cp', '2026-12-09', '2026-12-09', ctx);
    expect(cells.find((c) => c.poolId === 'cp-yearly')).toMatchObject({ granted: 0, released: 1, booked: 1, free: 1 });
    expect(cells.find((c) => c.poolId === 'cp-occasional')).toMatchObject({ booked: 1, free: 0 });
  });

  it('writes fees, credits only when rebooked, and nets them per person', () => {
    const lines = localLedgerForMonth('2026-12', ctx, [emp('A'), emp('B'), emp('C')]);
    expect(lines.map((l) => [l.kind, l.employeeId, l.chf])).toEqual([
      ['permitFee', 'A', 100],
      ['occasionalFee', 'B', 8],
      ['occasionalFee', 'C', 4],
      ['releaseCredit', 'A', -4],
    ]);
    expect(localPayrollRows(lines).find((r) => r.employeeId === 'A')).toMatchObject({ permitFee: 100, releaseCredit: -4, net: 96 });
  });
});

describe('engine switch and calendar helpers', () => {
  it('answers from the stand-in while W2 throws', () => {
    expect(engine.evaluate(null, { employee: emp('A'), commute: null, grants: [], checked: {} }).pass).toBe(true);
  });

  it('knows Vaud holidays and Swiss summer time', () => {
    expect(vaudHolidays(2026)).toEqual(['2026-01-01', '2026-01-02', '2026-04-03', '2026-04-06', '2026-05-14', '2026-05-25', '2026-09-21', '2026-12-25']);
    expect(zurichOffset('2026-03-28')).toBe('+01:00');
    expect(zurichOffset('2026-03-29')).toBe('+02:00');
    expect(zurichOffset('2026-10-24')).toBe('+02:00');
    expect(zurichOffset('2026-10-25')).toBe('+01:00');
  });
});
