/** J0-J3 (Cyprien 10 Dec): a trip is the parent of its claims, each decided on its own; the desk's trip list and trip page; refunds in Payroll. */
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
const reasonTrip = () => fx.fleet!.trips.find((t) => t.approval === 'none' && t.chosen?.reason && t.status === 'planned' && t.date >= '2026-12-10')!;

describe.each([
  ['api', real],
  ['mock', mock],
])('Business trips (%s)', (_, make) => {
  it('To decide lists trips asking the desk and trips with a claim waiting, not reasons given', async () => {
    const call = make();
    const l = await call('/api/travel/trips?view=todo');
    expect(l.status).toBe(200);
    const ids = l.body.rows.map((r: any) => r.id);
    expect(ids).toEqual(expect.arrayContaining(['BT-01057', 'BT-01058', 'BT-01053', 'BT-01054', 'BT-01136']));
    expect(l.body.rows.every((r: any) => r.needsYou)).toBe(true);
    expect(ids).not.toContain(reasonTrip().id);
    expect(l.body.counts.todo).toBe(l.body.rows.length);
    expect(l.body.payMonth).toBe('2026-12');
    expect(l.body.payrollClosesOn).toBe('2026-12-18');
    const lea = l.body.rows.find((r: any) => r.id === 'BT-01053');
    expect(lea).toMatchObject({ check: 'inside', waiting: 1, purpose: 'HR fair, Sion', phase: 'travelled' });
    // Upcoming has the reason given, readable, nothing to approve.
    const up = await call('/api/travel/trips?view=upcoming');
    const r = up.body.rows.find((x: any) => x.id === reasonTrip().id);
    expect(r).toMatchObject({ check: 'reason', needsYou: false });
    expect(r.reason).toBeTruthy();
    // Travelled in a month: past trips only, newest first.
    const tr = await call('/api/travel/trips?view=travelled&month=2026-12');
    expect(tr.body.rows.every((x: any) => x.date < '2026-12-09')).toBe(true);
    expect(tr.body.rows[0].date >= tr.body.rows.at(-1).date).toBe(true);
  });

  it('a trip page shows the chosen option, the Paths budget, each claim and the history', async () => {
    const call = make();
    const v = await call('/api/travel/trips/BT-01054');
    expect(v.status).toBe(200);
    expect(v.body.chosen.mode).toBe('pt');
    expect(v.body.budget.reference.refundableChf).toBe(22.2);
    expect(v.body.claims).toHaveLength(1);
    expect(v.body.claims[0].refundReferenceChf).toBe(22.2);
    expect(v.body.history.map((e: any) => e.text.key)).toEqual(expect.arrayContaining(['travel.ev.searched', 'travel.ev.chose.pt', 'travel.ev.sent']));
    expect(v.body.can).toEqual({ approve: false, refuse: false });
    // Decided on its own: the trip has nothing waiting any more and the refund is on the trip.
    const d = await call('/api/travel/claims/EC-00440/decide', 'desk-hr', 'POST', { action: 'refundReference' });
    expect(d.status).toBe(200);
    const after = (await call('/api/travel/trips/BT-01054')).body;
    expect(after.row).toMatchObject({ waiting: 0, refundChf: 22.2, needsYou: false });
    expect(after.budget.leftChf).toBe(0);
    expect(after.history.some((e: any) => e.text.key === 'travel.ev.refunded' && e.by)).toBe(true);
    expect((await call('/api/travel/trips/R-1')).status).toBe(404);
  });

  it('a pool car trip carries what the company paid', async () => {
    const call = make();
    const t = fx.fleet!.trips.find((x) => x.fleetBookingId && fx.fleet!.bookings.find((b) => b.id === x.fleetBookingId)?.status === 'returned')!;
    const v = (await call(`/api/travel/trips/${t.id}`)).body;
    expect(v.booking.chf).toBeGreaterThan(0);
    expect(v.booking.estimate).toBe(false);
    expect(v.row.companyChf).toBe(v.booking.chf);
  });

  it('a reason given is not approved, only refused before the trip', async () => {
    const call = make();
    const t = reasonTrip();
    expect((await call(`/api/travel/trips/${t.id}/decide`, 'desk-hr', 'POST', { action: 'approve' })).status).toBe(409);
    const v = (await call(`/api/travel/trips/${t.id}`)).body;
    expect(v.can).toEqual({ approve: false, refuse: true });
    expect((await call(`/api/travel/trips/${t.id}/decide`, 'desk-hr', 'POST', { action: 'refuse', note: 'Take the train' })).status).toBe(200);
    // Not in the dashboard's travel inbox any more.
    const inbox = (await call('/api/travel/inbox')).body;
    expect(inbox.tripsOutside.every((r: any) => r.state !== 'reasonGiven')).toBe(true);
  });

  it('a cost with no trip records a past trip first; the desk sees it as a trip', async () => {
    const call = make();
    const sent = await call('/api/me/claims', 'E-0001', 'POST', { kind: 'parking', date: '2026-12-04', description: 'Parking at the supplier', to: 'Bussigny', claimedChf: 9, receipt: 'F-p' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const tripId = sent.body.claim.tripId;
    expect(tripId).toBeTruthy();
    const v = (await call(`/api/travel/trips/${tripId}`)).body;
    expect(v.trip).toMatchObject({ recordedAfter: true, status: 'done', purpose: 'Parking at the supplier' });
    expect(v.trip.to.label).toBe('Bussigny');
    expect(v.claims.map((c: any) => c.claim.id)).toEqual([sent.body.claim.id]);
    expect(v.row.recordedAfter).toBe(true);
    // In the person's trips, a recorded trip says so.
    const mine = (await call('/api/me/trips', 'E-0001')).body;
    expect(mine.past.find((r: any) => r.trip.id === tripId).line.key).toBe('travel.line.recorded');
    // A refused claim leaves no trip behind.
    const n = fx.fleet!.trips.length;
    expect((await call('/api/me/claims', 'E-0001', 'POST', { kind: 'kmAllowance', date: '2026-12-04', description: 'x', claimedChf: 9, coveredByPass: true })).status).toBe(400);
    expect((await call('/api/travel/trips?view=all&month=2026-12&employeeId=E-0001')).body.rows.filter((r: any) => r.recordedAfter)).toHaveLength(1);
    expect(n).toBe(fx.fleet!.trips.length);
  });

  it('Payroll lists the month’s travel refunds per person', async () => {
    const call = make();
    const p = (await call('/api/payroll/2026-12', 'desk-hr')).body;
    expect(p.travel.length).toBeGreaterThan(10);
    const row = p.travel[0];
    expect(row.chf).toBeGreaterThan(0);
    expect(row.claims).toBeGreaterThanOrEqual(1);
    expect(row.wageCode).toBeTruthy();
  });
});
