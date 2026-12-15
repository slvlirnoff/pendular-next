import { describe, expect, it } from 'vitest';
import { TRAVEL_DEFAULTS } from '../../src/config.js';
import { applyBlock, aroundTrip, assignVehicle, blockImpact, bookedPct, checkClaim, extendUntil, freeByCategory, internalCharge, isFree, kmAllowance, legCovered, policyOptions, refundReference, shift, windowProblem, type FleetState, type TripFacts } from '../../src/fleet/index.js';
import { loadFixtures } from '../../src/node/loadFixtures.js';
import type { FleetBooking, PtPass, VehicleBlock } from '../../src/types.js';

const fx = loadFixtures();
const policy = TRAVEL_DEFAULTS;
const vehicles = fx.fleet!.vehicles;
const T = (d: string, h: string) => `2026-12-${d}T${h}:00+01:00`;
let n = 0;
const booking = (vehicleId: string, from: string, to: string, extra: Partial<FleetBooking> = {}): FleetBooking => {
  const v = vehicles.find((x) => x.id === vehicleId)!;
  return { id: `FB-${++n}`, categoryId: v.categoryId, vehicleId, employeeId: 'E-0001', from, to, carParkId: v.carParkId, costCentre: 'CC-410', status: 'confirmed', createdAt: T('09', '09:00'), ...extra };
};
const state = (bookings: FleetBooking[] = [], blocks: VehicleBlock[] = []): FleetState => ({ vehicles, bookings, blocks, policy });

describe('fleet availability (F2)', () => {
  it('keeps the buffer after an EV booking free of others', () => {
    const s = state([booking('FV-01', T('17', '08:45'), T('17', '16:45'))]);
    const id3 = vehicles.find((v) => v.id === 'FV-01')!;
    expect(isFree(id3, { from: T('17', '17:00'), to: T('17', '18:00') }, s)).toBe(false); // 30 min charging
    expect(isFree(id3, { from: T('17', '17:15'), to: T('17', '18:00') }, s)).toBe(true);
    expect(isFree(id3, { from: T('17', '07:00'), to: T('17', '08:00') }, s)).toBe(true); // 08:00 + 30 = 08:30 < 08:45
    expect(isFree(id3, { from: T('17', '07:00'), to: T('17', '08:30') }, s)).toBe(false);
  });

  it('assigns a free car of the category, same car park first, fullest battery next', () => {
    const s = state([booking('FV-01', T('17', '08:00'), T('17', '17:00'))]);
    const w = { from: T('17', '09:00'), to: T('17', '12:00') };
    expect(assignVehicle('small-ev', w, s, { carParkId: 'lhq-garage' })?.id).toBe('FV-02');
    expect(assignVehicle('small-ev', w, s, { carParkId: 'renens-lot' })?.id).toBe('FV-07');
    expect(freeByCategory(w, s).get('small-ev')).toEqual({ free: 2, of: 3 });
  });

  it('checks the shortest and longest booking and the handover', () => {
    expect(windowProblem({ from: T('17', '09:00'), to: T('17', '09:30') }, 'ebike', policy)).toMatch(/60 min/);
    expect(windowProblem({ from: T('14', '09:00'), to: T('18', '09:30') }, 'car', policy)).toMatch(/3 days/);
    expect(aroundTrip({ from: T('17', '09:00'), to: T('17', '16:30') }, policy)).toEqual({ from: T('17', '08:45'), to: T('17', '16:45') });
    expect(shift('2026-12-31T23:30:00+01:00', 60 * 60_000)).toBe('2027-01-01T00:30:00+01:00');
  });

  it('extends up to the next booking minus the buffer', () => {
    const a = booking('FV-02', T('16', '09:00'), T('16', '12:00'));
    const b = booking('FV-02', T('16', '15:00'), T('16', '17:00'));
    expect(extendUntil(a, state([a, b]))).toBe(T('16', '14:30'));
  });
});

describe('fleet blocks (F2)', () => {
  it('moves clashing bookings to free cars of the category, then cancels', () => {
    const a = booking('FV-02', T('16', '08:00'), T('16', '12:00'), { employeeId: 'E-0011' });
    const b = booking('FV-02', T('16', '13:00'), T('16', '17:00'), { employeeId: 'E-0012' });
    const busyId3 = booking('FV-01', T('16', '07:00'), T('16', '18:00'));
    const busyFiat = booking('FV-07', T('16', '12:30'), T('16', '18:00'));
    const s = state([a, b, busyId3, busyFiat]);
    const clashes = blockImpact({ vehicleId: 'FV-02', from: T('16', '07:00'), to: T('16', '19:00') }, s);
    expect(clashes.map((c) => c.proposed)).toEqual([
      { bookingId: a.id, action: 'move', toVehicleId: 'FV-07' },
      { bookingId: b.id, action: 'cancel' },
    ]);
    const block: VehicleBlock = { id: 'VB-1', vehicleId: 'FV-02', from: T('16', '07:00'), to: T('16', '19:00'), reason: 'service', status: 'draft', createdAt: T('09', '10:00'), by: 'desk-mobility' };
    const done = applyBlock(block, undefined, s, { now: T('09', '10:00'), by: 'desk-mobility' });
    expect(done.block.status).toBe('applied');
    expect(done.bookings.find((x) => x.id === a.id)).toMatchObject({ vehicleId: 'FV-07', carParkId: 'renens-lot', moved: [{ fromVehicleId: 'FV-02', blockId: 'VB-1' }] });
    expect(done.bookings.find((x) => x.id === b.id)?.status).toBe('cancelled');
  });

  it('refuses a desk fix to a car that is not free', () => {
    const a = booking('FV-02', T('16', '08:00'), T('16', '12:00'));
    const s = state([a, booking('FV-01', T('16', '07:00'), T('16', '18:00'))]);
    const block: VehicleBlock = { id: 'VB-2', vehicleId: 'FV-02', from: T('16', '07:00'), to: null, reason: 'damage', status: 'draft', createdAt: T('09', '10:00'), by: 'desk-mobility' };
    const done = applyBlock(block, [{ bookingId: a.id, action: 'move', toVehicleId: 'FV-01' }], s, { now: T('09', '10:00'), by: 'desk-mobility' });
    expect(done.block.fixes![0]).toMatchObject({ action: 'move', toVehicleId: 'FV-07' });
  });

  it('keeps a desk move to a car the proposal gave an earlier booking the desk cancelled', () => {
    // Two overlapping bookings, one free car (FV-07): proposal = a to FV-07, b cancelled.
    const a = booking('FV-02', T('16', '08:00'), T('16', '12:00'));
    const b = booking('FV-02', T('16', '10:00'), T('16', '14:00'));
    const s = state([a, b, booking('FV-01', T('16', '07:00'), T('16', '18:00'))]);
    const block: VehicleBlock = { id: 'VB-3', vehicleId: 'FV-02', from: T('16', '07:00'), to: T('16', '19:00'), reason: 'service', status: 'draft', createdAt: T('09', '10:00'), by: 'desk-mobility' };
    expect(blockImpact(block, s, block.id).map((c) => c.proposed.action)).toEqual(['move', 'cancel']);
    const done = applyBlock(block, [{ bookingId: a.id, action: 'cancel' }, { bookingId: b.id, action: 'move', toVehicleId: 'FV-07' }], s, { now: T('09', '10:00'), by: 'desk-mobility' });
    expect(done.bookings.find((x) => x.id === a.id)?.status).toBe('cancelled');
    expect(done.bookings.find((x) => x.id === b.id)).toMatchObject({ vehicleId: 'FV-07', status: 'confirmed' });
  });
});

const facts = (over: Partial<TripFacts> = {}): TripFacts => ({
  returns: true,
  pt: { durationMin: 51, backDurationMin: 47, departuresPerHour: 4, km: 37, refundChf: 20 },
  car: { durationMin: 38, km: 37 },
  bike: { durationMin: 95, km: 34 },
  fleetCars: [{ categoryId: 'small-ev', kind: 'ev', label: 'Small EV', free: 2, perKmChf: 0.7 }],
  fleetBikes: [{ categoryId: 'ebike', kind: 'ebike', label: 'E-bike', free: 4, perKmChf: 0 }],
  bookedHours: 8,
  partners: policy.partners,
  ...over,
});

describe('travel policy verdicts (F2)', () => {
  it('Yverdon: train is the pick, fleet car needs a reason, own car needs approval, e-bike over the limit', () => {
    const o = policyOptions(facts(), policy);
    const by = Object.fromEntries(o.map((x) => [x.mode, x]));
    expect(o[0]!.mode).toBe('video');
    expect(by.pt!.verdict.level).toBe('pick');
    expect(by.fleetCar!.verdict.level).toBe('reason');
    expect(by.fleetCar!.costChf).toBe(51.8);
    expect(by.ownCar!.verdict.level).toBe('approval');
    expect(by.fleetBike!.verdict.level).toBe('notOffered');
    // G1: PT CO2 is mobitool v3.1, no longer the policy's 8 g/km; a work trip by PT is Swiss rail (regional under 40 km one way, 8.04 g).
    expect(by.video!.saves).toEqual({ minutes: 98, chf: 20, co2Kg: 0.6 });
    expect(policyOptions(facts(), policy, 'equipment').find((x) => x.mode === 'fleetCar')!.verdict.level).toBe('allowed');
  });

  it('fleet car allowed when it saves 20 min or PT is rare; own car allowed when no fleet car is free', () => {
    expect(policyOptions(facts({ pt: { durationMin: 62, departuresPerHour: 4, km: 37, refundChf: 20 } }), policy).find((x) => x.mode === 'fleetCar')!.verdict.level).toBe('allowed');
    expect(policyOptions(facts({ pt: { durationMin: 45, departuresPerHour: 1, km: 37, refundChf: 20 } }), policy).find((x) => x.mode === 'fleetCar')!.verdict.level).toBe('allowed');
    const none = policyOptions(facts({ fleetCars: [{ categoryId: 'small-ev', kind: 'ev', label: 'Small EV', free: 0, perKmChf: 0.7 }] }), policy);
    expect(none.find((x) => x.mode === 'ownCar')!.verdict.level).toBe('allowed');
    expect(none.find((x) => x.mode === 'partner')!.verdict.level).toBe('allowed');
  });
});

describe('refund reference and claims (F2)', () => {
  const ways = [
    { label: 'out' as const, durationMin: 51, legs: [{ from: 'Lausanne, Riponne', to: 'Lausanne', line: '2', zones: ['11', '12'], second: 1.9, halfFare: true }, { from: 'Lausanne', to: 'Yverdon-les-Bains', line: 'IC 51', zones: ['11', '12', '30', '31', '32'], second: 10, halfFare: true }] },
    { label: 'back' as const, durationMin: 47, legs: [{ from: 'Yverdon-les-Bains', to: 'Lausanne', line: 'IC 5', zones: ['32', '31', '30', '12', '11'], second: 10, halfFare: true }] },
  ];
  const mobilis: PtPass = { kind: 'zones', halfFare: true, zones: { network: 'Mobilis', zones: ['11', '12'] }, source: 'ptSubsidyProof' };

  it('leaves out the rides inside the zone pass', () => {
    const r = refundReference({ ways, at: T('09', '10:00'), pass: mobilis, policy });
    expect(r).toMatchObject({ fareClass: '2', halfFare: true, fullChf: 21.9, coveredChf: 1.9, refundableChf: 20 });
    expect(r.ways[0]!.legs[0]).toMatchObject({ covered: true, coveredBy: 'Mobilis zones 11, 12' });
    expect(refundReference({ ways, at: T('09', '10:00'), pass: { kind: 'GA', halfFare: false, source: 'declared' }, policy }).refundableChf).toBe(0);
    expect(legCovered({ from: 'A', to: 'B', zones: [] }, mobilis)).toBeNull();
  });

  it('full-fare basis doubles a half-fare price; 1st class above 2 h', () => {
    const full = { ...policy, ptRefund: { basis: 'fullFare' as const, firstClassAboveMin: 120 } };
    expect(refundReference({ ways, at: T('09', '10:00'), policy: full }).fullChf).toBe(43.8);
    const long = [{ ...ways[0]!, durationMin: 150 }];
    expect(refundReference({ ways: long, at: T('09', '10:00'), policy }).fareClass).toBe('1');
  });

  it('from home: the shorter of home and site', () => {
    const home = [{ label: 'out' as const, durationMin: 70, legs: [{ from: 'Echallens', to: 'Yverdon', zones: ['50'], second: 7.4, halfFare: true }] }];
    const r = refundReference({ ways: home, siteWays: ways, from: 'home', at: T('09', '10:00'), policy });
    expect(r.fromHome).toEqual({ rule: 'shorter', usedFrom: 'home', homeChf: 7.4, siteChf: 21.9 });
    expect(r.refundableChf).toBe(7.4);
  });

  it('auto-approves within 5 %, stops a full fare without half-fare, late or without receipt', () => {
    const today = '2026-12-10';
    expect(checkClaim({ kind: 'ptTicket', claimedChf: 20.8, date: '2026-12-08', receipt: 'F-1' }, 20, policy, { today })).toEqual({ autoApproved: true, approvedChf: 20.8, stops: [] });
    expect(checkClaim({ kind: 'ptTicket', claimedChf: 40, date: '2026-12-08', receipt: 'F-1' }, 20, policy, { today, reference: { halfFare: true, fareClass: '2' }, pass: null }).stops).toEqual(['fullFareNoHalfFare']);
    expect(checkClaim({ kind: 'ptTicket', claimedChf: 20, date: '2026-10-01' }, 20, policy, { today }).stops).toEqual(['late', 'noReceipt']);
    expect(checkClaim({ kind: 'kmAllowance', claimedChf: kmAllowance(74, policy), date: '2026-12-08' }, 51.8, policy, { today, poolCarWasFree: true }).stops).toEqual(['poolCarFree']);
    expect(checkClaim({ kind: 'ptTicket', claimedChf: 0, date: '2026-12-08', coveredByPass: true }, 20, policy, { today }).approvedChf).toBe(0);
  });
});

describe('fleet usage (F2)', () => {
  it('charges km and hours, and counts booked working hours', () => {
    const b = booking('FV-06', T('14', '08:00'), T('14', '12:00'), { status: 'returned', checkOut: { at: T('14', '08:05'), odometerKm: 1000 }, returned: { at: T('14', '12:00'), odometerKm: 1096, keyReturned: true } });
    expect(internalCharge(b, vehicles.find((v) => v.id === 'FV-06')!)).toBe(106.4);
    // Mon-Fri 14-18 Dec, 07:00-19:00 = 60 h; 4 h booked.
    expect(bookedPct('FV-06', [b], '2026-12-14', '2026-12-18', policy)).toBe(7);
  });
});
