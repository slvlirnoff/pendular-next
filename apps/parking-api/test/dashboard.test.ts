/**
 * Dashboard (A1, Cyprien 10 Dec): the site strip (one line per site, the same in mock mode), the
 * staff list's contact details for the call and e-mail links, and the fleet manager role.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<{ status: number; body: any }>;

const real: Call = (() => {
  const app = createApp(fx);
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
})();
const mock: Call = (() => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const r = await api.handle({ method, url: path, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
    return { status: r.status, body: r.body };
  };
})();

describe('dashboard site strip', () => {
  it('has one line per site, and the mock agrees with the API', async () => {
    const a = (await real('/api/desk/inbox')).body.sites;
    const m = (await mock('/api/desk/inbox')).body.sites;
    expect(a.map((s: { siteId: string }) => s.siteId)).toEqual(fx.company.sites.map((s) => s.id));
    expect(a.length).toBeGreaterThanOrEqual(2);
    for (const s of a) {
      expect(s.occupancy.capacity).toBeGreaterThan(0);
      expect(s.gateCarParkId).toBeTruthy();
    }
    // Every site has its own yearly round (PR 92), and both answers name the same rounds.
    expect(a.every((s: { yearly: unknown }) => s.yearly)).toBe(true);
    expect(m.map((s: { yearly: { roundId: string } | null }) => s.yearly?.roundId)).toEqual(a.map((s: { yearly: { roundId: string } | null }) => s.yearly?.roundId));
    expect(m.map((s: { occupancy: unknown }) => s.occupancy)).toEqual(a.map((s: { occupancy: unknown }) => s.occupancy));
    // Request counts too: neither side counts cancelled or expired requests.
    expect(m.map((s: { yearly: unknown; daily: unknown }) => [s.yearly, s.daily])).toEqual(a.map((s: { yearly: unknown; daily: unknown }) => [s.yearly, s.daily]));
  });
  it('keeps to the desk user’s sites, and to ?siteId', async () => {
    const one = fx.company.sites[1]!.id;
    expect((await real(`/api/desk/inbox?siteId=${one}`)).body.sites.map((s: { siteId: string }) => s.siteId)).toEqual([one]);
    expect((await mock(`/api/desk/inbox?siteId=${one}`)).body.sites.map((s: { siteId: string }) => s.siteId)).toEqual([one]);
  });
});

describe('contact details for the call and e-mail links', () => {
  for (const [name, call] of [['api', real], ['mock', mock]] as const)
    it(`the staff list carries e-mail and phones (${name})`, async () => {
      const rows = (await call('/api/employees?pageSize=500')).body.rows as { id: string; contact?: { email?: string; internalPhone?: string; mobilePhone?: string } }[];
      const ines = rows.find((r) => r.id === 'E-0001')!;
      expect(ines.contact?.email).toMatch(/@demo-sa\.ch$/);
      expect(ines.contact?.internalPhone).toBe('4412');
      expect(ines.contact?.mobilePhone).toMatch(/^079 555 \d\d \d\d$/);
      const withMobile = rows.filter((r) => r.contact?.mobilePhone).length / rows.length;
      expect(withMobile).toBeGreaterThan(0.3);
      expect(withMobile).toBeLessThan(0.7);
    });
});

describe('fleet manager and claims (Dashboard Q3, Q4)', () => {
  for (const [name, call] of [['api', real], ['mock', mock]] as const)
    it(`the fleet manager reads the fleet and trips, not requests; the mobility manager no longer decides claims (${name})`, async () => {
      expect((await call('/api/fleet/calendar', 'desk-fleet')).status).toBe(200);
      expect((await call('/api/travel/inbox', 'desk-fleet')).status).toBe(200);
      expect((await call('/api/desk/inbox', 'desk-fleet')).status).toBe(403);
      expect((await call('/api/rounds', 'desk-fleet')).status).toBe(403);
      expect((await call('/api/travel/trips/BT-01058/decide', 'desk-fleet', 'POST', { action: 'approve' })).status).toBe(403);
      expect((await call('/api/travel/trips/BT-01058/decide', 'desk-mobility', 'POST', { action: 'approve' })).status).toBe(403);
      expect((await call('/api/travel/trips/BT-01058/decide', 'desk-hr', 'POST', { action: 'approve' })).status).toBe(200);
    });
});
