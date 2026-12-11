/**
 * M1 (Cyprien, 11 Dec): a permit holder's day at another site counts against the monthly quota
 * like any day; at the quota the next day is asked like any day over it (desk approval). Days the
 * desk books for the person still skip the quota check (P2). Parking API and fixture API (`?mock=1`).
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CalendarView, type MyRequest } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Booking } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const HOLDER = 'E-0001'; // permit at the Lausanne HQ garage
const DESK = 'desk-mobility';
const WORKDAYS = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28', '2026-12-29', '2026-12-30'];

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

const calendar = async (call: Call) => (await call<CalendarView>('GET', '/api/me/calendar?month=2026-12&carParkId=renens-lot', HOLDER)).body;

for (const [label, open] of [['parking API', real], ['fixture API (mock mode)', mock]] as const) {
  describe(`M1 other-site days and the quota on the ${label}`, () => {
    it('each other-site day uses one monthly day; at the quota the next one waits for the desk', async () => {
      const call = await open();
      const c = await calendar(call);
      expect(c.quota.perMonth).not.toBeNull();
      const free = c.days.filter((d) => d.mine.state === 'mySpace').map((d) => d.date);
      const days = WORKDAYS.filter((d) => free.includes(d));
      const left = Math.round(c.quota.perMonth! - c.quota.used);
      expect(days.length).toBeGreaterThan(left);
      const within = days.slice(0, left);
      if (within.length) {
        const r = await call<Booking[]>('POST', '/api/me/bookings', HOLDER, { carParkId: 'renens-lot', dates: within });
        expect(r.status, JSON.stringify(r.body)).toBe(200);
      }
      expect((await calendar(call)).quota.used).toBe(c.quota.used + within.length);
      const extra = days[left]!;
      const over = await call<Booking[]>('POST', '/api/me/bookings', HOLDER, { carParkId: 'renens-lot', dates: [extra] });
      expect(over.status, JSON.stringify(over.body)).toBe(200);
      const b = over.body.find((x) => x.date === extra)!;
      const mine = (await call<MyRequest[]>('GET', '/api/me/requests', HOLDER)).body.find((x) => x.request.id === b.requestId)!;
      expect(mine.request.inbox).toContain('quota');
      // Days asked over the quota wait for the desk and do not count twice.
      expect((await calendar(call)).quota.used).toBe(c.quota.used + within.length);
    });

    it('a day the desk books at the other site for the holder skips the quota check (P2)', async () => {
      const call = await open();
      const c = await calendar(call);
      const days = WORKDAYS.filter((d) => c.days.find((x) => x.date === d)?.mine.state === 'mySpace');
      const r = await call<Booking[]>('POST', `/api/desk/people/${HOLDER}/bookings`, DESK, { carParkId: 'renens-lot', dates: days });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const mine = (await call<MyRequest[]>('GET', '/api/me/requests', HOLDER)).body.filter((x) => r.body.some((b) => b.requestId === x.request.id));
      expect(mine.length).toBeGreaterThan(0);
      for (const m of mine) expect(m.request.inbox).not.toContain('quota');
    });
  });
}
