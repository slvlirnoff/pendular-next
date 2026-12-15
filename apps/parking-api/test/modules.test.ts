/** Company modules (fleet, travel expense, carpool): off refuses their writes and hides their data, the same in the API and mock mode. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { companyConfigProblems, defaultConfig, modulesOf } from '@pareto/parking';
import { moduleRefusal } from '@pareto/parking/contract';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'E-0001', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'E-0001', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, body });
    return { status: r.status, body: r.body };
  };
};

const yverdon = { to: { placeId: 'PL-yverdon-atelier-nord' }, date: '2026-12-17', arriveBy: '10:00', returnAt: '15:30' };

describe('modules in the configuration', () => {
  it('absent means on; only known keys with true or false', () => {
    expect(modulesOf(undefined)).toEqual({ parking: true, fleet: true, travelExpense: true, carpool: true, survey: true, operations: true });
    expect(modulesOf({ modules: { carpool: false } })).toEqual({ parking: true, fleet: true, travelExpense: true, carpool: false, survey: true, operations: true });
    const base = defaultConfig();
    expect(companyConfigProblems({ ...base, modules: { fleet: false } })).toEqual([]);
    expect(companyConfigProblems({ ...base, modules: { parking: false } })).toEqual([]);
    expect(companyConfigProblems({ ...base, modules: { benefits: false } as never }).join()).toMatch(/modules/);
    expect(companyConfigProblems({ ...base, modules: { fleet: 'no' } as never }).join()).toMatch(/modules/);
  });

  it('refuses the routes of a module that is off, and the carpool space request', () => {
    const on = modulesOf(undefined);
    const off = { parking: true, fleet: false, travelExpense: false, carpool: false, survey: true, operations: true };
    const type = (id: string) => (id === 'carpool' ? ('carpool' as const) : ('yearlyPermit' as const));
    expect(moduleRefusal('POST /api/me/claims', {}, on, type)).toBeNull();
    expect(moduleRefusal('POST /api/me/claims', {}, off, type)?.code).toBe('moduleOff');
    expect(moduleRefusal('POST /api/me/requests', { offerId: 'carpool' }, off, type)?.status).toBe(409);
    expect(moduleRefusal('POST /api/me/requests', { offerId: 'yearly' }, off, type)).toBeNull();
    expect(moduleRefusal('GET /api/me/claims', {}, off, type)).toBeNull();
    // 14 Dec: a travel-only company (parking off): no request, booking or round; carpool goes with it.
    const travelOnly = modulesOf({ modules: { parking: false, fleet: false } });
    expect(travelOnly).toEqual({ parking: false, fleet: false, travelExpense: true, carpool: false, survey: true, operations: true });
    for (const k of ['POST /api/me/requests', 'POST /api/me/bookings', 'POST /api/rounds', 'POST /api/offers'] as const) expect(moduleRefusal(k, { offerId: 'yearly' }, travelOnly, type)?.message, k).toMatch(/parking/);
    expect(moduleRefusal('POST /api/me/requests/:id/cancel', {}, travelOnly, type)).toBeNull();
    expect(moduleRefusal('POST /api/me/claims', {}, travelOnly, type)).toBeNull();
  });
});

describe.each([
  ['api', real],
  ['mock', mock],
])('modules off (%s)', (_, make) => {
  it('travel expense off: nothing to claim, claims refused, no reason or approval asked for PT or own car', async () => {
    const call = make();
    expect((await call('/api/me/home', 'E-0001')).body.tripsToClaim).toBeGreaterThanOrEqual(1);
    expect((await call('/api/company/config', 'desk-mobility', 'PUT', { modules: { travelExpense: false } })).status).toBe(200);
    expect((await call('/api/company')).body.company.config.modules).toEqual({ travelExpense: false });
    expect((await call('/api/me/home', 'E-0001')).body.tripsToClaim).toBe(0);
    expect((await call('/api/me/trips', 'E-0001')).body.past.some((r: any) => r.claimable)).toBe(false);
    const sent = await call('/api/me/claims', 'E-0001', 'POST', { tripId: 'BT-01059', kind: 'ptTicket', claimedChf: 10, receipt: 'F-r' });
    expect(sent.status).toBe(409);
    expect(JSON.stringify(sent.body)).toContain('moduleOff');
    const v = (await call('/api/me/trips/search', 'E-0001', 'POST', yverdon)).body;
    for (const o of v.options.filter((o: any) => o.mode === 'pt' || o.mode === 'ownCar' || o.mode === 'partner')) expect(['pick', 'allowed', 'notOffered']).toContain(o.verdict.level);
  });

  it('fleet off: no fleet vehicle among the options; the Plan search still answers', async () => {
    const call = make();
    expect((await call('/api/me/trips/search', 'E-0001', 'POST', yverdon)).body.options.some((o: any) => o.mode === 'fleetCar' || o.mode === 'fleetBike')).toBe(true);
    expect((await call('/api/company/config', 'desk-mobility', 'PUT', { modules: { fleet: false } })).status).toBe(200);
    const r = await call('/api/me/trips/search', 'E-0001', 'POST', yverdon);
    expect(r.status).toBe(200);
    expect(r.body.options.some((o: any) => o.mode === 'fleetCar' || o.mode === 'fleetBike')).toBe(false);
    expect(r.body.options.some((o: any) => o.mode === 'pt')).toBe(true);
  });

  it('carpool off: profile and the carpool space refused; reading stays', async () => {
    const call = make();
    expect((await call('/api/company/config', 'desk-mobility', 'PUT', { modules: { carpool: false } })).status).toBe(200);
    expect((await call('/api/me/carpool/profile', 'E-0007', 'PUT', { optedIn: true, role: 'passenger' })).status).toBe(409);
    expect((await call('/api/me/requests', 'E-0007', 'POST', { offerId: 'carpool' })).status).toBe(409);
    expect((await call('/api/me/carpool/profile', 'E-0007')).status).toBe(200);
    expect((await call('/api/company/config', 'desk-mobility', 'PUT', { modules: { carpool: 'off' } })).status).toBe(400);
  });

  it('parking off (14 Dec): the setup checklist and the person page ask for no car park, offer or booking', async () => {
    const call = make();
    const steps = async () => ((await call('/api/onboarding', 'desk-mobility')).body.steps as { id: string }[]).map((x) => x.id);
    expect(await steps()).toEqual(expect.arrayContaining(['carParks', 'offers', 'tiers']));
    expect((await call('/api/desk/people/E-0002', 'desk-mobility')).body.actions).toEqual(expect.arrayContaining(['newRequest', 'book', 'grant']));
    expect((await call('/api/company/config', 'desk-mobility', 'PUT', { modules: { parking: false, carpool: false } })).status).toBe(200);
    const after = await steps();
    for (const gone of ['offers', 'tiers', 'slots']) expect(after, gone).not.toContain(gone);
    // Pool vehicles stay on: their spaces are in a car park.
    expect(after).toContain('carParks');
    const actions = (await call('/api/desk/people/E-0002', 'desk-mobility')).body.actions as string[];
    for (const gone of ['newRequest', 'book', 'release', 'visitor', 'grant']) expect(actions, gone).not.toContain(gone);
    expect(actions).toEqual(expect.arrayContaining(['logContact', 'message']));
  });
});
