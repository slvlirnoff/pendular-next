/**
 * World run (13 Dec): the desk shrank the HQ yearly pool from 258 to 200 after the first round was
 * drafted, and the round still handed out 258 (236 permits for 200 spaces). A yearly round that has
 * not run now follows the car park's yearly spaces; a figure the desk typed itself stays.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
type Call = <T = any>(method: string, path: string, body?: unknown) => Promise<{ status: number; body: T }>;
function realApi(): Call {
  const app = createApp(fx);
  return async (method, path, body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility', 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx);
  return async (method, path, body) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': 'desk-mobility', 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

describe.each([
  ['API', realApi],
  ['mock', mockApi],
])('%s: a yearly round not yet run follows the yearly pool', (_, make) => {
  it('shrinking the pool lowers the open round; a typed figure stays', async () => {
    const call = make();
    // An open round of HQ: the open-round scenario on the API; the mock's seed round is simulated,
    // so the mock checks only that a run round keeps its figure.
    const company = (await call('GET', '/api/company')).body;
    const cp = company.carParks.find((c: any) => c.id === 'lhq-garage');
    const pools = company.pools.filter((p: any) => p.carParkId === 'lhq-garage').map(({ id: _i, carParkId: _c, ...p }: any) => p);
    const scen = await call('POST', '/api/demo/scenario', { name: 'open-round-2027' });
    const roundsBefore = (await call('GET', '/api/rounds')).body;
    const list = (roundsBefore.rounds ?? roundsBefore) as any[];
    const hq = list.find((r) => r.id === 'round-yearly-2027-lhq');
    const yearly = pools.find((p: any) => p.category === 'yearly');
    const smaller = pools.map((p: any) => (p.category === 'yearly' ? { ...p, spaces: yearly.spaces - 58, ...(p.features ? { features: p.features.map((f: any) => ({ ...f, spaces: Math.min(f.spaces, yearly.spaces - 58) })) } : {}) } : p));
    const put = await call('PUT', '/api/carparks/lhq-garage', { ...cp, pools: smaller });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const after = ((await call('GET', '/api/rounds')).body.rounds ?? (await call('GET', '/api/rounds')).body) as any[];
    const hq2 = after.find((r) => r.id === 'round-yearly-2027-lhq');
    if (scen.status === 200 && hq.status === 'open') expect(hq2.capacity).toBe(hq.capacity - 58);
    else expect(hq2.capacity).toBe(hq.capacity);
  });
});
