/** 11 Dec: which offers read the commute, and which addresses become desk tasks. */
import { describe, expect, it } from 'vitest';
import { addressChecks, readsCommute, type AddressCheckInput } from '../src/contract/index.js';
import type { Employee, Offer, ParkingRequest, Round } from '../src/types.js';

const offer = (o: Partial<Offer>): Offer => ({ id: 'o', name: { fr: 'Offre', en: 'Offer' }, eligibility: null, process: 'instant', ...o }) as Offer;
const emp = (id: string, quality: Employee['home']['quality'], confirmed?: 'desk' | 'employee'): Employee =>
  ({ id, firstName: id, lastName: 'X', siteId: 's', home: { address: 'Rue 1', postcode: '1000', town: 'Lausanne', location: { lat: 46.5, lon: 6.6 }, quality, ...(confirmed ? { confirmed: { by: confirmed, at: '2026-12-01T00:00:00Z' } } : {}) } }) as Employee;
const req = (id: string, employeeId: string, offerId: string, x: Partial<ParkingRequest> = {}): ParkingRequest => ({ id, employeeId, offerId, status: 'submitted', inbox: [], history: [], proofs: [], declared: {}, ...x }) as ParkingRequest;

describe('readsCommute', () => {
  it('rules or round tiers on a commute field; corporate rules alone do not', () => {
    expect(readsCommute(offer({ eligibility: { all: [{ field: 'walkMin', op: 'gte', value: 20 }] } }))).toBe(true);
    expect(readsCommute(offer({ eligibility: { field: 'department', op: 'eq', value: 'IT' } }))).toBe(false);
    expect(readsCommute(offer({ process: 'tieredRound' }))).toBe(true);
    expect(readsCommute(offer({ process: 'tieredRound' }), { tiers: [{ who: { field: 'grade', op: 'gte', value: 3 }, rankedBy: [{ field: 'requestedAt', dir: 'asc' }] }] as never, waitlistRankedBy: [] })).toBe(false);
    expect(readsCommute(offer({ process: 'tieredRound' }), { tiers: [{ who: { field: 'grade', op: 'gte', value: 3 }, rankedBy: [{ field: 'ptMin', dir: 'desc' }] }] as never, waitlistRankedBy: [] })).toBe(true);
  });
});

describe('addressChecks', () => {
  const yearly = offer({ id: 'y', process: 'tieredRound' });
  const bike = offer({ id: 'b', eligibility: { field: 'department', op: 'eq', value: 'IT' } });
  const round = { id: 'RD', status: 'open', runsAt: '2026-12-16T18:00:00Z', policy: undefined } as unknown as Round;
  const base = (x: Partial<AddressCheckInput>): AddressCheckInput => ({
    employees: [], requests: [], offerOf: (r) => [yearly, bike].find((o) => o.id === r.offerId), rounds: [round], changes: [], asks: [], nameOf: (e) => e.id, deskDue: () => '2026-12-14', ...x,
  });
  it('a doubtful home is a task only when a request reads the commute; dated by the round run', () => {
    const items = addressChecks(base({
      employees: [emp('A', 'locality'), emp('B', 'locality'), emp('C', 'exact'), emp('D', 'locality', 'desk'), emp('E', 'locality', 'employee')],
      requests: [req('r1', 'A', 'y', { roundId: 'RD' }), req('r2', 'B', 'b'), req('r3', 'C', 'y', { roundId: 'RD' }), req('r4', 'D', 'y', { roundId: 'RD' }), req('r5', 'E', 'y', { roundId: 'RD' })],
    }));
    expect(items.map((i) => i.employeeId)).toEqual(['A', 'E']);
    expect(items[0]).toMatchObject({ source: 'record', dueOn: '2026-12-16', waiting: [{ requestId: 'r1', how: 'round' }] });
  });
  it('a statement waiting for the desk is always a task, with its due date', () => {
    const items = addressChecks(base({
      employees: [emp('C', 'exact')],
      changes: [{ id: 'AC-1', employeeId: 'C', createdAt: '2026-12-09T10:00:00Z', current: emp('C', 'exact').home, requested: { address: 'Rue 2', postcode: '1000', town: 'Lausanne', quality: 'failed' }, effectiveOn: '2026-12-09', status: 'pending', kind: 'correction', origin: 'employee', note: 'n' }],
    }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ source: 'employee', dueOn: '2026-12-14', stated: { changeId: 'AC-1', address: 'Rue 2, 1000 Lausanne', note: 'n' } });
  });
});
