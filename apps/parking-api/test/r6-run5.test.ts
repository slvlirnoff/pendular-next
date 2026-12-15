/**
 * R6 (run 5, N-13 to N-15): round publish and the calendar.
 * - a proof still to check keeps the request out of the round; once valid it is placed (reserve or top);
 * - a request the desk already decided is left as it is by publish, and counted in the pre-publish check;
 * - late results and a period starting on a draft round are said on the dashboard and to employees;
 * - last year's holders keep their space day by day until the round is published; permits then start on the publish day;
 * - next year's drafted round does not show as the site's round before its requests open;
 * - daily rounds read "Granted." or why not, never a tier and rank; unused spaces have a reason per time.
 */
import { describe, expect, it } from 'vitest';
import type { DecideResult, HomeView, Inbox, PrepublishCheck, Simulation } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { ParkingRequest, Round } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const ROUND = 'round-yearly-2027-lhq';
const MARCO = 'E-0003';
const INES = 'E-0001';
const MARCO_PROOF = fx.seed.requests.find((r) => r.employeeId === MARCO && r.inbox.includes('proofToCheck') && r.roundId === ROUND)!.id;

async function setup() {
  const { app, service } = await openApp(fx);
  const call = async <T = any>(method: string, path: string, body?: unknown, user = DESK): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const publish = async () => {
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, {})).body;
    const pub = await call<Round>('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.simulationId, confirmOpenItems: true });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    return { sim, round: pub.body };
  };
  return { call, svc: service, publish };
}
const everyone = (r: Round) => [...r.result!.tiers.flatMap((t) => t.placements), ...r.result!.waitlist, ...(r.result!.late ?? [])];
const lhq = (inbox: Inbox) => inbox.sites!.find((s) => s.siteId === 'lausanne-hq')!;

describe('R6 publishing a yearly round', () => {
  it('leaves a request with a proof to check out of the round, then places it once the proof is valid', async () => {
    const { call, svc, publish } = await setup();
    const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
    expect(check.items.some((i) => i.kind === 'proofToCheck' && i.requestId === MARCO_PROOF)).toBe(true);
    const before = svc.request(MARCO_PROOF);
    const { sim } = await publish();
    expect(everyone(sim.round).some((p) => p.requestId === MARCO_PROOF)).toBe(false);
    const after = svc.request(MARCO_PROOF);
    expect(after.status).toBe(before.status);
    expect(after.inbox).toContain('proofToCheck');
    expect(after.placement).toBeUndefined();
    const d = (await call<DecideResult>('POST', '/api/desk/decide', { requestIds: [MARCO_PROOF], decision: 'proofValid' })).body;
    expect(['desk.done.proofValid.reserve', 'desk.done.proofValid.top']).toContain(d.done?.[0]?.text.key);
    const placed = svc.request(MARCO_PROOF);
    if (d.done?.[0]?.text.key === 'desk.done.proofValid.reserve') {
      expect(placed.status).toBe('granted');
      expect(svc.grantsOf(MARCO).some((g) => g.requestId === MARCO_PROOF && g.poolId?.includes('reserve'))).toBe(true);
    } else {
      expect(placed.status).toBe('waitlisted');
      expect(placed.placement?.rank).toBe(1);
    }
  });

  it('leaves a request the desk attributed outside the round as it is, and counts it', async () => {
    const { call, svc, publish } = await setup();
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, {})).body;
    const out = sim.round.result!.waitlist.at(-1)!;
    const req = svc.request(out.requestId);
    // As "Grant outside the round" leaves it: granted by a desk user.
    svc.db.put('requests', { ...req, status: 'granted', inbox: [], decision: { at: svc.now, by: DESK, outcome: 'granted', sentence: { en: 'Attributed by the mobility desk.' } } } as unknown as ParkingRequest);
    const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
    expect(check.outside?.granted).toBeGreaterThanOrEqual(1);
    expect(check.items.some((i) => i.requestId === out.requestId)).toBe(false);
    const { sim: sim2 } = await publish();
    expect(everyone(sim2.round).some((p) => p.requestId === out.requestId)).toBe(false);
    const after = svc.request(out.requestId);
    expect(after.status).toBe('granted');
    expect(after.decision?.by).toBe(DESK);
  });

  it('signs the results news with the desk when a desk user publishes', async () => {
    const { svc, publish } = await setup();
    const { round } = await publish();
    expect(round.publishedBy).toBe(DESK);
    const news = svc.db.all('notifications').filter((n) => n.kind === 'decision' && n.roundId === ROUND);
    expect(news.length).toBeGreaterThan(0);
    expect(news.every((n) => n.from === 'desk')).toBe(true);
  });
});

describe('R6 a yearly round late or still a draft', () => {
  it('says the results are late, on the dashboard and to the employee', async () => {
    const { call, svc } = await setup();
    svc.setClock('2026-12-15T09:00:00+01:00');
    const y = lhq((await call<Inbox>('GET', '/api/desk/inbox')).body).yearly!;
    expect(y.roundId).toBe(ROUND);
    expect(y.late).toMatchObject({ kind: 'results', resultsOn: '2026-12-14', periodFrom: '2027-01-01' });
    const home = (await call<HomeView>('GET', '/api/me/home?days=1', undefined, INES)).body;
    expect(home.yearlyAsk?.state).toBe('resultsLate');
    svc.setClock('2026-12-28T09:00:00+01:00');
    expect(lhq((await call<Inbox>('GET', '/api/desk/inbox')).body).yearly!.late).toMatchObject({ kind: 'startsSoon', days: 4 });
  });

  it('keeps last year’s space day by day from 1 Jan, then spaces start on the publish day', async () => {
    const { call, svc, publish } = await setup();
    svc.setClock('2027-01-01T10:00:00+01:00');
    const inbox = (await call<Inbox>('GET', '/api/desk/inbox')).body;
    expect(lhq(inbox).yearly!.late?.kind).toBe('started');
    const home = (await call<HomeView>('GET', '/api/me/home?days=1', undefined, INES)).body;
    expect(home.yearlyAsk).toMatchObject({ state: 'notDecided', year: '2027' });
    expect(home.yearlyAsk?.carried?.carParkName).toBeTruthy();
    expect(home.days[0]!.holding.kind).toBe('space');
    const carried = svc.grantsOf(INES).find((g) => g.carriedOver?.roundId === ROUND)!;
    expect(carried.carriedOver!.since).toBe('2026-12-31');

    svc.setClock('2027-01-05T09:00:00+01:00');
    const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
    expect(check.late).toEqual({ today: '2027-01-05', periodFrom: '2027-01-01' });
    await publish();
    const now = svc.grantsOf(INES);
    const fresh = now.find((g) => g.id.startsWith(`G-${ROUND}-`));
    const old = now.find((g) => g.id === carried.id)!;
    if (fresh) {
      expect(fresh.from).toBe('2027-01-05');
      expect(old.endedOn).toBe('2027-01-04');
    } else expect(old.endedOn).toBe('2027-01-05');
    // Nobody else holds a carried permit past the publish day.
    for (const g of svc.db.all('grants').filter((x) => x.carriedOver?.roundId === ROUND)) expect(g.endedOn).toBeDefined();
  });

  it('does not show next year’s drafted round before its requests open', async () => {
    const { call, svc, publish } = await setup();
    await publish();
    const later = svc.db.all('rounds').find((r) => r.kind === 'yearly' && r.covers.from === '2028-01-01' && r.siteId === 'lausanne-hq');
    expect(later).toBeDefined();
    svc.setClock('2027-01-11T09:00:00+01:00');
    const y = lhq((await call<Inbox>('GET', '/api/desk/inbox')).body).yearly!;
    expect(y.roundId).toBe(ROUND);
    expect(y.late).toBeUndefined();
  });
});

describe('R6 daily round words', () => {
  it('reads Attributed or why not, never a tier and rank, and says why spaces stay unused', async () => {
    const { svc } = await setup();
    svc.setClock('2026-12-09T15:01:00+01:00');
    const daily = svc.db.all('rounds').filter((r) => r.kind === 'daily' && r.status === 'published' && r.covers.from === '2026-12-10');
    expect(daily.length).toBeGreaterThan(0);
    for (const r of daily) {
      for (const p of everyone(r)) {
        expect(p.sentence.en).not.toMatch(/tier|rank|cut-off/i);
        if (p.granted && p.tierId !== 'desk') expect(p.sentence.en).toBe('Attributed.');
      }
      expect(r.result!.segments?.length).toBeGreaterThan(0);
    }
    const decided = svc.db.all('requests').filter((q) => q.roundId && daily.some((r) => r.id === q.roundId) && q.decision);
    expect(decided.length).toBeGreaterThan(0);
    for (const q of decided) expect(q.decision!.sentence.en ?? '').not.toMatch(/tier|rank/i);
  });
});
