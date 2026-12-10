/**
 * Sites across offers, rounds and requests (Cyprien, 10 Dec): one yearly permit offer and one
 * yearly round per site, and nobody asks for, books or is placed in a car park of another site.
 * In the API and in mock mode (same answers), plus what the seed keeps true.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type MyOffer, type RoundSummary } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { evaluate, offerAtSite, offerForSite, offerSiteProblems, roundSite, subjectFor, yearlyRoundAt } from '@pareto/parking';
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
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, path, user, body) => {
    const res = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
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
