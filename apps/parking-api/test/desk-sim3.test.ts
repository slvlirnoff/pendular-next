/**
 * Pilot run 3 of the usage simulation (Claire Dubois, mobility manager), at the API: an upheld
 * appeal is decided at once; a decision's reason can be corrected (the decision stays); an address
 * ask is due before the round the person's request waits for; a desk correction with a picked pin
 * does not wait on a slow geocoder; an employee's reply moves a request off "waiting on the employee".
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { ParkingRequest } from '@pareto/parking/types';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';
import { STATED_WAIT_MS } from '../src/routes/correction.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const CAMILLE_APPEAL = 'R-01026';
const MARTA = 'R-01027';
const MARTA_ID = 'E-0020';
// Daniel's two over-quota days (R-01146 in sim run 3; looked up, as the number moves with tomorrow's askers).
const DANIEL_DAYS = fx.seed.requests.find((r) => r.employeeId === 'E-0019' && r.dates?.join() === '2026-12-11,2026-12-14')!.id;

type Call = <T = any>(method: string, path: string, body?: unknown, as?: string) => Promise<{ status: number; body: T }>;

async function sim(opts: Parameters<typeof createApp>[1] = {}): Promise<Call> {
  const app = createApp(fx, opts);
  const call: Call = async (method, path, body, as = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
  expect((await call('POST', '/api/demo/scenario', { name: 'open-round-2027' })).status).toBe(200);
  return call;
}

describe('sim run 3: the desk decides and corrects', () => {
  it('upholding Camille’s appeal attributes it at once (the page reloads to Attributed)', async () => {
    const call = await sim();
    const up = await call('POST', '/api/desk/decide', { requestIds: [CAMILLE_APPEAL], decision: 'upholdAppeal', reason: 'Early shift from 1 Nov: no public transport before 06:00.' });
    expect(up.status).toBe(200);
    expect(up.body.rejected).toEqual([]);
    const d = (await call('GET', `/api/requests/${CAMILLE_APPEAL}`)).body;
    expect(d.request.status).toBe('granted');
    expect(d.request.inbox).toEqual([]);
    expect(d.request.decision.outcome).toBe('granted');
  }, 60000);

  it('corrects the wording of a decided reason: decision and days stay, history keeps both', async () => {
    const call = await sim();
    const undecided = await call('PUT', `/api/requests/${DANIEL_DAYS}/decision/reason`, { reason: 'Client visits.' });
    expect(undecided.status).toBe(409);
    await call('POST', '/api/desk/decide', { requestIds: [DANIEL_DAYS], decision: 'allowOverQuota', reason: 'Audit on 11 and 14 Dec.' });
    const before = (await call('GET', `/api/requests/${DANIEL_DAYS}`)).body.request as ParkingRequest;
    expect(before.status).toBe('granted');
    expect((await call('PUT', `/api/requests/${DANIEL_DAYS}/decision/reason`, { reason: '  ' })).status).toBe(400);
    expect((await call('PUT', `/api/requests/${DANIEL_DAYS}/decision/reason`, { reason: 'x' }, 'desk-hr')).status).toBe(403);
    const fixed = await call<ParkingRequest>('PUT', `/api/requests/${DANIEL_DAYS}/decision/reason`, { reason: 'Client visits on 11 and 14 Dec.' });
    expect(fixed.status).toBe(200);
    const after = (await call('GET', `/api/requests/${DANIEL_DAYS}`)).body.request as ParkingRequest;
    expect(after.status).toBe('granted');
    expect(after.decision).toEqual({ ...before.decision, reason: 'Client visits on 11 and 14 Dec.' });
    expect(after.history.at(-1)).toMatchObject({ kind: 'note', by: DESK, say: { key: 'reasonCorrected', params: { was: 'Audit on 11 and 14 Dec.', now: 'Client visits on 11 and 14 Dec.' } } });
    // The audit log keeps the correction.
    const log = await call('GET', '/api/audit?limit=50', undefined, 'desk-audit');
    expect(log.status).toBe(200);
    expect(JSON.stringify(log.body)).toContain('request.reason.correct');
  }, 60000);

  it('the fixture API corrects a reason as the API does', async () => {
    const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
    const r = fx.seed.requests.find((x) => x.decision && x.decision.outcome !== 'needsCheck')!;
    const res = await api.handle({ method: 'PUT', url: `/api/requests/${r.id}/decision/reason`, headers: { 'X-Demo-User': DESK }, body: { reason: 'Corrected wording.' } });
    expect(res.status).toBe(200);
    expect((res.body as ParkingRequest).decision).toMatchObject({ outcome: r.decision!.outcome, reason: 'Corrected wording.' });
  });
});

describe('sim run 3: addresses', () => {
  it('an address ask is due the day before the round the request waits for runs (15 Dec 06:00)', async () => {
    const call = await sim();
    // Held back by her address, the request joins the Lausanne 2027 round once the address is fixed.
    const r = (await call('GET', `/api/requests/${MARTA}`)).body.request as ParkingRequest;
    expect(r).toMatchObject({ offerId: 'yearly-permit-lhq', inbox: ['addressFailed'] });
    const asks = await call('POST', '/api/desk/address-asks', { employeeIds: [MARTA_ID], text: 'Quel numéro ?' });
    expect(asks.body[0].dueOn).toBe('2026-12-14');
    const hr = await call('POST', `/api/desk/people/${MARTA_ID}/address/ask-hr`, { text: 'Which number?' });
    expect(hr.body.dueOn).toBe('2026-12-14');
    // Someone with no request in an open round keeps the five working days.
    const other = await call('POST', '/api/desk/address-asks', { employeeIds: ['E-0408'] });
    expect(other.body[0].dueOn > '2026-12-14').toBe(true);
  }, 60000);

  it('a correction with a picked pin saves when the geocoder never answers', async () => {
    const saved = { ...STATED_WAIT_MS };
    Object.assign(STATED_WAIT_MS, { geocode: 50 });
    try {
      const never = new Promise<never>(() => {});
      const call = await sim({ geocoder: { geocode: () => never } as never });
      const t0 = Date.now();
      const c = await call('POST', `/api/desk/people/${MARTA_ID}/address/correct`, { address: 'Chemin du Blessoney 14', postcode: '1092', town: 'Belmont-sur-Lausanne', location: { lat: 46.5203, lon: 6.6797 } });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      expect(Date.now() - t0).toBeLessThan(5000);
      const d = (await call('GET', `/api/requests/${MARTA}`)).body;
      expect(d.employee.home).toMatchObject({ address: 'Chemin du Blessoney 14', quality: 'exact' });
      expect(d.request.inbox).not.toContain('addressFailed');
    } finally {
      Object.assign(STATED_WAIT_MS, saved);
    }
  }, 60000);

  it('a desk question waits on the employee; her reply hands it back to the desk', async () => {
    const call = await sim();
    await call('POST', `/api/requests/${MARTA}/messages`, { kind: 'clarify', body: 'Quel est votre numéro ?' });
    expect((await call('GET', `/api/requests/${MARTA}`)).body.request.waitingOn).toBe('employee');
    await call('POST', `/api/requests/${MARTA}/messages`, { kind: 'text', body: '14' }, MARTA_ID);
    expect((await call('GET', `/api/requests/${MARTA}`)).body.request.waitingOn).toBe('desk');
    // A plain message expects no answer: nothing waits on her.
    const call2 = await sim();
    await call2('POST', `/api/requests/${MARTA}/messages`, { kind: 'text', body: 'Adresse enregistrée, rien à faire.' });
    expect((await call2('GET', `/api/requests/${MARTA}`)).body.request.waitingOn ?? null).toBe(null);
  }, 60000);
});

describe('sim run 5 (T-007): the desk saves the address a request waited on', () => {
  const body = { address: 'Chemin du Blessoney 3', postcode: '1092', town: 'Belmont-sur-Lausanne', location: { lat: 46.520802, lon: 6.682093 } };
  const check = (d: { request: ParkingRequest }, thread: { messages: { kind: string; answer?: string }[]; waitingOn: string | null }) => {
    expect(d.request.inbox).not.toContain('addressFailed');
    expect(d.request.waitingOn ?? null).toBe(null);
    expect(d.request.history.at(-1)).toMatchObject({ kind: 'note', sentence: { fr: 'Adresse enregistrée : Chemin du Blessoney 3, 1092 Belmont-sur-Lausanne.' } });
    expect(thread.messages.find((m) => m.kind === 'clarify')?.answer).toBe('accepted');
    expect(thread.waitingOn).toBe(null);
  };

  it('answers the desk’s open question on it and says so in the history (API)', async () => {
    const call = await sim();
    await call('POST', `/api/requests/${MARTA}/messages`, { kind: 'clarify', body: 'Quel est votre numéro ?' });
    expect((await call('GET', `/api/requests/${MARTA}`)).body.request.waitingOn).toBe('employee');
    expect((await call('POST', `/api/desk/people/${MARTA_ID}/address/correct`, body)).status).toBe(200);
    check((await call('GET', `/api/requests/${MARTA}`)).body, (await call('GET', `/api/requests/${MARTA}/messages`)).body);
  }, 60000);

  it('the fixture API does the same', async () => {
    const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
    const call = async (method: string, url: string, b?: unknown) => (await api.handle({ method, url, headers: { 'X-Demo-User': DESK }, ...(b !== undefined ? { body: b } : {}) })).body as any;
    await call('POST', '/api/demo/scenario', { name: 'open-round-2027' });
    await call('POST', `/api/requests/${MARTA}/messages`, { kind: 'clarify', body: 'Quel est votre numéro ?' });
    await call('POST', `/api/desk/people/${MARTA_ID}/address/correct`, body);
    check(await call('GET', `/api/requests/${MARTA}`), await call('GET', `/api/requests/${MARTA}/messages`));
  });
});
