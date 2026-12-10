/**
 * T8: an employee asks for a new address, the desk approves or refuses it. Approving saves the new
 * home, computes the commute again, forgets saved trips, and sends to the desk (inbox reason
 * addressChange) the open and granted requests whose rules no longer pass: a notice, never an
 * instant withdrawal. Same answers from the parking API and the fixture API (mock mode).
 */
import { describe, expect, it } from 'vitest';
import { awaitingMove, checkAddressBody, createFixtureApi, dueMoves, recheckAfterMove, type EmployeeDetail, type Inbox, type RequestDetail } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { companyConfigOf } from '@pareto/parking';
import type { AddressChangeRequest } from '@pareto/parking/types';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const INES = 'E-0001';
const LEA = 'E-0002';

type Call = <T = any>(method: string, path: string, body?: unknown, as?: string) => Promise<{ status: number; body: T }>;

function realApi(): Call {
  const app = createApp(fx);
  return async (method, path, body, as = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, body, as = DESK) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': as, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

/** The desk approves Ines's move, then the demo clock reaches her move date (Mon 14 Dec). */
async function approveAndMove(call: Call): Promise<void> {
  expect((await call('POST', '/api/desk/address-changes/AC-0001/decide', { approve: true })).status).toBe(200);
  expect((await call('POST', '/api/demo/clock', { now: '2026-12-14T07:30:00+01:00' })).status).toBe(200);
}

const inesPermit = seedFileOf(fx).requests.find((r) => r.employeeId === INES && r.status === 'granted' && r.offerId === 'yearly-permit-lhq')!;

describe.each([
  ['parking API', realApi],
  ['fixture API (mock mode)', mockApi],
])('address changes on the %s', (_name, make) => {
  it('the seeded change of Ines waits for the desk, with what it may change', async () => {
    const call = make();
    const mine = (await call<AddressChangeRequest[]>('GET', '/api/me/address', undefined, INES)).body;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: 'AC-0001', status: 'pending', requested: { town: 'Lausanne' }, effectiveOn: '2026-12-14' });
    const desk = (await call<AddressChangeRequest[]>('GET', '/api/desk/address-changes?status=pending')).body;
    // B8 (AG7): Valérie's pin correction waits too (a correction, not a move).
    expect(desk.map((a) => a.id)).toEqual(['AC-0001', 'AC-B8-PIN']);
    expect(desk[0]!.affects!.grantIds.length).toBeGreaterThan(0);
    // Only the desk decides; an employee cannot.
    expect((await call('POST', '/api/desk/address-changes/AC-0001/decide', { approve: true }, INES)).status).toBe(403);
  });

  it('a refusal needs a reason; once decided it cannot be decided again', async () => {
    const call = make();
    expect((await call('POST', '/api/desk/address-changes/AC-0001/decide', { approve: false })).status).toBe(400);
    const r = await call<AddressChangeRequest>('POST', '/api/desk/address-changes/AC-0001/decide', { approve: false, reason: 'Please send the new lease first' });
    expect(r.body).toMatchObject({ status: 'refused', reason: 'Please send the new lease first', decidedBy: DESK });
    expect((await call('POST', '/api/desk/address-changes/AC-0001/decide', { approve: true })).status).toBe(409);
    // Nothing moved.
    const e = (await call<EmployeeDetail>('GET', `/api/employees/${INES}`)).body;
    expect(e.employee.home.town).not.toBe('Lausanne');
  });

  it('approving waits for the move date (Mon 14 Dec); nothing moves before it', async () => {
    const call = make();
    const a = (await call<AddressChangeRequest>('POST', '/api/desk/address-changes/AC-0001/decide', { approve: true })).body;
    expect(a).toMatchObject({ status: 'approved', effectiveOn: '2026-12-14', approvedHome: { town: 'Lausanne' } });
    expect(a.appliedOn).toBeUndefined();
    const d = (await call<RequestDetail>('GET', `/api/requests/${inesPermit.id}`)).body;
    expect(d.employee.home.town).not.toBe('Lausanne');
    expect(d.request.inbox).not.toContain('addressChange');
    // A day before: still not moved.
    await call('POST', '/api/demo/clock', { now: '2026-12-11T09:00:00+01:00' });
    expect((await call<EmployeeDetail>('GET', `/api/employees/${INES}`)).body.employee.home.town).not.toBe('Lausanne');
  });

  it('on the move date Ines moves next to the HQ: her permit goes to the desk with a note, it is not withdrawn', async () => {
    const call = make();
    await approveAndMove(call);
    const a = (await call<AddressChangeRequest[]>('GET', '/api/me/address', undefined, INES)).body[0]!;
    expect(a).toMatchObject({ status: 'approved', appliedOn: '2026-12-14' });
    expect(a.approvedHome).toBeUndefined();
    expect(a.affects!.requestIds).toContain(inesPermit.id);
    const d = (await call<RequestDetail>('GET', `/api/requests/${inesPermit.id}`)).body;
    expect(d.employee.home).toMatchObject({ address: 'Rue de Bourg 27', postcode: '1003', town: 'Lausanne' });
    expect(d.request.status).toBe('granted');
    expect(d.request.inbox).toContain('addressChange');
    expect(d.task?.expectedActions).toEqual(['keepAfterMove', 'refuse']);
    expect(d.request.history.at(-1)).toMatchObject({ kind: 'note' });
    expect(d.request.history.at(-1)!.sentence!.en).toMatch(/new address was approved/);
    expect(d.holdings.some((g) => g.requestId === inesPermit.id && !g.endedOn)).toBe(true);
    const inbox = (await call<Inbox>('GET', '/api/desk/inbox')).body;
    const row = inbox.items.find((i) => i.requestId === inesPermit.id)!;
    expect(row.reasons).toContain('addressChange');
    expect(row.groups).toContain('address');
    // The desk keeps it: out of the inbox, still granted.
    const kept = (await call('POST', '/api/desk/decide', { requestIds: [inesPermit.id], decision: 'keepAfterMove' })).body;
    expect(kept.rejected).toEqual([]);
    const after = (await call<RequestDetail>('GET', `/api/requests/${inesPermit.id}`)).body;
    expect(after.request).toMatchObject({ status: 'granted', inbox: [] });
  });

  it('a newer approval cancels a move still waiting; the clock then applies only the newer one', async () => {
    const call = make();
    expect((await call('POST', '/api/desk/address-changes/AC-0001/decide', { approve: true })).status).toBe(200);
    const next = (await call<AddressChangeRequest>('POST', '/api/me/address', { address: 'Avenue de la Gare 10', postcode: '1003', town: 'Lausanne', effectiveOn: '2026-12-21' }, INES)).body;
    expect((await call('POST', `/api/desk/address-changes/${next.id}/decide`, { approve: true, location: { lat: 46.51668, lon: 6.62995 } })).status).toBe(200);
    const mine = (await call<AddressChangeRequest[]>('GET', '/api/me/address', undefined, INES)).body;
    expect(mine.find((a) => a.id === 'AC-0001')!.status).toBe('cancelled');
    await call('POST', '/api/demo/clock', { now: '2026-12-14T07:30:00+01:00' });
    expect((await call<EmployeeDetail>('GET', `/api/employees/${INES}`)).body.employee.home.address).not.toBe('Rue de Bourg 27');
    await call('POST', '/api/demo/clock', { now: '2026-12-21T07:30:00+01:00' });
    expect((await call<EmployeeDetail>('GET', `/api/employees/${INES}`)).body.employee.home.address).toBe('Avenue de la Gare 10');
  });

  it('refusing the permit after the move withdraws it from today', async () => {
    const call = make();
    await approveAndMove(call);
    expect((await call('POST', '/api/desk/decide', { requestIds: [inesPermit.id], decision: 'refuse' })).body.rejected).toHaveLength(1);
    const r = (await call('POST', '/api/desk/decide', { requestIds: [inesPermit.id], decision: 'refuse', reason: 'You now live 400 m from the office' })).body;
    expect(r.rejected).toEqual([]);
    const d = (await call<RequestDetail>('GET', `/api/requests/${inesPermit.id}`)).body;
    expect(d.request.status).toBe('refused');
    expect(d.request.decision!.sentence.en).toMatch(/withdrawn/i);
  });

  it('Léa asks for a new address; a second ask replaces the first; the desk places the pin and approves', async () => {
    const call = make();
    expect((await call('POST', '/api/me/address', { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges' }, LEA)).status).toBe(400);
    const first = (await call<AddressChangeRequest>('POST', '/api/me/address', { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', effectiveOn: '2027-01-01' }, LEA)).body;
    expect(first.status).toBe('pending');
    const second = (await call<AddressChangeRequest>('POST', '/api/me/address', { address: 'Avenue de la Gare 10', postcode: '1003', town: 'Lausanne', effectiveOn: '2026-12-09' }, LEA)).body;
    const mine = (await call<AddressChangeRequest[]>('GET', '/api/me/address', undefined, LEA)).body;
    expect(mine.find((a) => a.id === first.id)!.status).toBe('cancelled');
    expect(mine.find((a) => a.id === second.id)!.status).toBe('pending');
    const pin = { lat: 46.51668, lon: 6.62995 };
    const a = (await call<AddressChangeRequest>('POST', `/api/desk/address-changes/${second.id}/decide`, { approve: true, location: pin })).body;
    expect(a).toMatchObject({ status: 'approved', fixedLocation: pin });
    const e = (await call<EmployeeDetail>('GET', `/api/employees/${LEA}`)).body;
    expect(e.employee.home).toMatchObject({ address: 'Avenue de la Gare 10', town: 'Lausanne', location: pin, quality: 'exact' });
    expect(e.addressChanges?.map((x) => x.id)).toContain(second.id);
  });

  it('moving a pin on A6 keeps the address picked in the search (B6-03)', async () => {
    const call = make();
    const d = (await call<EmployeeDetail>('PUT', `/api/employees/${LEA}/location`, { location: { lat: 46.52038, lon: 6.63472 }, address: { address: 'Rue de Bourg 27', postcode: '1003', town: 'Lausanne' } })).body;
    expect(d.employee.home).toMatchObject({ address: 'Rue de Bourg 27', postcode: '1003', town: 'Lausanne', quality: 'exact', geocoder: 'desk' });
  });
});

describe('address changes on the parking API only', () => {
  const inRound = async (call: Call) => {
    const res = (await call<any>('POST', '/api/rounds/round-yearly-2027-lhq/simulate', {})).body;
    return [...res.round.result.tiers.flatMap((t: any) => t.placements), ...res.round.result.waitlist].some((p: any) => p.employeeId === INES);
  };
  it('a round reads people at the home they will have on its first day (Cyprien, 10 Dec)', async () => {
    const call = realApi();
    expect(await inRound(call)).toBe(true);
    // Moving next to the HQ on Mon 14 Dec: the 2027 round (from 1 Jan) already reads the new home, before the move applies.
    const a = (await call<AddressChangeRequest>('POST', '/api/desk/address-changes/AC-0001/decide', { approve: true })).body;
    expect(a.appliedOn).toBeUndefined();
    expect(a.approvedCommute?.homeKm).toBeLessThan(1);
    expect(await inRound(call)).toBe(false);
  });
  it('publishing refuses with the reason read at the new home', async () => {
    const call = realApi();
    const placed = (res: any) => [...res.round.result.tiers.flatMap((t: any) => t.placements), ...res.round.result.waitlist] as any[];
    const id = placed((await call<any>('POST', '/api/rounds/round-yearly-2027-lhq/simulate', {})).body).find((p) => p.employeeId === INES).requestId;
    await call('POST', '/api/desk/address-changes/AC-0001/decide', { approve: true });
    const sim = (await call<any>('POST', '/api/rounds/round-yearly-2027-lhq/simulate', {})).body;
    expect((await call('POST', '/api/rounds/round-yearly-2027-lhq/publish', { simulationId: sim.round.result.simulationId, confirmOpenItems: true })).status).toBe(200);
    const r = (await call<RequestDetail>('GET', `/api/requests/${id}`)).body.request;
    expect(r.status).toBe('refused');
    expect(r.decision?.sentence?.en).toMatch(/^Refused: /);
  });

  it('a move dated after the round\'s first day does not count in it', async () => {
    const call = realApi();
    const a = (await call<AddressChangeRequest>('POST', `/api/desk/people/${INES}/address`, { address: 'Rue de Bourg 27', postcode: '1003', town: 'Lausanne', effectiveOn: '2027-01-05', location: { lat: 46.52038, lon: 6.63472 } })).body;
    expect(a).toMatchObject({ status: 'approved', effectiveOn: '2027-01-05' });
    expect(await inRound(call)).toBe(true);
  });

  it('approving computes the commute again from the new home and forgets saved trips', async () => {
    const call = realApi();
    const before = (await call<EmployeeDetail>('GET', `/api/employees/${INES}`)).body.commutes[0]!;
    await approveAndMove(call);
    const after = (await call<EmployeeDetail>('GET', `/api/employees/${INES}`)).body.commutes[0]!;
    expect(after.homeKm).toBeLessThan(1);
    expect(after.homeKm).not.toBe(before.homeKm);
  });
});

describe('address change helpers', () => {
  it('a change approved before 10 Dec (home already moved, no appliedOn) is not moved again by the clock', () => {
    const legacy = { status: 'approved', effectiveOn: '2026-11-01' } as AddressChangeRequest;
    expect(awaitingMove(legacy)).toBe(false);
    expect(dueMoves([legacy], '2026-12-14')).toEqual([]);
  });

  it('checks the body', () => {
    expect(checkAddressBody({ address: 'Rue 1', postcode: '1003', town: 'Lausanne', effectiveOn: '2027-01-01' }, '2026-12-09')).toBeNull();
    expect(checkAddressBody({ address: '', postcode: '1003', town: 'Lausanne', effectiveOn: '2027-01-01' }, '2026-12-09')).toMatch(/required/);
    expect(checkAddressBody({ address: 'Rue 1', postcode: '10', town: 'Lausanne', effectiveOn: '2027-01-01' }, '2026-12-09')).toMatch(/postcode/);
    expect(checkAddressBody({ address: 'Rue 1', postcode: '1003', town: 'Lausanne', effectiveOn: '2029-01-01' }, '2026-12-09')).toMatch(/within a year/);
  });
  it('does not flag a request whose rules still pass, nor one already waiting on its address', () => {
    const e = fx.employees.employees.find((x) => x.id === INES)!;
    const commute = fx.commutes.records.find((r) => r.employeeId === INES)!;
    const out = recheckAfterMove({ employee: e, commute, requests: [inesPermit, { ...inesPermit, id: 'X', inbox: ['addressFailed'] }], grants: [], offers: fx.company.offers, now: '2026-12-09T10:00:00+01:00', by: DESK, config: companyConfigOf(fx.company.company) });
    expect(out).toEqual([]);
  });
  it('flags nothing when the commute from the new home could not be computed', () => {
    const e = fx.employees.employees.find((x) => x.id === INES)!;
    const near = { ...e, home: { ...e.home, location: { lat: 46.52038, lon: 6.63472 } } };
    const out = recheckAfterMove({ employee: near, commute: null, requests: [inesPermit], grants: [], offers: fx.company.offers, now: '2026-12-09T10:00:00+01:00', by: DESK, config: companyConfigOf(fx.company.company) });
    expect(out).toEqual([]);
  });
});
