/**
 * Usage simulation run 3 (Marc Jaquet, fleet manager): the vehicle page says who entered an
 * off-service period and a damage report, names people with their number and site (two Jonas
 * Weber), shows damage found after a trip on that trip's line, lets the desk correct an open
 * report, says plainly when the only replacement is at the other site, and books one vehicle
 * for a trip of several days.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'desk-fleet', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'desk-fleet', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body };
  };
};
const T = (d: string, h: string) => `2026-12-${d}T${h}:00+01:00`;

describe.each([
  ['api', real],
  ['mock', mock],
])('Run 3 fleet findings (%s)', (_, make) => {
  it('says who entered the Corolla off-service period, and which Jonas Weber reported the damage', async () => {
    const call = make();
    const d = await call('/api/fleet/vehicles/FV-05');
    expect(d.status).toBe(200);
    expect(d.body.blockFacts['VB-0001']).toEqual({ byName: 'Claire Dubois', at: '2026-12-08T18:10:00+01:00' });
    const who = d.body.damageFacts['DR-0001'].who;
    expect(who).toMatchObject({ id: 'E-0018', name: 'Jonas Weber' });
    expect(who.siteName).toBeTruthy();
    // Every trip line names the driver's site (and the id is there to show).
    for (const x of d.body.lastTrips) expect(x.who.siteName, x.bookingId).toBeTruthy();
  });

  it('a desk report names the desk user; it can be corrected while open, and says who closed it', async () => {
    const call = make();
    const nd = await call('/api/fleet/vehicles/FV-11/damage', 'desk-fleet', 'POST', { description: 'Loose mudguard', severity: 'minor' });
    expect(nd.status).toBe(200);
    expect(nd.body.enteredBy).toBe('desk-fleet');
    const fixed = await call(`/api/fleet/damage/${nd.body.id}`, 'desk-fleet', 'PUT', { description: 'Loose rear mudguard', severity: 'blocks' });
    expect(fixed.status).toBe(200);
    expect(fixed.body).toMatchObject({ description: 'Loose rear mudguard', severity: 'blocks' });
    expect(fixed.body.corrections).toHaveLength(1);
    expect(fixed.body.corrections[0]).toMatchObject({ by: 'desk-fleet', description: 'Loose mudguard', severity: 'minor' });
    expect((await call(`/api/fleet/damage/${nd.body.id}`, 'desk-fleet', 'PUT', { description: ' ' })).status).toBe(400);
    expect((await call(`/api/fleet/damage/${nd.body.id}`, 'desk-finance', 'PUT', { description: 'x' })).status).toBe(403);
    await call(`/api/fleet/damage/${nd.body.id}/decide`, 'desk-fleet', 'POST', { action: 'noted' });
    expect((await call(`/api/fleet/damage/${nd.body.id}`, 'desk-fleet', 'PUT', { description: 'again' })).status).toBe(409);
    const v = await call('/api/fleet/vehicles/FV-11');
    expect(v.body.damageFacts[nd.body.id]).toMatchObject({ enteredBy: 'Marc Jaquet', closedBy: 'Marc Jaquet', corrections: [{ byName: 'Marc Jaquet', description: 'Loose mudguard' }] });
    expect((await call('/api/fleet/damage/DR-9999', 'desk-fleet', 'PUT', { description: 'x' })).status).toBe(404);
  });

  it("the Zoe scratch logged by the desk shows on the last trip before it, not 'no damage'", async () => {
    const call = make();
    const d = await call('/api/fleet/vehicles/FV-02');
    const scratch = d.body.damage.find((x: any) => x.id === 'DR-0002');
    const lines = d.body.lastTrips.filter((x: any) => x.damageAfter?.some((a: any) => a.id === 'DR-0002'));
    expect(lines).toHaveLength(1);
    const line = lines[0];
    expect(Date.parse(line.to)).toBeLessThanOrEqual(Date.parse(scratch.at));
    // It is the last trip that ended before the scratch was logged.
    const before = d.body.lastTrips.filter((x: any) => Date.parse(x.to) <= Date.parse(scratch.at));
    expect(before.every((x: any) => Date.parse(x.to) <= Date.parse(line.to))).toBe(true);
  });

  it('a replacement only at the other site is flagged with that site', async () => {
    const call = make();
    // Both HQ small EVs booked on 22 Dec morning (the ID.3 and the Zoe), then the Zoe goes off service.
    const w = { categoryId: 'small-ev', from: T('22', '09:00'), to: T('22', '12:00'), channel: 'phone' };
    expect((await call('/api/fleet/bookings', 'desk-fleet', 'POST', { ...w, employeeId: 'E-0001', vehicleId: 'FV-01' })).status).toBe(200);
    const zoe = await call('/api/fleet/bookings', 'desk-fleet', 'POST', { ...w, employeeId: 'E-0018', vehicleId: 'FV-02' });
    expect(zoe.status).toBe(200);
    const imp = await call('/api/fleet/blocks/impact', 'desk-fleet', 'POST', { vehicleId: 'FV-02', from: T('22', '07:00'), to: T('22', '18:00'), reason: 'service' });
    const c = imp.body.clashes.find((x: any) => x.booking.id === zoe.body.id);
    // The only free small EV is the Fiat 500e at Renens: proposed, and flagged with its site.
    expect(c.proposed).toMatchObject({ action: 'move', toVehicleId: 'FV-07' });
    const fiat = c.moveTo.find((m: any) => m.vehicleId === 'FV-07');
    expect(fiat.sameSite).toBe(false);
    expect(c.proposedOtherSite).toBe(fiat.siteName);
    expect(c.who).toMatchObject({ id: 'E-0018', name: 'Jonas Weber' });
    // A same-site replacement has no flag: free the ID.3 and ask again.
    const own = (await call('/api/fleet/vehicles/FV-01')).body.upcoming.find((b: any) => b.from === T('22', '09:00'));
    await call(`/api/fleet/bookings/${own.id}`, 'desk-fleet', 'DELETE');
    const imp2 = await call('/api/fleet/blocks/impact', 'desk-fleet', 'POST', { vehicleId: 'FV-02', from: T('22', '07:00'), to: T('22', '18:00'), reason: 'service' });
    const c2 = imp2.body.clashes.find((x: any) => x.booking.id === zoe.body.id);
    expect(c2.proposed.toVehicleId).toBe('FV-01');
    expect(c2.proposedOtherSite).toBeUndefined();
  });

  it('books the Dacia Jogger for three days in one booking', async () => {
    const call = make();
    const body = { employeeId: 'E-0001', categoryId: 'estate', vehicleId: 'FV-08', from: T('14', '07:00'), to: T('16', '19:00'), channel: 'phone', purpose: 'Bernexpo' };
    const elsewhere = await call('/api/fleet/bookings', 'desk-fleet', 'POST', body);
    expect(elsewhere.status).toBe(409);
    expect(elsewhere.body.error).toBe('vehicleOtherSite');
    const b = await call('/api/fleet/bookings', 'desk-fleet', 'POST', { ...body, otherSiteOk: true });
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({ vehicleId: 'FV-08', from: T('14', '07:00'), to: T('16', '19:00') });
    // Longer than the policy's longest booking (3 days): refused.
    expect((await call('/api/fleet/bookings', 'desk-fleet', 'POST', { ...body, vehicleId: 'FV-10', categoryId: 'large-ev', from: T('21', '07:00'), to: T('24', '19:00'), otherSiteOk: true })).status).toBe(400);
  });
});
