/**
 * Sites across offers, rounds and requests (Cyprien, 10 Dec): one yearly permit offer and one
 * yearly round per site, and nobody asks for, books or is placed in a car park of another site.
 * In the API and in mock mode (same answers), plus what the seed keeps true.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type MyOffer, type RoundSummary } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { contextFromFixtures, evaluate, ledgerForMonth, offerAtSite, offerForSite, offerSiteProblems, roundSite, subjectFor, yearlyRoundAt } from '@pareto/parking';
import type { Offer, ParkingRequest } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const parks = fx.company.carParks;
const siteOf = new Map(parks.map((c) => [c.id, c.siteId]));
const emp = new Map(fx.employees.employees.map((e) => [e.id, e]));
const offer = (id: string) => fx.company.offers.find((o) => o.id === id)! as Offer;

type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function real(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, path, user, body) => {
    const res = await m.handle({ method, url: path, headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': user }, body });
    return { status: res.status, body: res.body as any };
  };
}

/** A Renens driver the yearly offer lets in, with no permit and no 2027 request. */
const commuteOf = new Map(fx.commutes.records.map((r) => [r.employeeId, r]));
const RENENS = fx.employees.employees.find(
  (e) =>
    e.siteId === 'renens' &&
    !e.persona &&
    !!e.declared.plates?.length &&
    !fx.seed.grants.some((g) => g.employeeId === e.id) &&
    !fx.seed.requests.some((r) => r.employeeId === e.id) &&
    evaluate(offer('yearly-permit-renens').eligibility, subjectFor({ employee: e, commute: commuteOf.get(e.id) ?? null, grants: [], offers: fx.company.offers, config: fx.company.company.config! })).pass,
)!.id;
const PLATE = emp.get(RENENS)!.declared.plates![0]!;
const LHQ = 'E-0001';
/** B3 (QW2): a permit holder may ask a day at another site; someone at Lausanne HQ without a permit may not. */
const LHQ_NO_PERMIT = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && !fx.seed.grants.some((g) => g.employeeId === e.id && (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.to >= '2026-12-14'))!.id;

describe('sites: helpers', () => {
  it('a yearly-round offer is for one site, with car parks of its sites only', () => {
    expect(offerSiteProblems(offer('yearly-permit-lhq'), parks)).toEqual([]);
    expect(offerSiteProblems({ ...offer('yearly-permit-lhq'), siteIds: ['lausanne-hq', 'renens'] }, parks)[0]).toMatch(/one site/);
    expect(offerSiteProblems({ ...offer('yearly-permit-lhq'), carParkIds: ['lhq-garage', 'renens-lot'] }, parks)[0]).toMatch(/renens-lot/);
    // Day offers may cover both sites.
    expect(offerSiteProblems(offer('occasional'), parks)).toEqual([]);
  });

  it('shows each person the car parks of their own site', () => {
    expect(offerAtSite(offer('yearly-permit-lhq'), 'renens', parks)).toBe(false);
    expect(offerAtSite(offer('carpool'), 'renens', parks)).toBe(false);
    expect(offerAtSite(offer('pt-subsidy'), 'renens', parks)).toBe(true);
    const occ = offerForSite(offer('occasional'), 'renens', parks);
    expect(occ.carParkIds).toEqual(['renens-lot']);
    expect(yearlyRoundAt(fx.seed.rounds, 'yearly-permit-renens', 'renens', '2027-01-01', parks)?.id).toBe('round-yearly-2027-renens');
  });
});

describe('sites: what the seed keeps true', () => {
  it('one yearly permit offer and one 2027 yearly round per site', () => {
    const yearly = fx.company.offers.filter((o) => o.type === 'yearlyPermit');
    expect(yearly.map((o) => o.siteIds)).toEqual([['lausanne-hq'], ['renens']]);
    for (const o of yearly) expect(o.carParkIds.every((c) => siteOf.get(c) === o.siteIds[0])).toBe(true);
    const rounds = fx.seed.rounds.filter((r) => r.kind === 'yearly' && r.covers.from === '2027-01-01');
    expect(rounds.map((r) => r.siteId).sort()).toEqual(['lausanne-hq', 'renens']);
    for (const r of rounds) expect(offer(r.offerId).siteIds).toEqual([r.siteId]);
  });

  it('every round names its site; nobody asks for, holds or books a car park of another site', () => {
    for (const r of fx.seed.rounds) expect(roundSite(r, parks), r.id).toBeTruthy();
    for (const r of fx.seed.requests as ParkingRequest[]) if (r.carParkId) expect(siteOf.get(r.carParkId), r.id).toBe(emp.get(r.employeeId)?.siteId);
    for (const g of fx.seed.grants) if (g.carParkId) expect(siteOf.get(g.carParkId), g.id).toBe(emp.get(g.employeeId)?.siteId);
    for (const b of fx.seed.bookings) expect(siteOf.get(b.carParkId), b.id).toBe(emp.get(b.employeeId)?.siteId);
    // A round's requests are all from its site.
    for (const r of fx.seed.requests as ParkingRequest[]) {
      const round = r.roundId ? fx.seed.rounds.find((x) => x.id === r.roundId) : undefined;
      if (round) expect(roundSite(round, parks), r.id).toBe(emp.get(r.employeeId)?.siteId);
    }
  });
});

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`sites (${name})`, () => {
    it('lists the yearly offer of the person’s site only, with that site’s car parks', async () => {
      const call = await open();
      const ren = (await call<MyOffer[]>('GET', '/api/me/offers', RENENS)).body;
      expect(ren.filter((o) => o.offer.type === 'yearlyPermit').map((o) => o.offer.id)).toEqual(['yearly-permit-renens']);
      expect(ren.find((o) => o.offer.id === 'occasional')!.offer.carParkIds).toEqual(['renens-lot']);
      expect(ren.some((o) => o.offer.type === 'carpool')).toBe(false);
      const hq = (await call<MyOffer[]>('GET', '/api/me/offers', LHQ)).body;
      expect(hq.filter((o) => o.offer.type === 'yearlyPermit').map((o) => o.offer.id)).toEqual(['yearly-permit-lhq']);
      expect(hq.find((o) => o.offer.id === 'occasional')!.offer.carParkIds).not.toContain('renens-lot');
    });

    it('a Renens request joins the Renens round; another site’s offer or car park is refused', async () => {
      const call = await open();
      const r = await call<ParkingRequest>('POST', '/api/me/requests', RENENS, { offerId: 'yearly-permit-renens', plate: PLATE, declared: { plates: [PLATE] }, acknowledgedGivesUp: true });
      expect(r.status).toBe(200);
      expect(r.body.roundId, JSON.stringify(r.body).slice(0, 600)).toBe('round-yearly-2027-renens');
      expect(r.body.carParkId).toBe('renens-lot');
      expect((await call('POST', '/api/me/requests', RENENS, { offerId: 'yearly-permit-lhq', plate: PLATE, acknowledgedGivesUp: true })).status).toBe(409);
      expect((await call('POST', '/api/me/requests', LHQ, { offerId: 'occasional', carParkId: 'renens-lot', dates: ['2026-12-11'] })).status).toBe(409);
    });

    it('refuses a day booked at another site, a second yearly round for a site and period, and a round move to another site', async () => {
      const call = await open();
      const day = await call('POST', '/api/me/bookings', LHQ_NO_PERMIT, { carParkId: 'renens-lot', dates: ['2026-12-14'] });
      expect(day.status, JSON.stringify(day.body)).toBe(409);
      expect((day.body as { code?: string }).code ?? (day.body as { error?: string }).error).toBe('otherSite');
      const twin = await call('POST', '/api/rounds', DESK, { kind: 'yearly', siteId: 'renens', policyId: fx.company.roundPolicies[0]!.id, covers: { from: '2027-01-01', to: '2027-12-31' }, opensAt: '2026-10-01T00:00:00+01:00', closesAt: '2026-10-31T23:59:00+01:00', runsAt: '2026-11-15T06:00:00+01:00' });
      expect(twin.status, JSON.stringify(twin.body)).toBe(409);
      const move = await call('POST', '/api/rounds/round-yearly-2027-lhq/overrides', DESK, { employeeId: LHQ, action: 'moveCarPark', carParkId: 'renens-lot', reason: 'test' });
      expect(move.status, JSON.stringify(move.body)).toBe(409);
    });

    it('keeps visitor spaces open at both sites (Cyprien, 10 Dec)', async () => {
      const call = await open();
      const v = (await call<MyOffer[]>('GET', '/api/me/offers', LHQ)).body.find((o) => o.offer.type === 'visitor')!;
      expect(v.offer.carParkIds).toEqual(expect.arrayContaining(['lhq-garage', 'renens-lot']));
      const b = await call('POST', '/api/me/bookings', LHQ, { carParkId: 'renens-lot', dates: ['2026-12-14'], part: 'full', visitor: 'Ana Silva' });
      expect(b.status).toBe(200);
    });

    it('lists rounds with their site', async () => {
      const call = await open();
      const list = (await call<RoundSummary[]>('GET', '/api/rounds?kind=yearly', DESK)).body;
      expect(list.filter((r) => r.covers.from === '2027-01-01').map((r) => r.siteId).sort()).toEqual(['lausanne-hq', 'renens']);
    });
  });
}

describe('sites: the offer editor (API)', () => {
  it('refuses a yearly-round offer over two sites, or a car park of another site', async () => {
    const call = await real();
    const base = offer('yearly-permit-renens');
    const { id: _id, ...body } = base;
    expect((await call('POST', '/api/offers', DESK, { ...body, siteIds: ['lausanne-hq', 'renens'], carParkIds: ['lhq-garage', 'renens-lot'] })).status).toBe(400);
    expect((await call('POST', '/api/offers', DESK, { ...body, carParkIds: ['renens-lot', 'lhq-garage'] })).status).toBe(400);
    expect((await call('POST', '/api/offers', DESK, { ...body, name: { fr: 'Annuel Renens bis' } })).status).toBe(200);
  });
});

// --- Motorbike day ticket (Cyprien, 10 Dec) -------------------------------------------------------
/** At Lausanne, a car and no motorbike declared, nothing granted (so every day is free). */
const CAR_ONLY = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && (e.vehicles ?? []).length === 1 && e.vehicles![0]!.kind === 'car' && !fx.seed.grants.some((g) => g.employeeId === e.id) && !fx.seed.bookings.some((b) => b.employeeId === e.id))!;
const RIDER = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && (e.vehicles ?? []).some((v) => v.kind === 'motorbike') && !(e.vehicles ?? []).some((v) => v.kind !== 'motorbike'))!.id;

describe('motorbike day ticket: what the seed keeps true', () => {
  it('one motorbike offer at HQ; its days sit in the motorbike pool, never over its spaces', () => {
    const o = fx.company.offers.filter((x) => x.type === 'motorbike');
    expect(o.map((x) => x.siteIds)).toEqual([['lausanne-hq']]);
    const pool = fx.company.pools.find((p) => p.category === 'motorbike')!;
    const days = fx.seed.bookings.filter((b) => b.poolId === pool.id);
    expect(days.length).toBeGreaterThan(20);
    const perDay = new Map<string, number>();
    for (const b of days) perDay.set(b.date, (perDay.get(b.date) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(pool.spaces);
    for (const b of days) expect((emp.get(b.employeeId)?.vehicles ?? []).some((v) => v.kind === 'motorbike'), b.id).toBe(true);
    // Charged at the day ticket's price, not the occasional car day's.
    const ids = new Set(days.map((b) => b.id));
    const lines = ledgerForMonth('2026-12', contextFromFixtures(fx, '2026-12-20T12:00:00+01:00'), fx.employees.employees).filter((l) => !!l.ref && ids.has(l.ref));
    expect(lines.length).toBe(days.filter((b) => b.date.startsWith('2026-12')).length);
    expect(new Set(lines.map((l) => l.chf))).toEqual(new Set([o[0]!.price!.chf]));
  });
});

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`motorbike day ticket (${name})`, () => {
    it('books a day in the motorbike pool for a rider; others enter their motorbike plate in the form', async () => {
      const call = await open();
      const mine = (await call<MyOffer[]>('GET', '/api/me/offers', RIDER)).body.find((o) => o.offer.type === 'motorbike')!;
      expect(mine.status).not.toBe('notEligible');
      const free = ['2026-12-21', '2026-12-22', '2026-12-23'].find((d) => !fx.seed.bookings.some((b) => b.employeeId === RIDER && b.date === d))!;
      const r = await call<ParkingRequest>('POST', '/api/me/requests', RIDER, { offerId: 'motorbike-day', dates: [free] });
      expect(r.status).toBe(200);
      expect(r.body.status).toBe('granted');
      // No motorbike declared: the ticket is offered, the form asks for the plate (Cyprien, 10 Dec).
      expect((await call<MyOffer[]>('GET', '/api/me/offers', CAR_ONLY.id)).body.find((o) => o.offer.type === 'motorbike')!.status).toBe('eligible');
      const day = ['2026-12-21', '2026-12-22', '2026-12-23'].find((d) => !fx.seed.bookings.some((b) => b.employeeId === CAR_ONLY.id && b.date === d))!;
      expect((await call('POST', '/api/me/requests', CAR_ONLY.id, { offerId: 'motorbike-day', dates: [day] })).status).toBe(409);
      const asCar = await call('POST', '/api/me/requests', CAR_ONLY.id, { offerId: 'motorbike-day', dates: [day], plate: CAR_ONLY.vehicles![0]!.plate });
      expect(asCar.status, JSON.stringify(asCar.body)).toBe(400);
      const typed = await call<ParkingRequest>('POST', '/api/me/requests', CAR_ONLY.id, { offerId: 'motorbike-day', dates: [day], plate: 'vd 5511' });
      expect(typed.status).toBe(200);
      expect(typed.body.plate).toBe('VD 5511');
      const vs = (await call<{ plate: string; kind: string }[]>('GET', '/api/me/vehicles', CAR_ONLY.id)).body;
      expect(vs.find((v) => v.kind === 'motorbike')?.plate).toBe('VD 5511');
      expect(vs.some((v) => v.kind !== 'motorbike')).toBe(true);
      expect((await call<MyOffer[]>('GET', '/api/me/offers', RENENS)).body.some((o) => o.offer.type === 'motorbike')).toBe(false);
    });
  });
}
