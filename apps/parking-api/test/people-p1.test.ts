/**
 * P1: desk search (M1) and the person page (M2). The API and the mock answer the same (shared
 * builders in contract/person.ts), the desk finds people by name, e-mail, id, plate, request id
 * and space, and an employee cannot call any of it. "See their app" is what the person sees.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import type { EmployeeAppView, PersonHistory, PersonView, SearchResult } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
type Res = { status: number; body: any };
type Call = (path: string, user?: string) => Promise<Res>;

function realApi(): Call {
  const app = createApp(fx);
  return async (path, user = DESK) => {
    const res = await app.request(path, { headers: { 'X-Demo-User': user } });
    return { status: res.status, body: await res.json() };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (path, user = DESK) => {
    const res = await api.handle({ method: 'GET', url: path, headers: { 'X-Demo-User': user } });
    return { status: res.status, body: JSON.parse(JSON.stringify(res.body)) };
  };
}

const ines = fx.employees.employees.find((e) => e.id === 'E-0001')!;
const camille = fx.employees.employees.find((e) => e.id === 'E-0004')!;

describe.each([
  ['api', realApi],
  ['mock', mockApi],
])('P1 search and person page (%s)', (_, make) => {
  const call = make();

  it('finds a person by part of the last name, with the one-line answer', async () => {
    const r = (await call(`/api/desk/search?q=${encodeURIComponent(camille.lastName.slice(0, 4))}`)).body as SearchResult;
    const hit = r.people.find((p) => p.employeeId === camille.id);
    expect(hit?.matched).toBe('name');
    expect(hit?.line.key).toBe('person.answer.none');
    // Her open requests come along with the person.
    expect(r.requests.map((x) => x.requestId)).toContain('R-01026');
  });

  it('finds by e-mail, employee id, plate (any spacing) and request id', async () => {
    const s = async (q: string) => (await call(`/api/desk/search?q=${encodeURIComponent(q)}`)).body as SearchResult;
    expect((await s(camille.email)).people[0]?.employeeId).toBe(camille.id);
    expect((await s('E-0004')).people[0]).toMatchObject({ employeeId: camille.id, matched: 'id' });
    const plate = ines.vehicles?.[0]?.plate ?? ines.declared.plates![0]!;
    expect((await s(plate.replace(/\s/g, ''))).people[0]).toMatchObject({ employeeId: ines.id, matched: 'plate' });
    expect((await s('R-01026')).requests[0]).toMatchObject({ requestId: 'R-01026', employeeId: camille.id });
  });

  it('finds a space and who parks there today', async () => {
    const r = (await call('/api/desk/search?q=105')).body as SearchResult;
    const sp = r.spaces.find((x) => x.space.endsWith('105'));
    expect(sp).toBeTruthy();
    // Ines released her space today (persona), so nobody or a rebooker holds it.
    if (sp!.holder) expect(sp!.holder.why).not.toBe('permit');
  });

  it('answers nothing for one letter', async () => {
    const r = (await call('/api/desk/search?q=a')).body as SearchResult;
    expect(r.people).toEqual([]);
  });

  it('person page: Camille holds nothing, waits on her appeal (place 4, due 11 Dec) and her 2027 request', async () => {
    const v = (await call(`/api/desk/people/${camille.id}`)).body as PersonView;
    expect(v.holds).toEqual([]);
    const appeal = v.waits.find((w) => w.request.id === 'R-01026');
    expect(appeal).toMatchObject({ place: 4, dueOn: '2026-12-11', waitingOn: 'desk' });
    expect(appeal!.line.key).toBe('person.wait.appealDue');
    expect(v.waits.some((w) => w.request.id === 'R-00610')).toBe(true);
    expect(v.answer).toMatchObject({ key: 'person.answer.none', params: { place: 4 } });
    expect(v.actions).toContain('newRequest');
    expect(v.actions).not.toContain('release');
  });

  it('person page: Ines holds her permit with its space', async () => {
    const v = (await call(`/api/desk/people/${ines.id}`)).body as PersonView;
    expect(v.holds[0]?.grant.kind).toBe('permit');
    expect(v.holds[0]?.line.key).toBe('person.hold.permitSpace');
    expect(v.answer.key).toBe('person.answer.permit');
    expect(v.actions).toContain('release');
    expect(v.year.paidChf).toBeGreaterThan(0);
  });

  it('history: newest first, filters by kind, pages back', async () => {
    const all = (await call(`/api/desk/people/${camille.id}/history`)).body as PersonHistory;
    expect(all.items.length).toBeGreaterThan(0);
    const ats = all.items.map((i) => i.at);
    expect([...ats].sort().reverse()).toEqual(ats);
    const dec = (await call(`/api/desk/people/${camille.id}/history?kind=decision`)).body as PersonHistory;
    expect(dec.items.every((i) => i.kind === 'decision')).toBe(true);
    const page = (await call(`/api/desk/people/${ines.id}/history?limit=2`)).body as PersonHistory;
    expect(page.items).toHaveLength(2);
    expect(page.next).toBeTruthy();
    const next = (await call(`/api/desk/people/${ines.id}/history?limit=2&before=${encodeURIComponent(page.next!)}`)).body as PersonHistory;
    expect(next.items[0]!.at < page.next!).toBe(true);
  });

  it('"See their app" is the employee answers, filtered as for them', async () => {
    const v = (await call(`/api/desk/people/${ines.id}/app`)).body as EmployeeAppView;
    expect(v.employeeId).toBe(ines.id);
    expect(v.home?.days.length).toBeGreaterThan(0);
    expect(v.offers.length).toBeGreaterThan(0);
    expect(v.grants.some((g) => g.kind === 'permit')).toBe(true);
    const mine = (await call('/api/me/requests', ines.id)).body;
    expect(v.requests).toEqual(mine);
  });

  it('is desk only', async () => {
    for (const p of ['/api/desk/search?q=roch', `/api/desk/people/${camille.id}`, `/api/desk/people/${camille.id}/history`, `/api/desk/people/${camille.id}/app`]) {
      expect((await call(p, ines.id)).status).toBe(403);
    }
    expect((await call('/api/desk/people/E-9999')).status).toBe(404);
  });
});

it('API and mock give the same person page and search', async () => {
  const a = realApi();
  const m = mockApi();
  for (const id of ['E-0001', 'E-0002', 'E-0004', 'E-0005']) {
    const [x, y] = [(await a(`/api/desk/people/${id}`)).body as PersonView, (await m(`/api/desk/people/${id}`)).body as PersonView];
    expect(y.answer).toEqual(x.answer);
    expect(y.holds.map((h) => h.line)).toEqual(x.holds.map((h) => h.line));
    expect(y.waits.map((w) => [w.request.id, w.line.key, w.place ?? null])).toEqual(x.waits.map((w) => [w.request.id, w.line.key, w.place ?? null]));
  }
  const [sa, sm] = [(await a('/api/desk/search?q=roch')).body as SearchResult, (await m('/api/desk/search?q=roch')).body as SearchResult];
  expect(sm.people.map((p) => p.employeeId)).toEqual(sa.people.map((p) => p.employeeId));
});
