/**
 * Reports review U0-U4 (Cyprien 14 Dec): parking use over a period, the rounds over the years, the
 * Parking and costs PDF's figures and a car park's own yearly space cost; API and mock agree.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { createFixtureApi, type ParkingUseView, type RoundYearsView } from '@pareto/parking/contract';
import { PARKING_COSTS_SECTIONS } from '@pareto/parking/report/pdf';
import { createApp, openApp } from '../src/app.js';
import { reportData } from '../src/routes/reports.js';
import { readXlsx } from '../../../packages/parking/test/report/readXlsx.js';

const fx = loadFixtures();
const app = createApp(fx);
const as = (user: string) => ({ 'X-Audit-Reason': 'test', 'X-Demo-User': user });
const get = async <T = any>(path: string, user = 'desk-mobility') => {
  const r = await app.request(path, { headers: as(user) });
  return { status: r.status, body: (r.headers.get('content-type') ?? '').includes('json') ? ((await r.json()) as T) : (undefined as T), r };
};

describe('GET /api/reports/parking-use (U0)', () => {
  it('gives each car park its percentiles, days up to yesterday, never above its spaces', async () => {
    const { status, body: v } = await get<ParkingUseView>('/api/reports/parking-use?from=2026-09-01&to=2026-12-31');
    expect(status).toBe(200);
    expect(v.to).toBe('2026-12-08'); // demo today = 9 Dec: a forecast is not use
    expect(v.days).toBeGreaterThan(50);
    expect(v.carParks.length).toBeGreaterThan(0);
    for (const c of v.carParks) {
      const s = c.stats;
      expect(s.median).toBeLessThanOrEqual(s.p85);
      expect(s.p85).toBeLessThanOrEqual(s.p95);
      expect(s.p95).toBeLessThanOrEqual(s.max);
      expect(c.days.length).toBe(v.days);
      for (const d of c.days) {
        expect(d.date >= v.from && d.date <= v.to).toBe(true);
        expect(d.used).toBeLessThanOrEqual(d.spaces);
      }
      expect(c.releases.rebooked).toBeLessThanOrEqual(c.releases.released);
      expect(c.byWeekday.reduce((a, w) => a + w.days, 0)).toBe(v.days);
    }
    expect(v.total.spaces).toBe(v.carParks.reduce((a, c) => a + c.spaces, 0));
  });

  it('filters by site, refuses a bad period or site', async () => {
    const all = (await get<ParkingUseView>('/api/reports/parking-use')).body;
    const site = all.carParks[0]!.siteId;
    const one = (await get<ParkingUseView>(`/api/reports/parking-use?siteId=${site}`)).body;
    expect(one.carParks.every((c) => c.siteId === site)).toBe(true);
    expect((await get('/api/reports/parking-use?from=2026-06-01&to=2026-05-01')).status).toBe(400);
    expect((await get('/api/reports/parking-use?siteId=nowhere')).status).toBe(404);
  });

  it('roles (Q6): mobility manager, HR, finance and the auditor read it; grade only for HR (Q4)', async () => {
    for (const u of ['desk-mobility', 'desk-hr', 'desk-finance', 'desk-audit']) expect((await get(`/api/reports/parking-use`, u)).status, u).toBe(200);
    for (const u of ['desk-reception', 'E-0001']) expect((await get(`/api/reports/parking-use`, u)).status, u).toBeGreaterThanOrEqual(400);
    const by = async (u: string) => (await get<ParkingUseView>('/api/reports/parking-use', u)).body.permitShare.map((g) => g.by);
    expect(await by('desk-hr')).toContain('grade');
    expect(await by('desk-mobility')).not.toContain('grade');
    expect(await by('desk-mobility')).toEqual(expect.arrayContaining(['department', 'contract', 'distance']));
    // Review: a call without a desk user gets no grade either.
    const anon = (await (await app.request('/api/reports/parking-use', { headers: { 'X-Audit-Reason': 'test' } })).json()) as ParkingUseView;
    expect(anon.permitShare.map((g) => g.by)).not.toContain('grade');
  });

  it('days with requests waiting count each day once over the car parks', async () => {
    const v = (await get<ParkingUseView>('/api/reports/parking-use')).body;
    const dates = new Set(v.carParks.flatMap((c) => c.days.filter((d) => d.unmet > 0).map((d) => d.date)));
    expect(v.total.unmetDays).toBe(dates.size);
    expect(v.total.unmetDays).toBeGreaterThanOrEqual(Math.max(0, ...v.carParks.map((c) => c.unmet.days)));
  });

  it('the workbook has the summary, days, months, weekdays and permit share', async () => {
    const r = await app.request('/api/exports/parking-use.xlsx?from=2026-10-01&to=2026-10-31', { headers: as('desk-mobility') });
    expect(r.status).toBe(200);
    const names = readXlsx(new Uint8Array(await r.arrayBuffer())).sheets.map((s) => s.name);
    expect(names).toEqual(['Summary', 'Days', 'Months', 'Weekdays', 'Permit share', 'Notes']);
  });
});

describe('GET /api/rounds/years (U3)', () => {
  it('lists the yearly rounds newest first, granted within capacity', async () => {
    const { status, body } = await get<RoundYearsView>('/api/rounds/years');
    expect(status).toBe(200);
    expect(body.rounds.length).toBeGreaterThan(0);
    const froms = body.rounds.map((r) => r.from);
    expect([...froms].sort().reverse()).toEqual(froms);
    for (const r of body.rounds) {
      if (r.granted !== undefined) expect(r.granted).toBeLessThanOrEqual(r.capacity);
      expect(r.tiers.reduce((a, x) => a + x.granted, 0)).toBeLessThanOrEqual(Math.max(r.granted ?? 0, r.capacity));
    }
    expect((await get('/api/rounds/years', 'desk-reception')).status).toBeGreaterThanOrEqual(400);
  });
});

describe('Parking and costs PDF figures (U1)', () => {
  it('the waitlist counts permit requests only; money per car park; the four sections', async () => {
    const { service: svc } = await openApp(fx);
    const d = reportData(svc, 2026, undefined, true);
    const pk = d.parking!;
    const permitOffers = new Set(svc.db.all('offers').filter((o) => o.type === 'yearlyPermit' || o.type === 'monthlyPermit' || o.type === 'carpool').map((o) => o.id));
    const today = svc.today();
    const waiting = svc.db.all('requests').filter((r) => r.status === 'waitlisted' && permitOffers.has(r.offerId) && (!r.period || r.period.to >= today));
    expect(pk.waitlist).toBe(waiting.length);
    // Per site: the site's own waiting requests only.
    const sites = svc.db.meta.sites.map((s) => s.id);
    const perSite = sites.map((s) => reportData(svc, 2026, s, true).parking!.waitlist);
    expect(perSite.reduce((a, b) => a + b, 0)).toBe(waiting.length);
    expect(pk.use?.carParks.length).toBeGreaterThan(0);
    expect(pk.money?.length).toBe(pk.use!.carParks.length);
    for (const m of pk.money!) {
      expect(m.costChf).toBeLessThanOrEqual(0);
      expect(m.creditsEmptyChf).toBeGreaterThanOrEqual(m.creditsChf); // both negative: empty days are part of the credits
    }
    const r = await app.request('/api/exports/parking-costs.pdf?year=2026', { headers: as('desk-finance') });
    expect(r.status).toBe(200);
    expect(PARKING_COSTS_SECTIONS).toEqual(['Cover', 'Summary', 'Supply and use', 'Costs by cost centre']);
  });
});

describe('yearly space cost per car park (U4)', () => {
  it('a car park may set its own figure, and null gives the company figure back (API and mock)', async () => {
    const { service: svc, app: a } = await openApp(fx);
    const mock = createFixtureApi(fx);
    const company = (await (await a.request('/api/company', { headers: as('desk-mobility') })).json()) as { carParks: any[]; pools: any[] };
    const cp = company.carParks[0]!;
    const pools = company.pools.filter((p) => p.carParkId === cp.id).map(({ id: _i, carParkId: _c, ...p }) => p);
    const { id: _id, ...base } = cp;
    const put = async (spaceYearlyChf: unknown) => {
      const body = { ...base, pools, spaceYearlyChf };
      const r = await a.request(`/api/carparks/${cp.id}`, { method: 'PUT', headers: { ...as('desk-mobility'), 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const m = await mock.handle({ method: 'PUT', url: `/api/carparks/${cp.id}`, headers: as('desk-mobility'), body });
      return { api: r.status, mock: m.status, cp: svc.db.get('carParks', cp.id), mockCp: m.body as { spaceYearlyChf?: number } };
    };
    const set = await put(1800);
    expect(set.api).toBe(200);
    expect(set.cp?.spaceYearlyChf).toBe(1800);
    expect(set.mockCp.spaceYearlyChf).toBe(1800);
    const neg = await put(-5);
    expect([neg.api, neg.mock]).toEqual([400, 400]);
    const cleared = await put(null);
    expect(cleared.api).toBe(200);
    expect(cleared.cp && 'spaceYearlyChf' in cleared.cp).toBe(false);
    expect('spaceYearlyChf' in cleared.mockCp).toBe(false);
  });
});

describe('mock mode answers the same routes (U0, U3)', () => {
  it('parking use and rounds over the years', async () => {
    const mock = createFixtureApi(fx);
    const pu = await mock.handle({ method: 'GET', url: '/api/reports/parking-use?from=2026-11-01&to=2026-11-30', headers: as('desk-mobility'), body: undefined });
    expect(pu.status).toBe(200);
    expect((pu.body as ParkingUseView).carParks.length).toBeGreaterThan(0);
    const ry = await mock.handle({ method: 'GET', url: '/api/rounds/years', headers: as('desk-mobility'), body: undefined });
    expect(ry.status).toBe(200);
    expect((ry.body as RoundYearsView).rounds.length).toBeGreaterThan(0);
    // As the API: a bad period or site is refused.
    expect((await mock.handle({ method: 'GET', url: '/api/reports/parking-use?from=2026-06-01&to=2026-05-01', headers: as('desk-mobility'), body: undefined })).status).toBe(400);
    expect((await mock.handle({ method: 'GET', url: '/api/reports/parking-use?siteId=nowhere', headers: as('desk-mobility'), body: undefined })).status).toBe(404);
    // Same car parks and spaces as the API (the mock state holds less booking history, so use differs).
    const api = (await get<ParkingUseView>('/api/reports/parking-use?from=2026-11-01&to=2026-11-30')).body;
    const m = pu.body as ParkingUseView;
    expect(m.carParks.map((c) => [c.carParkId, c.spaces])).toEqual(api.carParks.map((c) => [c.carParkId, c.spaces]));
    expect(m.to).toBe(api.to);
  });
});
