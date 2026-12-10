/** F10 fixes: vehicle admin (clear a field, numbers), who may add company places, demo trip times; API and mock alike. */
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
    const text = await res.text();
    return { status: res.status, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'desk-mobility', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body };
  };
};

describe.each([
  ['api', real],
  ['mock', mock],
])('F10 fleet fixes (%s)', (_, make) => {
  it('the desk changes a vehicle: a field sent as null is cleared, a price that is not a number is refused', async () => {
    const call = make();
    const v = (await call('/api/fleet/vehicles/FV-02')).body.vehicle;
    expect(v.mfkDue).toBeTruthy();
    const { id: _id, odometerKm: _o, energyPct: _e, bookableByText: _b, ...body } = v;
    const put = await call('/api/fleet/vehicles/FV-02', 'desk-mobility', 'PUT', { ...body, mfkDue: null, note: null, tyres: null });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.mfkDue).toBeUndefined();
    expect('note' in put.body).toBe(false);
    expect((await call('/api/fleet/vehicles/FV-02')).body.vehicle.mfkDue).toBeUndefined();
    expect((await call('/api/fleet/vehicles/FV-02', 'desk-mobility', 'PUT', { ...body, internalPrice: { perKmChf: null } })).status).toBe(400);
    expect((await call('/api/fleet/vehicles', 'desk-mobility', 'POST', { ...body, name: 'Test', internalPrice: { perKmChf: '0.45' } })).status).toBe(400);
  });

  it('HR decides claims but does not add company places; the mobility desk does', async () => {
    const call = make();
    const place = { name: 'F10 test place', address: 'Bundesplatz 3', town: 'Bern', kind: 'customer', location: { lat: 46.948, lon: 7.447 } };
    expect((await call('/api/places', 'desk-hr', 'POST', place)).status).toBe(403);
    const ok = await call('/api/places', 'desk-mobility', 'POST', place);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
});

describe.each([
  ['api', real],
  ['mock', mock],
])('Fleet To do (%s)', (_, make) => {
  it('lists each task with its vehicle; a service already planned is not due', async () => {
    const call = make();
    const c = (await call('/api/fleet/calendar?from=2026-12-07&to=2026-12-11')).body;
    const items = c.tiles.needsYou.items;
    expect(items.filter((i: any) => i.kind === 'damage').length).toBe(c.tiles.needsYou.damage);
    expect(items.length).toBe(c.tiles.needsYou.count);
    // The Zoe's service on 16 Dec is booked (VB-0002), so nothing is asked about it.
    expect(items.some((i: any) => i.vehicleName === 'Renault Zoe' && i.kind === 'due')).toBe(false);
    // Overdue by km reads as overdue, never a negative distance.
    const v = (await call('/api/fleet/vehicles/FV-03')).body.vehicle;
    const { id: _i, odometerKm: _o, energyPct: _e, bookableByText: _b, ...body } = v;
    await call('/api/fleet/vehicles/FV-03', 'desk-mobility', 'PUT', { ...body, mfkDue: null, serviceDue: { atKm: v.odometerKm - 300 } });
    const after = (await call('/api/fleet/calendar?from=2026-12-07&to=2026-12-11')).body.tiles.needsYou.items;
    const line = after.find((i: any) => i.vehicleId === 'FV-03' && i.kind === 'due');
    expect(line.text.key).toBe('fleet.todo.serviceKmOver');
    expect(line.text.params.km).toBe(300);
  });
});

describe('F10 demo data', () => {
  it('no trip or booking is made after demo today, and a trip is chosen after it was searched', () => {
    const trips = fx.fleet!.trips;
    expect(trips.filter((t) => t.createdAt.slice(0, 10) > '2026-12-09').map((t) => t.id)).toEqual([]);
    expect(fx.fleet!.bookings.filter((b) => b.createdAt.slice(0, 10) > '2026-12-09').map((b) => b.id)).toEqual([]);
    expect(trips.filter((t) => t.chosen && t.chosen.at < t.createdAt).map((t) => t.id)).toEqual([]);
  });
});
