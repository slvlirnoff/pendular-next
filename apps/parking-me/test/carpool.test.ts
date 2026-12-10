import { describe, expect, it } from 'vitest';
import type { CarpoolInvitation, MyCrew } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { crewRows, invitationState, remindState, toAnswer } from '../src/lib/carpool.js';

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
});
