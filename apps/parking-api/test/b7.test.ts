/**
 * B7 (run 4 Y7, Y10): offer conditions in words, a vehicle at another site asked first, driving
 * licences with an end date. The API and mock mode answer alike.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<{ status: number; body: any }>;
const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (path, user = 'desk-mobility', method = 'GET', body) => {
    const r = await api.handle({ method, url: path, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
    return { status: r.status, body: r.body };
  };
};

for (const [name, make] of [['api', real], ['mock', mock]] as const) {
  describe(`B7 (${name})`, () => {
    it('Y7: an offer lists its conditions with the person’s state; a permit holder reads "only without a parking permit: you have one"', async () => {
      const call = make();
      const offers = (await call('/api/me/offers', 'E-0001')).body as any[];
      const occasional = offers.find((o) => o.offer.eligibility && JSON.stringify(o.offer.eligibility).includes('holdsPermit'));
      expect(occasional).toBeTruthy();
      const line = occasional.checks.find((k: any) => k.text.en.toLowerCase().includes('parking permit'));
      expect(line.text.en).toBe('Only without a parking permit');
      expect(line.yours.en).toBe('you have one');
      expect(line.met).toBe(false);
      for (const o of offers) for (const r of o.reasons) expect(r.en).not.toMatch(/: (yes|no)\b/);
    });

    it('Y10: a pool vehicle at another site is booked only once the desk said yes', async () => {
      const call = make();
      const body = { employeeId: 'E-0001', categoryId: 'large-ev', vehicleId: 'FV-10', from: '2026-12-15T09:00:00+01:00', to: '2026-12-15T12:00:00+01:00', channel: 'phone' };
      const first = await call('/api/fleet/bookings', 'desk-fleet', 'POST', body);
      expect(first.status).toBe(409);
      expect(first.body.error).toBe('vehicleOtherSite');
      expect(first.body.message).toContain('VW ID.4');
      const ok = await call('/api/fleet/bookings', 'desk-fleet', 'POST', { ...body, otherSiteOk: true });
      expect(ok.status).toBe(200);
      expect(ok.body.vehicleId).toBe('FV-10');
    });

    it('Y10: driving licences with an end date: expired first, record, change, remove', async () => {
      const call = make();
      const list = (await call('/api/fleet/licences', 'desk-fleet')).body;
      expect(list.counts.onFile).toBeGreaterThan(100);
      expect(list.counts.expired).toBeGreaterThan(0);
      expect(list.rows[0].state).toBe('expired');
      expect((await call('/api/fleet/licences/E-0003', 'desk-fleet', 'PUT', { categories: [] })).status).toBe(400);
      const put = await call('/api/fleet/licences/E-0003', 'desk-fleet', 'PUT', { categories: ['b', 'BE'], expiresOn: '2026-12-31' });
      expect(put.status).toBe(200);
      expect(put.body.licence.categories).toEqual(['B', 'BE']);
      expect(put.body.licence.seenBy).toBe('desk-fleet');
      expect(put.body.state).toBe('expiresSoon');
      expect((await call('/api/fleet/licences/E-0003', 'desk-hr', 'PUT', { categories: ['B'] })).status).toBe(403);
      const del = await call('/api/fleet/licences/E-0003', 'desk-fleet', 'DELETE');
      expect(del.body.removed).toBe(true);
      const after = (await call('/api/fleet/licences', 'desk-fleet')).body;
      expect(after.rows.some((r: any) => r.employeeId === 'E-0003')).toBe(false);
    });

    it('Y10: last trips of a vehicle carry their hours', async () => {
      const call = make();
      const v = (await call('/api/fleet/vehicles/FV-03', 'desk-fleet')).body;
      expect(v.lastTrips.length).toBeGreaterThan(0);
      expect(v.lastTrips[0].from).toMatch(/T\d\d:\d\d/);
    });
  });
}

// Review of B7: the fleet manager reads the fleet report without any cost; an ended licence is named as such.
for (const [name, make] of [['api', real], ['mock', mock]] as const) {
  describe(`B7 review (${name})`, () => {
    it('the fleet report for the fleet manager holds no cost, claim or person id', async () => {
      const call = make();
      const r = await call('/api/reports/fleet', 'desk-fleet');
      expect(r.status).toBe(200);
      expect(r.body.costChf).toEqual({ fleet: 0, claims: 0 });
      expect(r.body.video.savedChf).toBe(0);
      expect(r.body.claims).toBeUndefined();
      expect(r.body.byCostCentre).toBeUndefined();
      expect(r.body.approvals).toBeUndefined();
      expect(r.body.permitDrivers.employeeIds).toEqual([]);
      expect((await call('/api/exports/scope3-cat6.xlsx', 'desk-fleet')).status).toBe(403);
    });

    it('the desk books a pool car on an ended licence: booked, the licence to see again before pick-up', async () => {
      const call = make();
      const row = (await call('/api/fleet/licences', 'desk-fleet')).body.rows.find((r: any) => r.state === 'expired');
      const b = await call('/api/fleet/bookings', 'desk-fleet', 'POST', { employeeId: row.employeeId, categoryId: 'large-ev', from: '2026-12-16T09:00:00+01:00', to: '2026-12-16T12:00:00+01:00', channel: 'phone', otherSiteOk: true });
      expect(b.status, JSON.stringify(b.body)).toBe(200);
      const due = (await call('/api/fleet/licences', 'desk-fleet')).body.due.find((r: any) => r.employeeId === row.employeeId);
      expect(due).toMatchObject({ reason: 'expired', dueBy: '2026-12-15T17:00:00+01:00', late: false });
    });
  });
}
