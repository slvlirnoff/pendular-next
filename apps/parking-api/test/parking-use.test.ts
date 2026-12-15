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

  it('the workbook has the summary, days, months, weekdays and space share', async () => {
    const r = await app.request('/api/exports/parking-use.xlsx?from=2026-10-01&to=2026-10-31', { headers: as('desk-mobility') });
    expect(r.status).toBe(200);
    const names = readXlsx(new Uint8Array(await r.arrayBuffer())).sheets.map((s) => s.name);
    expect(names).toEqual(['Summary', 'Days', 'Months', 'Weekdays', 'Space share', 'Notes']);
  });
});

describe('GET /api/rounds/years (U3)', () => {
  it('lists the yearly rounds newest first, attributed within capacity', async () => {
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
      expect(m.releaseCreditsEmptyChf).toBeGreaterThanOrEqual(m.releaseCreditsChf); // both negative: empty days are part of the credits
      expect(m.netChf).toBeCloseTo(m.permitFeesChf + m.dayParkingChf + m.visitorChf + m.releaseCreditsChf + m.closureCreditsChf, 1);
      expect('spaceYearlyChf' in m).toBe(false);
    }
    const r = await app.request('/api/exports/parking-costs.pdf?year=2026', { headers: as('desk-finance') });
    expect(r.status).toBe(200);
    expect(PARKING_COSTS_SECTIONS).toEqual(['Cover', 'Summary', 'Supply and use', 'Money and car parks', 'Costs by cost centre']);
  });
});

describe('revenue per car park (Cyprien 14 Dec: no space cost in the tool)', () => {
  it('Finance lists fees, charges and credits per car park; they add up to the parking ledger lines; mock too', async () => {
    const { body: f } = await get<any>('/api/finance?month=2026-11', 'desk-finance');
    expect(f.byCarPark.length).toBeGreaterThan(0);
    expect(f.lines.map((l: any) => l.kind)).not.toContain('rentedSpaces');
    const ytd = (k: string) => f.lines.find((l: any) => l.kind === k)?.yearToDate ?? 0;
    const sum = (k: string) => f.byCarPark.reduce((a: number, r: any) => a + r[k], 0);
    expect(sum('permitFeesChf')).toBeCloseTo(ytd('permitFee'), 0);
    expect(sum('dayParkingChf')).toBeCloseTo(ytd('occasionalFee'), 0);
    expect(sum('releaseCreditsChf')).toBeCloseTo(ytd('releaseCredit'), 0);
    for (const r of f.byCarPark) if (r.spaces) expect(r.perSpaceChf).toBeCloseTo(r.netChf / r.spaces, 1);
    const mock = createFixtureApi(fx);
    const m = (await mock.handle({ method: 'GET', url: '/api/finance?month=2026-11', headers: as('desk-finance'), body: undefined })).body as any;
    expect(m.byCarPark.map((r: any) => r.carParkId)).toEqual(f.byCarPark.map((r: any) => r.carParkId));
    expect(m.lines.map((l: any) => l.kind)).not.toContain('rentedSpaces');
  });

  it('per cost centre, parking (fees less credits) and subsidies are apart and add up to the ledger', async () => {
    const { body: f } = await get<any>('/api/finance?month=2026-11', 'desk-finance');
    const ytd = (ks: string[]) => f.lines.filter((l: any) => ks.includes(l.kind)).reduce((a: number, l: any) => a + l.yearToDate, 0);
    const parking = f.byCostCentre.reduce((a: number, c: any) => a + c.yearToDate, 0);
    const subsidies = f.byCostCentre.reduce((a: number, c: any) => a + (c.subsidies?.yearToDate ?? 0), 0);
    expect(parking).toBeCloseTo(ytd(['permitFee', 'occasionalFee', 'visitorCharge', 'releaseCredit', 'closureCredit']), 0);
    expect(subsidies).toBeCloseTo(ytd(['ptSubsidy', 'bikeSubsidy', 'mobilityBudget']), 0);
    expect(subsidies).toBeLessThan(0);
  });

  it('a car park has no space cost field any more', async () => {
    const { app: a, service: svc } = await openApp(fx);
    const company = (await (await a.request('/api/company', { headers: as('desk-mobility') })).json()) as { carParks: any[]; pools: any[] };
    const cp = company.carParks[0]!;
    expect('spaceYearlyChf' in cp).toBe(false);
    expect(svc.db.all('carParks').some((c) => 'spaceYearlyChf' in c)).toBe(false);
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
