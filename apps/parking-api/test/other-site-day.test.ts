/**
 * Other-site days for everyone (Cyprien, 11 Dec): people travel between sites, so anyone may ask
 * for a day at another site's car park, with or without a space of their own. Without a space it is
 * a plain day there: no release at home, and it counts in the monthly days like any day (M1), over
 * the quota it waits for the desk. Parking API and fixture API (`?mock=1`).
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CalendarView, type MyRequest } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Booking } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const WORKDAYS = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28', '2026-12-29', '2026-12-30'];
const busy = (id: string) => fx.seed.bookings.some((b) => b.employeeId === id && b.date >= '2026-12-10');
const candidates = (site: string) => fx.employees.employees.filter((e) => e.siteId === site && !e.employment?.to && !e.persona && !busy(e.id)).map((e) => e.id);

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

/** Someone at the site with no space this month (as the API sees grants, history included). */
async function noSpaceAt(call: Call, site: string): Promise<string> {
  for (const id of candidates(site)) {
    const gs = (await call<Array<{ kind: string; from: string; to: string; endedOn?: string }>>('GET', '/api/me/grants', id)).body;
    if (!gs.some((g) => (g.kind === 'permit' || g.kind === 'carpoolPermit') && (g.endedOn ?? g.to) >= '2026-12-01')) return id;
  }
  throw new Error(`nobody without a space at ${site}`);
}

const calendar = async (call: Call, who: string, cp: string) => (await call<CalendarView>('GET', `/api/me/calendar?month=2026-12&carParkId=${cp}`, who)).body;
const askable = (c: CalendarView) => WORKDAYS.filter((d) => {
  const x = c.days.find((y) => y.date === d);
  return x && x.mine.state === 'none' && (x.book.state === 'free' || x.book.state === 'waitlist');
});

for (const [label, open] of [['parking API', real], ['fixture API (mock mode)', mock]] as const) {
  describe(`other-site days for people without a space on the ${label}`, () => {
    it('someone at Lausanne HQ with no space asks a day at Renens: a plain day there, one monthly day used', async () => {
      const call = await open();
      const LHQ = await noSpaceAt(call, 'lausanne-hq');
      const c = await calendar(call, LHQ, 'renens-lot');
      expect(c.otherSite).toBeUndefined();
      const day = askable(c)[0]!;
      const r = await call<Booking[]>('POST', '/api/me/bookings', LHQ, { carParkId: 'renens-lot', dates: [day] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const b = r.body.find((x) => x.date === day)!;
      expect(b.carParkId).toBe('renens-lot');
      expect(['requested', 'granted']).toContain(b.status);
      // No release at home: nothing of theirs to give back (the mock keeps no request on a round's day).
      if (b.requestId) expect((await call<MyRequest[]>('GET', '/api/me/requests', LHQ)).body.find((x) => x.request.id === b.requestId)?.request.pairRelease).toBeUndefined();
      expect((await calendar(call, LHQ, 'renens-lot')).quota.used).toBe(c.quota.used + 1);
      // A second ask for the same day, at either site, is refused as before.
      expect((await call('POST', '/api/me/bookings', LHQ, { carParkId: 'lhq-garage', dates: [day] })).status).toBe(409);
    });

    it('someone at Renens with no space asks a day at the Lausanne HQ garage', async () => {
      const call = await open();
      const RENENS = await noSpaceAt(call, 'renens');
      const c = await calendar(call, RENENS, 'lhq-garage');
      const day = askable(c)[0]!;
      const r = await call<Booking[]>('POST', '/api/me/bookings', RENENS, { carParkId: 'lhq-garage', dates: [day] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.find((x) => x.date === day)?.carParkId).toBe('lhq-garage');
    });

    it('over the monthly days, other-site days wait for the desk like any day', async () => {
      const call = await open();
      const LHQ = await noSpaceAt(call, 'lausanne-hq');
      const c = await calendar(call, LHQ, 'renens-lot');
      expect(c.quota.perMonth).not.toBeNull();
      const days = askable(c);
      const left = Math.round(c.quota.perMonth! - c.quota.used);
      expect(days.length).toBeGreaterThan(left);
      const r = await call<Booking[]>('POST', '/api/me/bookings', LHQ, { carParkId: 'renens-lot', dates: days.slice(0, left + 1) });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const extra = r.body.find((x) => x.date === days[left])!;
      const mine = (await call<MyRequest[]>('GET', '/api/me/requests', LHQ)).body.find((x) => x.request.id === extra.requestId)!;
      expect(mine.request.inbox).toContain('quota');
      expect((await calendar(call, LHQ, 'renens-lot')).quota.used).toBe(c.quota.used + left);
    });
  });
}
