/**
 * R4 (run 5, employee screens), on the parking API and the fixture API (`?mock=1`):
 * - T-05: Today names the day asked at the other site (not a plain release), offers to cancel it,
 *   and the day uses one of the holder's monthly days (M1, Cyprien 11 Dec);
 * - E-07: the host's Today lists the visitor with the arrival time, and the request carries it.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CalendarView, type HomeView, type MyRequest } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Booking } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const HOLDER = 'E-0001'; // permit at the Lausanne HQ garage
const DAY = '2026-12-10'; // tomorrow in the demo

type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;
async function real(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, path, user, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body as never };
  };
}

for (const [label, open] of [['parking API', real], ['fixture API (mock mode)', mock]] as const) {
  describe(`R4 employee screens on the ${label}`, () => {
    it('T-05: the day asked at Renens shows on Tomorrow as that day, with its cancel, and uses one monthly day (M1)', async () => {
      const call = await open();
      const before = (await call<CalendarView>('GET', '/api/me/calendar?month=2026-12&carParkId=renens-lot', HOLDER)).body.quota.used;
      const r = await call<Booking[]>('POST', '/api/me/bookings', HOLDER, { carParkId: 'renens-lot', dates: [DAY] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const home = (await call<HomeView>('GET', `/api/me/home?from=${DAY}&days=1`, HOLDER)).body;
      const h = home.days[0]!.holding;
      expect(h.kind).toBe('released');
      if (h.kind !== 'released') return;
      expect(h.away).toMatchObject({ carParkId: 'renens-lot', homeCarParkId: 'lhq-garage' });
      expect(['requested', 'granted']).toContain(h.away!.state);
      expect(home.days[0]!.actions).toEqual(['cancelBooking']);
      expect((await call<CalendarView>('GET', '/api/me/calendar?month=2026-12&carParkId=renens-lot', HOLDER)).body.quota.used).toBe(before + 1);
    });

    it('T-05: cancelling the day at Renens from Tomorrow gives the home space back', async () => {
      const call = await open();
      expect((await call('POST', '/api/me/bookings', HOLDER, { carParkId: 'renens-lot', dates: [DAY] })).status).toBe(200);
      const h = (await call<HomeView>('GET', `/api/me/home?from=${DAY}&days=1`, HOLDER)).body.days[0]!.holding;
      if (h.kind !== 'released' || !h.away) throw new Error(JSON.stringify(h));
      // As Today's button: the booking when there is one, else the request.
      const res = h.away.bookingId ? await call('DELETE', `/api/me/bookings/${h.away.bookingId}`, HOLDER) : await call('POST', `/api/me/requests/${h.away.requestId}/cancel`, HOLDER);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const after = (await call<HomeView>('GET', `/api/me/home?from=${DAY}&days=1`, HOLDER)).body.days[0]!;
      expect(after.holding).toMatchObject({ kind: 'space', carParkId: 'lhq-garage' });
      expect(after.actions).toEqual(['release']);
    });

    it('E-07: the host sees the visitor and the arrival time on the day and on the request', async () => {
      const call = await open();
      const host = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && !e.employment?.to)!.id;
      const offer = fx.company.offers.find((o) => o.type === 'visitor' && o.active)!;
      const b = await call<Booking[]>('POST', '/api/me/bookings', host, { carParkId: offer.carParkIds[0], dates: [DAY], part: 'full', visitor: 'Marc Dupont', arrival: '09:30' });
      expect(b.status, JSON.stringify(b.body)).toBe(200);
      const home = (await call<HomeView>('GET', `/api/me/home?from=${DAY}&days=1`, host)).body;
      expect(home.days[0]!.visitors).toEqual([{ name: 'Marc Dupont', carParkId: offer.carParkIds[0], arrival: '09:30' }]);
      if (label === 'parking API') {
        const reqs = (await call<MyRequest[]>('GET', '/api/me/requests', host)).body;
        expect(reqs.find((x) => x.visitor === 'Marc Dupont')?.visitorArrival).toBe('09:30');
      }
    });
  });
}
