/**
 * Fleet screens (11 Dec): the Fleet screen's header (tiles and Needs you), each vehicle's row label
 * (shape, EV tag, state now with the driver to call, next booking, use against its type's target),
 * and damage that blocks a car stopping new bookings (Q9), in the API and mock mode.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { travelPolicyOf, travelPolicyProblems } from '@pareto/parking';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'desk-mobility', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body };
  };
};
const T = (d: string, h: string) => `2026-12-${d}T${h}:00+01:00`;

describe.each([
  ['api', real],
  ['mock', mock],
])('Fleet screens (%s)', (_, make) => {
  it('gives the header: out, free, off service, counts by type, and what needs the desk', async () => {
    const o = (await make()('/api/fleet/overview')).body;
    expect(o.vehicles).toBe(16);
    expect(o.byShape).toEqual({ car: 8, van: 2, ebike: 5, cargoBike: 1 });
    expect(o.out.count).toBe(5);
    expect(o.out.late).toBe(0);
    expect(o.offService.count).toBe(1);
    expect(o.offService.vehicles[0]).toMatchObject({ vehicleId: 'FV-05', reason: 'damage', until: '2026-12-21T12:00:00+01:00' });
    expect(o.out.count + o.free.count + o.offService.count).toBe(16);
    // Damage: the Corolla first (it blocks the car), with the last driver to ask; then the Zoe.
    const dmg = o.needsYou.filter((n: any) => n.kind === 'damage');
    expect(dmg.map((n: any) => n.vehicleId)).toEqual(['FV-05', 'FV-02']);
    expect(dmg[0]).toMatchObject({ severity: 'blocks', shape: 'car', electric: false, siteName: 'Lausanne HQ', space: 'F5', stopsBookings: false });
    expect(dmg[0].lastTrip.driver.name).toBe(dmg[0].reportedBy.name);
    expect(dmg[0].block).toMatchObject({ status: 'applied' });
    // The Zoe is out: the item says who has it.
    expect(dmg[1].inUse.driver.contact).toBeTruthy();
    // The Zoe's service is planned (block on 16 Dec): nothing due.
    expect(o.needsYou.some((n: any) => n.kind === 'due')).toBe(false);
  });

  it('labels each row the same way in the list and the calendar', async () => {
    const call = make();
    const rows = (await call('/api/fleet/vehicles')).body;
    // Type, then site, then name.
    expect(rows.map((r: any) => r.shape)).toEqual(['car', 'car', 'car', 'car', 'car', 'car', 'car', 'car', 'van', 'van', 'ebike', 'ebike', 'ebike', 'ebike', 'ebike', 'cargoBike']);
    const id3 = rows.find((r: any) => r.vehicle.id === 'FV-01');
    // Booked now and not checked out yet: with the driver all the same.
    expect(id3).toMatchObject({ electric: true, now: { state: 'booked', until: T('09', '17:30') } });
    expect(id3.now.driver.name).toBeTruthy();
    expect(id3.now.driver.contact).toBeTruthy();
    expect(id3.next.from).toBe(T('10', '08:45'));
    expect(rows.find((r: any) => r.vehicle.id === 'FV-09')).toMatchObject({ shape: 'van', electric: true });
    expect(rows.find((r: any) => r.vehicle.id === 'FV-08')).toMatchObject({ electric: false });
    expect(rows.find((r: any) => r.vehicle.id === 'FV-11')).toMatchObject({ electric: false });
    // Free: until the next booking. Off service: until the block ends.
    expect(rows.find((r: any) => r.vehicle.id === 'FV-03').now).toMatchObject({ state: 'free', until: T('10', '07:15') });
    expect(rows.find((r: any) => r.vehicle.id === 'FV-05').now).toMatchObject({ state: 'offService', reason: 'damage', until: '2026-12-21T12:00:00+01:00' });
    // Use against the type's target: cars in % of hours, bikes in trips a day.
    expect(id3.use90).toMatchObject({ measure: 'hours', target: 30, low: false });
    expect(rows.find((r: any) => r.vehicle.id === 'FV-16').use90).toMatchObject({ measure: 'trips', target: 0.2, low: true });
    const cal = (await call('/api/fleet/calendar')).body;
    expect(cal.rows.map((r: any) => r.vehicle.id)).toEqual(rows.map((r: any) => r.vehicle.id));
    expect(cal.rows[0]).toMatchObject({ shape: 'car', electric: true, now: { state: 'booked' } });
    // One day in hours: the Day view.
    const day = (await call('/api/fleet/calendar?from=2026-12-09&to=2026-12-09')).body;
    expect(day.from).toBe('2026-12-09');
    expect(day.rows.find((r: any) => r.vehicle.id === 'FV-12').bars).toHaveLength(1);
  });

  it('stops new bookings on a car with damage that blocks it, until the desk sets a block (Q9)', async () => {
    const call = make();
    const book = (from: string, to: string) => call('/api/fleet/bookings', 'desk-mobility', 'POST', { employeeId: 'E-0001', categoryId: 'large-ev', vehicleId: 'FV-03', from, to, channel: 'phone' });
    const d = await call('/api/fleet/vehicles/FV-03/damage', 'desk-mobility', 'POST', { description: 'Cracked windscreen', severity: 'blocks' });
    expect(d.status).toBeLessThan(300);
    expect((await book(T('15', '09:00'), T('15', '12:00'))).status).toBe(409);
    const o = (await call('/api/fleet/overview')).body;
    const item = o.needsYou.find((n: any) => n.kind === 'damage' && n.vehicleId === 'FV-03');
    expect(item).toMatchObject({ stopsBookings: true, severity: 'blocks' });
    // Blocking damage goes before minor damage.
    expect(o.needsYou.findIndex((n: any) => n.vehicleId === 'FV-03')).toBeLessThan(o.needsYou.findIndex((n: any) => n.vehicleId === 'FV-02'));
    // Held by the damage: off service in the header and on its row, unless someone has it out now.
    const inUse = !!item.inUse;
    expect(o.offService.vehicles.some((v: any) => v.vehicleId === 'FV-03' && v.reason === 'damage' && v.until === null)).toBe(!inUse);
    const row = (await call('/api/fleet/vehicles')).body.find((r: any) => r.vehicle.id === 'FV-03');
    if (!inUse) expect(row.now).toMatchObject({ state: 'offService', reason: 'damage', until: null });
    // Repaired: bookable again.
    expect((await call(`/api/fleet/damage/${d.body.id}/decide`, 'desk-mobility', 'POST', { action: 'repaired' })).status).toBe(200);
    expect((await book(T('15', '09:00'), T('15', '12:00'))).status).toBe(200);
    // Minor damage changes nothing.
    await call('/api/fleet/vehicles/FV-04/damage', 'desk-mobility', 'POST', { description: 'Scratch', severity: 'minor' });
    expect((await call('/api/fleet/bookings', 'desk-mobility', 'POST', { employeeId: 'E-0001', categoryId: 'large-ev', vehicleId: 'FV-04', from: T('16', '09:00'), to: T('16', '12:00'), channel: 'phone' })).status).toBe(200);
  });

  it('gives the vehicle page the same Now line and use as the list', async () => {
    const call = make();
    const d = (await call('/api/fleet/vehicles/FV-01')).body;
    const row = (await call('/api/fleet/vehicles')).body.find((r: any) => r.vehicle.id === 'FV-01');
    expect(d.now).toEqual(row.now);
    expect(d.use90).toEqual(row.use90);
    expect(d).toMatchObject({ shape: row.shape, electric: row.electric });
  });

  it('is desk only', async () => {
    expect((await make()('/api/fleet/overview', 'E-0001')).status).toBe(403);
  });
});

describe('usage targets in the travel policy', () => {
  it('fills tool defaults and refuses bad values', () => {
    expect(travelPolicyOf(null).fleet.usageTarget).toEqual({ car: 30, van: 15, ebike: 0.3, cargoBike: 0.2 });
    const p = travelPolicyOf({ travel: { ...travelPolicyOf(null), fleet: { ...travelPolicyOf(null).fleet, usageTarget: { ebike: 0.5 } } } });
    expect(p.fleet.usageTarget).toMatchObject({ car: 30, ebike: 0.5 });
    expect(travelPolicyProblems({ ...p, fleet: { ...p.fleet, usageTarget: { car: 140 } } }).some((x) => x.includes('usageTarget'))).toBe(true);
  });
});
