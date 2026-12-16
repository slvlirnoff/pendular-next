/** T13: what a last day changes (engine/employment.ts), on plain data. */
import { describe, expect, it } from 'vitest';
import { clampToEmployment, employedOn, leaverEffects } from '../../src/engine/employment.js';
import type { Booking, Grant, ParkingRequest } from '../../src/types.js';

const NOW = '2026-12-09T10:00:00+01:00';
const TODAY = '2026-12-09';
const grant = (x: Partial<Grant>): Grant => ({ id: 'G1', requestId: 'R1', employeeId: 'E-1', offerId: 'yearly-permit-lhq', kind: 'permit', carParkId: 'cp', poolId: 'cp-yearly', from: '2026-01-01', to: '2026-12-31', ...x });
const req = (x: Partial<ParkingRequest>): ParkingRequest => ({ id: 'R1', employeeId: 'E-1', offerId: 'yearly-permit-lhq', status: 'granted', createdAt: NOW, declared: {}, proofs: [], inbox: [], history: [], ...x });
const booking = (x: Partial<Booking>): Booking => ({ id: 'B1', employeeId: 'E-1', carParkId: 'cp', date: '2026-12-21', part: 'full', status: 'granted', createdAt: NOW, ...x });

describe('leaverEffects', () => {
  const e = { id: 'E-1', employment: { to: '2026-12-18' } };
  const state = {
    grants: [grant({}), grant({ id: 'G2', requestId: 'R3', from: '2027-01-01', to: '2027-12-31' }), grant({ id: 'G3', requestId: 'R4', offerId: 'pt-subsidy', kind: 'subsidy', carParkId: undefined, poolId: undefined, subsidyChf: 600 }), grant({ id: 'GX', employeeId: 'E-2' })],
    requests: [
      req({ period: { from: '2026-01-01', to: '2026-12-31' } }),
      req({ id: 'R2', status: 'submitted', period: { from: '2027-01-01', to: '2027-12-31' } }),
      req({ id: 'R5', status: 'waitlisted', offerId: 'occasional', dates: ['2026-12-17', '2026-12-22'] }),
      req({ id: 'R6', status: 'submitted', offerId: 'occasional', dates: ['2026-12-21'] }),
    ],
    bookings: [booking({}), booking({ id: 'B0', date: '2026-12-15' }), booking({ id: 'BX', employeeId: 'E-2' })],
  };
  const fx = leaverEffects(e, state, NOW, TODAY);

  it('ends the person’s attributions on the last day; an attribution not started never runs', () => {
    expect(fx.grants.map((g) => [g.id, g.endedOn])).toEqual([
      ['G1', '2026-12-18'],
      ['G2', '2026-12-31'],
      ['G3', '2026-12-18'],
    ]);
  });

  it('hands the spaces on from the day after (and the future-start one from its start), and later booked days', () => {
    expect(fx.freed).toEqual([
      { carParkId: 'cp', poolId: 'cp-yearly', from: '2026-12-19' },
      { carParkId: 'cp', poolId: 'cp-yearly', from: '2027-01-01' },
      { carParkId: 'cp', date: '2026-12-21', part: 'full' },
    ]);
    expect(fx.bookings.map((b) => [b.id, b.status])).toEqual([['B1', 'cancelled']]);
  });

  it('closes requests after the last day, shortens the ones that start before it, with a sentence', () => {
    expect(fx.closed).toEqual(['R2', 'R6']);
    expect(fx.shortened).toEqual(['R5']);
    const r2 = fx.requests.find((r) => r.id === 'R2')!;
    expect(r2.status).toBe('cancelled');
    expect(r2.decision!.sentence.fr).toContain('dernier jour de travail');
    expect(fx.requests.find((r) => r.id === 'R5')!.dates).toEqual(['2026-12-17']);
    // The granted request whose permit now ends says so in its history.
    expect(fx.requests.find((r) => r.id === 'R1')!.history.at(-1)!.sentence!.en).toContain('Ends on');
  });

  it('is settled once applied, and does nothing without a last day', () => {
    const swap = <T extends { id: string }>(xs: T[], ys: T[]) => xs.map((x) => ys.find((y) => y.id === x.id) ?? x);
    const after = { grants: swap(state.grants, fx.grants), requests: swap(state.requests, fx.requests), bookings: swap(state.bookings, fx.bookings) };
    const again = leaverEffects(e, after, NOW, TODAY);
    expect([again.grants, again.requests, again.bookings, again.freed]).toEqual([[], [], [], []]);
    expect(leaverEffects({ id: 'E-1' }, state, NOW, TODAY).grants).toEqual([]);
  });
});

describe('employment dates', () => {
  const joiner = { employment: { from: '2027-01-11' } };
  it('cuts a period to the contract', () => {
    expect(clampToEmployment({ from: '2027-01-01', to: '2027-12-31' }, joiner)).toEqual({ from: '2027-01-11', to: '2027-12-31' });
    expect(clampToEmployment({ from: '2026-01-01', to: '2026-12-31' }, joiner)).toBeNull();
    expect(clampToEmployment({ from: '2027-01-01', to: '2027-12-31' }, { employment: { to: '2027-02-26' } })).toEqual({ from: '2027-01-01', to: '2027-02-26' });
  });
  it('knows the working days of the contract', () => {
    expect(employedOn(joiner, '2027-01-10')).toBe(false);
    expect(employedOn(joiner, '2027-01-11')).toBe(true);
    expect(employedOn({}, '2020-01-01')).toBe(true);
  });
});

describe('carpool crews (K2 rules)', () => {
  const cfg = { crewMin: 2, graceDays: 30, passengerOccasionalDays: 4, maxDetourMin: 10 } as unknown as Parameters<typeof leaverEffects>[5];
  const driverGrant = grant({ id: 'GD', requestId: 'RD', employeeId: 'E-D', offerId: 'carpool', kind: 'carpoolPermit', crewId: 'C1', crewRole: 'driver', from: '2026-11-01' });
  const passengerGrant = grant({ id: 'GP', requestId: 'RD', employeeId: 'E-P', offerId: 'carpool', kind: 'carpoolPermit', crewId: 'C1', crewRole: 'passenger', poolId: undefined, from: '2026-11-01' });
  const crew = { id: 'C1', driverId: 'E-D', siteId: 's', permitRequestId: 'RD', grantId: 'GD', seats: 4, status: 'active' as const, createdAt: NOW, passengers: [{ employeeId: 'E-P', state: 'confirmed' as const, invitedAt: NOW, invitedVia: 'match' as const, joinedOn: '2026-11-01', grantId: 'GP' }] };
  const state = { grants: [driverGrant, passengerGrant], requests: [], bookings: [], crews: [crew] };

  it('a passenger who leaves leaves the crew: their attribution ends, the driver left alone gets the grace period', () => {
    const fx = leaverEffects({ id: 'E-P', employment: { to: '2026-12-18' } }, state, NOW, TODAY, 'system', cfg);
    expect(fx.grants.map((g) => [g.id, g.endedOn])).toEqual([['GP', '2026-12-18']]);
    expect(fx.crews[0]).toMatchObject({ status: 'grace', graceUntil: '2027-01-17' });
    expect(fx.crews[0]!.passengers[0]).toMatchObject({ state: 'left', leftOn: '2026-12-18' });
    // No space to hand on: a passenger holds none.
    expect(fx.freed).toEqual([]);
  });

  it('a driver who leaves ends every passenger’s ride on the same day, and the space goes on', () => {
    const fx = leaverEffects({ id: 'E-D', employment: { to: '2026-12-18' } }, state, NOW, TODAY, 'system', cfg);
    expect(fx.grants.map((g) => [g.id, g.endedOn]).sort()).toEqual([['GD', '2026-12-18'], ['GP', '2026-12-18']]);
    expect(fx.crews[0]!.endedOn).toBe('2026-12-18');
    expect(fx.freed).toEqual([{ carParkId: 'cp', poolId: 'cp-yearly', from: '2026-12-19' }]);
  });
});
