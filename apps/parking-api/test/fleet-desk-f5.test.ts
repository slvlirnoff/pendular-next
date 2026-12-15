/**
 * F5: the fleet desk in the API and mock mode. The calendar and vehicle pages read the demo fleet;
 * taking Ines's car off service on 17 Dec moves her booking to the free Zoe and tells her; the desk
 * books for someone, moves a booking within its category, and turns a damage report into a block.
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
])('F5 fleet desk (%s)', (_, make) => {
  it('shows the week: every vehicle, bars, tiles, where fleet cars park', async () => {
    const call = make();
    const c = await call('/api/fleet/calendar');
    expect(c.status).toBe(200);
    expect(c.body.from).toBe('2026-12-07');
    expect(c.body.to).toBe('2026-12-11');
    expect(c.body.rows).toHaveLength(16);
    const corolla = c.body.rows.find((r: any) => r.vehicle.id === 'FV-05');
    expect(corolla.bars.some((b: any) => b.kind === 'block' && b.look === 'offService')).toBe(true);
    expect(c.body.tiles.offService.count).toBeGreaterThanOrEqual(1);
    expect(c.body.tiles.needsYou.damage).toBe(2);
    expect(c.body.spacesText.params.list).toContain('F1');
    const next = await call('/api/fleet/calendar?from=2026-12-14&to=2026-12-18&siteId=renens');
    expect(next.body.rows.every((r: any) => r.vehicle.siteId === 'renens')).toBe(true);
    expect((await call('/api/fleet/calendar', 'E-0001')).status).toBe(403);
  });

  it('lists vehicles and opens one with its blocks, damage and last trips', async () => {
    const call = make();
    const rows = await call('/api/fleet/vehicles');
    expect(rows.body.find((r: any) => r.vehicle.id === 'FV-05').now.state).toBe('offService');
    const d = await call('/api/fleet/vehicles/FV-05');
    expect(d.body.blocks.map((b: any) => b.id)).toContain('VB-0001');
    expect(d.body.damage.map((x: any) => x.id)).toContain('DR-0001');
    expect(d.body.lastTrips.length).toBeGreaterThan(0);
    expect((await call('/api/fleet/vehicles/FV-99')).status).toBe(404);
  });

  it("takes Ines's car off on 17 Dec: her booking moves to the free Zoe and she is told", async () => {
    const call = make();
    const body = { vehicleId: 'FV-01', from: T('17', '07:00'), to: T('18', '18:00'), reason: 'service', note: 'Garage' };
    const imp = await call('/api/fleet/blocks/impact', 'desk-mobility', 'POST', body);
    expect(imp.status).toBe(200);
    const ines = imp.body.clashes.find((x: any) => x.booking.id === 'FB-00442');
    expect(ines.who.name).toMatch(/Ines/);
    expect(ines.proposed).toEqual({ bookingId: 'FB-00442', action: 'move', toVehicleId: 'FV-02' });
    expect((await call('/api/fleet/blocks', 'desk-finance', 'POST', { ...body, apply: true })).status).toBe(403);
    const made = await call('/api/fleet/blocks', 'desk-mobility', 'POST', { ...body, apply: true });
    expect(made.status).toBe(200);
    expect(made.body.status).toBe('applied');
    const week = await call('/api/fleet/calendar?from=2026-12-14&to=2026-12-18');
    const zoe = week.body.rows.find((r: any) => r.vehicle.id === 'FV-02');
    expect(zoe.bars.find((b: any) => b.id === 'FB-00442').look).toBe('moved');
    const home = await call('/api/me/notifications', 'E-0001');
    expect(JSON.stringify(home.body)).toContain('Renault Zoe');
    // Ending it now: a block not started is cancelled.
    const gone = await call(`/api/fleet/blocks/${made.body.id}`, 'desk-mobility', 'DELETE');
    expect(gone.body.status).toBe('cancelled');
  });

  it('a saved draft is applied later from its row (sim world 1, T-004)', async () => {
    const call = make();
    const body = { vehicleId: 'FV-01', from: T('17', '07:00'), to: T('18', '18:00'), reason: 'service', note: 'Garage' };
    const draft = await call('/api/fleet/blocks', 'desk-fleet', 'POST', body);
    expect(draft.body.status).toBe('draft');
    const imp = await call(`/api/fleet/blocks/impact?id=${draft.body.id}`, 'desk-fleet', 'POST', body);
    expect(imp.body.clashes.map((c: any) => c.booking.id)).toContain('FB-00442');
    const applied = await call(`/api/fleet/blocks/${draft.body.id}`, 'desk-fleet', 'PUT', { ...body, note: 'Confirmed', apply: true });
    expect(applied.status).toBe(200);
    expect(applied.body).toMatchObject({ id: draft.body.id, status: 'applied', note: 'Confirmed' });
    const week = await call('/api/fleet/calendar?from=2026-12-14&to=2026-12-18');
    expect(week.body.rows.find((r: any) => r.vehicle.id === 'FV-02').bars.find((b: any) => b.id === 'FB-00442').look).toBe('moved');
  });

  it('books for someone, moves within the category only, cancels', async () => {
    const call = make();
    const b = await call('/api/fleet/bookings', 'desk-mobility', 'POST', { employeeId: 'E-0001', categoryId: 'large-ev', from: T('15', '09:00'), to: T('15', '12:00'), channel: 'phone' });
    expect(b.status).toBe(200);
    expect(b.body.madeBy.channel).toBe('phone');
    expect(['FV-03', 'FV-04']).toContain(b.body.vehicleId);
    const other = b.body.vehicleId === 'FV-03' ? 'FV-04' : 'FV-03';
    expect((await call(`/api/fleet/bookings/${b.body.id}`, 'desk-mobility', 'PUT', { vehicleId: 'FV-05' })).status).toBe(400);
    const moved = await call(`/api/fleet/bookings/${b.body.id}`, 'desk-mobility', 'PUT', { vehicleId: other });
    if (moved.status === 200) expect(moved.body.moved[0].fromVehicleId).toBe(b.body.vehicleId);
    else expect(moved.status).toBe(409);
    expect((await call('/api/fleet/bookings', 'desk-mobility', 'POST', { employeeId: 'E-0001', categoryId: 'ebike', from: T('15', '09:00'), to: T('15', '09:30') })).status).toBe(400);
    const c = await call(`/api/fleet/bookings/${b.body.id}`, 'desk-mobility', 'DELETE');
    expect(c.body.status).toBe('cancelled');
  });

  it('turns the Zoe scratch into a block, then marks it repaired', async () => {
    const call = make();
    const d = await call('/api/fleet/damage/DR-0002/decide', 'desk-mobility', 'POST', { action: 'block', block: { from: T('21', '07:00'), to: T('21', '18:00'), reason: 'damage', apply: true } });
    expect(d.status).toBe(200);
    expect(d.body.blockId).toBeTruthy();
    const blocks = await call('/api/fleet/blocks?vehicleId=FV-02');
    expect(blocks.body.find((b: any) => b.id === d.body.blockId).damageId).toBe('DR-0002');
    const r = await call('/api/fleet/damage/DR-0002/decide', 'desk-mobility', 'POST', { action: 'repaired' });
    expect(r.body.status).toBe('repaired');
    const after = await call('/api/fleet/blocks?vehicleId=FV-02');
    expect(after.body.find((b: any) => b.id === d.body.blockId).status).toBe('cancelled');
    const nd = await call('/api/fleet/vehicles/FV-11/damage', 'desk-mobility', 'POST', { description: 'Loose mudguard', severity: 'minor' });
    expect(nd.body.status).toBe('open');
    // New ids never take a demo record's (the store's counters start below the fleet file's ids).
    expect(nd.body.id).not.toBe('DR-0001');
    const corolla = await call('/api/fleet/vehicles/FV-05');
    expect(corolla.body.blocks.map((b: any) => b.id)).toContain('VB-0001');
    expect(corolla.body.damage.map((x: any) => x.id)).toContain('DR-0001');
  });

  it('refuses to retire a vehicle that still has bookings, and a bad week', async () => {
    const call = make();
    const v = (await call('/api/fleet/vehicles/FV-01')).body.vehicle;
    const { id: _i, ...body } = v;
    expect((await call('/api/fleet/vehicles/FV-01', 'desk-mobility', 'PUT', { ...body, status: 'retired' })).status).toBe(409);
    expect((await call('/api/fleet/calendar?from=2026-13-40')).status).toBe(400);
  });
});
