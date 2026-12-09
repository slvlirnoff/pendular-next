/**
 * K4: the desk asks an insights carpool corridor's people to opt in (POST /api/desk/carpool/nudge),
 * on the parking API and on the fixture API (`?mock=1`), which share `nudgeCorridor` and must
 * answer the same. Opted-in people are counted, not asked again; nobody sees who else was asked.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, corridorPeople, type InsightsView } from '@pareto/parking/contract';
import type { Employee } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const HR = 'desk-hr';

type Call = <T = any>(method: string, path: string, user?: string, body?: unknown) => Promise<{ status: number; body: T }>;

function api(): Call {
  const app = createApp(fx);
  return async (method, path, user = DESK, body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
function mock(): Call {
  const m = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, user = DESK, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body as never };
  };
}

const profile = { optedIn: true, role: 'either', days: ['mon', 'tue', 'wed', 'thu', 'fri'], arrive: { from: '07:30', to: '08:30' }, depart: { from: '16:30', to: '17:30' }, pickUp: { kind: 'home' } };

async function story(call: Call) {
  const v = (await call<InsightsView>('GET', '/api/insights/lausanne-hq')).body;
  // The largest corridor; one of its people opts in first.
  const corridor = v.carpool[0]!;
  const people = corridorPeople(corridor);
  const optedBefore = corridor.optedIn ?? 0;
  const first = people.find((id) => !fx.employees.employees.find((e) => e.id === id)?.carpool?.optedIn)!;
  expect((await call('PUT', '/api/me/carpool/profile', first, profile)).status).toBe(200);
  const after = (await call<InsightsView>('GET', '/api/insights/lausanne-hq')).body.carpool.find((c) => c.id === corridor.id)!;

  const ro = await call('POST', '/api/desk/carpool/nudge', HR, { siteId: 'lausanne-hq', corridorId: corridor.id });
  const bad = await call('POST', '/api/desk/carpool/nudge', DESK, { siteId: 'lausanne-hq', corridorId: 'nowhere' });
  const sent = await call<{ sent: number; alreadyIn: number }>('POST', '/api/desk/carpool/nudge', DESK, { siteId: 'lausanne-hq', corridorId: corridor.id });
  const other = people.find((id) => id !== first)!;
  const asked = (await call<{ employee: Employee }>('GET', `/api/employees/${other}`)).body.employee.carpoolNudge;
  const optedIn = (await call<{ employee: Employee }>('GET', `/api/employees/${first}`)).body.employee.carpoolNudge;
  return { corridorId: corridor.id, people: people.length, optedBefore, optedAfter: after.optedIn, ro: ro.status, bad: bad.status, sent: sent.body, asked, optedIn };
}

describe('carpool corridor nudge (K4)', () => {
  for (const [name, make] of [['API', api], ['mock', mock]] as const) {
    it(`asks the corridor's people who have not opted in (${name})`, async () => {
      const s = await story(make());
      expect(s.people).toBeGreaterThan(1);
      expect(s.optedAfter).toBe(s.optedBefore + 1);
      expect(s.ro).toBe(403);
      expect(s.bad).toBe(404);
      expect(s.sent.alreadyIn).toBe(s.optedAfter);
      expect(s.sent.sent + s.sent.alreadyIn).toBe(s.people);
      expect(s.asked).toMatchObject({ by: DESK, siteId: 'lausanne-hq', corridorId: s.corridorId });
      expect(s.optedIn).toBeUndefined();
    });
  }

  it('the API and the mock answer the same', async () => {
    const a = await story(api());
    const m = await story(mock());
    expect({ ...m, asked: { ...m.asked, at: 'x' } }).toEqual({ ...a, asked: { ...a.asked, at: 'x' } });
  });
});
