/**
 * Grant model (Cyprien 10 Dec 2026): every granted request has a grant and lists it; day bookings
 * are the days of a 'days' grant; a granted quota increase is a 'quota' grant; an early end says why.
 * API and mock mode alike.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CalendarView, type DecideResult, type MyRequest } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { grantStateOn, settleRequest } from '@pareto/parking';
import type { Booking, Grant, Offer, ParkingRequest } from '@pareto/parking/types';
import { openApp } from '../src/app.js';
import { buildSeed } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const DANIEL = 'E-0019';
const INES = 'E-0001';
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

const occasional = fx.company.offers.find((o) => o.type === 'occasional')!;

describe('attribution model: the seed', () => {
  const c = buildSeed(fx).collections;
  const grantById = new Map(c.grants.map((g) => [g.id, g]));

  it('every attributed request lists its attributions, and each attribution points back', () => {
    const granted = c.requests.filter((r) => r.status === 'granted');
    expect(granted.length).toBeGreaterThan(1000);
    for (const r of granted) {
      expect(r.grantIds?.length, r.id).toBeGreaterThan(0);
      for (const id of r.grantIds!) expect(grantById.get(id)?.requestId, `${r.id} ${id}`).toBe(r.id);
    }
  });

  it('day bookings of a request are the days of one days attribution', () => {
    const days = c.grants.filter((g) => g.kind === 'days');
    expect(days.length).toBeGreaterThan(500);
    const byGrant = new Map<string, Booking[]>();
    for (const b of c.bookings) if (b.grantId) byGrant.set(b.grantId, [...(byGrant.get(b.grantId) ?? []), b]);
    for (const g of days.slice(0, 200)) {
      const mine = byGrant.get(g.id) ?? [];
      expect(mine.map((b) => b.date).sort(), g.id).toEqual(g.dates);
      expect(g.from).toBe(g.dates![0]);
      expect(g.to).toBe(g.dates!.at(-1));
      expect(mine.every((b) => b.requestId === g.requestId && b.status !== 'cancelled')).toBe(true);
    }
  });
});

describe('attribution model: settleRequest', () => {
  const r = (x: Partial<ParkingRequest> = {}): ParkingRequest => ({ id: 'R-1', employeeId: 'E-1', offerId: occasional.id, status: 'granted', createdAt: '2026-12-01T08:00:00Z', declared: {}, proofs: [], inbox: [], history: [], ...x }) as ParkingRequest;
  const b = (date: string, status: Booking['status'] = 'granted', x: Partial<Booking> = {}): Booking => ({ id: `B-${date}`, employeeId: 'E-1', carParkId: 'lhq-garage', poolId: 'lhq-garage-occasional', date, part: 'full', status, requestId: 'R-1', createdAt: '2026-12-01T08:00:00Z', ...x });
  const NOW = '2026-12-09T10:00:00+01:00';

  it('makes one days attribution over the attributed days, and links bookings and request', () => {
    const s = settleRequest({ request: r(), offer: occasional, grants: [], bookings: [b('2026-12-14'), b('2026-12-11'), b('2026-12-12', 'cancelled'), b('2026-12-15', 'waitlisted')], now: NOW });
    expect(s.grants).toEqual([expect.objectContaining({ id: 'G-R-1', kind: 'days', from: '2026-12-11', to: '2026-12-14', dates: ['2026-12-11', '2026-12-14'], carParkId: 'lhq-garage' })]);
    expect(s.bookings.map((x) => [x.id, x.grantId])).toEqual([['B-2026-12-11', 'G-R-1'], ['B-2026-12-14', 'G-R-1']]);
    expect(s.request?.grantIds).toEqual(['G-R-1']);
    // Days in between are not held.
    expect(grantStateOn(s.grants[0]!, '2026-12-12')).toBe('active');
    expect(grantStateOn(s.grants[0]!, '2026-12-16')).toBe('ended');
  });

  it('is stable: a second pass changes nothing', () => {
    const bookings = [b('2026-12-11')];
    const first = settleRequest({ request: r(), offer: occasional, grants: [], bookings, now: NOW });
    const again = settleRequest({ request: first.request!, offer: occasional, grants: first.grants, bookings: first.bookings, now: NOW });
    expect(again).toEqual({ grants: [], bookings: [] });
  });

  it('every day cancelled: the attribution never runs, with why', () => {
    const first = settleRequest({ request: r(), offer: occasional, grants: [], bookings: [b('2026-12-11')], now: NOW });
    const s = settleRequest({ request: first.request!, offer: occasional, grants: first.grants, bookings: [{ ...first.bookings[0]!, status: 'cancelled' }], now: NOW });
    expect(s.grants[0]).toMatchObject({ endedOn: '2026-12-10', endReason: 'daysCancelled', dates: [] });
    expect(grantStateOn(s.grants[0]!, '2026-12-11')).toBe('ended');
  });

  it('a visitor day is a visitor attribution with the visitor named', () => {
    const visitorOffer = { ...occasional, id: 'visitor', type: 'visitor' } as Offer;
    const s = settleRequest({ request: r({ offerId: 'visitor' }), offer: visitorOffer, grants: [], bookings: [b('2026-12-11', 'granted', { visitor: 'Ms Rossi' })], now: NOW });
    expect(s.grants[0]).toMatchObject({ kind: 'visitor', visitor: 'Ms Rossi', dates: ['2026-12-11'] });
  });

  it('a request that made a space only lists it', () => {
    const permit = { id: 'G-9', requestId: 'R-1', employeeId: 'E-1', offerId: 'yearly-permit-lhq', kind: 'permit', from: '2027-01-01', to: '2027-12-31' } as Grant;
    const s = settleRequest({ request: r({ offerId: 'yearly-permit-lhq' }), offer: fx.company.offers.find((o) => o.id === 'yearly-permit-lhq'), grants: [permit], bookings: [], now: NOW });
    expect(s.grants).toEqual([]);
    expect(s.request?.grantIds).toEqual(['G-9']);
  });
});

for (const [name, open] of [['API', api], ['mock', mock]] as const) {
  describe(`attribution model (${name})`, () => {
    it('an attributed quota increase is a quota attribution for its period', async () => {
      const call = await open();
      const cur = (await call<CalendarView>('GET', '/api/me/calendar?month=2026-12', DANIEL)).body.quotaStatus!.perMonth!;
      const asked = await call<ParkingRequest>('POST', '/api/me/quota-increase', DANIEL, { offerId: occasional.id, askedPerMonth: cur + 4, period: { from: '2026-12-10', to: '2027-02-28' }, reason: 'Physiotherapy' });
      const done = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'grant', grantedPerMonth: cur + 2 });
      expect(done.body.updated).toHaveLength(1);
      const grants = (await call<Grant[]>('GET', '/api/me/grants', DANIEL)).body;
      const quota = grants.find((g) => g.requestId === asked.body.id);
      expect(quota).toMatchObject({ kind: 'quota', from: '2026-12-10', to: '2027-02-28', quota: { perMonth: cur + 2 } });
      const mine = (await call<MyRequest[]>('GET', '/api/me/requests', DANIEL)).body.find((x) => x.request.id === asked.body.id)!;
      expect(mine.request.grantIds).toEqual([quota!.id]);
    });

    // Mock mode books app days without a request (older shortcut), so only the API makes their grant.
    it.skipIf(name === 'mock')('a day booked in the app becomes a days attribution once the daily round attributes it', async () => {
      const call = await open();
      const booked = await call<Booking[]>('POST', '/api/me/bookings', 'E-0005', { carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' });
      expect(booked.status).toBe(200);
      const requestId = booked.body[0]!.requestId!;
      expect((await call<Grant[]>('GET', '/api/me/grants', 'E-0005')).body.some((g) => g.requestId === requestId)).toBe(false);
      await call('POST', '/api/demo/clock', DESK, { now: '2026-12-09T15:05:00+01:00' });
      const mine = (await call<MyRequest[]>('GET', '/api/me/requests', 'E-0005')).body.find((x) => x.request.id === requestId)!;
      expect(mine.request.status).toBe('granted');
      const g = (await call<Grant[]>('GET', '/api/me/grants', 'E-0005')).body.find((x) => x.requestId === requestId);
      expect(g).toMatchObject({ kind: 'days', dates: ['2026-12-10'] });
      expect(mine.request.grantIds).toEqual([g!.id]);
    });

    it('an attribution the desk ends early says it was withdrawn', async () => {
      const call = await open();
      const res = await call('POST', '/api/grants/G-00001/actions', DESK, { action: 'end', lastDay: '2026-12-15', reason: 'leaves the region' });
      expect(res.status).toBe(200);
      const g = (await call<Grant[]>('GET', '/api/me/grants', INES)).body.find((x) => x.id === 'G-00001');
      expect(g).toMatchObject({ endedOn: '2026-12-15', endReason: 'withdrawn' });
    });
  });
}
