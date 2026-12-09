/**
 * T6: company slots. Segment maths (nested, overlapping, past midnight), a night and an afternoon
 * booking sharing one space, quota and ledger by slot weight, the split switch on releases, shift
 * slots shown to that shift's workers only, partial releases, and the old am/pm numbers unchanged.
 */
import { describe as group, expect, it } from 'vitest';
import { DEFAULT_SLOT_TYPES, companyConfigProblems } from '../../src/config.js';
import { consumeRelease, quotaUsed, releaseFits, withinQuota } from '../../src/engine/common.js';
import { freeSpaces, occupancy } from '../../src/engine/occupancy.js';
import { bookableSlots, coverOn, gridFor, gridOf, partOfSlot, priceOf, segsOf, slotListProblems, weightOf } from '../../src/engine/slots.js';
import { ledgerForMonth, runFirstCome, runInstant } from '../../src/process.js';
import type { Booking, CompanyConfig, Release, SlotType } from '../../src/types.js';
import { CONFIG, context, employee, OFFERS, POOLS, request } from './build.js';

const L = (en: string) => ({ fr: en, en });
const SHIFTS: SlotType[] = [
  { id: 'early', from: '06:00', to: '14:30', weight: 1, shiftId: 'early', label: L('Early shift') },
  { id: 'late', from: '14:00', to: '22:30', weight: 1, shiftId: 'late', label: L('Late shift') },
  { id: 'night', from: '04:30', to: '13:00', weight: 1, shiftId: 'night', label: L('Night shift') },
];
const DEMO: CompanyConfig = { ...CONFIG, slotTypes: [...DEFAULT_SLOT_TYPES, ...SHIFTS], release: { partial: true, splitOnRebook: true } };
const D = '2026-12-14';
const book = (id: string, employeeId: string, slotId: string, extra: Partial<Booking> = {}): Booking => ({ id, employeeId, carParkId: 'g', poolId: 'g-occasional', date: D, part: 'full', slotId, status: 'granted', createdAt: '2026-12-11T15:00:00+01:00', ...extra });
/** The test garage with one occasional space. */
const oneSpace = (cfg: CompanyConfig, bookings: Booking[] = [], releases: Release[] = []) => {
  const c = context({ people: [{ id: 'A' }, { id: 'B' }, { id: 'C' }], bookings, releases });
  return { ...c, config: cfg, pools: POOLS.map((p) => (p.id === 'g-occasional' ? { ...p, spaces: 1 } : p)) };
};

group('segments', () => {
  it('cuts the day at every slot edge, only where some slot covers it', () => {
    expect(gridOf(DEFAULT_SLOT_TYPES).segs).toEqual(['07:00-13:00', '13:00-19:00']);
    const g = gridOf(DEMO.slotTypes);
    expect(g.segs).toEqual(['04:30-06:00', '06:00-07:00', '07:00-13:00', '13:00-14:00', '14:00-14:30', '14:30-19:00', '19:00-22:30']);
    // Nested: the morning lies inside the full day; overlapping: early and late share 14:00 to 14:30.
    expect(segsOf(g, DEFAULT_SLOT_TYPES[1]!)).toEqual(['07:00-13:00']);
    expect(segsOf(g, SHIFTS[0]!).filter((s) => segsOf(g, SHIFTS[1]!).includes(s))).toEqual(['14:00-14:30']);
  });

  it('a slot past midnight is booked on its start date and holds the next morning too', () => {
    const night: SlotType = { id: 'n2', from: '22:00', to: '06:00', weight: 1, label: L('Night') };
    const g = gridOf([...DEFAULT_SLOT_TYPES, night]);
    expect(g.segs).toEqual(['00:00-06:00', '07:00-13:00', '13:00-19:00', '22:00-24:00']);
    const cfg = { ...CONFIG, slotTypes: [...DEFAULT_SLOT_TYPES, night] };
    expect(coverOn(cfg, g, { date: D, slotId: 'n2' }, D)).toEqual(['22:00-24:00']);
    expect(coverOn(cfg, g, { date: D, slotId: 'n2' }, '2026-12-15')).toEqual(['00:00-06:00']);
    expect(coverOn(cfg, g, { date: D, slotId: 'full' }, '2026-12-15')).toEqual([]);
    // The tail counts in the next day's occupancy.
    const ctx = oneSpace(cfg, [book('B1', 'A', 'n2')]);
    const next = occupancy('g', '2026-12-15', '2026-12-15', ctx).find((c) => c.poolId === 'g-occasional' && c.part === '00:00-06:00')!;
    expect(next.booked).toBe(1);
  });

  it('checks the slot list: a full slot, weights, hours some car park covers', () => {
    expect(slotListProblems(DEMO.slotTypes)).toEqual([]);
    expect(slotListProblems(SHIFTS)).toContain('slotTypes needs a full slot (id "full")');
    expect(slotListProblems([{ ...DEFAULT_SLOT_TYPES[0]!, weight: 0 }])).toContain('slot full: weight must be more than 0');
    const garage = [{ id: 'g', accessHours: { from: '05:00', to: '23:00' } }];
    expect(slotListProblems([...DEFAULT_SLOT_TYPES, SHIFTS[2]!], garage)).toEqual(['slot night (04:30-13:00) is outside every car park\'s access hours']);
    expect(companyConfigProblems({ ...DEMO, release: { partial: 'yes' } as never })).toContain('release needs partial and splitOnRebook, true or false');
  });
});

group('capacity per segment', () => {
  it('a night booking and an afternoon booking share one space; a full day no longer fits', () => {
    const ctx = oneSpace(DEMO, [book('B1', 'A', 'night')]);
    expect(freeSpaces(['g'], D, { slotId: 'pm' }, ctx)).toBe(1);
    expect(freeSpaces(['g'], D, { slotId: 'late' }, ctx)).toBe(1);
    expect(freeSpaces(['g'], D, { slotId: 'full' }, ctx)).toBe(0);
    expect(freeSpaces(['g'], D, { slotId: 'am' }, ctx)).toBe(0);
    const both = oneSpace(DEMO, [book('B1', 'A', 'night'), book('B2', 'B', 'pm')]);
    const cells = occupancy('g', D, D, both).filter((c) => c.poolId === 'g-occasional');
    expect(cells.every((c) => c.granted + c.booked <= c.capacity)).toBe(true);
    // The day shows the busiest moment: one space used, none free all day.
    expect(cells.find((c) => c.part === 'full')).toMatchObject({ booked: 1, free: 0 });
  });

  it('first come books an afternoon next to a night booking, and waitlists a full day', () => {
    const at = '2026-12-14T08:00:00+01:00';
    const ctx = { ...oneSpace(DEMO, [book('B1', 'A', 'night')]), now: at };
    const pm = runFirstCome(request('B', 'occasional', { dates: [D], slotId: 'pm', part: 'pm' }), ctx);
    expect(pm.bookings[0]).toMatchObject({ status: 'granted', slotId: 'pm', part: 'pm' });
    const full = runFirstCome(request('C', 'occasional', { dates: [D], slotId: 'full' }), { ...ctx, bookings: [...ctx.bookings, ...pm.bookings] });
    expect(full.bookings[0]!.status).toBe('waitlisted');
  });
});

group('weight, price and release credit', () => {
  it('a slot counts its weight against the quota: a half day 0.5, a shift 1', () => {
    const ctx = { ...context({ people: [{ id: 'A' }], bookings: [book('B1', 'A', 'am'), book('B2', 'A', 'night', { date: '2026-12-15' })] }), config: DEMO };
    expect(quotaUsed(ctx, 'A', '2026-12')).toBe(1.5);
    const occ = OFFERS.find((o) => o.id === 'occasional')!;
    const q = { ...occ, quota: { perMonth: 2 } };
    expect(withinQuota(q, ctx, 'A', '2026-12-16', { slotId: 'am' })).toBe(true);
    expect(withinQuota(q, ctx, 'A', '2026-12-16', { slotId: 'full' })).toBe(false);
  });

  it('a slot costs the day price times its weight, unless the offer prices it', () => {
    const occ = OFFERS.find((o) => o.id === 'occasional')!;
    expect(priceOf(occ, 'g', DEMO.slotTypes.find((s) => s.id === 'am')!)).toBe(4);
    expect(priceOf(occ, 'g', SHIFTS[2]!)).toBe(8);
    expect(priceOf({ price: { ...occ.price!, bySlot: { late: 5 } } }, 'g', SHIFTS[1]!)).toBe(5);
    const ctx = { ...context({ people: [{ id: 'A' }, { id: 'B' }], bookings: [book('B1', 'A', 'night'), book('B2', 'B', 'am')] }), config: DEMO };
    const lines = ledgerForMonth('2026-12', ctx, [employee({ id: 'A' }), employee({ id: 'B' })]).filter((l) => l.kind === 'occasionalFee');
    expect(lines.map((l) => [l.employeeId, l.chf, l.basis])).toEqual([
      ['A', 8, '2026-12-14 Night shift'],
      ['B', 4, '2026-12-14 Morning'],
    ]);
  });

  it('the release credit follows the weight of what was released', () => {
    const rel = (id: string, slotId: string): Release => ({ id, grantId: 'G', employeeId: 'H', carParkId: 'g', date: D, part: 'full', slotId, createdAt: '2026-12-10T18:00:00+01:00' });
    const ctx = { ...context({ people: [{ id: 'H' }], releases: [rel('L1', 'full'), { ...rel('L2', 'pm'), date: '2026-12-15' }] }), config: { ...DEMO, releaseCredit: { chf: 4, onlyWhenRebooked: false } } };
    expect(ledgerForMonth('2026-12', ctx, [employee({ id: 'H' })]).filter((l) => l.kind === 'releaseCredit').map((l) => l.chf)).toEqual([-4, -2]);
  });
});

group('releases', () => {
  const full: Release = { id: 'L1', grantId: 'G-H', employeeId: 'H', carParkId: 'g', date: D, part: 'full', slotId: 'full', createdAt: '2026-12-10T18:00:00+01:00' };
  it('a released full day is handed out slot by slot when the company splits, else only whole', () => {
    expect(releaseFits(full, { slotId: 'am' }, DEMO)).toBe(true);
    expect(consumeRelease(full, { slotId: 'am' }, 'B1', DEMO).map((r) => [r.id, r.slotId, r.rebookedBy ?? null])).toEqual([
      ['L1', 'am', 'B1'],
      ['L1-pm', 'pm', null],
    ]);
    const whole = { ...DEMO, release: { partial: true, splitOnRebook: false } };
    expect(releaseFits(full, { slotId: 'am' }, whole)).toBe(false);
    expect(releaseFits(full, { slotId: 'full' }, whole)).toBe(true);
    expect(consumeRelease(full, { slotId: 'full' }, 'B1', whole)).toEqual([{ ...full, rebookedBy: 'B1' }]);
    // A night shift is not inside a full day: it never reuses one.
    expect(releaseFits(full, { slotId: 'night' }, DEMO)).toBe(false);
  });

  it('a holder releases one slot only when the company allows partial releases', () => {
    const permit = { id: 'G-H', requestId: 'R', employeeId: 'H', offerId: 'yearly', kind: 'permit' as const, carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31' };
    const ask = request('H', 'release', { dates: [D], slotId: 'am', part: 'am' });
    const on = runInstant(ask, { ...context({ people: [{ id: 'H' }], grants: [permit] }), config: DEMO });
    const off = runInstant(ask, { ...context({ people: [{ id: 'H' }], grants: [permit] }), config: { ...DEMO, release: { partial: false, splitOnRebook: true } } });
    expect(on.releases?.map((r) => r.slotId)).toEqual(['am']);
    expect(off.releases?.map((r) => r.slotId)).toEqual(['full']);
  });
});

group('who sees which slots', () => {
  const cp = { id: 'renens-lot', accessHours: '24h' as const };
  const site = { shifts: [{ id: 'night', name: L('Night'), start: '04:30', end: '13:00', weekdays: [] }, { id: 'late', name: L('Late'), start: '14:00', end: '22:30', weekdays: [] }, { id: 'early', name: L('Early'), start: '06:00', end: '14:30', weekdays: [] }] };
  it('a shift slot is shown to that shift\'s workers only, first in their list', () => {
    const nightWorker = { workPattern: { weekdays: [], start: '04:30', end: '13:00', shiftId: 'night' } };
    const office = { workPattern: { weekdays: [], start: '08:00', end: '17:00' } };
    expect(bookableSlots(DEMO, null, cp, site, nightWorker).map((s) => s.id)).toEqual(['night', 'full', 'am', 'pm']);
    expect(bookableSlots(DEMO, null, cp, site, office).map((s) => s.id)).toEqual(['full', 'am', 'pm']);
    expect(bookableSlots({ ...DEMO, shiftSlotsOpenToAll: true }, null, cp, site, office).map((s) => s.id)).toEqual(['full', 'am', 'pm', 'early', 'late', 'night']);
    // An offer may sell fewer; car park hours and site shifts narrow the list too.
    expect(bookableSlots(DEMO, { slotIds: ['full'] }, cp, site, nightWorker).map((s) => s.id)).toEqual(['full']);
    expect(bookableSlots(DEMO, null, { id: 'hq', accessHours: { from: '05:00', to: '23:00' } }, site, nightWorker).map((s) => s.id)).toEqual(['full', 'am', 'pm']);
  });

  it('derives the older day part from a slot', () => {
    const at = (id: string) => partOfSlot(DEMO, DEMO.slotTypes.find((s) => s.id === id)!);
    expect(['full', 'am', 'pm', 'night'].map(at)).toEqual(['full', 'am', 'pm', 'shift']);
    expect(weightOf(DEMO, { part: 'am' })).toBe(0.5);
  });
});

group('older data reads the same', () => {
  it('bookings with only a day part count as full, morning or afternoon', () => {
    const ctx = context({ people: [{ id: 'A' }], bookings: [{ ...book('B1', 'A', 'am'), slotId: undefined, part: 'am' }] });
    expect(gridFor(ctx, ['g']).segs).toEqual(['07:00-13:00', '13:00-19:00']);
    expect(freeSpaces(['g'], D, { part: 'am' }, ctx)).toBe(2);
    expect(freeSpaces(['g'], D, { part: 'pm' }, ctx)).toBe(3);
    expect(quotaUsed(ctx, 'A', '2026-12')).toBe(0.5);
  });
});

group('leftovers (Q6)', () => {
  it('an afternoon stays bookable first come after 09:00 on the day; a full day does not', () => {
    const ctx = { ...oneSpace(DEMO), now: '2026-12-14T10:30:00+01:00' };
    expect(runFirstCome(request('A', 'occasional', { dates: [D], slotId: 'pm', part: 'pm' }), ctx).bookings[0]).toMatchObject({ status: 'granted', slotId: 'pm' });
    expect(runFirstCome(request('B', 'occasional', { dates: [D], slotId: 'full' }), ctx).bookings).toEqual([]);
  });
});
