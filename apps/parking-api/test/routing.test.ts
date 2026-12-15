/**
 * R2: requests land where the offer says, the same on the parking API and the fixture API
 * (`?mock=1`): a bike invoice goes to the desk before the grant, a PT subsidy is granted at once,
 * a withdrawal ends the grant on the day decided, never the day before.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type DecideResult, type RequestDetail } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Grant, ParkingRequest } from '@pareto/parking/types';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const LEO = 'E-0006';
const TODAY = '2026-12-09';

type Call = <T = any>(method: string, path: string, body?: unknown, user?: string) => Promise<{ status: number; body: T }>;

function realApi(): Call {
  const app = createApp(fx);
  return async (method, path, body, user = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx);
  return async (method, path, body, user = DESK) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

const decide = (call: Call, body: unknown) => call<DecideResult>('POST', '/api/desk/decide', body).then((r) => r.body);
const invoice = { kind: 'bikeInvoice', fileName: 'facture_velo_2026.pdf', amountChf: 1290, documentDate: '2026-11-30', item: 'bike' };

describe.each([
  ['parking API', realApi],
  ['fixture API (mock mode)', mockApi],
])('routing on the %s', (_name, make) => {
  it('a bike invoice goes to the desk before the attribution; the attribution runs 3 years from the decision day (Cyprien 13 Dec)', async () => {
    const call = make();
    const r = await call<ParkingRequest>('POST', '/api/me/requests', { offerId: 'bike-subsidy', proofs: [invoice] }, LEO);
    expect(r.status).toBeLessThan(300);
    expect(r.body).toMatchObject({ status: 'needsCheck', inbox: ['proofToCheck'], period: { from: TODAY, to: '2029-12-08' } });
    expect(r.body.dueOn).toBe('2026-12-16');
    const d = await decide(call, { requestIds: [r.body.id], decision: 'proofValid' });
    expect(d).toMatchObject({ rejected: [] });
    expect(d.updated[0]).toMatchObject({ status: 'granted', inbox: [], period: { from: TODAY, to: '2029-12-08' } });
  });

  it('a PT subsidy with its receipt is attributed at once (spot-checked later)', async () => {
    const call = make();
    const r = await call<ParkingRequest>('POST', '/api/me/requests', { offerId: 'pt-subsidy', period: { from: '2027-01-01', to: '2027-12-31' }, acknowledgedGivesUp: true, proofs: [{ kind: 'ptReceipt', fileName: 'abo.pdf' }] }, 'E-0002');
    expect(r.status).toBeLessThan(300);
    expect(r.body.status).toBe('granted');
    expect(r.body.inbox).not.toContain('proofToCheck');
  });

  it('withdrawing an attributed subsidy ends it today, with "Withdrawn on" (A9-04)', async () => {
    const call = make();
    const r = await call<ParkingRequest>('POST', '/api/me/requests', { offerId: 'bike-subsidy', proofs: [{ ...invoice, documentDate: TODAY }] }, LEO);
    await call('POST', '/api/desk/decide', { requestIds: [r.body.id], decision: 'proofValid' });
    const d = await decide(call, { requestIds: [r.body.id], decision: 'refuse', reason: 'invoice for a scooter' });
    expect(d.updated[0]!.decision).toMatchObject({ reason: 'invoice for a scooter', sentence: { en: `Withdrawn on ${TODAY}.` } });
    const grants = (await call<Grant[]>('GET', '/api/me/grants', undefined, LEO)).body.filter((g) => g.requestId === r.body.id);
    for (const g of grants) expect(g.endedOn! >= g.from).toBe(true);
  });
});

describe('routing on the parking API only', () => {
  it('the attribution pays the invoice up to the item cap (bike CHF 300)', async () => {
    const call = realApi();
    const r = await call<ParkingRequest>('POST', '/api/me/requests', { offerId: 'bike-subsidy', proofs: [invoice] }, LEO);
    await call('POST', '/api/desk/decide', { requestIds: [r.body.id], decision: 'proofValid' });
    const g = (await call<Grant[]>('GET', '/api/me/grants', undefined, LEO)).body.find((x) => x.requestId === r.body.id)!;
    expect(g).toMatchObject({ subsidyChf: 300, from: TODAY, to: '2029-12-08' });
  });

  it('a pin inside the exclusion zone refuses the space with the rule (fixAddress re-runs eligibility)', async () => {
    const call = realApi();
    const id = fx.seed.requests.find((r) => r.inbox.includes('addressFailed'))!.id;
    const d = await decide(call, { requestIds: [id], decision: 'fixAddress', location: { lat: 46.5212, lon: 6.6203 } });
    expect(d).toMatchObject({ rejected: [] });
    expect(d.done?.[0]?.text.key).toBe('desk.done.fixAddress.refused');
    const r = (await call<RequestDetail>('GET', `/api/requests/${id}`)).body.request;
    expect(r.status).toBe('refused');
    expect(r.decision?.sentence.en).toMatch(/13 min on foot/);
  });
});
