/**
 * I9 (Cyprien 14 Dec): a daily policy may name a quota-exempt tier. People who pass it, or a tier
 * above it, have no monthly quota on day requests: their days go to the daily round and wait on
 * its waitlist instead of being refused or sent to the desk for the quota. API and mock mode.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CalendarView } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { quotaExemptOf } from '@pareto/parking';
import type { Booking, RoundPolicy } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const base = loadFixtures();
const withExempt = (tierId: string | undefined) => ({
  ...base,
  company: { ...base.company, roundPolicies: base.company.roundPolicies.map((p) => (p.id === 'policy-daily' ? { ...p, ...(tierId ? { quotaExemptUpToTierId: tierId } : {}) } : p)) as RoundPolicy[] },
});
// Camille (E-0004): early shift, first PT after her start: the shift tier (d4).
const SHIFT = 'E-0004';
const MONTH = '2026-12';
const DAYS = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28', '2026-12-29'];

type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;
async function api(tierId?: string): Promise<Call> {
  const p = await openApp(withExempt(tierId));
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}
async function mock(tierId?: string): Promise<Call> {
  const m = createFixtureApi(withExempt(tierId));
  return async (method, path, user, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, ...(body !== undefined ? { body } : {}) });
    return { status: r.status, body: r.body as any };
  };
}

describe('quotaExemptOf', () => {
  const p = { tiers: [{ id: 'a', who: { field: 'reducedMobility', op: 'isTrue' } }, { id: 'b', who: { field: 'shiftGapMin', op: 'gt', value: 0 } }, { id: 'c', who: { all: [] } }] } as unknown as RoundPolicy;
  it('covers the named tier and the tiers above it, not the ones below', () => {
    expect(quotaExemptOf({ ...p, quotaExemptUpToTierId: 'b' }, (c) => JSON.stringify(c).includes('shiftGapMin'))).toBe(true);
    expect(quotaExemptOf({ ...p, quotaExemptUpToTierId: 'b' }, (c) => JSON.stringify(c).includes('reducedMobility'))).toBe(true);
    expect(quotaExemptOf({ ...p, quotaExemptUpToTierId: 'b' }, (c) => JSON.stringify(c) === '{"all":[]}')).toBe(false);
    expect(quotaExemptOf(p, () => true)).toBe(false);
    expect(quotaExemptOf({ ...p, quotaExemptUpToTierId: 'gone' }, () => true)).toBe(false);
  });
});

for (const [name, make] of [['API', api], ['mock', mock]] as const) {
  describe(`I9 quota-exempt tier (${name})`, () => {
    it('without the setting, a shift worker has the monthly quota and the extra days go to the desk', async () => {
      const call = await make();
      expect((await call<CalendarView>('GET', `/api/me/calendar?month=${MONTH}`, SHIFT)).body.quotaStatus?.perMonth).toBe(8);
      await call('POST', '/api/me/bookings', SHIFT, { carParkId: 'lhq-garage', dates: DAYS, part: 'full' });
      const mine = (await call<{ request: { inbox?: string[]; dates?: string[] } }[]>('GET', '/api/me/requests', SHIFT)).body.map((x) => x.request);
      expect(mine.filter((r) => r.inbox?.includes('quota') && r.dates?.some((d) => DAYS.includes(d))).length).toBe(1);
    });

    it('with it, the shift tier has no quota and every day asked goes to the round, none to the desk', async () => {
      const call = await make('d4-shift');
      expect((await call<CalendarView>('GET', `/api/me/calendar?month=${MONTH}`, SHIFT)).body.quotaStatus?.perMonth ?? null).toBeNull();
      const res = await call<{ booking: Booking | null }[] | Booking[]>('POST', '/api/me/bookings', SHIFT, { carParkId: 'lhq-garage', dates: DAYS, part: 'full' });
      expect(res.status).toBe(200);
      const cal = (await call<CalendarView>('GET', `/api/me/calendar?month=${MONTH}`, SHIFT)).body;
      expect(JSON.stringify(cal)).not.toContain('the mobility desk decides');
      const mine = (await call<{ request: { status: string; inbox?: string[]; dates?: string[] } }[]>('GET', '/api/me/requests', SHIFT)).body.map((x) => x.request);
      // Without the exemption, the days past the 8th would make one Quota request for the desk.
      expect(mine.filter((r) => r.inbox?.includes('quota') && r.dates?.some((d) => DAYS.includes(d)))).toEqual([]);
      expect(JSON.stringify(res.body)).not.toContain('needsCheck');
    });

    it('people in tiers below keep the quota', async () => {
      const call = await make('d4-shift');
      const other = base.employees.employees.find((e) => e.siteId === 'lausanne-hq' && !base.seed.grants.some((g) => g.employeeId === e.id && !g.endedOn && g.to >= '2026-12-10') && !e.workPattern.shiftId && !e.declared.reducedMobility && !e.declared.carpoolPartnerIds?.length)!;
      expect((await call<CalendarView>('GET', `/api/me/calendar?month=${MONTH}`, other.id)).body.quotaStatus?.perMonth).toBe(8);
    });
  });
}
