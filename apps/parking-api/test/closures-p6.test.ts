/**
 * P6: closures with dates, in the API and mock mode. The seeded draft (Renens lot, 12 spaces,
 * 14 to 18 Dec) hits permit holders and bookings; applying it moves who fits and compensates
 * the rest, takes the spaces off occupancy and the daily round, changes the gate list, writes
 * a closure credit to the ledger and a notification per person. Both answer the same.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { closedPerPool, contextFromFixtures, type Closure } from '@pareto/parking';
import { closureOps, type News } from '@pareto/parking/contract';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

function realApi(): { call: Call; app: ReturnType<typeof createApp> } {
  const app = createApp(fx);
  return {
    app,
    call: async (path, user = 'desk-mobility', method = 'GET', body) => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: await res.json() };
    },
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    try {
      const r = await api.handle({ method, url: path, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
      return { status: r.status, body: r.body };
    } catch (e) {
      return { status: (e as { status?: number }).status ?? 500, body: { error: String(e) } };
    }
  };
}

const draft = fx.seed.closures!.find((c) => c.id === 'CL-0001')!;
const body = { carParkId: draft.carParkId, spaces: draft.spaces, from: draft.from, to: draft.to, reason: draft.reason };

describe('closures with dates (P6)', () => {
  it('spreads closed spaces over the pools by size, or puts them in the named pool', () => {
    const per = closedPerPool({ carParkId: 'renens-lot', spaces: 12, from: '2026-12-14', to: '2026-12-18' }, fx.company.pools);
    expect([...per.values()].reduce((a, b) => a + b, 0)).toBe(12);
    expect(per.get('renens-lot-yearly')).toBeGreaterThan(per.get('renens-lot-occasional')!);
    const one = closedPerPool({ carParkId: 'renens-lot', poolIds: ['renens-lot-occasional'], spaces: 5, from: '2026-12-14', to: null }, fx.company.pools);
    expect([...one.entries()]).toEqual([['renens-lot-occasional', 5]]);
  });

  it('refuses a closure that does not fit', async () => {
    const { call } = realApi();
    expect((await call('/api/closures/impact', 'desk-mobility', 'POST', { ...body, spaces: 999 })).status).toBe(400);
    expect((await call('/api/closures/impact', 'desk-mobility', 'POST', { ...body, to: '2026-12-01' })).status).toBe(400);
    expect((await call('/api/closures/impact', 'desk-mobility', 'POST', { ...body, reason: { fr: ' ' } })).status).toBe(400);
    expect((await call('/api/closures', 'desk-hr', 'POST', body)).status).toBe(403);
    expect((await call('/api/closures', 'E-0001', 'GET')).status).toBe(403);
  });

  it('lists who is hit with a fix for each, the same in the API and the mock', async () => {
    const { call } = realApi();
    const mock = mockApi();
    const a = await call('/api/closures/impact?id=CL-0001', 'desk-mobility', 'POST', body);
    const b = await mock('/api/closures/impact?id=CL-0001', 'desk-mobility', 'POST', body);
    expect(a.status).toBe(200);
    expect(b.body).toEqual(a.body);
    const imp = a.body;
    // Working days only, capacity 74 (F1: with 4 fleet spaces) less 12.
    expect(imp.days.map((d: any) => d.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
    expect(imp.days.every((d: any) => d.closed === 12 && d.capacity === 62)).toBe(true);
    // Every yearly space at Renens is held: the closed ones hit permit holders.
    expect(imp.counts.permits).toBeGreaterThan(0);
    // Every hit day has one fix.
    for (const h of imp.hit) {
      const fixed = imp.proposed.filter((f: any) => (f.grantId ?? f.bookingId) === (h.grantId ?? h.bookingId)).flatMap((f: any) => f.dates).sort();
      expect(fixed).toEqual([...h.dates].sort());
    }
    // Permits that could not move are compensated at the company's rate.
    for (const f of imp.proposed.filter((x: any) => x.fix === 'compensate')) expect(f.compensation).toEqual({ kind: 'credit', chfPerDay: 4 });
    expect(imp.counts.moved + imp.counts.compensated).toBeGreaterThanOrEqual(imp.counts.permits);
  });

  it('applying it reduces capacity, changes the gate list, writes credits and notifications', async () => {
    const { call } = realApi();
    const before = (await call('/api/occupancy?carParkId=renens-lot&from=2026-12-14&to=2026-12-14')).body.cells.filter((c: any) => c.part === 'full');
    const imp = (await call('/api/closures/impact?id=CL-0001', 'desk-mobility', 'POST', body)).body;
    const put = await call('/api/closures/CL-0001', 'desk-mobility', 'PUT', { ...body, apply: true });
    expect(put.status).toBe(200);
    expect(put.body.status).toBe('applied');
    expect(put.body.fixes).toEqual(imp.proposed);

    const after = (await call('/api/occupancy?carParkId=renens-lot&from=2026-12-14&to=2026-12-14')).body.cells.filter((c: any) => c.part === 'full');
    const cap = (cs: any[]) => cs.reduce((a, c) => a + c.capacity, 0);
    expect(cap(before) - cap(after)).toBe(12);
    expect(after.reduce((a: number, c: any) => a + (c.closed ?? 0), 0)).toBe(12);
    // No pool holds more than its capacity once the people hit are away.
    for (const c of after) expect(c.granted + c.booked).toBeLessThanOrEqual(c.capacity);

    // The gate list: hit permit holders are off Renens on a hit day, moved ones are where they went.
    const day = '2026-12-14';
    const gate = (await call(`/api/occupancy/gate?carParkId=renens-lot&date=${day}`)).body.rows.map((r: any) => r.employeeId);
    const away = put.body.fixes.filter((f: any) => f.grantId && f.dates.includes(day));
    for (const f of away.filter((x: any) => x.fix !== 'move' || x.to.carParkId !== 'renens-lot')) expect(gate).not.toContain(f.employeeId);
    for (const f of away.filter((x: any) => x.fix === 'move' && x.to.carParkId !== 'renens-lot')) {
      const there = (await call(`/api/occupancy/gate?carParkId=${f.to.carParkId}&date=${day}`)).body.rows.map((r: any) => r.employeeId);
      expect(there).toContain(f.employeeId);
    }

    // Compensated days are credited in December.
    const comp = put.body.fixes.filter((f: any) => f.fix === 'compensate');
    const fin = (await call('/api/finance?month=2026-12')).body;
    const line = fin.lines.find((l: any) => l.kind === 'closureCredit');
    const days = comp.reduce((a: number, f: any) => a + f.dates.length, 0);
    if (days) expect(line.month).toBe(-4 * days);
    else expect(line).toBeUndefined();

    // Each person hit finds the news on Home (P5's notify()), naming nobody else.
    const someone = put.body.fixes[0].employeeId;
    const news = (await call('/api/me/notifications', someone)).body.items.filter((n: any) => n.kind === 'closure');
    expect(news.length).toBeGreaterThan(0);
    expect(news[0].closureId).toBe('CL-0001');
    const listed = (await call('/api/closures?carParkId=renens-lot')).body;
    expect(listed.map((c: any) => c.id)).toContain('CL-0001');

    // Cancelling gives the spaces back.
    expect((await call('/api/closures/CL-0001', 'desk-mobility', 'DELETE')).body.status).toBe('cancelled');
    const back = (await call('/api/occupancy?carParkId=renens-lot&from=2026-12-14&to=2026-12-14')).body.cells.filter((c: any) => c.part === 'full');
    expect(cap(back)).toBe(cap(before));
  });

  it('writes one notification per person hit, in four languages, naming nobody else', () => {
    const ctx = contextFromFixtures(fx, '2026-12-09T10:00:00+01:00');
    const names = new Map(fx.employees.employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`]));
    const stored: { closures: Closure[]; notes: News[] } = { closures: [...fx.seed.closures!], notes: [] };
    let n = 0;
    const ops = closureOps({
      ctx: () => ({ ...ctx, closures: stored.closures }),
      all: () => stored.closures,
      get: (id) => stored.closures.find((c) => c.id === id),
      put: (c) => void (stored.closures = [...stored.closures.filter((x) => x.id !== c.id), c]),
      putBooking: () => {},
      notify: (x) => void stored.notes.push(x),
      newId: (p) => `${p}${++n}`,
      now: () => '2026-12-09T10:00:00+01:00',
      today: () => '2026-12-09',
      nameOf: (id) => names.get(id) ?? id,
      carParkName: (id) => fx.company.carParks.find((c) => c.id === id)?.name ?? id,
      isWorkingDay: (d) => !['0', '6'].includes(String(new Date(`${d}T12:00:00Z`).getUTCDay())),
    });
    const c = ops.update('CL-0001', { ...body, to: body.to!, apply: true }, 'desk-mobility');
    const people = new Set(c.fixes!.map((f) => `${f.employeeId}|${f.grantId ?? f.bookingId}`));
    expect(stored.notes.length).toBe(people.size);
    for (const note of stored.notes) {
      expect(note.kind).toBe('closure');
      expect(note.closureId).toBe('CL-0001');
      for (const l of ['fr', 'en', 'de', 'it'] as const) expect(note.body[l]).toBeTruthy();
      expect(note.body.en).toContain('Resurfacing of row C');
      for (const [id, name] of names) if (id !== note.employeeId) expect(note.body.en).not.toContain(name);
    }
  });

  it('the mock applies the same fixes and shows the same occupancy', async () => {
    const { call } = realApi();
    const mock = mockApi();
    const a = await call('/api/closures/CL-0001', 'desk-mobility', 'PUT', { ...body, apply: true });
    const b = await mock('/api/closures/CL-0001', 'desk-mobility', 'PUT', { ...body, apply: true });
    expect(b.body.fixes).toEqual(a.body.fixes);
    const q = '/api/occupancy?carParkId=renens-lot&from=2026-12-14&to=2026-12-18';
    expect((await mock(q)).body.cells).toEqual((await call(q)).body.cells);
  });
});
