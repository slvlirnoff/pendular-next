/**
 * Cyprien 15 Dec: a day the daily round did not grant must not keep counting against the monthly quota.
 * Before, its booking stayed "waiting for the round" (`requested`) after the round was published, so four
 * old waitlisted days blocked new bookings in the employee app.
 */
import { describe, expect, it } from 'vitest';
import type { Booking, CalendarView } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const WHO = 'E-0030';

function api() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, body?: unknown, as = 'desk-mobility'): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
}

describe('a day the daily round did not grant', () => {
  it('waits as waitlisted and no longer uses the quota once the round is published', async () => {
    const call = api();
    const day = '2026-12-11';
    const used = async (who: string) => (await call<CalendarView>('GET', '/api/me/calendar?month=2026-12&carParkId=lhq-garage', undefined, who)).body.quota.used;
    // More people ask for the same day than there are spaces, so the round waitlists some.
    const asked: { who: string; requestId: string; before: number }[] = [];
    for (const e of fx.employees.employees.filter((x) => x.siteId === 'lausanne-hq').slice(0, 500)) {
      const b = await call<Booking[]>('POST', '/api/me/bookings', { carParkId: 'lhq-garage', dates: [day], part: 'full' }, e.id);
      if (b.status === 200 && b.body[0]?.requestId && b.body[0].status === 'requested') asked.push({ who: e.id, requestId: b.body[0].requestId, before: await used(e.id) });
    }
    expect(asked.length).toBeGreaterThan(100);
    // The day's round runs and publishes when the clock passes its time.
    expect((await call('POST', '/api/demo/clock', { now: '2026-12-10T20:00:00+01:00' })).status).toBe(200);
    let waitlisted = 0;
    for (const a of asked) {
      const r = (await call<any>('GET', `/api/requests/${a.requestId}`)).body.request;
      if (r.status !== 'waitlisted' && r.status !== 'refused') continue;
      waitlisted++;
      const cal = (await call<CalendarView>('GET', '/api/me/calendar?month=2026-12&carParkId=lhq-garage', undefined, a.who)).body;
      // The day counted while it waited for the round (\`before\` was read just after asking); now it does not.
      expect(cal.quota.used, `${a.who} ${r.status}`).toBeLessThanOrEqual(a.before - 1);
      const mine = (await call<any>('GET', `/api/requests/${a.requestId}`)).body;
      for (const b of (mine.bookings ?? []) as Booking[]) expect(b.status).not.toBe('requested');
    }
    expect(waitlisted).toBeGreaterThan(0);
  }, 120_000);
});
