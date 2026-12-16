import { describe, expect, it } from 'vitest';
import type { CarpoolInvitation, MyCrew, MyRequest } from '@pareto/parking/contract';
import { canonical, sideOf } from '../src/lib/nav.js';
import { rideAsks, requestsWaiting, waitingOf } from '../src/lib/waiting.js';

/** 10 Dec desktop review: the sidebar's items and the one count behind every badge. */
describe('desktop sidebar', () => {
  it('marks the item of each address, old or new', () => {
    expect(sideOf(canonical(['offers']))).toBe('ask');
    expect(sideOf(canonical(['benefits', 'ask', 'yearly-permit']))).toBe('ask');
    expect(sideOf(canonical(['benefits', 'requests', 'R-1']))).toBe('mine');
    expect(sideOf(canonical(['payments']))).toBe('mine');
    expect(sideOf(canonical(['carpool']))).toBe('carpool');
    expect(sideOf(canonical(['commute', 'home']))).toBe('commute');
    expect(sideOf(canonical(['desk']))).toBe('messages');
    expect(sideOf(canonical(['me', 'settings']))).toBeNull();
    expect(sideOf(canonical(['claims']))).toBe('trips');
    expect(sideOf(canonical([]))).toBe('today');
  });
});

describe('what waits on me', () => {
  const req = (id: string, x: Partial<MyRequest>): MyRequest => ({ request: { id } as MyRequest['request'], offer: { id: 'o', name: { en: 'O' } }, nextBest: [], ...x });
  const inv = (status: CarpoolInvitation['status']): CarpoolInvitation => ({ requestId: 'R', from: { employeeId: 'E-1', name: 'Sofia M.' }, offer: { id: 'carpool', name: { en: 'Carpool' } }, status, givesUp: [], invitedAt: '2026-12-10T08:00:00Z' });
  const crew = (states: MyCrew['passengers'][number]['state'][], me: MyCrew['me'] = 'driver'): MyCrew => ({ crew: { id: 'C', status: 'forming', seats: 3, permitRequestId: 'R' }, me, driver: { name: 'Sofia Martins' }, passengers: states.map((state, i) => ({ displayName: `P${i}.`, state })), seatsLeft: 1 });

  it('counts a request once, whether the desk waits on me or wrote', () => {
    expect(requestsWaiting([req('a', { waitingOn: 'employee', unread: 2 }), req('b', { unread: 1 }), req('c', { waitingOn: 'desk' })]).map((r) => r.request.id)).toEqual(['a', 'b']);
  });
  it('counts colleagues asking to ride only for their driver', () => {
    expect(rideAsks(crew(['asked', 'invited', 'asked']))).toHaveLength(2);
    expect(rideAsks(crew(['asked'], 'passenger'))).toHaveLength(0);
  });
  it('adds up each place and hides switched-off modules', () => {
    const x = { invitations: [inv('pending'), inv('confirmed')], crew: crew(['asked']), requests: [req('a', { waitingOn: 'employee' })], toClaim: 2, unreadDesk: 1 };
    expect(waitingOf(x, { carpool: true, travelExpense: true })).toEqual({ carpool: 2, requests: 1, claims: 2, messages: 1 });
    expect(waitingOf(x, { carpool: false, travelExpense: false })).toEqual({ carpool: 0, requests: 1, claims: 0, messages: 1 });
  });
});
