/** T2: publish applies what the desk saw, has no hidden side effects, late requests end the waitlist. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type PrepublishCheck, type Simulation } from '@pareto/parking/contract';
import type { ParkingRequest, Round } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const ROUND = 'round-yearly-2027-lhq';
const seedReq = (f: (r: ParkingRequest) => boolean) => fx.seed.requests.find(f)!;
const CAMILLE_APPEAL = seedReq((r) => r.employeeId === 'E-0004' && r.inbox.includes('appeal'));
const SOFIA_CARPOOL = seedReq((r) => r.employeeId === 'E-0005' && r.offerId === 'carpool' && r.inbox.includes('carpoolPartner'));

async function setup() {
  const { app, service } = await openApp(fx);
  const call = async <T = any>(method: string, path: string, body?: unknown, user = DESK): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  return { call, svc: service };
}
const granted = (r: Round) => r.result!.tiers.reduce((a, t) => a + t.granted, 0);

describe('publishing a round (T2)', () => {
  it('applies the simulation on screen, not the stored run', async () => {
    const { call } = await setup();
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, { capacity: 200 })).body;
    expect(sim.simulationId).toMatch(/^sim-/);
    expect(sim.round.result!.simulationId).toBe(sim.simulationId);
    const pub = await call<Round>('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.simulationId, capacity: 200, confirmOpenItems: true });
    expect(pub.status).toBe(200);
    expect(pub.body.status).toBe('published');
    expect(pub.body.capacity).toBe(200);
    expect(granted(pub.body)).toBe(granted(sim.round));
  });

  it('refuses a simulation that no longer matches (simulate again)', async () => {
    const { call } = await setup();
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, {})).body;
    const out = sim.round.result!.tiers.flatMap((t) => t.placements).find((p) => !p.granted)!;
    await call('POST', `/api/rounds/${ROUND}/overrides`, { employeeId: out.employeeId, action: 'pinIn', reason: 'Back from leave' });
    const pub = await call('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.simulationId, confirmOpenItems: true });
    expect(pub.status).toBe(409);
    expect(pub.body.error).toBe('simulationChanged');
  });

  it('asks for a confirm while the pre-publish check has open items', async () => {
    const { call } = await setup();
    const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
    expect(check.clear).toBe(false);
    // Camille's appeal is on last year's round: it does not hold this one (Cyprien 10 Dec).
    expect(CAMILLE_APPEAL.roundId).not.toBe(ROUND);
    expect(check.items.some((i) => i.requestId === CAMILLE_APPEAL.id)).toBe(false);
    expect(check.counts.openAppeal).toBe(0);
    // M2: carpool never enters the yearly round: Sofia's carpool request is not an open item.
    expect(check.items.some((i) => i.kind === 'carpoolPending' || i.requestId === SOFIA_CARPOOL.id)).toBe(false);
    for (const i of check.items) expect(i.link).toBe(`/requests/${i.requestId}`);
    const r = await call('POST', `/api/rounds/${ROUND}/publish`, {});
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('openItems');
  });

  it('leaves open appeals and pending carpool requests as they are', async () => {
    const { call, svc } = await setup();
    const before = { appeal: svc.request(CAMILLE_APPEAL.id), carpool: svc.request(SOFIA_CARPOOL.id) };
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, {})).body;
    const everyone = [...sim.round.result!.tiers.flatMap((t) => t.placements), ...sim.round.result!.waitlist, ...(sim.round.result!.late ?? [])];
    expect(everyone.some((p) => p.requestId === CAMILLE_APPEAL.id)).toBe(false);
    expect((await call('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.simulationId, confirmOpenItems: true })).status).toBe(200);
    expect(svc.request(CAMILLE_APPEAL.id)).toEqual(before.appeal);
    expect(svc.request(SOFIA_CARPOOL.id)).toEqual(before.carpool);
  });

  it('puts late requests unranked at the end of the waitlist, in arrival order', async () => {
    const { call, svc } = await setup();
    const round = svc.round(ROUND);
    // Two people who were on the waitlist ask again after the round closed (their old requests withdrawn).
    const sim0 = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, {})).body;
    const [a, b] = sim0.round.result!.tiers.flatMap((t) => t.placements).filter((p) => p.granted).slice(-2);
    svc.db.begin();
    for (const [p, at] of [[b!, '2026-12-08T09:00:00+01:00'], [a!, '2026-12-07T09:00:00+01:00']] as const) {
      const old = svc.request(p.requestId);
      svc.db.put('requests', { ...old, status: 'cancelled' });
      svc.db.put('requests', { ...old, id: `${old.id}-LATE`, createdAt: at, status: 'submitted', inbox: [] });
    }
    // Someone the round already decides asks a second time, late: closed at publish, not left open.
    const dup = sim0.round.result!.tiers.flatMap((t) => t.placements).find((p) => p.granted && p.employeeId !== a!.employeeId && p.employeeId !== b!.employeeId)!;
    svc.db.put('requests', { ...svc.request(dup.requestId), id: 'R-DUP-LATE', createdAt: '2026-12-08T10:00:00+01:00', status: 'submitted', inbox: [] });
    svc.db.commit();
    expect(Date.parse(round.closesAt)).toBeLessThan(Date.parse('2026-12-07T09:00:00+01:00'));
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, {})).body;
    const res = sim.round.result!;
    const ranked = res.tiers.flatMap((t) => t.placements).map((p) => p.employeeId);
    expect(ranked).not.toContain(a!.employeeId);
    expect(ranked).not.toContain(b!.employeeId);
    const late = res.late!.filter((p) => [a!.employeeId, b!.employeeId].includes(p.employeeId));
    expect(late.map((p) => p.employeeId)).toEqual([a!.employeeId, b!.employeeId]);
    expect(Math.min(...late.map((p) => p.rank))).toBeGreaterThan(res.waitlist.length);
    const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
    expect(check.items.filter((i) => i.kind === 'lateRequest').map((i) => i.requestId)).toEqual(expect.arrayContaining([`${a!.requestId}-LATE`, `${b!.requestId}-LATE`]));

    await call('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.simulationId, confirmOpenItems: true });
    const after = svc.request(`${a!.requestId}-LATE`);
    expect(after.status).toBe('waitlisted');
    expect(after.placement!.rank).toBeGreaterThan(res.waitlist.length);
    const dupAfter = svc.request('R-DUP-LATE');
    expect(dupAfter.status).toBe('refused');
    expect(dupAfter.decision!.sentence.en).toMatch(/already had a request/);
    expect(svc.request(dup.requestId).status).toBe('granted');
    // Nothing of the round stays open after publish.
    expect(svc.roundRequests(svc.round(ROUND)).filter((r) => r.status === 'submitted')).toEqual([]);
  });

  it('leaves daily rounds to the clock', async () => {
    const { call } = await setup();
    const daily = (await call<{ id: string; kind: string }[]>('GET', '/api/rounds?kind=daily')).body[0]!;
    const r = await call('POST', `/api/rounds/${daily.id}/publish`, { confirmOpenItems: true });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('dailyByClock');
  });

  it('answers the same pre-publish check as the browser mock', async () => {
    const { call } = await setup();
    const real = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
    const mock = (await createFixtureApi(fx).handle({ method: 'GET', url: `/api/rounds/${ROUND}/prepublish`, headers: { 'X-Demo-User': DESK } })).body as PrepublishCheck;
    expect(mock.counts).toEqual(real.counts);
    expect(mock.items.map((i) => `${i.kind}:${i.requestId}`)).toEqual(real.items.map((i) => `${i.kind}:${i.requestId}`));
    expect(mock.notifies).toEqual(real.notifies);
    expect(real.notifies.refused).toBeGreaterThanOrEqual(0);
  });

  it('requires the simulation id for a yearly round', async () => {
    const { call } = await setup();
    const r = await call('POST', `/api/rounds/${ROUND}/publish`, { confirmOpenItems: true });
    expect(r.status).toBe(400);
  });

  it('publishes the stored result onto the requests in the browser mock', async () => {
    const api = createFixtureApi(fx);
    const h = { 'X-Demo-User': DESK };
    const round = (await api.handle({ method: 'GET', url: `/api/rounds/${ROUND}`, headers: h })).body as Round;
    expect((await api.handle({ method: 'POST', url: `/api/rounds/${ROUND}/publish`, headers: h, body: {} })).status).toBe(409);
    expect((await api.handle({ method: 'POST', url: `/api/rounds/${ROUND}/publish`, headers: h, body: { confirmOpenItems: true } })).status).toBe(200);
    const winner = round.result!.tiers.flatMap((t) => t.placements).find((p) => p.granted)!;
    const mine = (await api.handle({ method: 'GET', url: '/api/me/requests', headers: { 'X-Demo-User': winner.employeeId } })).body as { request: ParkingRequest }[];
    expect(mine.find((x) => x.request.id === winner.requestId)!.request.status).toBe('granted');
  });

  it('simulates a daily round with the spaces the 15:00 run will have, so the page and the employee card agree', async () => {
    const { call, svc } = await setup();
    const id = 'round-daily-2026-12-10';
    const sim = (await call<Simulation>('POST', `/api/rounds/${id}/simulate`, {})).body;
    await call('POST', '/api/demo/clock', { now: '2026-12-09T15:05:00+01:00' });
    const ran = svc.round(id);
    expect(ran.status).toBe('published');
    expect(ran.result!.simulationId).toBe(sim.simulationId);
    // The sentence the employee (Léo) sees is the placement's, from the same result.
    const sofia = svc.requestsOf('E-0006').find((r) => r.roundId === id)!;
    const placed = [...ran.result!.tiers.flatMap((t) => t.placements).filter((p) => p.granted), ...ran.result!.waitlist].find((p) => p.requestId === sofia.id)!;
    expect(sofia.placement!.sentence).toEqual(placed.sentence);
  });
});
