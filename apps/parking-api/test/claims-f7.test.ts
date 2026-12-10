/** F7: travel claims priced against Paths, the desk's trips and claims, refunds in payroll; the same in the API and mock mode. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'desk-mobility', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body };
  };
};

describe.each([
  ['api', real],
  ['mock', mock],
])('F7 claims (%s)', (_, make) => {
  it('Ines claims her train at the Paths price: approved on sending, paid with December', async () => {
    const call = make();
    const mine = await call('/api/me/claims', 'E-0001');
    expect(mine.status).toBe(200);
    const p = mine.body.toClaim.find((x: any) => x.trip.id === 'BT-01059');
    expect(p.kind).toBe('ptTicket');
    expect(p.referenceChf).toBeGreaterThan(0);
    expect((await call('/api/me/home', 'E-0001')).body.tripsToClaim).toBeGreaterThanOrEqual(1);
    const sent = await call('/api/me/claims', 'E-0001', 'POST', { tripId: 'BT-01059', kind: 'ptTicket', claimedChf: p.referenceChf, receipt: 'F-receipt' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.claim.status).toBe('approved');
    expect(sent.body.claim.payrollMonth).toBe('2026-12');
    // A fresh id: never one of the demo file's claims.
    expect(fx.fleet!.claims.some((c) => c.id === sent.body.claim.id)).toBe(false);
    expect(sent.body.done.key).toBe('travel.claims.done.approved');
    // Once only.
    expect((await call('/api/me/claims', 'E-0001', 'POST', { tripId: 'BT-01059', kind: 'ptTicket', claimedChf: 5, receipt: 'F-receipt' })).status).toBe(409);
    const after = await call('/api/me/claims', 'E-0001');
    expect(after.body.toClaim.some((x: any) => x.trip.id === 'BT-01059')).toBe(false);
    expect(after.body.claims[0].claim.id).toBe(sent.body.claim.id);
    // Someone else's trip is not theirs to claim.
    expect((await call('/api/me/claims', 'E-0002', 'POST', { tripId: 'BT-01060', kind: 'ptTicket', claimedChf: 10 })).status).toBe(404);
  });

  it('an over-priced ticket waits for the desk, which refunds the reference; payroll carries it', async () => {
    const call = make();
    const p = (await call('/api/me/claims', 'E-0007')).body.toClaim.find((x: any) => x.trip.id === 'BT-01060');
    const sent = await call('/api/me/claims', 'E-0007', 'POST', { tripId: 'BT-01060', kind: 'ptTicket', claimedChf: Math.round(p.referenceChf * 2 * 100) / 100, receipt: 'F-r', receiptClass: '1' });
    expect(sent.body.claim.status).toBe('sent');
    expect(sent.body.claim.stops.length).toBeGreaterThan(0);
    const inbox = await call('/api/travel/inbox?month=2026-12');
    expect(inbox.status).toBe(200);
    const ids = inbox.body.claimsOff.map((r: any) => r.claim.id);
    expect(ids).toEqual(expect.arrayContaining(['EC-00439', 'EC-00440', sent.body.claim.id]));
    const lea = inbox.body.claimsOff.find((r: any) => r.claim.id === 'EC-00439');
    expect(lea.why[0].key).toBe('travel.stop.fullFareNoHalfFare');
    expect(lea.receiptUrl).toBeTruthy();
    expect(inbox.body.tripsOutside.filter((t: any) => t.state === 'asksDesk')).toHaveLength(2);
    expect(inbox.body.damage.length).toBeGreaterThanOrEqual(1);
    expect(inbox.body.payrollClosesOn).toBe('2026-12-18');
    // Finance reads, does not decide; HR decides (F10, Q1).
    expect((await call(`/api/travel/claims/${sent.body.claim.id}/decide`, 'desk-finance', 'POST', { action: 'refundReference' })).status).toBe(403);
    expect((await call(`/api/travel/claims/${sent.body.claim.id}/decide`, 'desk-mobility', 'POST', { action: 'refuse' })).status).toBe(400);
    const d = await call(`/api/travel/claims/${sent.body.claim.id}/decide`, 'desk-hr', 'POST', { action: 'refundReference' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.approvedChf).toBe(p.referenceChf);
    expect((await call(`/api/travel/claims/${sent.body.claim.id}/decide`, 'desk-mobility', 'POST', { action: 'refundClaimed' })).status).toBe(409);
    // Bulk: Léa's at the reference, the other as claimed is skipped once decided.
    const bulk = await call('/api/travel/claims/bulk', 'desk-mobility', 'POST', { ids: ['EC-00439', sent.body.claim.id], action: 'refundReference' });
    expect(bulk.body.decided.map((c: any) => c.id)).toEqual(['EC-00439']);
    expect(bulk.body.skipped).toEqual([{ id: sent.body.claim.id, why: 'notWaiting' }]);
    // Nina is told, and the refund is on December's payroll statement.
    const news = (await call('/api/me/notifications', 'E-0007')).body;
    expect(JSON.stringify(news)).toContain('Travel claim approved');
    // F10 / V4: the salary month in words, and why less than claimed was refunded.
    expect(JSON.stringify(news)).toContain('paid with the December 2026 salary');
    expect(JSON.stringify(news)).toContain('The refund follows the Paths price for this trip');
    const list = await call('/api/travel/claims?employeeId=E-0007&month=2026-12');
    expect(list.body.claims.some((c: any) => c.id === sent.body.claim.id && c.status === 'approved')).toBe(true);
    const pay = await call('/api/payroll/2026-12', 'desk-hr');
    expect(pay.status).toBe(200);
    expect(pay.body.changes.some((c: any) => c.kind === 'travelRefund')).toBe(false);
  });

  it('a parking cost can be linked to a done trip: it takes the trip day and cost centre (F10 / V6)', async () => {
    const call = make();
    const sent = await call('/api/me/claims', 'E-0001', 'POST', { tripId: 'BT-01059', kind: 'parking', claimedChf: 12, receipt: 'F-receipt' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.claim.tripId).toBe('BT-01059');
    expect(sent.body.claim.date).toBe(fx.fleet!.trips.find((t) => t.id === 'BT-01059')!.date);
    expect(sent.body.claim.description).toMatch(/^Parking, /);
    // The train ticket of the same trip can still be claimed.
    expect((await call('/api/me/claims', 'E-0001')).body.toClaim.some((x: any) => x.trip.id === 'BT-01059')).toBe(true);
  });

  it('a trip outside the policy is approved or refused with a reason; the person is told', async () => {
    const call = make();
    expect((await call('/api/travel/trips/BT-01058/decide', 'desk-mobility', 'POST', { action: 'refuse' })).status).toBe(400);
    const r = await call('/api/travel/trips/BT-01058/decide', 'desk-mobility', 'POST', { action: 'refuse', note: 'A pool car is free that afternoon' });
    expect(r.status).toBe(200);
    expect(r.body.approval).toBe('refused');
    const a = await call('/api/travel/trips/BT-01057/decide', 'desk-mobility', 'POST', { action: 'approve' });
    expect(a.body.approval).toBe('approved');
    expect((await call('/api/travel/trips/BT-01057/decide', 'desk-mobility', 'POST', { action: 'approve' })).status).toBe(409);
    const notes = (await call('/api/me/notifications', a.body.employeeId)).body;
    expect(JSON.stringify(notes)).toContain('Trip approved');
  });

  it('declares a pass; a pass covering the trip records CHF 0', async () => {
    const call = make();
    expect((await call('/api/me/pt-pass', 'E-0007', 'PUT', { kind: 'zones', halfFare: true })).status).toBe(400);
    const ga = await call('/api/me/pt-pass', 'E-0007', 'PUT', { kind: 'GA', halfFare: false, gaClass: '2' });
    expect(ga.body).toMatchObject({ kind: 'GA', source: 'declared' });
    expect((await call('/api/me/claims', 'E-0007')).body.pass.kind).toBe('GA');
    const c = await call('/api/me/claims', 'E-0007', 'POST', { tripId: 'BT-01060', kind: 'ptTicket', coveredByPass: true, claimedChf: 0 });
    expect(c.body.claim).toMatchObject({ status: 'approved', approvedChf: 0, coveredByPass: true });
  });
});

describe('F7 sample receipt (api)', () => {
  it('the desk opens a seeded receipt as a PDF; another employee does not', async () => {
    const app = createApp(fx);
    const ok = await app.request('/api/files/sample-receipt-EC-00439', { headers: { 'X-Demo-User': 'desk-mobility' } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('pdf');
    const no = await app.request('/api/files/sample-receipt-EC-00439', { headers: { 'X-Demo-User': 'E-0001' } });
    expect(no.status).toBe(404);
  });
});
