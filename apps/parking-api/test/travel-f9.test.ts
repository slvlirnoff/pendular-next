/** F9: the travel policy is saved in the company configuration and previewed on a demo trip, the same in the API and mock mode. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { TRAVEL_DEFAULTS } from '@pareto/parking';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'desk-mobility', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, body });
    return { status: r.status, body: r.body };
  };
};

describe.each([
  ['api', real],
  ['mock', mock],
])('F9 travel policy (%s)', (_, make) => {
  it('previews a trip, saves the policy, and the saved policy is the new "before"', async () => {
    const call = make();
    const strict = { ...TRAVEL_DEFAULTS, fleetCar: { minSavedMin: 600, minPtDeparturesPerHour: 0, withReason: false } };
    const p = await call('/api/travel/policy/preview', 'desk-mobility', 'POST', { policy: strict });
    expect(p.status).toBe(200);
    expect(p.body.trip.employeeId).toBe('E-0001');
    expect(p.body.changed.length).toBeGreaterThan(0);
    expect((await call('/api/travel/policy/preview', 'E-0001', 'POST', { policy: strict })).status).toBe(403);
    expect((await call('/api/company/config', 'desk-mobility', 'PUT', { travel: { ...strict, claims: { autoApproveWithinPct: 500, withinDays: 30 } } })).status).toBe(400);
    expect((await call('/api/company/config', 'desk-mobility', 'PUT', { travel: strict })).status).toBe(200);
    const after = await call('/api/travel/policy/preview', 'desk-mobility', 'POST', { policy: strict });
    expect(after.body.changed).toEqual([]);
    const onb = await call('/api/onboarding');
    expect(onb.body.steps.find((s: { id: string }) => s.id === 'travel')?.state).toBe('done');
  });
});
