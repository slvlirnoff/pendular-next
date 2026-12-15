/**
 * R4: mock mode (?mock=1, the fixture API in the browser) and the parking API show the same
 * numbers for the same scenario: occupancy, quota days, spaces left, the desk's first screen.
 * Mock mode keeps a banner ("Demo data (offline)"); this test keeps its figures honest.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Call = <T = any>(path: string, user?: string, method?: string, body?: unknown) => Promise<T>;

function realApi(): Call {
  const app = createApp(fx);
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return (await res.json()) as any;
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (path, user = 'desk-mobility', method = 'GET', body) => (await api.handle({ method, url: path, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) })).body as any;
}

const today = fx.company.demoToday;
const DANIEL_QUOTA = fx.seed.requests.find((r) => r.inbox.includes('quota'))!.id;

describe('mock mode shows the API’s numbers (R4)', () => {
  const api = realApi();
  const mock = mockApi();

  it('occupancy cells of this week', async () => {
    for (const cp of fx.company.carParks.map((c) => c.id)) {
      const path = `/api/occupancy?carParkId=${cp}&from=2026-11-09&to=2026-12-11`; // the desk's last 4 weeks and this week
      const [a, m] = await Promise.all([api<any>(path), mock<any>(path)]);
      expect(m.cells, cp).toEqual(a.cells);
    }
  });

  it('the climate report (cat. 7, cat. 6, fleet vehicles, splits, policy) and the modal split', async () => {
    for (const path of ['/api/reports/climate?year=2026', '/api/reports/climate?year=2026&siteId=lausanne-hq']) {
      const [a, m] = await Promise.all([api<any>(path), mock<any>(path)]);
      expect(a.commuting.tCo2e, path).toBeGreaterThan(0);
      expect(m, path).toEqual(a);
    }
    const [a, m] = await Promise.all([api<any>('/api/modal-split'), mock<any>('/api/modal-split')]);
    expect(m.observedSplit).toEqual(a.observedSplit);
  });

  it('Finance per cost centre: parking, pool vehicles and claims', async () => {
    const path = `/api/finance?month=${today.slice(0, 7)}`;
    const [a, m] = await Promise.all([api<any>(path), mock<any>(path)]);
    expect(a.byCostCentre.length).toBeGreaterThan(0);
    expect(m.byCostCentre).toEqual(a.byCostCentre);
    expect(m.mobility).toEqual(a.mobility);
  });

  it('the desk’s first screen: occupancy today', async () => {
    const [a, m] = await Promise.all([api<any>('/api/desk/inbox'), mock<any>('/api/desk/inbox')]);
    expect(m.stats.occupancyToday).toEqual(a.stats.occupancyToday);
  });

  it('quota days on the desk card', async () => {
    const [a, m] = await Promise.all([api<any>(`/api/requests/${DANIEL_QUOTA}`), mock<any>(`/api/requests/${DANIEL_QUOTA}`)]);
    expect(m.task.quotaDays).toEqual(a.task.quotaDays);
    // I7: each day says how many others wait for a space that day.
    for (const q of a.task.quotaDays) expect(typeof q.waiting).toBe('number');
  });

  it('spaces left on the employee’s Book screen, and the same count on the desk', async () => {
    const daniel = fx.seed.requests.find((r) => r.id === DANIEL_QUOTA)!;
    const month = today.slice(0, 7);
    const [a, m] = await Promise.all([api<any>(`/api/me/calendar?month=${month}`, daniel.employeeId), mock<any>(`/api/me/calendar?month=${month}`, daniel.employeeId)]);
    // Public holidays are closed on the API only (mock mode knows weekends; holidays per canton come with C1).
    const open = new Set(a.days.filter((d: any) => d.book.state !== 'closed').map((d: any) => d.date));
    const left = (c: any) => c.days.filter((d: any) => open.has(d.date)).map((d: any) => [d.date, d.book.state, d.book.left]);
    expect(left(m)).toEqual(left(a));
    expect(m.quota).toEqual(a.quota);
    // The desk's quota card says the same "free" as the employee's "left" (run 2: 50 vs 63).
    const desk = await api<any>(`/api/requests/${DANIEL_QUOTA}`);
    for (const q of desk.task.quotaDays) expect(q.free, q.date).toBe(a.days.find((d: any) => d.date === q.date).book.left);
  });

  it('the employee’s first screen: what each day holds (Ines, Léa)', async () => {
    for (const id of ['E-0001', 'E-0002']) {
      const [a, m] = await Promise.all([api<any>('/api/me/home', id), mock<any>('/api/me/home', id)]);
      const days = (h: any) => h.days.map((d: any) => [d.date, d.holding.kind, [...d.actions].sort()]);
      expect(days(m), id).toEqual(days(a));
      // The car chip reads the Pareto trip: the same minutes on both (S-04).
      const [ca, cm] = await Promise.all([api<any>('/api/me/commute', id), mock<any>('/api/me/commute', id)]);
      const car = (c: any) => c.pareto?.options.find((o: any) => o.kind === 'car');
      expect(car(cm)?.durationMin, id).toBe(car(ca)?.durationMin);
      // …and the stored commute: chip, trip span and record say the same minutes.
      const c = car(ca);
      if (c && ca.record?.modes.car) {
        expect(c.durationMin, id).toBe(ca.record.modes.car.minutes);
        expect(Math.round((Date.parse(c.itinerary.arrival) - Date.parse(c.itinerary.departure)) / 60000), id).toBe(c.durationMin);
      }
    }
  });
});

describe('what-if: who is affected (R4, B8-01)', () => {
  it('fewer spaces never takes the space of a reduced-mobility holder', async () => {
    const api = realApi();
    const r = await api<any>('/api/finance/whatif', 'desk-mobility', 'POST', { spacesPct: -10 });
    const ids = new Set(r.people.map((p: any) => p.employeeId));
    expect(r.permitsLost).toBeGreaterThan(0);
    expect(ids.size).toBe(r.permitsLost);
    expect(ids.has('E-0003')).toBe(false); // Marco, reduced mobility
  });

  it('every affected person has a name in the staff list, past the first 500 rows', async () => {
    const api = realApi();
    const r = await api<any>('/api/finance/whatif', 'desk-mobility', 'POST', { spacesPct: -10 });
    const names = new Map<string, string>();
    for (let page = 1; page < 10; page++) {
      const p = await api<any>(`/api/employees?pageSize=500&page=${page}`);
      for (const row of p.rows) names.set(row.id, row.name);
      if (names.size >= p.total) break;
    }
    for (const p of r.people) expect(names.get(p.employeeId), p.employeeId).toBeTruthy();
  });
});

describe('what-if: price change in CHF (run 5 F-02)', () => {
  it('a step adds to each holder\'s own price, and the revenue line agrees with the holders', async () => {
    const api = realApi();
    const up = await api<any>('/api/finance/whatif', 'desk-mobility', 'POST', { permitPriceChangeChf: 10 });
    const holders = up.priceHolders.reduce((a: number, x: any) => a + x.holders, 0);
    expect(holders).toBeGreaterThan(0);
    for (const x of up.priceHolders) expect(x.monthlyChangeChf).toBe(10);
    expect(up.revenueChangeChf).toBeCloseTo(holders * 10 * 12, 2);
    // A price never goes below 0: a cut bigger than any price loses each holder's own price only.
    const down = await api<any>('/api/finance/whatif', 'desk-mobility', 'POST', { permitPriceChangeChf: -100000 });
    const lost = down.priceHolders.reduce((a: number, x: any) => a + x.monthlyChangeChf * x.holders * 12, 0);
    expect(down.revenueChangeChf).toBeCloseTo(lost, 0);
  });
});

describe('server formats follow the demo clock (R4)', () => {
  it('a date in the demo year has no year, whatever the real date', async () => {
    const { fmtDate } = await import('@pareto/parking/format');
    const api = realApi();
    // A clock a few weeks into the next year: the API runs every daily round up to it, so a
    // clock years ahead (2031) took ~50 s and timed out under load.
    await api('/api/demo/clock', 'desk-mobility', 'POST', { now: '2027-01-12T10:00:00+01:00' });
    await api('/api/demo/clock');
    expect(fmtDate('2027-03-05', 'en')).toBe('5 Mar');
    expect(fmtDate('2026-12-09', 'en')).toBe('9 Dec 2026');
  });
});
