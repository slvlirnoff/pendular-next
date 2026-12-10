/**
 * Company configuration review (Cyprien, 10 Dec): quotas by condition on the offer (PT subsidy
 * holders 4 days, carpool passengers 6 days) replace the company-wide "days for subsidy holders";
 * occasional days are only for people without a parking space of their own; no carpool tier in the
 * yearly policies; no mobility budget or monthly permit in the demo. API and mock mode.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { CalendarView, MyOffer } from '@pareto/parking/contract';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const MONTH = '2026-12';

type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function api(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}
function mock(): Call {
  const m = createFixtureApi(fx);
  return async (method, path, user, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
    return { status: r.status, body: r.body as any };
  };
}

const today = '2026-12-10';
const live = (g: { from: string; to?: string | null; endedOn?: string }) => g.from <= today && (!g.to || g.to >= today) && !g.endedOn;
const ptOffer = fx.company.offers.find((o) => o.type === 'ptSubsidy')!;
const ptHolder = fx.seed.grants.find((g) => g.offerId === ptOffer.id && live(g) && !fx.seed.grants.some((x) => x.employeeId === g.employeeId && x.crewRole === 'passenger'))!.employeeId;
const permitHolder = fx.seed.grants.find((g) => g.kind === 'permit' && g.carParkId === 'lhq-garage' && live(g))!.employeeId;

describe('demo data', () => {
  it('has no mobility budget, no monthly permit, no carpool tier in the yearly policies', () => {
    expect(fx.company.offers.map((o) => o.id)).not.toContain('mobility-budget');
    expect(fx.company.offers.map((o) => o.id)).not.toContain('monthly-permit');
    expect(fx.seed.grants.filter((g) => g.kind === 'budget')).toHaveLength(0);
    for (const p of fx.company.roundPolicies.filter((x) => x.kind === 'yearly')) expect(p.tiers.some((t) => JSON.stringify(t.who).includes('carpoolConfirmed'))).toBe(false);
    const occ = fx.company.offers.find((o) => o.type === 'occasional')!;
    expect(occ.eligibility).toEqual({ all: [{ field: 'holdsPermit', op: 'isFalse' }] });
    expect(occ.quota?.byCondition?.map((r) => r.perMonth)).toEqual([4, 6]);
  });
});

for (const [name, make] of [['API', api], ['mock', async () => mock()]] as const) {
  describe(`quota rules and occasional eligibility (${name})`, () => {
    it('gives a PT subsidy holder 4 days a month, others the offer’s 8', async () => {
      const call = await make();
      const pt = (await call<CalendarView>('GET', `/api/me/calendar?month=${MONTH}`, ptHolder)).body;
      expect(pt.quotaStatus?.perMonth).toBe(4);
      const other = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && !fx.seed.grants.some((g) => g.employeeId === e.id && live(g)))!;
      expect((await call<CalendarView>('GET', `/api/me/calendar?month=${MONTH}`, other.id)).body.quotaStatus?.perMonth).toBe(8);
    });

    it('does not offer occasional days to someone with a parking space of their own', async () => {
      const call = await make();
      const offers = (await call<MyOffer[]>('GET', '/api/me/offers', permitHolder)).body;
      expect(offers.find((o) => o.offer.type === 'occasional')?.status).toBe('notEligible');
    });
  });
}
