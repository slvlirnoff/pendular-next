import { describe, expect, it } from 'vitest';
import type { CarpoolInvitation, MyCrew } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { crewRows, invitationState, remindAgainAt, remindedNow, remindState, toAnswer } from '../src/lib/carpool.js';

const inv = (x: Partial<CarpoolInvitation>): CarpoolInvitation => ({ requestId: 'R1', from: { employeeId: 'E-0005', name: 'Sofia Martins' }, offer: { id: 'carpool', name: { fr: 'Place covoiturage' } }, status: 'pending', requestStatus: 'needsCheck', givesUp: [], invitedAt: '2026-12-05T08:20:00+01:00', ...x });
const req = (status: ParkingRequest['status']): ParkingRequest => ({ id: 'R1', employeeId: 'E-0005', offerId: 'carpool', status, createdAt: '2026-12-05T08:20:00+01:00', declared: {}, proofs: [], inbox: [], history: [], crewId: 'C1' });

describe('carpool invitation card (T3)', () => {
  it('says what stage the partner and the request are at', () => {
    expect(invitationState(inv({}))).toBe('pending');
    expect(invitationState(inv({ status: 'confirmed' }))).toBe('waitingOthers');
    expect(invitationState(inv({ status: 'confirmed', requestStatus: 'granted' }))).toBe('granted');
    expect(invitationState(inv({ status: 'declined', requestStatus: 'refused' }))).toBe('declined');
    expect(invitationState(inv({ status: 'withdrawn', requestStatus: 'cancelled' }))).toBe('withdrawn');
    expect(invitationState(inv({ requestStatus: 'refused' }))).toBe('closed');
    // U3: a second invitee still answers after the first passenger confirmed (request granted).
    expect(invitationState(inv({ requestStatus: 'granted' }))).toBe('pending');
    expect(toAnswer([inv({}), inv({ requestId: 'R2', status: 'confirmed' })]).map((i) => i.requestId)).toEqual(['R1']);
  });
});

describe('carpool crew for the driver (K2)', () => {
  const crew = (states: MyCrew['passengers'][number]['state'][], me: MyCrew['me'] = 'driver'): MyCrew => ({
    crew: { id: 'C1', status: 'forming', seats: 4, permitRequestId: 'R1' },
    me,
    driver: { name: 'Sofia Martins' },
    passengers: states.map((state, i) => ({ displayName: `P${i} X.`, ...(state === 'confirmed' ? { name: `P${i} Xavier` } : {}), state })),
    seatsLeft: 4 - states.length,
  });
  it('lists each passenger’s answer, full name only once both accepted', () => {
    expect(crewRows(crew(['confirmed', 'declined', 'invited']))).toEqual([
      { name: 'P0 Xavier', state: 'confirmed' },
      { name: 'P1 X.', state: 'declined' },
      { name: 'P2 X.', state: 'waiting' },
    ]);
    expect(crewRows(null)).toEqual([]);
  });
  it('lets the driver remind while a passenger has not answered', () => {
    expect(remindState(req('needsCheck'), crew(['invited']))).toEqual({ can: true });
    expect(remindState(req('needsCheck'), crew(['confirmed']))).toEqual({ can: false });
    expect(remindState(req('refused'), crew(['invited']))).toEqual({ can: false });
    expect(remindState(req('needsCheck'), crew(['invited'], 'passenger'))).toEqual({ can: false });
  });
  // Usage sim (run 3, Sofia): Remind said nothing; a second tap within a day was refused with a raw time.
  it('says who a reminder reaches, and from when Remind works again', () => {
    const c = crew(['invited', 'invited']);
    c.passengers[0] = { ...c.passengers[0]!, invitedAt: '2026-12-05T08:20:00+01:00', remindedAt: '2026-12-09T19:45:00+01:00' };
    c.passengers[1] = { ...c.passengers[1]!, invitedAt: '2026-12-05T08:20:00+01:00' };
    expect(crewRows(c)[0]).toMatchObject({ state: 'waiting', invitedAt: '2026-12-05T08:20:00+01:00', remindedAt: '2026-12-09T19:45:00+01:00' });
    // One invitee not reminded yet: Remind works now, and reaches that one only.
    expect(remindAgainAt(c, '2026-12-09T20:00:00+01:00')).toBeNull();
    expect(remindedNow(c, '2026-12-09T20:00:00+01:00')).toEqual(['P1 X.']);
    // Both reminded: Remind waits until a day after the earliest reminder.
    c.passengers[1] = { ...c.passengers[1]!, remindedAt: '2026-12-09T20:00:00+01:00' };
    expect(remindAgainAt(c, '2026-12-09T20:05:00+01:00')).toBe('2026-12-10T19:45:00+01:00');
    expect(remindAgainAt(c, '2026-12-10T19:45:00+01:00')).toBeNull();
    expect(remindAgainAt(crew(['confirmed']), '2026-12-09T20:00:00+01:00')).toBeNull();
  });
});
