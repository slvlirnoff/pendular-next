/** K2: driver-led carpool in the engine (grant on the first confirmed passenger, grace, matches). */
import { describe as group, expect, it } from 'vitest';
import {
  driverRateChf,
  joinGranted,
  leaveCrew,
  matchesOf,
  matchTarget,
  passengerSeatsOf,
  promoteWaitlist,
  publishRound,
  runCarpool,
  runTieredRound,
  settleCrew,
  TOOL_DEFAULTS,
} from '../../src/index.js';
import type { CommuteRecord } from '../../src/fixtures.js';
import type { CarpoolCrew, CarpoolProfile, Employee, Grant } from '../../src/types.js';
import { commute, context, employee, GROUPS, OFFERS, request, round, tier } from './build.js';

const NOW = '2026-12-09T10:00:00+01:00';
const cfg = { crewMin: 2, discountPct: 50, graceDays: 30, passengerOccasionalDays: 6, maxDetourMin: 10, maxDetourPct: 15, arrivalWindowMin: 15, departureWindowMin: 15 };

const permit = (employeeId: string, extra: Partial<Grant> = {}): Grant => ({ id: `G-${employeeId}`, requestId: `R-${employeeId}`, employeeId, offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2027-12-31', priceChf: 110, ...extra });
const ptSubsidy = (employeeId: string): Grant => ({ id: `GPT-${employeeId}`, requestId: `RPT-${employeeId}`, employeeId, offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2027-12-31', subsidyChf: 600 });

function crewOf(passengers: [string, 'invited' | 'confirmed'][], extra: Partial<CarpoolCrew> = {}): CarpoolCrew {
  return {
    id: 'C1',
    driverId: 'S',
    siteId: 'hq',
    permitRequestId: 'R-S',
    seats: 4,
    passengers: passengers.map(([employeeId, state]) => ({ employeeId, state, invitedAt: NOW, invitedVia: 'match' })),
    status: 'forming',
    createdAt: NOW,
    ...extra,
  };
}
const carpoolReq = (extra = {}) => request('S', 'carpool', { id: 'R-S', crewId: 'C1', period: { from: '2027-01-01', to: '2027-12-31' }, carParkId: 'g', plate: 'VD 1', ...extra });

group('carpool space (runCarpool)', () => {
  it('waits for a passenger: nothing is attributed while nobody confirmed', () => {
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }], crews: [crewOf([['L', 'invited']])] });
    const out = runCarpool(carpoolReq(), ctx);
    expect(out.request.status).toBe('needsCheck');
    expect(out.request.inbox).toEqual(['carpoolPartner']);
    expect(out.grants).toEqual([]);
  });

  it('is attributed once ONE passenger confirms: the driver pays the carpool rate, passengers nothing, no split', () => {
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }, { id: 'M' }], crews: [crewOf([['L', 'confirmed'], ['M', 'invited']])], grants: [permit('S'), permit('L'), ptSubsidy('L')] });
    const out = runCarpool(carpoolReq({ inbox: ['carpoolPartner'], status: 'needsCheck' }), ctx);
    expect(out.request.status).toBe('granted');
    expect(out.request.inbox).toEqual([]);
    expect(out.request.decision!.sentence.en).toBe('Attributed: carpool space with 1 passenger, CHF 55 a month.');
    expect(out.grants.map((g) => [g.employeeId, g.kind, g.crewRole, g.poolId ?? null, g.priceChf ?? null, g.from])).toEqual([
      ['S', 'carpoolPermit', 'driver', 'g-carpool', 55, '2027-01-01'],
      ['L', 'carpoolPermit', 'passenger', null, null, '2027-01-01'],
    ]);
    expect(out.grants.every((g) => !g.crew)).toBe(true);
    // The driver's permit ends the day before; M2: the passenger's permit goes on leave while they ride
    // (not ended); the passenger keeps the PT subsidy (Q5).
    expect(out.ended!.map((g) => [g.id, g.endedOn])).toEqual([
      ['G-S', '2026-12-31'],
      ['G-L', undefined],
    ]);
    expect(out.ended!.find((g) => g.id === 'G-L')!.suspensions).toEqual([expect.objectContaining({ from: '2027-01-01', reason: 'carpool' })]);
    const crew = out.crews![0]!;
    expect(crew).toMatchObject({ status: 'active', grantId: 'G-R-S', plate: 'VD 1' });
    expect(crew.passengers.map((p) => [p.employeeId, p.state, p.grantId ?? null])).toEqual([
      ['L', 'confirmed', 'G-R-S-L'],
      ['M', 'invited', null],
    ]);
  });

  it('a company that names the carpoolPassenger role in the PT subsidy group ends a passenger’s subsidy', () => {
    const groups = [{ ...GROUPS[0]!, roles: ['carpoolPassenger' as const] }, GROUPS[1]!];
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }], crews: [crewOf([['L', 'confirmed']])], grants: [ptSubsidy('L')], groups });
    const out = runCarpool(carpoolReq(), ctx);
    expect(out.ended!.map((g) => g.id)).toEqual(['GPT-L']);
  });

  it('takes the carpool pool first, then the yearly pool; a passenger attribution holds no space', () => {
    const other: Grant = { ...permit('O'), id: 'G-O', kind: 'carpoolPermit', crewRole: 'driver', poolId: 'g-carpool', from: '2027-01-01' };
    const rider: Grant = { ...permit('P'), id: 'G-O-P', kind: 'carpoolPermit', crewRole: 'passenger', from: '2027-01-01' };
    delete rider.poolId;
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }], crews: [crewOf([['L', 'confirmed']])], grants: [other, rider] });
    const out = runCarpool(carpoolReq(), ctx);
    expect(out.grants[0]!.poolId).toBe('g-yearly');
  });

  it('checks the driver like any space holder: refused inside the exclusion zone', () => {
    const ctx = context({ people: [{ id: 'S', homeKm: 2 }, { id: 'L' }], crews: [crewOf([['L', 'confirmed']])] });
    expect(runCarpool(carpoolReq(), ctx).request.status).toBe('refused');
  });

  it('a waiting crew takes a freed space with its passenger', () => {
    const ctx = context({ people: [{ id: 'S' }, { id: 'L' }], crews: [crewOf([['L', 'confirmed']])] });
    const out = promoteWaitlist({ carParkId: 'g', poolId: 'g-carpool' }, [carpoolReq({ status: 'waitlisted' })], ctx)!;
    expect(out.request.status).toBe('granted');
    expect(out.grants.map((g) => [g.employeeId, g.crewRole])).toEqual([
      ['S', 'driver'],
      ['L', 'passenger'],
    ]);
  });
});

group('crew changes', () => {
  const driver: Grant = { ...permit('S'), id: 'G-R-S', offerId: 'carpool', kind: 'carpoolPermit', crewRole: 'driver', crewId: 'C1', poolId: 'g-carpool', priceChf: 55, from: '2026-12-01', to: '2027-12-31' };
  const rider: Grant = { id: 'G-R-S-L', requestId: 'R-S', employeeId: 'L', offerId: 'carpool', kind: 'carpoolPermit', crewRole: 'passenger', crewId: 'C1', carParkId: 'g', from: '2026-12-01', to: '2027-12-31' };
  const active = crewOf([['L', 'confirmed']], { status: 'active', grantId: 'G-R-S' });
  active.passengers[0]!.grantId = 'G-R-S-L';

  it('the last passenger leaving starts 30 days of grace; after it the driver pays the standard price', () => {
    const left = leaveCrew(active, 'L', 'left', '2026-12-09', [driver, rider], cfg, NOW);
    expect(left.crew).toMatchObject({ status: 'grace', graceUntil: '2027-01-08' });
    expect(left.grants).toEqual([{ ...rider, endedOn: '2026-12-09', endReason: 'returned' }]);
    expect(settleCrew(left.crew, '2027-01-08', { grants: [driver], offers: OFFERS, config: cfg })).toBeNull();
    const after = settleCrew(left.crew, '2027-01-09', { grants: [driver], offers: OFFERS, config: cfg })!;
    expect(after.crew.status).toBe('standardPrice');
    expect(after.grants.map((g) => [g.id, g.kind, g.offerId, g.from, g.endedOn ?? g.to, g.priceChf, g.poolId])).toEqual([
      ['G-R-S', 'carpoolPermit', 'carpool', '2026-12-01', '2027-01-08', 55, 'g-carpool'],
      ['G-R-S-std', 'permit', 'yearly', '2027-01-09', '2027-12-31', 110, 'g-carpool'],
    ]);
  });

  it('a new passenger during the grace period makes the crew active again, from tomorrow', () => {
    const grace: CarpoolCrew = { ...crewOf([['L', 'left'], ['M', 'invited']] as never), status: 'grace', graceUntil: '2027-01-08', grantId: 'G-R-S' };
    const ctx = context({ people: [{ id: 'S' }, { id: 'M' }], grants: [driver, permit('M')] });
    const out = joinGranted(grace, 'M', driver, '2026-12-20', ctx);
    expect(out.crew.status).toBe('active');
    expect(out.crew.graceUntil).toBeUndefined();
    expect(out.grants[0]).toMatchObject({ employeeId: 'M', crewRole: 'passenger', from: '2026-12-21' });
    // M2: M's own permit goes on leave from her first day riding.
    expect(out.ended!.map((g) => [g.id, g.endedOn, g.suspensions?.[0]?.from])).toEqual([['G-M', undefined, '2026-12-21']]);
  });

  it('a crew whose driver gave the space back ends, with every passenger’s attribution', () => {
    const out = settleCrew(active, '2027-03-01', { grants: [{ ...driver, endedOn: '2027-02-28' }, rider], offers: OFFERS, config: cfg })!;
    expect(out.crew).toMatchObject({ status: 'ended', endedOn: '2027-02-28' });
    expect(out.grants).toEqual([{ ...rider, endedOn: '2027-02-28', endReason: 'crewEnded' }]);
  });
});

group('rounds', () => {
  it('the carpool tier takes drivers whose crew has a riding passenger; publish gives the carpool rate', () => {
    const people = [{ id: 'S', ratio: 2 }, { id: 'X', ratio: 2.4 }, { id: 'L' }];
    const crews = [crewOf([['L', 'confirmed']]), crewOf([['L', 'invited']], { id: 'C2', driverId: 'X', permitRequestId: 'R-X' })];
    const reqs = [request('S', 'yearly', { id: 'R-S', crewId: 'C1' }), request('X', 'yearly', { id: 'R-X', crewId: 'C2' })];
    const t3 = tier('t3', { who: { field: 'carpoolConfirmed', op: 'isTrue' }, poolIds: ['g-carpool', 'g-yearly'] });
    const r = round([t3, tier('t4')], { capacity: 5 });
    const ctx = context({ people, crews });
    const res = runTieredRound(r, reqs, ctx);
    expect(res.tiers[0]!.placements.map((p) => p.employeeId)).toEqual(['S']);
    const out = publishRound({ ...r, result: res }, reqs, ctx);
    const s = out.find((x) => x.request.id === 'R-S')!;
    expect(s.grants.map((g) => [g.employeeId, g.kind, g.crewRole, g.priceChf ?? null])).toEqual([
      ['S', 'carpoolPermit', 'driver', 55],
      ['L', 'carpoolPermit', 'passenger', null],
    ]);
    expect(s.crews![0]!.status).toBe('active');
    // X's crew has nobody riding: an ordinary permit at the ordinary price.
    expect(out.find((x) => x.request.id === 'R-X')!.grants.map((g) => [g.kind, g.priceChf])).toEqual([['permit', 110]]);
  });
});

group('prices and seats', () => {
  it('the carpool offer’s price wins; else the configured discount of the standard space', () => {
    const carpool = OFFERS.find((o) => o.id === 'carpool')!;
    expect(driverRateChf(carpool, OFFERS, 'g', cfg)).toBe(55);
    const { price: _p, ...unpriced } = carpool;
    expect(driverRateChf(unpriced, OFFERS, 'h', cfg)).toBe(40);
    expect(driverRateChf(unpriced, OFFERS, 'g', { ...cfg, driverPriceChf: 60 })).toBe(60);
    expect(TOOL_DEFAULTS.carpool.graceDays).toBe(30);
  });

  it('a crew has the vehicle’s seats - 1, fewer if the driver offers fewer (a 7-seater takes 6)', () => {
    const e = (seats: number, seatsOffered?: number) => ({ ...employee({ id: 'S' }), vehicles: [{ plate: 'VD 1', kind: 'car' as const, seats }], ...(seatsOffered ? { carpool: { seatsOffered } as CarpoolProfile } : {}) });
    expect(passengerSeatsOf(e(7))).toBe(6);
    expect(passengerSeatsOf(e(5))).toBe(4);
    expect(passengerSeatsOf(e(5, 2))).toBe(2);
    // A company cap on crew size (driver included) limits it too.
    expect(passengerSeatsOf(e(7), { crewMax: 4 })).toBe(3);
    expect(passengerSeatsOf(e(3), { crewMax: 4 })).toBe(2);
  });
});

group('matches', () => {
  // The driver lives north (Echallens), the site is in Lausanne; the route goes straight south.
  const site = { lat: 46.52, lon: 6.63 };
  const route: [number, number][] = [[6.64, 46.64], [6.635, 46.58], [6.63, 46.52]];
  const profile = (role: CarpoolProfile['role'], extra: Partial<CarpoolProfile> = {}): CarpoolProfile => ({ optedIn: true, role, days: ['mon', 'tue', 'wed'], arrive: { from: '07:45', to: '08:15' }, depart: { from: '17:00', to: '17:30' }, pickUp: { kind: 'home' }, updatedAt: NOW, ...extra });
  const person = (id: string, first: string, last: string, town: string, at: { lat: number; lon: number }, carpool?: CarpoolProfile, siteId = 'hq'): Employee => ({ ...employee({ id }), firstName: first, lastName: last, siteId, home: { address: 'x', postcode: '1000', town, quality: 'exact', location: at }, ...(carpool ? { carpool } : {}) });
  const sofia = person('S', 'Sofia', 'Martins', 'Echallens', { lat: 46.64, lon: 6.64 }, profile('driver'));
  const leo = person('L', 'Léo', 'Barbey', 'Cheseaux', { lat: 46.58, lon: 6.636 }, profile('passenger'));
  const away = person('A', 'Anna', 'Muller', 'Morges', { lat: 46.51, lon: 6.5 }, profile('passenger'));
  const late = person('T', 'Tom', 'Rey', 'Cheseaux', { lat: 46.581, lon: 6.636 }, profile('passenger', { arrive: { from: '09:30', to: '10:00' } }));
  const shy = person('N', 'Nora', 'Vidal', 'Cheseaux', { lat: 46.582, lon: 6.636 });
  const elsewhere = person('R', 'Rui', 'Costa', 'Cheseaux', { lat: 46.583, lon: 6.636 }, profile('passenger'), 'renens');
  const rec = (e: Employee, km: number, min: number, r: [number, number][] = []): CommuteRecord => ({ ...commute({ id: e.id, homeKm: km, carMin: min }), carRoute: { coordinates: r, km, minutes: min } });
  const commutes = new Map<string, CommuteRecord>([
    ['S', rec(sofia, 14, 22, route)],
    ['L', rec(leo, 7, 12, [[6.636, 46.58], [6.63, 46.52]])],
    ['A', rec(away, 10, 15)],
    ['T', rec(late, 7, 12)],
    ['N', rec(shy, 7, 12)],
    ['R', rec(elsewhere, 7, 12)],
  ]);
  const world = { employees: [sofia, leo, away, late, shy, elsewhere], commuteOf: (e: Employee) => commutes.get(e.id) ?? null, crews: [], config: cfg };
  void site;

  it('a driver sees opted-in colleagues on the way, nearer the site, in time, as first name + initial and commune', () => {
    const m = matchesOf(sofia, world);
    expect(m.map((x) => [x.displayName, x.area, x.role, x.daysInCommon])).toEqual([['Léo B.', 'Cheseaux', 'passenger', ['mon', 'tue', 'wed']]]);
    expect(JSON.stringify(m)).not.toMatch(/E-|"L"|Barbey|46\.58/);
    expect(matchTarget(sofia, m[0]!.matchId, world)!.employee.id).toBe('L');
  });

  it('the passenger sees the driver whose route passes them; nobody sees someone who has not opted in', () => {
    expect(matchesOf(leo, world).map((x) => [x.displayName, x.role])).toEqual([['Sofia M.', 'driver']]);
    expect(matchesOf(shy, world)).toEqual([]);
    expect(matchesOf({ ...sofia, carpool: { ...sofia.carpool!, optedIn: false } }, world)).toEqual([]);
  });
});
