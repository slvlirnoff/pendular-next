/**
 * 11 Dec (Cyprien): appealing from the employee app. (1) An appeal that says the address on record
 * is wrong answers at once, even when the live geocoder or Paths hangs; (2) an appeal upheld before
 * the round runs puts the request back in that round (not a reserve space), on both APIs.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { AddressChangeRequest, ParkingRequest } from '@pareto/parking/types';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';
import { STATED_WAIT_MS } from '../src/routes/correction.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
/** Ines: a 2027 yearly request waiting for its round (Yearly permits 2027, open). */
const INES = 'E-0001';
const PENDING = 'R-00607';

type Call = <T = any>(method: string, path: string, body?: unknown, as?: string) => Promise<{ status: number; body: T }>;

function realApi(opts: Parameters<typeof createApp>[1] = {}): Call {
  const app = createApp(fx, opts);
  return async (method, path, body, as = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, body, as = DESK) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': as }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

const saved = { ...STATED_WAIT_MS };
afterEach(() => Object.assign(STATED_WAIT_MS, saved));

describe('an appeal with a wrong address does not wait on live services', () => {
  it('saves the appeal and the stated address when the geocoder never answers', async () => {
    Object.assign(STATED_WAIT_MS, { geocode: 50, preview: 50 });
    const never = new Promise<never>(() => {});
    const call = realApi({ geocoder: { geocode: () => never } as never });
    const refused = await call('POST', '/api/desk/decide', { requestIds: [PENDING], decision: 'refuse', reason: 'After your move you live close to the office.' });
    expect(refused.status, JSON.stringify(refused.body)).toBe(200);
    const t0 = Date.now();
    const ap = await call<ParkingRequest>('POST', `/api/me/requests/${PENDING}/appeal`, { text: 'The move was recorded wrong: I still live in Moudon.', address: { address: 'Rue du Temple 4', postcode: '1510', town: 'Moudon' } }, INES);
    expect(ap.status, JSON.stringify(ap.body)).toBe(200);
    expect(Date.now() - t0).toBeLessThan(2000);
    const mine = (await call<AddressChangeRequest[]>('GET', '/api/me/address', undefined, INES)).body;
    expect(mine.find((x) => x.status === 'pending' && x.appealOf === PENDING)).toMatchObject({ kind: 'correction', origin: 'appeal', needsDesk: ['employeeStated'] });
  });
});

describe.each([
  ['parking API', () => realApi()],
  ['fixture API', mockApi],
])('an appeal upheld before the round runs (%s)', (_name, make) => {
  it('puts the request back in its round, with no decision and no attribution', async () => {
    const call = make();
    expect((await call('POST', '/api/desk/decide', { requestIds: [PENDING], decision: 'refuse', reason: 'After your move you live close to the office.' })).status).toBe(200);
    const ap = await call<ParkingRequest>('POST', `/api/me/requests/${PENDING}/appeal`, { text: 'The move was recorded wrong: I still live in Moudon.' }, INES);
    expect(ap.status, JSON.stringify(ap.body)).toBe(200);
    const up = await call('POST', '/api/desk/decide', { requestIds: [PENDING], decision: 'upholdAppeal', reason: 'Address checked: Moudon.' });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.done[0].text.key).toBe('desk.done.upholdAppeal.round');
    const d = (await call('GET', `/api/requests/${PENDING}`)).body;
    expect(d.request).toMatchObject({ status: 'submitted', inbox: [], appeal: { outcome: 'upheld' } });
    expect(d.request.decision).toBeUndefined();
    const grants = (await call<{ requestId: string }[]>('GET', '/api/me/grants', undefined, INES)).body;
    expect(grants.some((g) => g.requestId === PENDING)).toBe(false);
  });
});
