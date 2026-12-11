/**
 * Round results stay with the desk until publish (Cyprien, 11 Dec 2026): an employee sees no rank,
 * tier, waitlist place or score of a request in a round that is not published, in any /api/me
 * answer, the mock included.
 */
import { describe, expect, it } from 'vitest';
import { asEmployeeSeesIt, createFixtureApi, type HomeView, type MyRequest, type Simulation } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const ROUND = 'round-yearly-2027-lhq';
const ME_READS = ['/api/me/home', '/api/me/requests', '/api/me/calendar?month=2026-12', '/api/me/calendar?month=2027-01', '/api/me/notifications', '/api/me/desk-thread', '/api/me/offers', '/api/me/grants'];

async function setup() {
  const { app, service } = await openApp(fx);
  const call = async <T = any>(method: string, path: string, user: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  return { call, svc: service };
}

/** Everything the employee app reads, as one text, with what it says about a request. */
async function everythingSeen(call: Awaited<ReturnType<typeof setup>>['call'], who: string): Promise<string> {
  const out: string[] = [];
  for (const p of ME_READS) out.push(JSON.stringify((await call('GET', p, who)).body));
  return out.join('\n');
}

/** No result words about the request: placement, rank, score, waitlist number. */
function expectNoResult(mine: MyRequest | undefined) {
  expect(mine).toBeDefined();
  expect(mine!.request.status).not.toBe('waitlisted');
  expect(mine!.request.status).not.toBe('granted');
  expect(mine!.request.placement).toBeUndefined();
  expect(mine!.request.decision).toBeUndefined();
  expect(mine!.rank).toBeUndefined();
  expect(mine!.scoreWords).toBeUndefined();
  expect(mine!.request.history.some((h) => h.kind === 'placed' || (h.by === 'system' && h.kind === 'decided'))).toBe(false);
}

// LHQ staff with a car and no request in the 2027 LHQ round: they ask now, after it closed.
const inRound = new Set(fx.seed.requests.filter((r) => r.roundId === ROUND).map((r) => r.employeeId));
const candidates = fx.employees.employees.filter((e) => e.siteId === 'lausanne-hq' && !e.employment?.from && !inRound.has(e.id) && (e.vehicles ?? []).some((v) => v.kind !== 'motorbike')).map((e) => e.id);

async function askLate(call: Awaited<ReturnType<typeof setup>>['call']): Promise<{ who: string; r: ParkingRequest }> {
  for (const who of candidates) {
    const res = await call<ParkingRequest>('POST', '/api/me/requests', who, { offerId: 'yearly-permit-lhq', carParkId: 'lhq-garage', declared: {} });
    if (res.status === 200 && res.body.status !== 'refused') return { who, r: res.body };
  }
  throw new Error('no LHQ employee could ask');
}

describe('no round results before publish', () => {
  it('a request sent after the closing date waits unranked: no rank, no waitlist place, no decision', async () => {
    const { call, svc } = await setup();
    expect(svc.round(ROUND).status).not.toBe('published');
    const { who, r } = await askLate(call);
    expect(r.late).toBe(true);
    expect(['submitted', 'needsCheck']).toContain(r.status);
    expect(r.placement).toBeUndefined();
    expect(r.decision).toBeUndefined();

    const mine = (await call<MyRequest[]>('GET', '/api/me/requests', who)).body.find((x) => x.request.id === r.id);
    expectNoResult(mine);
    expect(mine!.roundDates?.status).not.toBe('published');
    const home = (await call<HomeView>('GET', '/api/me/home', who)).body;
    expect(home.yearlyAsk).toMatchObject({ requestId: r.id });
    expect(home.yearlyAsk!.state).not.toBe('waitlisted');
    expect(home.yearlyAsk!.position).toBeUndefined();
    expect(await everythingSeen(call, who)).not.toMatch(/(number|numéro|Nummer|numero) \d+ (on|sur|auf|in)/);

    // The desk simulates: the employee still sees nothing of it.
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, DESK, {})).body;
    expect((sim.round.result!.late ?? []).some((p) => p.requestId === r.id)).toBe(true);
    expectNoResult((await call<MyRequest[]>('GET', '/api/me/requests', who)).body.find((x) => x.request.id === r.id));

    // Published: now the person reads their place.
    expect((await call('POST', `/api/rounds/${ROUND}/publish`, DESK, { simulationId: sim.simulationId, confirmOpenItems: true })).status).toBe(200);
    const after = (await call<MyRequest[]>('GET', '/api/me/requests', who)).body.find((x) => x.request.id === r.id)!;
    expect(['waitlisted', 'granted']).toContain(after.request.status);
    expect(after.request.placement).toBeDefined();
    expect(after.rank).toBeDefined();
  });

  it('/api/me returns no result fields for any request of an unpublished round, even one carrying a placement', async () => {
    const { call, svc } = await setup();
    // A request of the round that carries a result already (old saved data, a bug elsewhere).
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, DESK, {})).body;
    const p = sim.round.result!.waitlist[0] ?? sim.round.result!.tiers.flatMap((t) => t.placements)[0]!;
    const req = svc.request(p.requestId);
    svc.db.begin();
    svc.db.put('requests', { ...req, status: 'waitlisted', placement: p, decision: { at: svc.now, by: 'system', outcome: 'waitlisted', sentence: p.sentence }, history: [...req.history, { at: svc.now, by: 'system', kind: 'placed', status: 'waitlisted', sentence: p.sentence }] });
    svc.db.commit();
    const mine = (await call<MyRequest[]>('GET', '/api/me/requests', p.employeeId)).body.find((x) => x.request.id === p.requestId);
    expectNoResult(mine);
    const home = (await call<HomeView>('GET', '/api/me/home', p.employeeId)).body;
    expect(home.yearlyAsk?.state).not.toBe('waitlisted');
    expect(home.yearlyAsk?.position).toBeUndefined();
    // Every request of every person in the round, as their app reads it.
    const people = [...new Set(svc.roundRequests(svc.round(ROUND)).map((r) => r.employeeId))].slice(0, 60);
    for (const who of people) {
      for (const m of (await call<MyRequest[]>('GET', '/api/me/requests', who)).body.filter((x) => x.request.roundId === ROUND)) expectNoResult(m);
    }
    // The desk still sees the result.
    expect((await call('GET', `/api/requests/${p.requestId}`, DESK)).body.placement).toBeTruthy();
  });

  it('keeps a published result and a decision the desk made by hand', () => {
    const base = fx.seed.requests.find((r) => r.roundId === ROUND)!;
    const placement = { employeeId: base.employeeId, requestId: base.id, tierId: null, rank: 3, key: '–', granted: false, sentence: { fr: 'x', en: 'x' } };
    expect(asEmployeeSeesIt({ ...base, status: 'waitlisted', placement }, { kind: 'yearly', status: 'published' }).placement).toEqual(placement);
    const byDesk = { ...base, status: 'granted' as const, decision: { at: '2026-12-10T10:00:00+01:00', by: 'desk-mobility', outcome: 'granted' as const, sentence: { fr: 'ok', en: 'ok' } } };
    expect(asEmployeeSeesIt(byDesk, { kind: 'yearly', status: 'simulated' })).toEqual(byDesk);
  });

  it('the mock answers the same: a late request is sent, not waitlisted', async () => {
    const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
    const call = async <T = any>(method: string, url: string, who: string, body?: unknown) => {
      const res = await api.handle({ method, url, headers: { 'X-Demo-User': who }, ...(body !== undefined ? { body } : {}) });
      return { status: res.status, body: res.body as T };
    };
    let asked: { who: string; r: ParkingRequest } | undefined;
    for (const who of candidates) {
      const res = await call<ParkingRequest>('POST', '/api/me/requests', who, { offerId: 'yearly-permit-lhq', carParkId: 'lhq-garage', declared: {} });
      if (res.status === 200 && res.body.status !== 'refused') {
        asked = { who, r: res.body };
        break;
      }
    }
    expect(asked).toBeDefined();
    expect(asked!.r.late).toBe(true);
    expect(asked!.r.status).not.toBe('waitlisted');
    expect(asked!.r.roundId).toBe(ROUND);
    expect(asked!.r.awaitsRound).toBeUndefined();
    expectNoResult((await call<MyRequest[]>('GET', '/api/me/requests', asked!.who)).body.find((x) => x.request.id === asked!.r.id));
  });
});
