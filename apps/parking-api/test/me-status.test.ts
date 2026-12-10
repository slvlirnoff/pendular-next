/** T4: the employee app sees pending days, request windows, switches with a picked start date. */
import { describe, expect, it } from 'vitest';
import type { CalendarView, HomeView, MyOffer, MyRequest } from '@pareto/parking/contract';
import type { Grant, ParkingRequest } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, user: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
}
const DESK = 'desk-mobility';

describe('pending days (T4)', () => {
  it('shows a day asked as requested until the round, then waitlisted with a position or booked', async () => {
    const call = client();
    // A day asked before the round: Home and the calendar say so, with when it is decided.
    expect((await call('POST', '/api/me/bookings', 'E-0011', { carParkId: 'renens-lot', dates: ['2026-12-10'], part: 'am' })).status).toBe(200);
    const home = await call<HomeView>('GET', '/api/me/home', 'E-0011');
    const thu = home.body.days.find((d) => d.date === '2026-12-10')!;
    expect(thu.holding).toMatchObject({ kind: 'requested', decidedAt: '2026-12-09T15:00:00+01:00' });
    expect(thu.actions).toEqual(['cancelBooking']);
    const cal = await call<CalendarView>('GET', '/api/me/calendar?month=2026-12', 'E-0011');
    expect(cal.body.days.find((d) => d.date === '2026-12-10')!.mine).toMatchObject({ state: 'requested', bookingId: expect.any(String), requestId: expect.any(String) });

    const asked = await call('POST', '/api/me/bookings', 'E-0010', { carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' });
    expect(asked.status).toBe(200);
    const before = await call<CalendarView>('GET', '/api/me/calendar?month=2026-12', 'E-0010');
    expect(before.body.days.find((d) => d.date === '2026-12-10')!.mine.state).toBe('requested');
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-09T15:00:00+01:00' });
    const after = await call<CalendarView>('GET', '/api/me/calendar?month=2026-12', 'E-0010');
    const mine = after.body.days.find((d) => d.date === '2026-12-10')!.mine;
    const req = (await call<MyRequest[]>('GET', '/api/me/requests', 'E-0010')).body.find((x) => x.request.dates?.includes('2026-12-10'))!.request;
    if (req.status === 'waitlisted') expect(mine).toMatchObject({ state: 'waitlisted', position: expect.any(Number) });
    else expect(mine.state).toBe('booked');
    // A day request offers no appeal and no "other ways" chips.
    const r = (await call<MyRequest[]>('GET', '/api/me/requests', 'E-0010')).body.find((x) => x.request.id === req.id)!;
    expect(r.nextBest).toEqual([]);
    if (req.status === 'waitlisted') expect((await call('POST', `/api/me/requests/${req.id}/appeal`, 'E-0010', { text: 'I need the car that day.' })).status).toBe(409);
  });
});

describe('offers: windows and switches (T4)', () => {
  it('says the yearly window is closed and the monthly one opens on the 15th (the screen keeps Ask off until then)', async () => {
    const call = client();
    const offers = (await call<MyOffer[]>('GET', '/api/me/offers', 'E-0010')).body;
    expect(offers.find((o) => o.offer.id === 'yearly-permit-lhq')!.window).toMatchObject({ open: false, closesOn: '2026-10-31', whenClosed: 'waitlistEnd' });
    expect(offers.find((o) => o.offer.id === 'monthly-permit')!.window).toEqual({ open: false, opensOn: '2026-12-15' });
  });

  it('switches from a permit to the PT subsidy on the date picked: the permit ends the day before', async () => {
    const call = client();
    const pt = (await call<MyOffer[]>('GET', '/api/me/offers', 'E-0002')).body.find((o) => o.offer.id === 'pt-subsidy')!;
    const permit = pt.givesUp.find((g) => g.grantId)!;
    expect(permit.offerName?.en).toBe('Yearly parking permit, Lausanne HQ');
    expect(pt.earliestStart).toBe('2026-12-10');
    expect(permit.endsOn).toBe('2026-12-09');

    const period = { from: '2026-12-14', to: '2027-12-31' };
    const noTick = await call('POST', '/api/me/requests', 'E-0002', { offerId: 'pt-subsidy', period });
    expect(noTick.status).toBe(409);
    expect(noTick.body.error).toBe('acknowledge');
    expect((await call('POST', '/api/me/requests', 'E-0002', { offerId: 'pt-subsidy', period: { from: '2026-12-09', to: '2027-12-31' }, acknowledgedGivesUp: true })).status).toBe(400);

    const ok = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0002', { offerId: 'pt-subsidy', period, acknowledgedGivesUp: true });
    expect(ok.body).toMatchObject({ status: 'granted', acknowledgedGivesUp: true, switchFrom: { offerId: 'yearly-permit-lhq', endsOn: '2026-12-13' } });
    const grants = (await call<Grant[]>('GET', '/api/me/grants', 'E-0002')).body;
    expect(grants.find((g) => g.id === permit.grantId)!.endedOn).toBe('2026-12-13');
    expect(grants.find((g) => g.offerId === 'pt-subsidy')!.from).toBe('2026-12-14');
    // Her 2027 permit request is withdrawn and says by what.
    const reqs = (await call<MyRequest[]>('GET', '/api/me/requests', 'E-0002')).body;
    const old = reqs.find((x) => x.request.offerId === 'yearly-permit-lhq' && x.request.roundId === 'round-yearly-2027-lhq')!.request;
    expect(old.status).toBe('cancelled');
    expect(old.history.at(-1)!.text).toBe(`Replaced by ${ok.body.id}`);
  });

  it('does not take a second request for an offer already granted for that period', async () => {
    const call = client();
    // E-0010's PT subsidy is granted from 1 Jan 2027 (grant starting later): held, not asked twice.
    const offers = (await call<MyOffer[]>('GET', '/api/me/offers', 'E-0010')).body;
    expect(offers.find((o) => o.offer.id === 'pt-subsidy')!.status).toBe('held');
    const again = await call('POST', '/api/me/requests', 'E-0010', { offerId: 'pt-subsidy', period: { from: '2027-01-01', to: '2027-12-31' }, acknowledgedGivesUp: true });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('alreadyHeld');
  });

  it('marks a request made after the round as late: end of the waitlist, no appeal', async () => {
    const call = client();
    const r = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0032', { offerId: 'yearly-permit-lhq', declared: { reducedMobility: false } });
    expect(r.body.late).toBe(true);
    if (r.body.status === 'waitlisted') expect((await call('POST', `/api/me/requests/${r.body.id}/appeal`, 'E-0032', { text: 'Please reconsider my case.' })).status).toBe(409);
  });
});

describe('request cards: one reason, keep the context (R3)', () => {
  it('a refused appeal keeps the decision that stands, without the reason in its sentence, and marks its documents read', async () => {
    const call = client();
    const before = (await call<MyRequest[]>('GET', '/api/me/requests', 'E-0004')).body.find((x) => x.request.id === 'R-01026')!.request;
    expect(before.appeal?.outcome).toBeUndefined();
    const res = await call('POST', '/api/desk/decide', DESK, { requestIds: ['R-01026'], decision: 'rejectAppeal', reason: 'Occasional days cover the early shifts' });
    expect(res.status).toBe(200);
    const after = (await call<MyRequest[]>('GET', '/api/me/requests', 'E-0004')).body.find((x) => x.request.id === 'R-01026')!.request;
    expect(after).toMatchObject({ status: 'waitlisted', placement: { rank: before.placement!.rank } });
    expect(after.decision).toMatchObject({ reason: 'Occasional days cover the early shifts', sentence: before.decision!.sentence });
    expect(after.decision!.sentence.en).not.toContain('Occasional days');
    // Read for the answer, not judged valid.
    expect(after.proofs.every((p) => p.checkedAt && p.ok === undefined)).toBe(true);
  });

  it('a desk sentence never carries the typed reason', async () => {
    const call = client();
    const res = await call<{ updated: ParkingRequest[] }>('POST', '/api/desk/decide', DESK, { requestIds: ['R-01026'], decision: 'upholdAppeal', reason: 'Early shift confirmed by HR' });
    const r = res.body.updated[0]!;
    expect(r.decision!.reason).toBe('Early shift confirmed by HR');
    expect(r.decision!.sentence.en).not.toContain('Early shift');
  });

  it('refuses an appeal on an offer that has none: a quota refusal is asked again (A5-02)', async () => {
    const call = client();
    const q = (await call<MyRequest[]>('GET', '/api/me/requests', 'E-0019')).body.find((x) => x.request.inbox.includes('quota'))!.request;
    const res = await call<{ updated: ParkingRequest[] }>('POST', '/api/desk/decide', DESK, { requestIds: [q.id], decision: 'refuseDays', days: q.dates, reason: 'The garage is full those days' });
    // R1: a quota request keeps its asked days, each with its own state.
    expect(res.body.updated[0]).toMatchObject({ status: 'refused', dates: q.dates, decision: { sentence: { en: 'Not granted: over your monthly quota.' } } });
    expect(res.body.updated[0]!.decision!.reason).toBe('The garage is full those days');
    const appeal = await call('POST', `/api/me/requests/${q.id}/appeal`, 'E-0019', { text: 'I really need these two days.' });
    expect(appeal.status).toBe(409);
  });
});
