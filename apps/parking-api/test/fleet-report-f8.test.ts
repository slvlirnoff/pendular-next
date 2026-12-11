/**
 * F8: the fleet and travel report (A18) and the Scope 3 category 6 workbook, in the API and mock
 * mode: Sep to Nov by default, trips by mode, booked share per vehicle (e-bikes as one row), the
 * idle cars with a move to suggest, destinations, the 14 permit holders who drive to customers,
 * and what each cost centre was charged.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { readXlsx } from '../../../packages/parking/test/report/readXlsx.js';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any; bytes?: Uint8Array };
type Call = (path: string, user?: string) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'desk-mobility') => {
    const res = await app.request(path, { headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': user } });
    if (res.headers.get('content-type')?.includes('spreadsheet')) return { status: res.status, body: null, bytes: new Uint8Array(await res.arrayBuffer()) };
    return { status: res.status, body: await res.json() };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'desk-mobility') => {
    const r = await api.handle({ method: 'GET', url, headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': user }, body: undefined });
    return r.body instanceof Uint8Array ? { status: r.status, body: null, bytes: r.body } : { status: r.status, body: r.body };
  };
};

describe.each([
  ['api', real],
  ['mock', mock],
])('F8 fleet report (%s)', (_, make) => {
  it('reports the last three full months by default', async () => {
    const call = make();
    const r = (await call('/api/reports/fleet')).body;
    expect([r.from, r.to]).toEqual(['2026-09-01', '2026-11-30']);
    expect(r.trips).toBeGreaterThan(800);
    expect(r.byMode.reduce((a: number, m: any) => a + m.trips, 0)).toBe(r.trips);
    expect(r.byMode[0].mode).toBe('pt');
    expect(r.headline.key).toBe('fleetReport.headlineUnder');
    expect(r.co2Kg).toBeGreaterThan(0);
    // Nothing before September in the demo: no change to show.
    expect(r.co2ChangePct).toBeNull();
    expect(r.costChf.fleet).toBeGreaterThan(0);
    expect(r.costChf.claims).toBeGreaterThan(0);
    expect(r.video.trips).toBeGreaterThan(0);
    expect(r.video.savedMin).toBeGreaterThan(0);
  });

  it('shows each vehicle against its type\'s target, type totals, and a car to move', async () => {
    const r = (await make()('/api/reports/fleet')).body;
    // Fleet screens (11 Dec): every e-bike on its own row, with its site and use in trips a day.
    const bikes = r.byVehicle.filter((v: any) => v.kind === 'ebike');
    expect(bikes).toHaveLength(5);
    expect(bikes.every((b: any) => b.vehicleId && b.shape === 'ebike' && b.use.measure === 'trips' && b.use.target === 0.3 && b.siteName)).toBe(true);
    const fiat = r.byVehicle.find((v: any) => v.vehicleId === 'FV-07');
    expect(fiat).toMatchObject({ shape: 'car', electric: true, siteName: 'Renens' });
    expect(fiat.use).toMatchObject({ measure: 'hours', target: 30, low: true });
    expect(r.byVehicle.find((v: any) => v.vehicleId === 'FV-06')).toMatchObject({ shape: 'van', electric: true });
    expect(r.byVehicle.find((v: any) => v.vehicleId === 'FV-05')).toMatchObject({ shape: 'car', electric: false });
    // Grouped by shape: cars, vans, e-bikes, cargo bike.
    expect(r.byShape.map((x: any) => x.shape)).toEqual(['car', 'van', 'ebike', 'cargoBike']);
    expect(r.byShape.find((x: any) => x.shape === 'car')).toMatchObject({ count: 8, measure: 'hours', target: 30 });
    expect(r.byShape.reduce((a: number, x: any) => a + x.count, 0)).toBe(r.byVehicle.length);
    expect(r.idleText.key).toBe('fleetReport.underMove');
    expect(r.idleText.params).toMatchObject({ vehicle: 'Fiat 500e', site: 'Lausanne HQ' });
    expect(r.headline.params.n).toBe(r.byVehicle.filter((v: any) => v.use.low).length);
    expect(r.bookedPct).toBeGreaterThan(0);
    // Damage reported and days lost off service.
    expect(r.damage).toMatchObject({ reports: expect.any(Number), daysLost: { damage: expect.any(Number) } });
    expect(r.outOfService.every((o: any) => o.shape && o.siteName)).toBe(true);
  });

  it('lists destinations and the permit holders who drive to customers', async () => {
    const r = (await make()('/api/reports/fleet')).body;
    expect(r.destinations[0]).toMatchObject({ label: 'Yverdon-les-Bains' });
    expect(r.destinations.every((d: any, i: number) => i === 0 || r.destinations[i - 1].trips >= d.trips)).toBe(true);
    expect(r.permitDrivers).toMatchObject({ count: 14, minTrips: 4 });
    expect(r.permitDrivers.employeeIds).toContain('E-0013');
    expect(r.byCostCentre.reduce((a: number, l: any) => a + l.fleetChf, 0)).toBeCloseTo(r.costChf.fleet, 1);
    expect(r.byCostCentre.reduce((a: number, l: any) => a + l.claimsChf, 0)).toBeCloseTo(r.costChf.claims, 1);
  });

  it('filters by site and period, refuses bad dates, and is for the desk only', async () => {
    const call = make();
    const all = (await call('/api/reports/fleet?from=2026-10-01&to=2026-10-31')).body;
    const renens = (await call('/api/reports/fleet?from=2026-10-01&to=2026-10-31&siteId=renens')).body;
    expect(renens.trips).toBeLessThan(all.trips);
    expect(renens.byVehicle.every((v: any) => v.vehicleId === null || ['FV-07', 'FV-08', 'FV-09', 'FV-10', 'FV-15'].includes(v.vehicleId))).toBe(true);
    // November against October: the change shows.
    expect((await call('/api/reports/fleet?from=2026-11-01&to=2026-11-30')).body.co2ChangePct).not.toBeNull();
    expect((await call('/api/reports/fleet?from=2026-10-31&to=2026-10-01')).status).toBe(400);
    expect((await call('/api/reports/fleet?from=yesterday')).status).toBe(400);
    expect((await call('/api/reports/fleet?from=2026-02-31&to=2026-03-10')).status).toBe(400);
    expect((await call('/api/reports/fleet?from=0001-01-01&to=9999-12-31')).status).toBe(400);
    expect((await call('/api/reports/fleet?siteId=nowhere')).status).toBe(404);
    expect((await call('/api/reports/fleet', 'E-0001')).status).toBe(403);
    expect((await call('/api/reports/fleet', 'desk-hr')).status).toBe(200);
  });

  it('lists the employees of the report in A6', async () => {
    const call = make();
    const ids = (await call('/api/reports/fleet')).body.permitDrivers.employeeIds as string[];
    const l = (await call(`/api/employees?ids=${ids.join(',')}&pageSize=50`)).body;
    expect(l.total).toBe(14);
    expect(l.rows.every((r: any) => r.holds.includes('permit'))).toBe(true);
  });

  it('downloads the Scope 3 category 6 workbook', async () => {
    const call = make();
    const x = await call('/api/exports/scope3-cat6.xlsx?year=2026');
    expect(x.status).toBe(200);
    const book = readXlsx(x.bytes!).sheets;
    expect(book.map((s) => s.name)).toEqual(['Scope 3 cat 6', 'Scope 1-2 pool vehicles', 'Trips', 'By cost centre', 'Factors', 'Notes']);
    const trips = book.find((s) => s.name === 'Trips')!;
    expect(trips.rows.length).toBeGreaterThan(1000);
    expect((await call('/api/exports/scope3-cat6.xlsx?year=20x6')).status).toBe(400);
  });
});
