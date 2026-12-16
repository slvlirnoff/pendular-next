/** N8-N10: the four tabs' addresses, old ones kept; what Mine lists; a suspended day and the desk's actions in words. */
import { describe, expect, it } from 'vitest';
import type { CalendarDay, HomeDay } from '@pareto/parking/contract';
import type { Grant } from '@pareto/parking';
import { canonical, to } from '../src/lib/nav.js';
import { mineOf, priceNow } from '../src/lib/benefits.js';
import { holdingText } from '../src/lib/home.js';
import { dayCell } from '../src/lib/calendar.js';

describe('N8 addresses', () => {
  it('maps every old address to its new place', () => {
    const cases: [string[], string[]][] = [
      [[], ['today']],
      [['home'], ['today']],
      [['book', 'release'], ['today', 'days', 'release']],
      [['book', 'book', '2026-12-14'], ['today', 'days', 'book', '2026-12-14']],
      [['offers'], ['benefits', 'ask']],
      [['offers', 'yearly-permit-lhq'], ['benefits', 'ask', 'yearly-permit-lhq']],
      [['requests'], ['benefits', 'requests']],
      [['requests', 'R-00609'], ['benefits', 'requests', 'R-00609']],
      [['requests', 'payments'], ['benefits', 'payments']],
      [['carpool'], ['commute', 'carpool']],
      [['claims'], ['trips', 'claims']],
      [['trips', 'booking', 'FB-1'], ['trips', 'booking', 'FB-1']],
      [['desk'], ['me', 'messages']],
      [['desk', 'payment'], ['me', 'messages', 'payment']],
      [['changed', 'longLeave'], ['me', 'changed', 'longLeave']],
      [['settings'], ['me', 'settings']],
      [['survey'], ['me', 'survey']],
      [['nowhere'], ['today']],
    ];
    for (const [from, want] of cases) expect(canonical(from)).toEqual(want);
  });

  it('new addresses stay as they are, and every link lands on a known place', () => {
    for (const link of Object.values(to).map((f) => (f as (a?: string) => string)('x'))) {
      const path = link.replace(/^#\//, '').split('/');
      expect(canonical(path)).toEqual(path);
    }
  });
});

describe('N10 Mine', () => {
  const g = (x: Partial<Grant>): Grant => ({ id: 'G1', requestId: 'R1', employeeId: 'E-0001', offerId: 'yearly-permit-lhq', kind: 'permit', from: '2026-01-01', to: '2026-12-31', ...x });
  it('lists what runs now, then what starts later, never a day booking or an ended attribution', () => {
    const rows = mineOf([g({ id: 'next', from: '2027-01-01', to: '2027-12-31' }), g({}), g({ id: 'b', kind: 'days', from: '2026-12-10', to: '2026-12-10', dates: ['2026-12-10'] }), g({ id: 'old', to: '2026-06-30' }), g({ id: 'ended', endedOn: '2026-11-30' })], '2026-12-09');
    expect(rows.map((r) => [r.grant.id, r.when])).toEqual([
      ['G1', 'now'],
      ['next', 'coming'],
    ]);
  });
  it('says the price today and the next change for holders (U8)', () => {
    expect(priceNow(g({ priceChf: 110, priceChanges: [{ from: '2027-01-01', priceChf: 130, offerVersion: 2 }] }), '2026-12-09')).toEqual({ chf: 110, next: { from: '2027-01-01', chf: 130 } });
    expect(priceNow(g({ priceChf: 110, priceChanges: [{ from: '2026-12-01', priceChf: 130, offerVersion: 2 }] }), '2026-12-09')).toEqual({ chf: 130 });
  });
});

describe('N9/N10 suspended days and the desk acting for me (U2, U5)', () => {
  const st = { dailyRoundAt: '15:00', leftoversUntil: '09:30', releaseCredit: { chf: 4, onlyWhenRebooked: false } };
  const day = (holding: HomeDay['holding']) => ({ date: '2026-12-10', holding, actions: [] as HomeDay['actions'] });
  it('Today names a suspended space and what the desk did', () => {
    const s = holdingText(day({ kind: 'suspended', grantId: 'G', from: '2026-12-07', until: '2026-12-18' }), '2026-12-09', st, '');
    expect(s.main).toEqual({ key: 'm.hold.suspended', params: {}, dates: ['2026-12-18'] });
    expect(s.pill).toBe('suspended');
    expect(holdingText(day({ kind: 'released', grantId: 'G', releaseId: 'L', byDesk: true }), '2026-12-09', st, '').sub[0]!.key).toBe('m.hold.byDeskReleased');
    expect(holdingText(day({ kind: 'booking', carParkId: 'c', bookingId: 'B', byDesk: true }), '2026-12-09', st, 'C').sub[0]!.key).toBe('m.hold.byDeskBooking');
  });
  it('the calendar says suspended and does not let the day be picked', () => {
    const d: CalendarDay = { date: '2026-12-10', book: { state: 'free', left: 3 }, mine: { state: 'suspended' } };
    expect(dayCell(d, 'release', '2026-12-09', false)).toEqual({ look: 'none', pickable: false, tag: { key: 'm.cal.suspended' } });
  });
});
