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
    const after = await call('/api/me/claims', 'E-0001');
    expect(after.body.toClaim.some((x: any) => x.trip.id === 'BT-01059')).toBe(false);
    expect(after.body.claims[0].claim.id).toBe(sent.body.claim.id);
    // Another ticket for the same trip is possible (10 Dec), but the Paths price is used up: the desk checks it.
    const more = await call('/api/me/claims', 'E-0001', 'POST', { tripId: 'BT-01059', kind: 'ptTicket', claimedChf: 5, receipt: 'F-receipt' });
    expect(more.status).toBe(200);
    expect(more.body.claim.status).toBe('sent');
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
    expect(inbox.body.tripsOutside.filter((t: any) => t.state === 'asksDesk')).toHaveLength(1);
    expect(inbox.body.damage.length).toBeGreaterThanOrEqual(1);
    expect(inbox.body.payrollClosesOn).toBe('2026-12-18');
    // Finance reads, does not decide; HR decides (F10, Q1).
    expect((await call(`/api/travel/claims/${sent.body.claim.id}/decide`, 'desk-finance', 'POST', { action: 'refundReference' })).status).toBe(403);
    expect((await call(`/api/travel/claims/${sent.body.claim.id}/decide`, 'desk-hr', 'POST', { action: 'refuse' })).status).toBe(400);
    const d = await call(`/api/travel/claims/${sent.body.claim.id}/decide`, 'desk-hr', 'POST', { action: 'refundReference' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.approvedChf).toBe(p.referenceChf);
    expect((await call(`/api/travel/claims/${sent.body.claim.id}/decide`, 'desk-hr', 'POST', { action: 'refundClaimed' })).status).toBe(409);
    // Bulk: Léa's at the reference, the other as claimed is skipped once decided.
    const bulk = await call('/api/travel/claims/bulk', 'desk-hr', 'POST', { ids: ['EC-00439', sent.body.claim.id], action: 'refundReference' });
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
    // Dashboard Q3 (Cyprien 10 Dec): HR alone decides; the mobility manager reads.
    expect((await call('/api/travel/trips/BT-01058/decide', 'desk-mobility', 'POST', { action: 'approve' })).status).toBe(403);
    expect((await call('/api/travel/trips/BT-01058/decide', 'desk-hr', 'POST', { action: 'refuse' })).status).toBe(400);
    const r = await call('/api/travel/trips/BT-01058/decide', 'desk-hr', 'POST', { action: 'refuse', note: 'A pool car is free that afternoon' });
    expect(r.status).toBe(200);
    expect(r.body.approval).toBe('refused');
    // The demo has one trip asking the desk (Cyprien 10 Dec: the van example is gone): approve it on a fresh demo.
    const again = make();
    const a = await again('/api/travel/trips/BT-01058/decide', 'desk-hr', 'POST', { action: 'approve' });
    expect(a.body.approval).toBe('approved');
    expect((await again('/api/travel/trips/BT-01058/decide', 'desk-hr', 'POST', { action: 'approve' })).status).toBe(409);
    const notes = (await again('/api/me/notifications', a.body.employeeId)).body;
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

describe.each([
  ['api', real],
  ['mock', mock],
])('Claims feedback 10 Dec (%s)', (_, make) => {
  it('a train ticket is claimed before the trip; a second ticket is checked against what is left', async () => {
    const call = make();
    const mine = (await call('/api/me/claims', 'E-0778')).body;
    const p = mine.toClaim.find((x: any) => x.trip.id === 'BT-00463');
    expect(p.beforeTrip).toBe(true);
    // Not counted on Home as "to claim": the trip is still to come.
    const home = (await call('/api/me/home', 'E-0778')).body;
    expect(home.tripsToClaim ?? 0).toBe(mine.toClaim.filter((x: any) => !x.beforeTrip).length);
    const half = Math.round((p.referenceChf / 2) * 100) / 100;
    const first = await call('/api/me/claims', 'E-0778', 'POST', { tripId: 'BT-00463', kind: 'ptTicket', claimedChf: half, receipt: 'F-a' });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.claim.status).toBe('approved');
    // The prompt stays for the return ticket, with what is left of the Paths price.
    const left = (await call('/api/me/claims', 'E-0778')).body.toClaim.find((x: any) => x.trip.id === 'BT-00463');
    expect(left.referenceChf).toBeCloseTo(p.referenceChf - half, 2);
    // The trip stays planned (it has not happened yet).
    expect((await call('/api/me/trips', 'E-0778')).body.upcoming.some((r: any) => r.trip.id === 'BT-00463')).toBe(true);
    // The return ticket bought separately: a second claim, against the rest of the Paths price.
    const second = await call('/api/me/claims', 'E-0778', 'POST', { tripId: 'BT-00463', kind: 'ptTicket', claimedChf: p.referenceChf - half, receipt: 'F-b' });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.claim.status).toBe('approved');
    // A third ticket is beyond the Paths price: the desk checks it.
    const third = await call('/api/me/claims', 'E-0778', 'POST', { tripId: 'BT-00463', kind: 'ptTicket', claimedChf: 10, receipt: 'F-c' });
    expect(third.body.claim.status).toBe('sent');
    // Used up: no prompt any more.
    expect((await call('/api/me/claims', 'E-0778')).body.toClaim.some((x: any) => x.trip.id === 'BT-00463')).toBe(false);
    // A ticket ahead only for a trip planned by public transport.
    expect((await call('/api/me/claims', 'E-0007', 'POST', { tripId: 'BT-00452', kind: 'ptTicket', claimedChf: 12, receipt: 'F-d' })).status).toBe(409);
    // Parking only once the trip is done.
    expect((await call('/api/me/claims', 'E-0778', 'POST', { tripId: 'BT-00463', kind: 'parking', claimedChf: 5 })).status).toBe(409);
  });

  it('the person answers the desk question in the app; the desk sees the answer', async () => {
    const call = make();
    const p = (await call('/api/me/claims', 'E-0007')).body.toClaim.find((x: any) => x.trip.id === 'BT-01060');
    const sent = await call('/api/me/claims', 'E-0007', 'POST', { tripId: 'BT-01060', kind: 'ptTicket', claimedChf: Math.round(p.referenceChf * 2 * 100) / 100, receipt: 'F-r' });
    const id = sent.body.claim.id;
    expect((await call(`/api/me/claims/${id}/answer`, 'E-0007', 'POST', { text: 'x' })).status).toBe(409);
    await call(`/api/travel/claims/${id}/decide`, 'desk-hr', 'POST', { action: 'ask', note: 'Why 1st class?' });
    const row = (await call('/api/me/claims', 'E-0007')).body.claims.find((r: any) => r.claim.id === id);
    expect(row.line.key).toBe('travel.claims.line.asked');
    expect((await call(`/api/me/claims/${id}/answer`, 'E-0002', 'POST', { text: 'no' })).status).toBe(404);
    const a = await call(`/api/me/claims/${id}/answer`, 'E-0007', 'POST', { text: 'The 2nd class was full.', receipt: 'F-new' });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.line.key).toBe('travel.claims.line.answered');
    expect((await call(`/api/me/claims/${id}/answer`, 'E-0007', 'POST', { text: 'again' })).status).toBe(409);
    const desk = (await call('/api/travel/inbox?month=2026-12')).body.claimsOff.find((r: any) => r.claim.id === id);
    expect(desk.claim.questions.at(-1).answer.text).toBe('The 2nd class was full.');
    // The new receipt stays with the answer; the claim keeps the one it was sent with.
    expect(desk.claim.receipt).toBe('F-r');
    expect(desk.claim.questions.at(-1).answer.receipt).toBe('F-new');
  });
});
