/** Requests list and person Days tab (Cyprien 10 Dec 2026, Q5-Q6): API and mock mode answer the same. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type PersonDays, type RequestList } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function api(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, url, user, body) => {
    const res = await m.handle({ method, url, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

for (const [name, open] of [['API', api], ['mock', mock]] as const) {
  describe(`requests list (${name})`, () => {
    it('lists open requests by default, hides day bookings, counts each state', async () => {
      const call = await open();
      const res = await call<RequestList>('GET', '/api/desk/requests', DESK);
      expect(res.status).toBe(200);
      const l = res.body;
      expect(l.rows.length).toBeGreaterThan(0);
      expect(l.rows.every((r) => ['submitted', 'needsCheck', 'waitlisted'].includes(r.status))).toBe(true);
      const all = (await call<RequestList>('GET', '/api/desk/requests?state=all&limit=2000', DESK)).body;
      expect(all.counts.all).toBe(all.total);
      expect(all.rows.some((r) => r.offer.id === 'occasional')).toBe(false);
      const withDays = (await call<RequestList>('GET', '/api/desk/requests?state=all&days=1', DESK)).body;
      expect(withDays.total).toBeGreaterThan(all.total);
    });

    it('filters by person, offer, desk-made, waiting on, and search', async () => {
      const call = await open();
      const ines = (await call<RequestList>('GET', '/api/desk/requests?state=all&employeeId=E-0001', DESK)).body;
      expect(ines.rows.map((r) => r.id)).toContain('R-00001');
      expect(ines.rows.find((r) => r.id === 'R-00001')!.grantIds).toContain('G-00001');
      expect(ines.rows.every((r) => r.employee.id === 'E-0001')).toBe(true);
      const pt = (await call<RequestList>('GET', '/api/desk/requests?state=all&offerId=pt-subsidy&limit=2000', DESK)).body;
      expect(pt.rows.every((r) => r.offer.id === 'pt-subsidy')).toBe(true);
      const desk = (await call<RequestList>('GET', '/api/desk/requests?state=desk&limit=2000', DESK)).body;
      expect(desk.rows.every((r) => r.waitingOn === 'desk')).toBe(true);
      const byDesk = (await call<RequestList>('GET', '/api/desk/requests?state=all&byDesk=1&days=1&limit=2000', DESK)).body;
      expect(byDesk.rows.every((r) => r.byDesk)).toBe(true);
      const found = (await call<RequestList>('GET', '/api/desk/requests?state=all&q=R-00001', DESK)).body;
      expect(found.rows.map((r) => r.id)).toContain('R-00001');
    });

    it('is for the desk only', async () => {
      const call = await open();
      expect((await call('GET', '/api/desk/requests', 'E-0001')).status).toBe(403);
      expect((await call('GET', '/api/desk/people/E-0001/days', 'E-0001')).status).toBe(403);
    });
  });

  describe(`person days (${name})`, () => {
    it("lists Ines's released days of December and her permit", async () => {
      const call = await open();
      const d = (await call<PersonDays>('GET', '/api/desk/people/E-0001/days?month=2026-12', DESK)).body;
      expect(d.month).toBe('2026-12');
      expect(d.permits.map((p) => p.grantId)).toContain('G-00001');
      expect(d.days.some((x) => x.kind === 'released' && x.grantId === 'G-00001')).toBe(true);
      expect(d.counts.released).toBe(d.days.filter((x) => x.kind === 'released').length);
      expect(d.months[0]! >= '2026-12').toBe(true);
    });

    it('defaults to the demo month and lists booked days', async () => {
      const call = await open();
      const d = (await call<PersonDays>('GET', '/api/desk/people/E-0004/days', DESK)).body;
      expect(d.month).toBe('2026-12');
      const nov = (await call<PersonDays>('GET', '/api/desk/people/E-0004/days?month=2026-11', DESK)).body;
      expect(nov.days.length + d.days.length).toBeGreaterThan(0);
    });
  });
}
