/**
 * Return check (Cyprien 14 Dec): after the return time the fleet manager checks the car in its bay,
 * the key in the box and the odometer. A car still out in the app but found is returned by the check.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();

describe('return check', () => {
  it('lists returns to check, records the check once, returns a car found in its bay', async () => {
    const app = createApp(fx);
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-fleet' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const ov = await call('GET', '/api/fleet/overview');
    expect(ov.status).toBe(200);
    const need = (ov.body.needsYou as any[]).find((n) => n.kind === 'late' || n.kind === 'returnCheck');
    expect(need, 'a return past its time').toBeTruthy();
    const url = `/api/fleet/bookings/${need.bookingId}/check`;
    const before = await call('GET', `/api/fleet/bookings/${need.bookingId}`);
    const start = before.body.checkOut?.odometerKm ?? before.body.booking?.checkOut?.odometerKm ?? 0;

    expect((await call('POST', url, { carThere: true, keyInBox: true, condition: 'ok' })).status).toBe(400);
    if (start > 0) expect((await call('POST', url, { carThere: true, keyInBox: true, condition: 'ok', odometerKm: start - 1 })).status).toBe(400);
    expect((await call('POST', url, { carThere: true, keyInBox: true, condition: 'damage', odometerKm: start + 40 })).status).toBe(400);

    const ok = await call('POST', url, { carThere: true, keyInBox: false, condition: 'damage', odometerKm: start + 40, energyPct: 60, damage: { description: 'Scratch on the rear bumper', severity: 'minor' } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.status).toBe('returned');
    expect(ok.body.check).toMatchObject({ carThere: true, keyInBox: false, odometerKm: start + 40, condition: 'damage' });
    expect(ok.body.check.damageId).toMatch(/^DR-/);
    if (need.kind === 'late') expect(ok.body.check.returnedByCheck).toBe(true);

    expect((await call('POST', url, { carThere: true, keyInBox: true, condition: 'ok', odometerKm: start + 40 })).status).toBe(409);
    const after = await call('GET', '/api/fleet/overview');
    expect((after.body.needsYou as any[]).some((n) => n.bookingId === need.bookingId && (n.kind === 'late' || n.kind === 'returnCheck'))).toBe(false);
  });

  it('only fleet writers check returns', async () => {
    const app = createApp(fx);
    const ov = await app.request('/api/fleet/overview', { headers: { 'X-Demo-User': 'desk-fleet' } });
    const need = ((await ov.json()) as any).needsYou.find((n: any) => n.kind === 'late' || n.kind === 'returnCheck');
    const res = await app.request(`/api/fleet/bookings/${need.bookingId}/check`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-hr' }, body: JSON.stringify({ carThere: false, keyInBox: false, condition: 'ok' }) });
    expect(res.status).toBe(403);
  });
});

describe('return check, car not in its bay', () => {
  it('records nothing, tells the driver, keeps the row', async () => {
    const app = createApp(fx);
    const h = { 'content-type': 'application/json', 'X-Demo-User': 'desk-fleet' };
    const ov = (await (await app.request('/api/fleet/overview', { headers: h })).json()) as any;
    const need = ov.needsYou.find((n: any) => n.kind === 'late' || n.kind === 'returnCheck');
    const res = await app.request(`/api/fleet/bookings/${need.bookingId}/check`, { method: 'POST', headers: h, body: JSON.stringify({ carThere: false, keyInBox: false, condition: 'ok' }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).check).toBeUndefined();
    const again = (await (await app.request('/api/fleet/overview', { headers: h })).json()) as any;
    expect(again.needsYou.some((n: any) => n.bookingId === need.bookingId)).toBe(true);
  });
});

describe('return check, vehicle out again', () => {
  it('lists at most the last return of a vehicle and refuses a return the next driver already took over', async () => {
    const app = createApp(fx);
    const h = { 'content-type': 'application/json', 'X-Demo-User': 'desk-fleet' };
    const ov = (await (await app.request('/api/fleet/overview', { headers: h })).json()) as any;
    const rows = (ov.needsYou as any[]).filter((n) => n.kind === 'returnCheck');
    expect(new Set(rows.map((n) => n.vehicleId)).size).toBe(rows.length);
    // A return of the last days whose vehicle went out again since.
    const now = Date.parse(((await (await app.request('/api/demo/clock', { headers: h })).json()) as any).now);
    const all = fx.fleet!.bookings;
    const old = all.find((b) => b.status === 'returned' && b.returned && Date.parse(b.to) <= now && Date.parse(b.to) > now - 14 * 86_400_000 && all.some((x) => x.vehicleId === b.vehicleId && x.checkOut && Date.parse(x.checkOut.at) > Date.parse(b.returned!.at)));
    expect(old, 'a return followed by a pick-up').toBeTruthy();
    expect(rows.some((n) => n.bookingId === old!.id)).toBe(false);
    const res = await app.request(`/api/fleet/bookings/${old!.id}/check`, { method: 'POST', headers: h, body: JSON.stringify({ carThere: true, keyInBox: true, condition: 'ok', odometerKm: old!.returned!.odometerKm }) });
    expect(res.status).toBe(409);
  });
});
