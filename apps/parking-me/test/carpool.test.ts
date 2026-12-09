import { describe, expect, it } from 'vitest';
import type { CarpoolInvitation } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { crewRows, invitationState, remindState, toAnswer } from '../src/lib/carpool.js';

const inv = (x: Partial<CarpoolInvitation>): CarpoolInvitation => ({ requestId: 'R1', from: { employeeId: 'E-0005', name: 'Sofia Martins' }, offer: { id: 'carpool', name: { fr: 'Place covoiturage' } }, status: 'pending', requestStatus: 'needsCheck', givesUp: [], invitedAt: '2026-12-05T08:20:00+01:00', ...x });
const req = (partners: NonNullable<ParkingRequest['carpool']>['partners'], status: ParkingRequest['status'] = 'needsCheck'): ParkingRequest => ({ id: 'R1', employeeId: 'E-0005', offerId: 'carpool', status, createdAt: '2026-12-05T08:20:00+01:00', declared: {}, proofs: [], inbox: [], history: [], carpool: { partners } });

describe('carpool invitation card (T3)', () => {
  it('says what stage the partner and the request are at', () => {
    expect(invitationState(inv({}))).toBe('pending');
    expect(invitationState(inv({ status: 'confirmed' }))).toBe('waitingOthers');
    expect(invitationState(inv({ status: 'confirmed', requestStatus: 'granted' }))).toBe('granted');
    expect(invitationState(inv({ status: 'declined', requestStatus: 'refused' }))).toBe('declined');
    expect(invitationState(inv({ status: 'withdrawn', requestStatus: 'cancelled' }))).toBe('withdrawn');
    expect(invitationState(inv({ requestStatus: 'refused' }))).toBe('closed');
    expect(toAnswer([inv({}), inv({ requestId: 'R2', status: 'confirmed' })]).map((i) => i.requestId)).toEqual(['R1']);
  });
});

describe('carpool crew for the requester (T3)', () => {
  const now = '2026-12-09T15:00:00+01:00';
  it('lists each partner’s answer', () => {
    expect(crewRows(req([{ employeeId: 'A', confirmed: true }, { employeeId: 'B', confirmed: false, declinedAt: now }, { employeeId: 'C', confirmed: false }])).map((r) => r.state)).toEqual(['confirmed', 'declined', 'waiting']);
  });
  it('lets the requester remind once a day while someone has not answered', () => {
    expect(remindState(req([{ employeeId: 'A', confirmed: false }]), now)).toEqual({ can: true });
    const reminded = req([{ employeeId: 'A', confirmed: false, remindedAt: '2026-12-09T10:00:00+01:00' }]);
    expect(remindState(reminded, now)).toEqual({ can: false, nextAt: '2026-12-10T09:00:00.000Z' });
    expect(remindState(reminded, '2026-12-10T10:00:00+01:00')).toEqual({ can: true });
    expect(remindState(req([{ employeeId: 'A', confirmed: true }]), now)).toEqual({ can: false });
    expect(remindState(req([{ employeeId: 'A', confirmed: false }], 'refused'), now)).toEqual({ can: false });
  });
});
