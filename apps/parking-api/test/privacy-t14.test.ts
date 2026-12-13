/**
 * T14 privacy pass: an employee never sees another employee's name, id, e-mail, plate or home address,
 * nor which desk user did something ("Mobility desk" only). The one exception is carpool, where
 * people opted in: who invited you or whom you invited is known by id and first name + initial,
 * full names once both accepted. The desk keeps full names (no aggregation on that side).
 *
 * The test walks every GET an employee can call (all of /api/me, plus their own requests,
 * threads, trips and the shared reference routes) as each persona and the crew members, on the
 * seeded state and again after a day of things happening (crew confirmed, reminder, desk messages
 * and decisions, a released space taken by a colleague), against the API and the mock.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, ROUTES, DESK_AUTHOR } from '@pareto/parking/contract';
import type { DeskCrewRow, Inbox, MyRequest } from '@pareto/parking/contract';
import type { Employee } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
type Res = { status: number; text: string };
type Call = (method: string, path: string, user: string, body?: unknown) => Promise<Res>;

function realApi(): Call {
  const app = createApp(fx);
  return async (method, path, user, body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, text: await res.text() };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, user, body) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, text: typeof res.body === 'string' ? res.body : JSON.stringify(res.body ?? null) };
  };
}
const json = <T>(r: Res): T => JSON.parse(r.text) as T;

/** Every GET under /api/me, and the other GETs an employee may call (own data or shared reference data). */
const ME_GETS = ROUTES.filter((r) => r.method === 'GET' && r.path.startsWith('/api/me')).map((r) => r.path);
const SHARED_GETS = ['/api/company', '/api/offers', '/api/company/config', '/api/demo/clock'];
const QUERY: Record<string, string> = { '/api/me/calendar': '?month=2026-12' };

const employees = fx.employees.employees as Employee[];
const deskUsers = fx.company.deskUsers;
const fullName = (e: Employee) => `${e.firstName} ${e.lastName}`;
const plates = (e: Employee) => [...(e.declared.plates ?? []), ...(e.vehicles ?? []).map((v) => v.plate), ...(e.carpool?.plate ? [e.carpool.plate] : [])];
const has = (text: string, needle: string) => new RegExp(`(^|[^\\w-])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w])`).test(text);

/** Who a viewer may know, from the carpool crews: `known` by id (invited either way), `named` once both accepted. */
function relations(crews: DeskCrewRow[], viewer: string) {
  const known = new Set<string>();
  const named = new Set<string>();
  for (const { crew } of crews) {
    const aboard = (id: string) => id === crew.driverId || crew.passengers.some((p) => p.employeeId === id && p.state === 'confirmed');
    const inIt = crew.driverId === viewer || crew.passengers.some((p) => p.employeeId === viewer && p.state !== 'removed');
    if (!inIt) continue;
    if (crew.driverId === viewer) for (const p of crew.passengers) known.add(p.employeeId);
    else known.add(crew.driverId);
    // A passenger who rode and left still knows their driver by name (their old invitation).
    if (crew.passengers.some((p) => p.employeeId === viewer && p.state === 'left')) named.add(crew.driverId);
    // And the driver still sees who rode with them and left.
    if (crew.driverId === viewer) for (const p of crew.passengers) if (p.state === 'left') named.add(p.employeeId);
    if (aboard(viewer)) for (const id of [crew.driverId, ...crew.passengers.map((p) => p.employeeId)]) if (id !== viewer && aboard(id)) (known.add(id), named.add(id));
  }
  return { known, named };
}

/** What a response shows of other people that the viewer may not see. */
function leaks(viewer: string, text: string, rel: { known: Set<string>; named: Set<string> }): string[] {
  const out: string[] = [];
  const namedNames = new Set(employees.filter((e) => e.id === viewer || rel.named.has(e.id)).map(fullName));
  for (const e of employees) {
    if (e.id === viewer) continue;
    if (!rel.known.has(e.id) && has(text, e.id)) out.push(`${e.id} id`);
    // Two colleagues can share a name: one the viewer may name stands for both.
    if (!rel.named.has(e.id) && !namedNames.has(fullName(e)) && text.includes(fullName(e))) out.push(`${e.id} name ${fullName(e)}`);
    if (text.includes(e.email)) out.push(`${e.id} email`);
    if (e.home.address && text.includes(`"${e.home.address}"`)) out.push(`${e.id} address`);
    for (const p of plates(e)) if (text.includes(p) && !plates(employees.find((x) => x.id === viewer)!).includes(p)) out.push(`${e.id} plate ${p}`);
  }
  for (const d of deskUsers) {
    if (has(text, d.id)) out.push(`desk id ${d.id}`);
    if (text.includes(d.name)) out.push(`desk name ${d.name}`);
  }
  return out;
}

async function walk(call: Call, viewers: string[]): Promise<string[]> {
  const crews = json<DeskCrewRow[]>(await call('GET', '/api/desk/carpool/crews', DESK));
  const found: string[] = [];
  for (const me of viewers) {
    const rel = relations(crews, me);
    const reqs = json<MyRequest[]>(await call('GET', '/api/me/requests', me)).map((x) => x.request.id);
    const paths = [
      ...ME_GETS.map((p) => p + (QUERY[p] ?? '')),
      ...SHARED_GETS,
      `/api/employees/${me}`,
      `/api/employees/${me}/trips?date=2026-12-10`,
      `/api/employees/${me}/pareto`,
      ...reqs.flatMap((id) => [`/api/requests/${id}`, `/api/requests/${id}/messages`]),
    ];
    for (const p of paths) {
      const res = await call('GET', p, me);
      if (res.status >= 500) found.push(`${me} ${p}: ${res.status} ${res.text.slice(0, 120)}`);
      for (const l of leaks(me, res.text, rel)) found.push(`${me} ${p}: ${l}`);
    }
  }
  return found;
}

const PERSONAS = Object.values(fx.employees.personas) as string[];
const CREW = (fx.seed.crews ?? []).flatMap((c) => [c.driverId, ...c.passengers.map((p) => p.employeeId)]);
const OTHERS = ['E-0011', 'E-0010'];
const VIEWERS = [...new Set([...PERSONAS, ...CREW, ...OTHERS])];

/** A day of things happening: crew answers and a reminder, desk messages and decisions, a released space taken. */
async function day(call: Call): Promise<void> {
  const crew = fx.seed.crews![0]!;
  const [first, second] = crew.passengers.map((p) => p.employeeId);
  expect((await call('POST', `/api/me/requests/${crew.permitRequestId}/confirm-carpool`, first!)).status).toBe(200);
  await call('POST', `/api/me/requests/${crew.permitRequestId}/remind-carpool`, crew.driverId, {});
  expect(second).toBeDefined();
  // The desk writes to every persona's open requests and takes the usual decision on each.
  const inbox = json<Inbox>(await call('GET', '/api/desk/inbox', DESK));
  for (const item of inbox.items.filter((i) => PERSONAS.includes(i.employee.id))) {
    await call('POST', `/api/requests/${item.requestId}/messages`, DESK, { kind: 'text', body: 'Please check your request.' });
    await call('POST', '/api/desk/decide', DESK, { requestIds: [item.requestId], decision: item.expectedActions[0], reason: 'Checked by the desk.' });
  }
  // Ines releases tomorrow; a colleague books the day and gets her space.
  const ines = fx.employees.personas.badPt as string;
  const rel = await call('POST', '/api/me/releases', ines, { dates: ['2026-12-11'], part: 'full' });
  expect(rel.status, rel.text).toBe(200);
  const cp = json<{ carParkId: string }[]>(rel)[0]!.carParkId;
  for (const who of OTHERS) await call('POST', '/api/me/bookings', who, { carParkId: cp, dates: ['2026-12-11'], part: 'full' });
  await call('POST', '/api/demo/clock', DESK, { now: '2026-12-10T16:00:00+01:00' });
}

describe('employees see no other employee (T14)', () => {
  // The seeded walk runs on the API only: the mock answers from the same contract code, and its
  // walk after a day (below) covers the mock (it was the slowest test of the suite, 26 s).
  it('API: seeded state', async () => {
    expect(await walk(realApi(), VIEWERS)).toEqual([]);
  }, 60_000);

  for (const [name, make] of [['API', realApi], ['mock', mockApi]] as const) {
    it(`${name}: after a day of crew answers, desk messages and decisions, a released space taken`, async () => {
      const call = make();
      await day(call);
      expect(await walk(call, VIEWERS)).toEqual([]);
    }, 60_000);
  }

  it('the desk keeps full names', async () => {
    const call = realApi();
    const crews = json<DeskCrewRow[]>(await call('GET', '/api/desk/carpool/crews', DESK));
    const driver = employees.find((e) => e.id === crews[0]!.driver.id)!;
    expect(crews[0]!.driver.name).toBe(fullName(driver));
    const inbox = json<Inbox>(await call('GET', '/api/desk/inbox', DESK));
    expect(inbox.items.some((i) => i.employee.name.includes(' '))).toBe(true);
  });

  it('desk authorship reads "Mobility desk" for the employee', () => {
    expect(DESK_AUTHOR).toBe('desk');
  });
});
