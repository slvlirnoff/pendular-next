/**
 * P8: desk roles (ROLE_ACCESS) and reception (M9, A14), on the parking API and on the fixture API
 * (`?mock=1`), which share contract/reception.ts and must answer the same.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, ROUTES, routeAccess, type GateList, type Me, type PlateLookup, type ReceptionList } from '@pareto/parking/contract';
import type { DeskUser, Incident } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const RECEPTION = 'desk-reception';

type Call = <T = any>(method: string, path: string, user?: string, body?: unknown) => Promise<{ status: number; body: T }>;

function api(): Call {
  const app = createApp(fx);
  return async (method, path, user = DESK, body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
function mock(): Call {
  const m = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, user = DESK, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, body });
    return { status: r.status, body: r.body as never };
  };
}

describe('role rules', () => {
  it('reception reaches only the reception routes and the shell', () => {
    const open = ROUTES.filter((r) => r.screens.some((s) => /^A\d/.test(s)) && routeAccess('reception', r.key).ok).map((r) => r.key);
    for (const k of open) expect(k.startsWith('GET /api/company') || k === 'GET /api/desk-users' || k.includes('/api/reception/') || k === 'POST /api/desk/incidents/:id/close' || ROUTES.find((r) => r.key === k)!.screens.some((s) => s.startsWith('E')), k).toBe(true);
    expect(routeAccess('reception', 'GET /api/employees').ok).toBe(false);
    expect(routeAccess('reception', 'GET /api/desk/search').ok).toBe(false);
    expect(routeAccess('reception', 'GET /api/desk/people/:id').ok).toBe(false);
    expect(routeAccess('reception', 'GET /api/finance').ok).toBe(false);
    expect(routeAccess('reception', 'POST /api/demo/blank').ok).toBe(false);
  });
  it('HR and finance read their areas; only HR changes payroll (P7)', () => {
    expect(routeAccess('hr', 'GET /api/occupancy').ok).toBe(true);
    expect(routeAccess('hr', 'GET /api/desk/inbox').ok).toBe(false);
    expect(routeAccess('hr', 'POST /api/payroll/:month/close').ok).toBe(true);
    expect(routeAccess('finance', 'POST /api/payroll/:month/close')).toMatchObject({ ok: false, code: 'readOnly' });
    expect(routeAccess('finance', 'POST /api/finance/whatif').ok).toBe(true);
    expect(routeAccess('finance', 'GET /api/rounds').ok).toBe(false);
    expect(routeAccess('mobilityManager', 'POST /api/payroll/:month/close')).toMatchObject({ ok: false, code: 'readOnly' });
    expect(routeAccess('mobilityManager', 'GET /api/payroll/:month').ok).toBe(true);
  });
});

describe.each([
  ['API', api],
  ['mock', mock],
])('P8 on the %s', (_name, make) => {
  it('GET /api/me says what the role sees', async () => {
    const call = make();
    const me = (await call<Me>('GET', '/api/me', RECEPTION)).body;
    expect(me).toMatchObject({ kind: 'desk', access: { see: ['reception'], write: ['reception'] } });
  });

  it('reception is refused the desk screens and other car parks', async () => {
    const call = make();
    expect((await call('GET', '/api/desk/inbox', RECEPTION)).status).toBe(403);
    expect((await call('GET', '/api/employees', RECEPTION)).status).toBe(403);
    expect((await call('GET', '/api/reception/today?carParkId=renens-lot', RECEPTION)).status).toBe(403);
    expect((await call('GET', '/api/desk/inbox', 'desk-hr')).status).toBe(403);
    expect((await call('GET', '/api/occupancy', 'desk-hr')).status).toBe(200);
  });

  it("today's list is the gate list without ids; a plate gives name, department, phone and why", async () => {
    const call = make();
    const gate = (await call<GateList>('GET', '/api/occupancy/gate?carParkId=lhq-garage')).body;
    const list = (await call<ReceptionList>('GET', '/api/reception/today', RECEPTION)).body;
    expect(list.carParkId).toBe('lhq-garage');
    expect(list.rows).toHaveLength(gate.rows.length);
    expect(list.counts.all).toBe(gate.rows.length);
    expect(JSON.stringify(list)).not.toMatch(/E-\d{4}/);
    const row = gate.rows.find((r) => r.plate && !r.visitor)!;
    const spaced = row.plate!.toLowerCase().replace(/ /g, '-');
    const hit = (await call<PlateLookup>('GET', `/api/reception/plate?plate=${encodeURIComponent(spaced)}`, RECEPTION)).body;
    expect(hit.found).toMatchObject({ name: row.name, allowedToday: true, why: row.why, carParkId: 'lhq-garage' });
    expect(hit.found!.internalPhone).toMatch(/^\d{4}$/);
    expect(Object.keys(hit.found!).sort()).toEqual(expect.arrayContaining(['name', 'department', 'why']));
    expect(JSON.stringify(hit)).not.toMatch(/E-\d{4}|commute|home|address/);
    const none = (await call<PlateLookup>('GET', '/api/reception/plate?plate=ZZ%20000%20000', RECEPTION)).body;
    expect(none.found).toBeNull();
  });

  it('reception adds a plate to the day access, sees who added it, and removes it (B4)', async () => {
    const call = make();
    expect((await call('POST', '/api/reception/access', RECEPTION, { carParkId: 'lhq-garage', plate: '', name: 'Courier' })).status).toBe(400);
    // A car park reception does not work for: refused with the reason (400, like a bad plate).
    expect((await call('POST', '/api/reception/access', RECEPTION, { carParkId: 'renens-lot', plate: 'GE 777 111', name: 'Courier' })).status).toBe(400);
    expect((await call('POST', '/api/reception/access', 'desk-finance', { carParkId: 'lhq-garage', plate: 'GE 777 111', name: 'Courier' })).status).toBe(403);
    const added = await call<{ id: string; by: string; plate: string }>('POST', '/api/reception/access', RECEPTION, { carParkId: 'lhq-garage', plate: 'ge 777 111', name: 'Courier Swiss Post', note: 'Parcel drop' });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body).toMatchObject({ by: RECEPTION, plate: 'GE 777 111' });
    const list = (await call<ReceptionList>('GET', '/api/reception/today', RECEPTION)).body;
    expect(list.rows.find((r) => r.why === 'added')).toMatchObject({ accessId: added.body.id, addedBy: RECEPTION, plate: 'GE 777 111' });
    expect(list.counts.added).toBe(1);
    const hit = (await call<PlateLookup>('GET', '/api/reception/plate?plate=GE777111', RECEPTION)).body;
    expect(hit.found).toMatchObject({ allowedToday: true, why: 'added' });
    expect((await call('DELETE', `/api/reception/access/${added.body.id}`, RECEPTION)).status).toBe(200);
    expect((await call<ReceptionList>('GET', '/api/reception/today', RECEPTION)).body.rows.some((r) => r.why === 'added')).toBe(false);
  });

  it("a visitor booking carries the car's plate to the gate list", async () => {
    const call = make();
    const out = await call<{ plate?: string }[]>('POST', '/api/desk/people/E-0001/bookings', DESK, { carParkId: 'lhq-garage', dates: ['2026-12-10'], visitor: 'Dr Weber', plate: 'fr 12 345' });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body[0]!.plate).toBe('FR 12 345');
  });

  it('a declared plate with no right today says so', async () => {
    const call = make();
    const gate = (await call<GateList>('GET', '/api/occupancy/gate?carParkId=lhq-garage')).body;
    const onList = new Set(gate.rows.map((r) => r.employeeId));
    // B5: a holder who released today has a right of their own ('releasedToday'): pick someone else.
    const released = new Set((fx.seed.releases ?? []).filter((r) => r.date === '2026-12-09').map((r) => r.employeeId));
    const e = fx.employees.employees.find((x) => !onList.has(x.id) && !released.has(x.id) && (x.vehicles?.length || x.declared.plates?.length))!;
    const plate = e.vehicles?.[0]?.plate ?? e.declared.plates![0]!;
    const r = (await call<PlateLookup>('GET', `/api/reception/plate?plate=${encodeURIComponent(plate)}`, RECEPTION)).body;
    expect(r.found).toMatchObject({ name: `${e.firstName} ${e.lastName}`, allowedToday: false, why: 'none' });
  });

  it('reception logs an incident; it names the owner for the person history', async () => {
    const call = make();
    const gate = (await call<GateList>('GET', '/api/occupancy/gate?carParkId=lhq-garage')).body;
    const row = gate.rows.find((r) => r.plate && !r.visitor)!;
    const bad = await call('POST', '/api/reception/incidents', RECEPTION, { carParkId: 'renens-lot', plate: row.plate, kind: 'blocking', text: 'x' });
    expect(bad.status).toBe(400);
    const made = await call<Incident>('POST', '/api/reception/incidents', RECEPTION, { carParkId: 'lhq-garage', plate: row.plate, kind: 'blocking', text: ' Blocks the exit ramp ' });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ by: RECEPTION, carParkId: 'lhq-garage', employeeId: row.employeeId, kind: 'blocking', text: 'Blocks the exit ramp' });
    const listed = (await call<Incident[]>('GET', '/api/reception/incidents?carParkId=lhq-garage', RECEPTION)).body;
    expect(listed.map((i) => i.id)).toContain(made.body.id);
    // P1: it joins the owner's history on the person page.
    const hist = (await call<{ items: { kind: string; text: { key: string } }[] }>('GET', `/api/desk/people/${row.employeeId}/history?kind=incident`)).body;
    expect(hist.items.map((i) => i.text.key)).toContain('person.hist.incident.blocking');
    expect((await call('POST', '/api/reception/incidents', 'desk-finance', { carParkId: 'lhq-garage', plate: row.plate, kind: 'other', text: 'x' })).status).toBe(403);
  });

  it('the mobility manager edits desk users; others cannot', async () => {
    const call = make();
    const users = (await call<DeskUser[]>('GET', '/api/desk-users')).body;
    expect(users.map((u) => u.id)).toContain(RECEPTION);
    expect((await call('PUT', '/api/desk-users', 'desk-hr', users)).status).toBe(403);
    expect((await call('PUT', '/api/desk-users', RECEPTION, users)).status).toBe(403);
    expect((await call('PUT', '/api/desk-users', DESK, users.map((u) => ({ ...u, role: 'hr' })))).status).toBe(400);
    const next = [...users, { id: 'desk-gate-renens', name: 'Gate Renens', role: 'reception', readOnly: true, carParkIds: ['renens-lot'] }];
    const saved = await call<DeskUser[]>('PUT', '/api/desk-users', DESK, next);
    expect(saved.status).toBe(200);
    expect(saved.body.find((u) => u.id === 'desk-gate-renens')).toMatchObject({ role: 'reception', readOnly: false });
    expect((await call<ReceptionList>('GET', '/api/reception/today', 'desk-gate-renens')).body.carParkId).toBe('renens-lot');
  });
});
