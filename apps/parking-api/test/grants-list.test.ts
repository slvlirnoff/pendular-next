/** Grants list and grant page (Cyprien 10 Dec 2026, G1-G4): API and mock mode answer the same. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type GrantList, type GrantPage } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function api(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, url, user, body) => {
    const res = await m.handle({ method, url, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

for (const [name, open] of [['API', api], ['mock', mock]] as const) {
  describe(`attributions list (${name})`, () => {
    it('lists running attributions by default, counts each state, hides day attributions', async () => {
      const call = await open();
      const res = await call<GrantList>('GET', '/api/grants', DESK);
      expect(res.status).toBe(200);
      const l = res.body;
      expect(l.total).toBeGreaterThan(300);
      expect(l.rows.every((r) => r.state === 'active' || r.state === 'suspended')).toBe(true);
      expect(l.rows.some((r) => r.kind === 'days')).toBe(false);
      expect(l.counts.all).toBe(l.counts.active + l.counts.starting + l.counts.ended);
      const ines = l.rows.find((r) => r.id === 'G-00001')!;
      expect(ines).toMatchObject({ employee: { id: 'E-0001' }, kind: 'permit', carParkId: 'lhq-garage', state: 'active', requestId: 'R-00001' });
      expect(ines.plate).toBeTruthy();
    });

    it('filters by kind, car park, search and state', async () => {
      const call = await open();
      const subs = (await call<GrantList>('GET', '/api/grants?kind=subsidies&limit=2000', DESK)).body;
      expect(subs.rows.length).toBeGreaterThan(0);
      expect(subs.rows.every((r) => r.kind === 'subsidy' || r.kind === 'budget')).toBe(true);
      const renens = (await call<GrantList>('GET', '/api/grants?carParkId=renens-lot&limit=2000', DESK)).body;
      expect(renens.rows.every((r) => r.carParkId === 'renens-lot')).toBe(true);
      const found = (await call<GrantList>('GET', '/api/grants?q=bovet', DESK)).body;
      expect(found.rows.map((r) => r.employee.id)).toContain('E-0001');
      const starting = (await call<GrantList>('GET', '/api/grants?state=starting&limit=2000', DESK)).body;
      expect(starting.rows.every((r) => r.from > '2026-12-09')).toBe(true);
      const days = (await call<GrantList>('GET', '/api/grants?kind=days&state=all', DESK)).body;
      expect(days.total).toBeGreaterThan(0);
      expect(days.rows.every((r) => r.kind === 'days' || r.kind === 'visitor' || r.kind === 'quota')).toBe(true);
    });

    it('an attribution page has its origin, payments and releases', async () => {
      const call = await open();
      const p = (await call<GrantPage>('GET', '/api/grants/G-00001', DESK)).body;
      expect(p).toMatchObject({ state: 'active', grant: { id: 'G-00001' }, request: { id: 'R-00001' }, employee: { id: 'E-0001' } });
      expect(p.payments.length).toBeGreaterThan(0);
      expect(p.payments[0]!.feeChf).toBeGreaterThan(0);
      expect(p.releases.count).toBeGreaterThan(0);
      expect(p.actions).toContain('end');
    });

    it('is for the desk only', async () => {
      const call = await open();
      expect((await call('GET', '/api/grants', 'E-0001')).status).toBe(403);
    });
  });
}
