/**
 * Next yearly round (Cyprien, 10 Dec): no fixed year. Company setup proposes the site's next period,
 * POST /api/rounds without dates takes it, and publishing a yearly round drafts the following one.
 * In the API and in mock mode (same answers), plus the pure rule.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, nextYearlyPeriod, periodLabel, yearlyRoundNow, type MyOffer, type NextRoundView, type Simulation } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Offer, Round } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const parks = [
  { id: 'a', siteId: 's1' },
  { id: 'b', siteId: 's2' },
];
const offer = (cal: Offer['calendar']) => ({ id: 'y', calendar: cal });
const yr = (id: string, from: string, to: string, extra: Partial<Round> = {}) =>
  ({ id, kind: 'yearly', offerId: 'y', siteId: 's1', carParkIds: ['a'], covers: { from, to }, opensAt: `${Number(from.slice(0, 4)) - 1}-10-01T00:00:00+01:00`, closesAt: `${Number(from.slice(0, 4)) - 1}-10-31T23:59:00+01:00`, runsAt: `${Number(from.slice(0, 4)) - 1}-11-15T06:00:00+01:00`, status: 'published', ...extra }) as Round;

describe('nextYearlyPeriod', () => {
  const cal = { period: 'calendarYear' as const, opensOn: '2026-10-01', closesOn: '2026-10-31', runsOn: '2026-11-15' };

  it('follows the site’s last round, with the offer’s calendar moved to that year', () => {
    const n = nextYearlyPeriod({ offer: offer(cal), siteId: 's1', rounds: [yr('r26', '2026-01-01', '2026-12-31'), yr('r27', '2027-01-01', '2027-12-31')], carParks: parks, today: '2026-12-10' });
    expect(n).toMatchObject({ covers: { from: '2028-01-01', to: '2028-12-31' }, opensOn: '2027-10-01', closesOn: '2027-10-31', runsOn: '2027-11-15', label: '2028', late: false, after: 'r27' });
  });

  it('reads only the rounds of its own site', () => {
    const other = { ...yr('x', '2027-01-01', '2027-12-31'), siteId: 's2', carParkIds: ['b'] };
    const n = nextYearlyPeriod({ offer: offer(cal), siteId: 's1', rounds: [other], carParks: parks, today: '2026-06-10' });
    expect(n.covers).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(n.late).toBe(false);
  });

  it('a first round set up in December opens today, runs late and still covers 1 January (B1, Y13)', () => {
    const n = nextYearlyPeriod({ offer: offer(cal), siteId: 's1', rounds: [], carParks: parks, today: '2026-12-10' });
    expect(n).toMatchObject({ opensOn: '2026-12-10', closesOn: '2026-12-31', runsOn: '2027-01-03', covers: { from: '2027-01-01', to: '2027-12-31' }, late: true, label: '2027' });
  });

  it('without calendar dates: 1-31 October, run 15 November for a calendar year', () => {
    const n = nextYearlyPeriod({ offer: offer({ period: 'calendarYear' }), siteId: 's1', rounds: [], carParks: parks, today: '2027-03-01' });
    expect(n).toMatchObject({ covers: { from: '2028-01-01', to: '2028-12-31' }, opensOn: '2027-10-01', closesOn: '2027-10-31', runsOn: '2027-11-15' });
  });

  it('a fiscal year from April gives a period across two years', () => {
    const n = nextYearlyPeriod({ offer: offer({ period: 'anniversary' }), siteId: 's1', rounds: [], carParks: parks, today: '2026-06-01', fiscalYearStartMonth: 4 });
    expect(n.covers).toEqual({ from: '2027-04-01', to: '2028-03-31' });
    expect(n.label).toBe('2027/28');
    expect(n.opensOn).toBe('2027-01-01');
    expect(periodLabel({ from: '2028-01-01', to: '2028-12-31' })).toBe('2028');
  });

  it('the request window reads the round open now, else the last one opened, else the next one', () => {
    const r27 = yr('r27', '2027-01-01', '2027-12-31', { status: 'simulated' });
    const r28 = yr('r28', '2028-01-01', '2028-12-31', { status: 'open' });
    const rounds = [yr('r26', '2026-01-01', '2026-12-31'), r27, r28];
    expect(yearlyRoundNow(rounds, 'y', 's1', parks, '2026-10-10T10:00:00+01:00')?.id).toBe('r27');
    expect(yearlyRoundNow(rounds, 'y', 's1', parks, '2026-12-10T10:00:00+01:00')?.id).toBe('r27');
    expect(yearlyRoundNow(rounds, 'y', 's1', parks, '2027-10-10T10:00:00+01:00')?.id).toBe('r28');
    expect(yearlyRoundNow([r28], 'y', 's1', parks, '2027-03-10T10:00:00+01:00')?.id).toBe('r28');
  });
});

type Call = <T = any>(method: string, path: string, body?: unknown, user?: string) => Promise<{ status: number; body: T }>;
async function real(): Promise<Call> {
  const { app } = await openApp(fx);
  return async (method, path, body, user = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, path, body, user = DESK) => {
    const res = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: res.status, body: res.body as any };
  };
}

describe.each([
  ['API', real],
  ['mock', mock],
])('next yearly round (%s)', (_name, open) => {
  it('Company setup proposes 2028 after the seeded 2027 round, and creates it without dates', async () => {
    const call = await open();
    const next = await call<NextRoundView>('GET', '/api/sites/renens/next-round');
    expect(next.status).toBe(200);
    expect(next.body).toMatchObject({ siteId: 'renens', offerId: 'yearly-permit-renens', label: '2028', covers: { from: '2028-01-01', to: '2028-12-31' }, late: false, after: 'round-yearly-2027-renens' });
    expect(next.body.opensAt.slice(0, 10)).toBe('2027-10-01');
    expect(next.body.policyId).toBe('policy-yearly-renens');
    const made = await call<Round>('POST', '/api/rounds', { kind: 'yearly', siteId: 'renens' });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ id: 'round-yearly-2028-renens', status: 'open', covers: { from: '2028-01-01', to: '2028-12-31' } });
    expect(made.body.name.en).toBe('Yearly permits 2028, Renens');
    const again = { kind: 'yearly', siteId: 'renens', covers: made.body.covers, opensAt: made.body.opensAt, closesAt: made.body.closesAt, runsAt: made.body.runsAt };
    // 10 Dec: a round nobody worked on yet gives way to a new one for its period; once simulated, it stays.
    expect((await call('POST', '/api/rounds', again)).status).toBe(200);
    const sim = await call<{ simulationId: string; round: Round }>('POST', `/api/rounds/${made.body.id}/simulate`, {});
    expect(sim.status).toBe(200);
    expect((await call('POST', `/api/rounds/${made.body.id}/overrides`, { employeeId: 'E-0001', action: 'pinOut', reason: 'test' })).status).toBe(200);
    expect((await call('POST', '/api/rounds', again)).body.error).toBe('roundExists');
    expect((await call<NextRoundView>('GET', '/api/sites/renens/next-round')).body.label).toBe('2029');
  });

  it('publishing the 2027 round drafts the 2028 round of the same site', async () => {
    const call = await open();
    const ROUND = 'round-yearly-2027-lhq';
    const sim = (await call<Simulation>('POST', `/api/rounds/${ROUND}/simulate`, {})).body;
    const simId = sim?.simulationId ?? (await call<Round>('GET', `/api/rounds/${ROUND}`)).body.result?.simulationId;
    const pub = await call<Round>('POST', `/api/rounds/${ROUND}/publish`, { simulationId: simId, confirmOpenItems: true });
    expect(pub.status).toBe(200);
    const draft = (await call<Round>('GET', '/api/rounds/round-yearly-2028-lausanne-hq')).body;
    expect(draft).toMatchObject({ status: 'open', offerId: 'yearly-permit-lhq', siteId: 'lausanne-hq', covers: { from: '2028-01-01', to: '2028-12-31' } });
    expect(draft.opensAt.slice(0, 10)).toBe('2027-10-01');
    expect(draft.policy.id).toBe('policy-yearly-lhq');
    // Renens is not touched.
    expect((await call('GET', '/api/rounds/round-yearly-2028-renens')).status).toBe(404);
  });

  it('the employee’s window reads the site’s round: closed, late requests to its waitlist', async () => {
    const call = await open();
    const offers = (await call<MyOffer[]>('GET', '/api/me/offers', undefined, 'E-0002')).body;
    const y = offers.find((m) => m.offer.type === 'yearlyPermit');
    expect(y?.window).toMatchObject({ open: false, closesOn: '2026-10-31', runsOn: '2026-11-15', period: { from: '2027-01-01', to: '2027-12-31' }, whenClosed: 'waitlistEnd' });
  });
});
