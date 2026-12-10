/**
 * Company configuration review (Cyprien, 10 Dec): the tier policy holds what decides a round (daily
 * time and leftover deadline, days to accept), an offer names its policy (a site may have its own),
 * yearly rounds are made on their own once an offer has its policy, and a round whose tiers the desk
 * changed keeps them when the policy is saved. API and mock mode.
 */
import { describe, expect, it } from 'vitest';
import { dailyPolicyOf, policyDiff, policyIdOf, policyUses, samePolicy } from '@pareto/parking';
import { createFixtureApi, demoOnboardingCalls, fillPath } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Offer, Round, RoundPolicy } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

async function api() {
  const p = await openApp(fx);
  const call = async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': DESK, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  return { svc: p.service, call };
}

function mock() {
  const m = createFixtureApi(fx);
  const call = async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': DESK, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body } : {}) });
    return { status: r.status, body: r.body as T };
  };
  return { call };
}

const policies = fx.company.roundPolicies;
const daily = policies.find((p) => p.kind === 'daily')!;
const yearlyLhq = policies.find((p) => p.id === 'policy-yearly-lhq')!;

describe('policy helpers', () => {
  it('a site’s own policy wins over the offer’s', () => {
    const o = { roundPolicyId: 'a', roundPolicyBySite: { renens: 'b' } } as Pick<Offer, 'roundPolicyId' | 'roundPolicyBySite'>;
    expect(policyIdOf(o, 'renens')).toBe('b');
    expect(policyIdOf(o, 'lausanne-hq')).toBe('a');
    expect(policyIdOf(o)).toBe('a');
  });

  it('finds the daily policy of a car park through its site', () => {
    const own: RoundPolicy = { ...daily, id: 'policy-daily-renens', runsAt: '13:00' };
    const offers = fx.company.offers.map((o) => (o.type === 'occasional' ? { ...o, roundPolicyBySite: { renens: own.id } } : o));
    const renensPark = fx.company.carParks.find((c) => c.siteId === 'renens')!.id;
    const x = { offers, policies: [...policies, own], carParks: fx.company.carParks };
    expect(dailyPolicyOf(x, renensPark)?.id).toBe(own.id);
    expect(dailyPolicyOf(x, 'lhq-garage')?.id).toBe(daily.id);
    expect(policyUses(own.id, offers).map((u) => u.siteIds)).toEqual([['renens']]);
    // The offer's own policy now covers the other sites of the offer only.
    expect(policyUses(daily.id, offers)[0]!.siteIds).not.toContain('renens');
  });

  it('tells which tiers of a round differ from its policy', () => {
    expect(policyDiff(yearlyLhq, { ...yearlyLhq, lotterySeed: 9, name: { fr: 'x' } })).toBeNull();
    const extra = { ...yearlyLhq.tiers[0]!, id: 'night' };
    const d = policyDiff({ ...yearlyLhq, tiers: [...yearlyLhq.tiers, extra] }, yearlyLhq)!;
    expect(d.added).toEqual(['night']);
    expect(d.removed).toEqual([]);
    expect(samePolicy({ ...yearlyLhq, tieBreak: 'seniority' }, yearlyLhq)).toBe(false);
  });
});

describe.each([
  ['API', api],
  ['mock', async () => mock()],
] as const)('rounds and policies (%s)', (_name, open) => {
  it('an onboarded company gets one yearly round per site without a create call', async () => {
    const { call } = await open();
    // The wizard's calls without POST /api/rounds: offers, policies and car parks are enough.
    for (const c of demoOnboardingCalls(fx).filter((x) => x.key !== 'POST /api/rounds' && x.key !== 'POST /api/employees/upload')) {
      const [method, path] = c.key.split(' ') as [string, string];
      const r = await call(method, fillPath(path, c.params), c.body);
      expect(r.status, `${c.key} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
    }
    const yearly = (await call<{ id: string; siteId: string; status: string }[]>('GET', '/api/rounds?kind=yearly')).body;
    expect(yearly.map((r) => r.siteId).sort()).toEqual(['lausanne-hq', 'renens']);
    expect(yearly.every((r) => r.status === 'open')).toBe(true);
    // An offer without a policy is flagged, and makes no round.
    const review = (await call<{ steps: { problems: { key: string }[] }[] }>('GET', '/api/onboarding')).body;
    expect(review.steps.flatMap((x) => x.problems.map((p) => p.key))).not.toContain('offerNoPolicy');
  });

  it('publishing a site’s round drafts the next one (rounds are made, not created by hand)', async () => {
    const { call } = await open();
    const r = fx.seed.rounds.find((x) => x.kind === 'yearly' && x.siteId === 'renens')!;
    const sim = await call<{ simulationId: string }>('POST', `/api/rounds/${r.id}/simulate`, {});
    expect(sim.status).toBe(200);
    const pub = await call('POST', `/api/rounds/${r.id}/publish`, { simulationId: sim.body.simulationId, confirmOpenItems: true });
    expect(pub.status, JSON.stringify(pub.body).slice(0, 300)).toBe(200);
    const yearly = (await call<{ id: string; status: string; covers: { from: string } }[]>('GET', '/api/rounds?kind=yearly')).body;
    expect(yearly.some((x) => x.id !== r.id && x.covers.from === '2028-01-01' && x.status === 'open')).toBe(true);
  });

  it('saving a policy leaves a round whose tiers the desk changed, and moves the others', async () => {
    const { call } = await open();
    const r = fx.seed.rounds.find((x) => x.kind === 'yearly' && x.policy.id === 'policy-yearly-lhq')!;
    const extra = { ...yearlyLhq.tiers[0]!, id: 'night', name: { fr: 'Nuit', en: 'Night' } };
    // The desk changes the round's tiers by hand.
    expect((await call('PUT', `/api/rounds/${r.id}/policy`, { ...r.policy, tiers: [...r.policy.tiers, extra] })).status).toBe(200);
    // Another change to the policy itself: the round keeps its own tiers.
    expect((await call('PUT', `/api/round-policies/${yearlyLhq.id}`, { ...yearlyLhq, acceptWithinDays: 10 })).status).toBe(200);
    const after = (await call<Round>('GET', `/api/rounds/${r.id}`)).body;
    expect(after.policy.tiers.map((t) => t.id)).toContain('night');
    // Saving the round's tiers to the policy: both agree again.
    expect((await call('PUT', `/api/round-policies/${yearlyLhq.id}`, { ...after.policy, lotterySeed: yearlyLhq.lotterySeed })).status).toBe(200);
    const pol = (await call<RoundPolicy[]>('GET', '/api/round-policies')).body.find((p) => p.id === yearlyLhq.id)!;
    expect(pol.tiers.map((t) => t.id)).toContain('night');
  });

  it('the daily policy’s time is the occasional offer’s, and refuses a bad time', async () => {
    const { call } = await open();
    expect((await call('PUT', `/api/round-policies/${daily.id}`, { ...daily, runsAt: '25:00' })).status).toBe(400);
    expect((await call('PUT', `/api/round-policies/${daily.id}`, { ...daily, runsAt: '14:30' })).status).toBe(200);
    const occ = (await call<{ offers: Offer[] }>('GET', '/api/offers')).body.offers.find((o) => o.type === 'occasional')!;
    expect(occ.calendar.runsAt).toBe('14:30');
  });

  it('the policy of an offer changes in place, even with requests', async () => {
    const { call } = await open();
    const occ = (await call<{ offers: Offer[] }>('GET', '/api/offers')).body.offers.find((o) => o.type === 'occasional')!;
    const res = await call<Offer>('PUT', `/api/offers/${occ.id}`, { ...occ, roundPolicyBySite: { renens: daily.id } });
    expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(200);
    expect(res.body.version ?? 1).toBe(occ.version ?? 1);
  });
});

describe('daily rounds per site (API)', () => {
  it('a site’s own daily policy decides its car parks’ rounds, at its own time', async () => {
    const { svc, call } = await api();
    const own: RoundPolicy = { ...daily, id: 'policy-daily-renens', name: { fr: 'Quotidien Renens' }, runsAt: '13:00', kind: 'daily' };
    expect((await call('PUT', `/api/round-policies/${own.id}`, own)).status).toBe(200);
    const occ = svc.db.all('offers').find((o) => o.type === 'occasional')!;
    expect((await call('PUT', `/api/offers/${occ.id}`, { ...occ, roundPolicyBySite: { renens: own.id } })).status).toBe(200);
    const renensPark = svc.dailyCarParks().find((c) => svc.db.get('carParks', c)?.siteId === 'renens')!;
    const round = svc.dailyRound('2026-12-16', renensPark);
    expect(round.policy.id).toBe(own.id);
    expect(round.runsAt).toBe('2026-12-15T13:00:00+01:00');
    expect(svc.dailyRound('2026-12-16', 'lhq-garage').runsAt).toBe('2026-12-15T15:00:00+01:00');
  });
});
