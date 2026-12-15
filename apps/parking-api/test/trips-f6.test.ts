/** F6: trips for work and pool vehicle bookings, the same in the API and mock mode. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { TRAVEL_DEFAULTS } from '@pareto/parking';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'E-0001', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'E-0001', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body };
  };
};

const yverdon = { to: { placeId: 'PL-yverdon-atelier-nord' }, date: '2026-12-17', arriveBy: '10:00', returnAt: '15:30' };

describe.each([
  ['api', real],
  ['mock', mock],
])('F6 trips and bookings (%s)', (_, make) => {
  it('searches a trip: PT rows priced after the pass, options with verdicts, a video call with what it saves', async () => {
    const call = make();
    const r = await call('/api/me/trips/search', 'E-0001', 'POST', yverdon);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const v = r.body;
    expect(v.source).toBe('estimate');
    expect(v.trip.status).toBe('draft');
    expect(v.trip.facts.pt.durationMin).toBeGreaterThan(30);
    expect(v.pt.out.length).toBeGreaterThanOrEqual(3);
    expect(v.pt.back.length).toBeGreaterThanOrEqual(2);
    expect(v.pt.out.filter((c: any) => c.policyPick)).toHaveLength(1);
    for (const c of v.pt.out) expect(new Date(c.trip.arrival).getTime()).toBeLessThanOrEqual(new Date('2026-12-17T10:00:00+01:00').getTime());
    const modes = v.options.map((o: any) => o.mode);
    expect(modes).toEqual(expect.arrayContaining(['pt', 'fleetCar', 'ownCar', 'video']));
    const pt = v.options.find((o: any) => o.mode === 'pt');
    expect(pt.verdict.level).toBe('pick');
    const video = v.options.find((o: any) => o.mode === 'video');
    expect(video.saves.minutes).toBeGreaterThan(60);
    expect(video.saves.chf).toBe(pt.costChf);
    // The trip keeps its facts: the F9 preview works on it.
    const p = await call('/api/travel/policy/preview', 'desk-mobility', 'POST', { policy: TRAVEL_DEFAULTS, tripId: v.trip.id });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.options.length).toBe(v.options.length);
    // The same view again by id.
    const again = await call(`/api/me/trips/${v.trip.id}`);
    expect(again.body.pt.out.map((c: any) => c.trip.id)).toEqual(v.pt.out.map((c: any) => c.trip.id));
    expect((await call(`/api/me/trips/${v.trip.id}`, 'E-0002')).status).toBe(404);
  });

  it('a fleet car needs the reason the policy asks for, books a free car, and the booking shows the keys without other people', async () => {
    const call = make();
    const v = (await call('/api/me/trips/search', 'E-0001', 'POST', yverdon)).body;
    const car = v.options.find((o: any) => o.mode === 'fleetCar');
    const f = await call(`/api/me/trips/${v.trip.id}/fleet`);
    expect(f.status, JSON.stringify(f.body)).toBe(200);
    expect(f.body.vehicles.length).toBeGreaterThan(0);
    expect(f.body.alternative.mode).toBe('pt');
    // The category must be of the option's mode, and the booking starts on the trip's day.
    const bikeCat = TRAVEL_DEFAULTS.categories.find((c) => c.kind === 'ebike')!.id;
    expect((await call(`/api/me/trips/${v.trip.id}/choose`, 'E-0001', 'POST', { optionId: car.id, categoryId: bikeCat, reason: { kind: 'equipment' } })).status).toBe(400);
    expect((await call(`/api/me/trips/${v.trip.id}/choose`, 'E-0001', 'POST', { optionId: car.id, from: '2026-12-18T08:00:00+01:00', to: '2026-12-18T17:00:00+01:00', reason: { kind: 'equipment' } })).status).toBe(400);
    if (car.verdict.level === 'reason') expect((await call(`/api/me/trips/${v.trip.id}/choose`, 'E-0001', 'POST', { optionId: car.id })).status).toBe(400);
    const done = await call(`/api/me/trips/${v.trip.id}/choose`, 'E-0001', 'POST', { optionId: car.id, vehicleId: f.body.vehicles[0].vehicle.id, reason: { kind: 'equipment', note: 'Demo kit' } });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.booking.vehicleId).toBe(f.body.vehicles[0].vehicle.id);
    expect(done.body.trip.status).toBe('planned');
    const mine = (await call('/api/me/fleet-bookings')).body.bookings;
    const b = mine.find((x: any) => x.booking.id === done.body.booking.id);
    expect(b.trip.toLabel).toContain('Yverdon');
    expect(b.can.checkOut).toBe(false);
    expect(b.can.cancel).toBe(true);
    expect(JSON.stringify(b.lastReturn ?? {})).not.toMatch(/E-\d{4}/);
    expect((await call('/api/me/trips')).body.upcoming.some((t: any) => t.trip.id === v.trip.id)).toBe(true);
    // The same car cannot be taken twice for that window.
    const v2 = (await call('/api/me/trips/search', 'E-0001', 'POST', yverdon)).body;
    const c2 = v2.options.find((o: any) => o.mode === 'fleetCar');
    {
      const taken = await call(`/api/me/trips/${v2.trip.id}/choose`, 'E-0001', 'POST', { optionId: c2.id, categoryId: done.body.booking.categoryId, vehicleId: done.body.booking.vehicleId, reason: { kind: 'equipment' } });
      expect(taken.status, JSON.stringify(taken.body)).toBe(409);
    }
    // Cancelling the booking puts the trip back to choosing.
    const cancelled = await call(`/api/me/fleet-bookings/${done.body.booking.id}`, 'E-0001', 'DELETE');
    expect(cancelled.body.booking.status).toBe('cancelled');
    expect((await call(`/api/me/trips/${v.trip.id}`)).body.trip.status).toBe('draft');
    // It stays in my trips, to choose again.
    const row = (await call('/api/me/trips')).body.upcoming.find((t: any) => t.trip.id === v.trip.id);
    expect(row?.line.key).toBe('travel.line.chooseAgain');
  });

  it('checks out, returns, reports damage on the booking day; the trip is done and the car keeps the reading', async () => {
    const call = make();
    expect((await call('/api/demo/clock', 'desk-mobility', 'POST', { now: '2026-12-17T08:40:00+01:00' })).status).toBe(200);
    const view = await call('/api/me/fleet-bookings/FB-00442');
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    expect(view.body.keys.code).toMatch(/^\d{4}$/);
    expect(view.body.can.checkOut).toBe(true);
    const home = (await call('/api/me/home')).body;
    expect(home.fleetToday?.[0]?.booking.id).toBe('FB-00442');
    const km = view.body.vehicle.odometerKm;
    expect((await call('/api/me/fleet-bookings/FB-00442/checkout', 'E-0001', 'POST', { odometerKm: km - 50 })).status).toBe(400);
    const out = await call('/api/me/fleet-bookings/FB-00442/checkout', 'E-0001', 'POST', { odometerKm: km, energyPct: 90 });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.booking.status).toBe('out');
    // While the car is out, the trip cannot be switched to another way.
    expect((await call('/api/me/trips/BT-00442/choose', 'E-0001', 'POST', { optionId: 'pt' })).status).toBe(409);
    const dmg = await call('/api/me/fleet-bookings/FB-00442/damage', 'E-0001', 'POST', { description: 'Scratch on the left mirror', severity: 'minor' });
    expect(dmg.status, JSON.stringify(dmg.body)).toBe(200);
    expect((await call('/api/demo/clock', 'desk-mobility', 'POST', { now: '2026-12-17T16:30:00+01:00' })).status).toBe(200);
    const back = await call('/api/me/fleet-bookings/FB-00442/return', 'E-0001', 'POST', { odometerKm: km + 84, energyPct: 61, keyReturned: true });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.booking.status).toBe('returned');
    expect(back.body.booking.chargeChf).toBeGreaterThan(0);
    expect(back.body.vehicle.odometerKm).toBe(km + 84);
    expect(back.body.booking.damageIds).toHaveLength(1);
    const t = (await call('/api/me/trips')).body;
    expect([...t.upcoming, ...t.past].find((x: any) => x.trip.id === 'BT-00442').trip.status).toBe('done');
    // The desk's view: same builder.
    expect((await call('/api/fleet/bookings/FB-00442', 'desk-mobility')).body.booking.status).toBe('returned');
    expect((await call('/api/fleet/bookings/FB-00442', 'E-0001')).status).toBe(403);
  });

  it('hides the key code until the day before, and refuses a check-out a week early', async () => {
    const call = make();
    const view = (await call('/api/me/fleet-bookings/FB-00442')).body;
    expect(view.keys.code).toBeUndefined();
    expect((await call('/api/me/fleet-bookings/FB-00442/checkout', 'E-0001', 'POST', { odometerKm: 99999 })).status).toBe(409);
    expect((await call('/api/fleet/bookings/FB-00442', 'desk-mobility')).body.keys.code).toMatch(/^\d{4}$/);
  });

  it('lists places and saves my own; a fleet car without a licence seen: booked, licence first, key held', async () => {
    const call = make();
    const hits = (await call('/api/places?q=yverdon')).body;
    expect(hits[0].place.id).toBe('PL-yverdon-atelier-nord');
    const mine = await call('/api/me/places', 'E-0001', 'POST', { name: 'Fiduciaire Rochat', kind: 'customer', address: 'Rue du Midi 4', town: 'Moudon', location: { lat: 46.668, lon: 6.797 } });
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body.owner).toBe('E-0001');
    expect((await call('/api/places?q=rochat', 'E-0002')).body).toHaveLength(0);
    // Only the desk sees everyone's places (no header counts as the desk in the API, as on every desk route).
    expect((await call('/api/places?q=rochat', 'desk-mobility')).body).toHaveLength(1);
    expect((await call('/api/places', 'E-0001', 'POST', { name: 'x', kind: 'customer', address: 'a', town: 't' })).status).toBe(403);
    // Licence check at pick-up (Cyprien 14 Dec): the car is offered; the trip says where and by when to show the licence.
    const noLicence = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && !fx.fleet?.licences?.[e.id] && !e.persona)!;
    const s = await call('/api/me/trips/search', noLicence.id, 'POST', { ...yverdon, to: { placeId: 'PL-bulle-gruyere-composants' } });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const car = s.body.options.find((o: any) => o.mode === 'fleetCar');
    expect(car).toBeTruthy();
    const hint = s.body.hints.find((h: any) => h.key === 'travel.hint.licenceBy');
    // The working day before pick-up (Thu 17 Dec), at 17:00.
    expect(hint?.params.when).toBe('2026-12-16T17:00:00+01:00');
    const done = await call(`/api/me/trips/${s.body.trip.id}/choose`, noLicence.id, 'POST', { optionId: car.id, reason: { kind: 'equipment' } });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.done.key).toBe('travel.done.fleetLicence');
    const id = done.body.booking.id;
    const held = (await call(`/api/me/fleet-bookings/${id}`, noLicence.id)).body;
    expect(held.licenceCheck).toMatchObject({ reason: 'none', need: 'B', late: false, dueBy: '2026-12-16T17:00:00+01:00' });
    expect(held.keys.code).toBeUndefined();
    expect(held.can.checkOut).toBe(false);
    // The fleet manager sees it in Needs you and on Driving licences, records the licence, and the key shows.
    // Needs you lists the coming 7 days: not yet on Wed 9 Dec, on Mon 14 Dec.
    expect((await call('/api/fleet/overview', 'desk-fleet')).body.needsYou.some((n: any) => n.bookingId === id)).toBe(false);
    expect((await call('/api/demo/clock', 'desk-mobility', 'POST', { now: '2026-12-14T08:00:00+01:00' })).status).toBe(200);
    const needs = (await call('/api/fleet/overview', 'desk-fleet')).body.needsYou;
    expect(needs.some((n: any) => n.kind === 'licence' && n.bookingId === id && n.driver.id === noLicence.id)).toBe(true);
    const lic = (await call('/api/fleet/licences', 'desk-fleet')).body;
    expect(lic.due.find((r: any) => r.bookingId === id)).toMatchObject({ employeeId: noLicence.id, reason: 'none' });
    expect((await call(`/api/fleet/licences/${noLicence.id}`, 'desk-fleet', 'PUT', { categories: ['B'] })).status).toBe(200);
    const ok = (await call(`/api/me/fleet-bookings/${id}`, noLicence.id)).body;
    expect(ok.licenceCheck).toBeUndefined();
    // The code itself shows from the day before (the desk sees it at once).
    expect((await call(`/api/fleet/bookings/${id}`, 'desk-mobility')).body.keys.code).toMatch(/^\d{4}$/);
    expect((await call('/api/fleet/licences', 'desk-fleet')).body.due.some((r: any) => r.bookingId === id)).toBe(false);
  });

  it('a booking whose licence was never seen closes as not picked up when the key window ends, without charge', async () => {
    const call = make();
    const noLicence = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && !fx.fleet?.licences?.[e.id] && !e.persona)!;
    const s = (await call('/api/me/trips/search', noLicence.id, 'POST', { ...yverdon, to: { placeId: 'PL-bulle-gruyere-composants' } })).body;
    const car = s.options.find((o: any) => o.mode === 'fleetCar');
    const done = (await call(`/api/me/trips/${s.trip.id}/choose`, noLicence.id, 'POST', { optionId: car.id, reason: { kind: 'equipment' } })).body;
    const from = Date.parse(done.booking.from);
    // Before the key window ends it stays booked; after, it closes.
    const at = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
    expect((await call('/api/demo/clock', 'desk-mobility', 'POST', { now: at(from + 30 * 60_000) })).status).toBe(200);
    expect((await call(`/api/me/fleet-bookings/${done.booking.id}`, noLicence.id)).body.booking.status).toBe('confirmed');
    expect((await call('/api/demo/clock', 'desk-mobility', 'POST', { now: at(from + 50 * 60_000) })).status).toBe(200);
    const closed = (await call(`/api/me/fleet-bookings/${done.booking.id}`, noLicence.id)).body.booking;
    expect(closed).toMatchObject({ status: 'noShow', noShowReason: 'licenceNotChecked' });
    expect(closed.chargeChf).toBeUndefined();
    const news = (await call('/api/me/notifications', noLicence.id)).body;
    const list = Array.isArray(news) ? news : (news.items ?? news.notifications ?? []);
    expect(list.some((n: any) => n.fleetBookingId === done.booking.id && n.kind === 'fleet')).toBe(true);
  });

});
