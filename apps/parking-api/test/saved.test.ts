/**
 * T9: saved Paths and Pareto data are fetched when missing and refreshed on demand. A fake live
 * source stands in for Pareto and Paths; the real ones run on Cyprien's machine.
 */
import { describe, expect, it } from 'vitest';
import type { CompareResult } from '@pareto/engine/types';
import type { TripsAnswer } from '@pareto/paths/types';
import { loadFixtures } from '@pareto/parking/node';
import { nameTripEnds } from '@pareto/parking';
import { createApp } from '../src/app.js';
import { type CommuteSource, SourceUnavailable, recordedCommutes } from '../src/sources.js';
import { type FetchFn, coverWindow, liveCommutes, ownSpace, ptArrivingBy, zurichClock, zurichMidnight } from '../src/live.js';
import { openApp } from '../src/app.js';
import { memoryStore } from '../src/store/store.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
/** No persona: nothing recorded for them. */
const PLAIN = 'E-0008';

const tripsOf = async (): Promise<TripsAnswer> => (await fx.trip('badPt', '2026-12-09'))!.answer;
const paretoOf = async (): Promise<CompareResult> => (await fx.pareto('badPt'))!.result;

/** A live source that answers with the recorded answers of Ines, counting its calls. */
function fakeLive(opts: { fail?: boolean } = {}) {
  const calls = { trips: 0, pareto: 0, commute: 0 };
  const recorded = recordedCommutes(fx);
  const source: CommuteSource = {
    kind: 'live',
    async forEmployee(e, site) {
      calls.commute++;
      if (opts.fail) throw new SourceUnavailable('error', 'Pareto is down');
      return recorded.forEmployee(e, site);
    },
    async trips() {
      calls.trips++;
      if (opts.fail) throw new SourceUnavailable('error', 'Paths is down');
      return tripsOf();
    },
    async pareto() {
      calls.pareto++;
      if (opts.fail) throw new SourceUnavailable('error', 'Pareto is down');
      return paretoOf();
    },
  };
  return { source, calls };
}

function client(commutes?: CommuteSource) {
  const app = createApp(fx, commutes ? { commutes } : {});
  return async <T = any>(method: string, path: string, user: string | null = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers['X-Demo-User'] = user;
    const res = await app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
}

const names = (a: TripsAnswer) => [...a.trips, ...a.direct].flatMap((t) => t.legs.flatMap((l) => [l.from.name, l.to.name]));

describe('saved data (T9)', () => {
  it('trip ends are named after the home and the site, not START and END', async () => {
    const call = client();
    const { body } = await call('GET', '/api/employees/E-0001/trips?date=2026-12-09');
    expect(names(body)).not.toContain('START');
    expect(names(body)).not.toContain('END');
    const e = fx.employees.employees.find((x) => x.id === 'E-0001')!;
    expect(names(body)).toContain(`${e.home.address}, ${e.home.town}`);
    expect(names(body)).toContain(fx.company.sites.find((s) => s.id === e.siteId)!.name);
    expect(body.source).toBe('saved');
    expect(body.fetchedAt).toBeTruthy();
    // The employee's home screen too.
    const home = await call('GET', '/api/me/home', 'E-0001');
    for (const d of home.body.days) if (d.trip) expect(names(d.trip)).not.toContain('END');
  });

  it('nameTripEnds leaves real stop names alone and does not change its input', async () => {
    const a = await tripsOf();
    const before = JSON.stringify(a);
    const out = nameTripEnds(a, { from: 'Home', to: 'Site' });
    expect(JSON.stringify(a)).toBe(before);
    expect(names(out).filter((n) => n !== 'Home' && n !== 'Site')).toEqual(names(a).filter((n) => n !== 'START' && n !== 'END'));
  });

  it('offline: missing data is null and refresh says offline', async () => {
    const call = client();
    expect((await call('GET', `/api/employees/${PLAIN}/trips?date=2026-12-10`)).body).toBeNull();
    expect((await call('GET', `/api/employees/${PLAIN}/pareto`)).body).toBeNull();
    const r = await call('POST', `/api/employees/${PLAIN}/refresh`, DESK, { what: ['pareto', 'trips'], dates: ['2026-12-10'] });
    expect(r.status).toBe(200);
    expect(r.body.refreshed).toEqual([]);
    expect(r.body.unavailable).toEqual([
      { what: 'pareto', why: 'offline' },
      { what: 'trips', date: '2026-12-10', why: 'offline' },
    ]);
  });

  it('missing trips and comparisons are fetched live once, then answered from the store', async () => {
    const { source, calls } = fakeLive();
    const call = client(source);
    const first = await call('GET', `/api/employees/${PLAIN}/trips?date=2026-12-10`);
    expect(first.body.source).toBe('live');
    expect(first.body.trips.length).toBeGreaterThan(0);
    expect(names(first.body)).not.toContain('END');
    const again = await call('GET', `/api/employees/${PLAIN}/trips?date=2026-12-10`);
    expect(again.body.source).toBe('live');
    expect(again.body.fetchedAt).toBe(first.body.fetchedAt);
    expect(calls.trips).toBe(1);

    const p = await call('GET', `/api/employees/${PLAIN}/pareto`);
    expect(p.body.source).toBe('live');
    expect((await call('GET', `/api/employees/${PLAIN}/pareto`)).body.source).toBe('live');
    expect(calls.pareto).toBe(1);

    // The employee's own commute view gets the saved comparison.
    const me = await call('GET', '/api/me/commute', PLAIN);
    expect(me.body.pareto.fetchedAt).toBe(p.body.fetchedAt);
  });

  it('recorded personas are not fetched again unless asked; refresh fetches and keeps', async () => {
    const { source, calls } = fakeLive();
    const call = client(source);
    expect((await call('GET', '/api/employees/E-0001/pareto')).body.source).toBe('saved');
    expect(calls.pareto).toBe(0);
    const r = await call('POST', '/api/employees/E-0001/refresh', 'E-0001', {});
    expect(r.body.unavailable).toEqual([]);
    expect(r.body.refreshed.map((x: any) => `${x.what}${x.date ? `@${x.date}` : ''}`)).toEqual(['commute', 'pareto', 'trips@2026-12-09', 'trips@2026-12-10']);
    expect(calls).toEqual({ commute: 1, pareto: 1, trips: 2 });
    const p = await call('GET', '/api/employees/E-0001/pareto');
    expect(p.body.fetchedAt).toBe(r.body.refreshed[1].fetchedAt);
    const c = await call('GET', '/api/employees/E-0001');
    expect(c.body.commutes[0].fetchedAt).toBe(r.body.refreshed[0].fetchedAt);
    expect(c.body.commutes[0].source).toBe('live');
  });

  it('a failing live service gives null, and refresh says why', async () => {
    const call = client(fakeLive({ fail: true }).source);
    expect((await call('GET', `/api/employees/${PLAIN}/trips?date=2026-12-10`)).body).toBeNull();
    const r = await call('POST', `/api/employees/${PLAIN}/refresh`, DESK, { what: ['trips'], dates: ['2026-12-10'] });
    expect(r.body.unavailable).toEqual([{ what: 'trips', date: '2026-12-10', why: 'error', message: 'Paths is down' }]);
  });

  it('no address: refresh says noAddress', async () => {
    const id = fx.employees.employees.find((e) => !e.home.location)!.id;
    const call = client(fakeLive().source);
    const r = await call('POST', `/api/employees/${id}/refresh`, DESK, { what: ['commute'] });
    expect(r.body.unavailable).toEqual([{ what: 'commute', why: 'noAddress' }]);
  });

  it('the desk refreshes a list; an employee only themself', async () => {
    const call = client(fakeLive().source);
    const many = await call('POST', '/api/employees/refresh', DESK, { employeeIds: ['E-0001', PLAIN], what: ['pareto'] });
    expect(many.body.map((x: any) => x.refreshed.length)).toEqual([1, 1]);
    expect((await call('POST', '/api/employees/refresh', 'E-0001', { employeeIds: ['E-0001'] })).status).toBe(403);
    expect((await call('POST', `/api/employees/${PLAIN}/refresh`, 'E-0001', {})).status).toBe(403);
  });

  it('R5: a refresh says whether the answer changed from what was saved', async () => {
    const call = client(fakeLive().source);
    const first = await call('POST', `/api/employees/${PLAIN}/refresh`, DESK, { what: ['pareto', 'trips'], dates: ['2026-12-10'] });
    expect(first.body.refreshed.map((x: any) => x.changed)).toEqual([true, true]);
    expect(first.body.changed).toBe(true);
    const again = await call('POST', `/api/employees/${PLAIN}/refresh`, DESK, { what: ['pareto', 'trips'], dates: ['2026-12-10'] });
    expect(again.body.refreshed.map((x: any) => x.changed)).toEqual([false, false]);
    expect(again.body.changed).toBe(false);
  });

  it('moving the pin forgets the trips saved for the old home', async () => {
    const { source, calls } = fakeLive();
    const call = client(source);
    await call('GET', `/api/employees/${PLAIN}/trips?date=2026-12-10`);
    await call('PUT', `/api/employees/${PLAIN}/location`, DESK, { location: { lat: 46.53, lon: 6.6 } });
    expect((await call('GET', `/api/employees/${PLAIN}/trips?date=2026-12-10`)).body.source).toBe('live');
    expect(calls.trips).toBe(2);
  });

  it('fixing the address from a request (desk fixAddress) forgets the trips saved for the old home', async () => {
    const { source, calls } = fakeLive();
    const call = client(source);
    const r = fx.seed.requests.find((x) => x.inbox.includes('addressFailed'))!;
    await call('GET', `/api/employees/${r.employeeId}/trips?date=2026-12-10`);
    const before = calls.trips;
    const d = await call('POST', '/api/desk/decide', DESK, { requestIds: [r.id], decision: 'fixAddress', location: { lat: 46.53, lon: 6.6 } });
    expect(d.body.updated).toHaveLength(1);
    await call('GET', `/api/employees/${r.employeeId}/trips?date=2026-12-10`);
    expect(calls.trips).toBe(before + 1);
  });

  it('a home moved without forgetSaved (another route) still makes saved data stale', async () => {
    const { source, calls } = fakeLive();
    const { app, service } = await openApp(fx, { commutes: source });
    const get = async () => (await app.request(`/api/employees/${PLAIN}/pareto`, { headers: { 'X-Demo-User': DESK } })).json();
    await get();
    await get();
    expect(calls.pareto).toBe(1);
    const e = service.db.get('employees', PLAIN)!;
    service.db.put('employees', { ...e, home: { ...e.home, location: { lat: 46.54, lon: 6.61 } } });
    service.db.commit();
    await get();
    expect(calls.pareto).toBe(2);
  });
});

describe('live source (T9)', () => {
  const e = fx.employees.employees.find((x) => x.id === 'E-0001')!;
  const site = fx.company.sites.find((s) => s.id === e.siteId)!;

  it('asks Pareto and Paths the way record.ts does, car in the company car park', async () => {
    const asked: { url: string; body?: any }[] = [];
    const cmp = await paretoOf();
    const trips = await tripsOf();
    const fetch: FetchFn = async (url, init) => {
      asked.push({ url, ...(init?.body ? { body: JSON.parse(init.body) } : {}) });
      const out = url.includes('/api/compare') ? cmp : trips;
      return { ok: true, status: 200, json: async () => structuredClone(out), text: async () => '' };
    };
    const live = liveCommutes({ apiUrl: 'http://api.test/', fetch }, recordedCommutes(fx));
    await live.pareto(e, site);
    expect(asked[0]!.url).toBe('http://api.test/api/compare');
    expect(asked[0]!.body.arrival).toEqual({ from: '07:30', to: '08:00' });
    expect(asked[0]!.body.home.lat).toBe(e.home.location!.lat);
    const got = await live.trips(e, site, '2026-12-10');
    expect(got?.trips.length).toBe(trips.trips.length);
    const q = new URL(asked[1]!.url);
    expect(q.pathname).toBe('/api/paths/trips');
    expect(q.searchParams.get('arr')).toBe('1');
    expect(q.searchParams.get('time')).toBe('2026-12-10T08:00');
    const rec = await live.forEmployee(e, site);
    expect(rec?.employeeId).toBe(e.id);
    expect(rec?.modes.car?.minutes).toBe(ownSpace(cmp).options.filter((o) => o.kind === 'car').sort((a, b) => a.durationMin - b.durationMin)[0]!.durationMin);
  });

  it('pages earlier trips until the live answer covers the counting window, as the record counts', async () => {
    // 07:44 07:50 07:51 07:58 first; earlier pages bring 07:31 07:41, then 06:58 (the window starts at 07:00).
    const trip = (hhmm: string) => ({ id: `t${hhmm}`, arrival: `2026-12-10T${hhmm}:00+01:00`, legs: [] }) as unknown as TripsAnswer['trips'][number];
    const page = (times: string[], earlier?: string): TripsAnswer => ({ now: '', trips: times.map(trip), direct: [], ...(earlier ? { earlier } : {}) });
    const pages: Record<string, TripsAnswer> = { p1: page(['07:31', '07:41'], 'p2'), p2: page(['06:58', '07:21'], 'p3') };
    const asked: string[] = [];
    const out = await coverWindow(page(['07:44', '07:50', '07:51', '07:58'], 'p1'), { from: '07:00', to: '08:00', minutes: 60 }, async (c) => (asked.push(c), pages[c]!));
    expect(asked).toEqual(['p1', 'p2']);
    expect(out.trips.map((t) => zurichClock(t.arrival))).toEqual(['06:58', '07:21', '07:31', '07:41', '07:44', '07:50', '07:51', '07:58']);
    // Already covered: no more calls.
    const again: string[] = [];
    await coverWindow(page(['06:55', '07:58'], 'p1'), { from: '07:00', to: '08:00', minutes: 60 }, async (c) => (again.push(c), pages[c]!));
    expect(again).toEqual([]);
  });

  it('R7: PT at other starts from Paths: the shortest trip arriving in the 30 min before, three searches for a shift', async () => {
    const trip = (dep: string, arr: string, min: number, changes = 0) => ({ id: `t${arr}`, departure: `2027-01-19T${dep}:00+01:00`, arrival: `2027-01-19T${arr}:00+01:00`, durationMin: min, changes, legs: [] }) as unknown as TripsAnswer['trips'][number];
    const a: TripsAnswer = { now: '', trips: [trip('06:50', '07:20', 30, 1), trip('06:40', '07:25', 45), trip('06:10', '06:55', 45)], direct: [] };
    expect(ptArrivingBy(a, '2027-01-19', '07:30')).toEqual({ minutes: 30, changes: 1, arrival: '07:20' });
    expect(ptArrivingBy(a, '2027-01-19', '06:00')).toBeNull();
    const asked: string[] = [];
    const fetch: FetchFn = async (url) => {
      asked.push(new URL(url).searchParams.get('time')!);
      return { ok: true, status: 200, json: async () => structuredClone(a), text: async () => '' };
    };
    const live = liveCommutes({ apiUrl: 'http://api.test/', fetch }, recordedCommutes(fx));
    const site = fx.company.sites[0]!;
    const e = { ...fx.employees.employees.find((x) => x.siteId === site.id)!, workPattern: { weekdays: ['mon'], start: '06:00', end: '14:00' } } as (typeof fx.employees.employees)[number];
    const got = await live.ptAt!(e, site, '2027-01-19');
    // Start 06:00: by 05:30, by 06:30, and by 08:00 (outside 07:30-08:30).
    expect(asked).toEqual(['2027-01-19T05:30', '2027-01-19T06:30', '2027-01-19T08:00']);
    // The answer's trips arrive 06:55 to 07:25: none in the 30 min before 05:30, 06:30 or 08:00.
    expect(got).toEqual({ early: null, late: null, at0800: null });
  });

  it('a refused call is SourceUnavailable with the status', async () => {
    const fetch: FetchFn = async () => ({ ok: false, status: 502, json: async () => ({}), text: async () => 'bad gateway' });
    const live = liveCommutes({ apiUrl: 'http://api.test', fetch }, recordedCommutes(fx));
    await expect(live.pareto(e, site)).rejects.toMatchObject({ why: 'error', message: '/api/compare: 502 bad gateway' });
  });
});

describe('saves and the write queue (T9 review)', () => {
  const gate = () => {
    let open!: () => void;
    const p = new Promise<void>((ok) => (open = ok));
    return { p, open };
  };
  const req = (app: { request: (p: string, i: RequestInit) => Response | Promise<Response> }, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': DESK }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

  it("a GET's live save is not undone by a write that fails at the same time", async () => {
    const pin = gate();
    const source: CommuteSource = {
      kind: 'live',
      async forEmployee() {
        await pin.p;
        throw new Error('boom');
      },
      trips: async () => tripsOf(),
      pareto: async () => paretoOf(),
    };
    const applied: string[] = [];
    const store = { ...memoryStore(), apply: async (c: { put: { coll: string; id: string }[] }) => void applied.push(...c.put.map((x) => `${x.coll}/${x.id}`)) };
    const { app, service } = await openApp(fx, { store, commutes: source });
    const write = req(app, 'PUT', '/api/employees/E-0010/location', { location: { lat: 46.53, lon: 6.6 } });
    await new Promise((ok) => setTimeout(ok, 10));
    const read = req(app, 'GET', `/api/employees/${PLAIN}/trips?date=2026-12-10`);
    await new Promise((ok) => setTimeout(ok, 10));
    pin.open();
    expect((await write).status).toBe(500);
    expect(((await (await read).json()) as any).source).toBe('live');
    expect(service.db.get('savedTrips', `${PLAIN}@2026-12-10`)).toBeTruthy();
    expect(applied).toEqual([`savedTrips/${PLAIN}@2026-12-10`]);
    // The failed write left nothing behind.
    expect(service.db.get('employees', 'E-0010')!.home.location).toEqual(fx.employees.employees.find((e) => e.id === 'E-0010')!.home.location);
  });

  it('a list refresh does not hold up other writes', async () => {
    const slow = gate();
    const recorded = recordedCommutes(fx);
    const source: CommuteSource = { kind: 'live', forEmployee: (e, s) => recorded.forEmployee(e, s), trips: async () => tripsOf(), pareto: async () => (await slow.p, paretoOf()) };
    const { app } = await openApp(fx, { commutes: source });
    const bulk = req(app, 'POST', '/api/employees/refresh', { employeeIds: ['E-0001', PLAIN, 'E-0010', 'E-0011', 'E-0012'], what: ['pareto'] });
    await new Promise((ok) => setTimeout(ok, 10));
    const write = await req(app, 'PUT', '/api/employees/E-0010/location', { location: { lat: 46.53, lon: 6.6 } });
    expect(write.status).toBe(200);
    slow.open();
    const out = (await (await bulk).json()) as any[];
    expect(out.map((r) => r.refreshed.length)).toEqual([1, 1, 1, 1, 1]);
    expect((await req(app, 'POST', '/api/employees/refresh', { employeeIds: Array.from({ length: 101 }, () => PLAIN) })).status).toBe(400);
  });

  it('live Pareto: hours a year follow the car minutes; trips filtered from Zurich midnight', async () => {
    const cmp = await paretoOf();
    const out = ownSpace(cmp);
    for (const o of out.options) expect(o.hoursPerYear).toBe(Math.round((o.durationMin * cmp.stamp.tripsPerYear) / 60));
    expect(zurichMidnight('2026-12-09')).toBe(Date.parse('2026-12-08T23:00:00Z'));
    expect(zurichMidnight('2026-07-01')).toBe(Date.parse('2026-06-30T22:00:00Z'));
  });
});
