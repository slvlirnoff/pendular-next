import { describe as group, expect, it } from 'vitest';
import { freeSpaces, ledgerForMonth, occupancy, payrollCsv, payrollRows, poolFreeSpaces } from '../../src/process.js';
import type { Booking, Grant, Release } from '../../src/types.js';
import { CONFIG, context, employee } from './build.js';

const people = [{ id: 'H', costCentre: 'CC-1' }, { id: 'O', costCentre: 'CC-2' }, { id: 'S', costCentre: 'CC-1' }];
const permit: Grant = { id: 'GH', requestId: 'RH', employeeId: 'H', offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31', priceChf: 110 };
const half: Grant = { ...permit, id: 'GO', employeeId: 'O', from: '2026-12-17', to: '2027-12-16' };
const sub: Grant = { id: 'GS', requestId: 'RS', employeeId: 'S', offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2026-12-31', subsidyChf: 600 };
const bike: Grant = { id: 'GB', requestId: 'RB', employeeId: 'S', offerId: 'bike', kind: 'subsidy', from: '2026-12-03', to: '2029-12-02', subsidyChf: 600 };
const releases: Release[] = [
  { id: 'L1', grantId: 'GH', employeeId: 'H', carParkId: 'g', date: '2026-12-10', part: 'full', createdAt: '2026-12-08T18:00:00+01:00', rebookedBy: 'B1' },
  { id: 'L2', grantId: 'GH', employeeId: 'H', carParkId: 'g', date: '2026-12-11', part: 'full', createdAt: '2026-12-08T18:00:00+01:00' },
  { id: 'L3', grantId: 'GH', employeeId: 'H', carParkId: 'g', date: '2026-12-14', part: 'am', createdAt: '2026-12-08T18:00:00+01:00', rebookedBy: 'B3' },
];
const bookings: Booking[] = [
  { id: 'B1', employeeId: 'S', carParkId: 'g', date: '2026-12-10', part: 'full', status: 'granted', releaseId: 'L1', createdAt: '2026-12-09T15:00:00+01:00' },
  { id: 'B2', employeeId: 'S', carParkId: 'g', poolId: 'g-occasional', date: '2026-12-10', part: 'pm', status: 'granted', createdAt: '2026-12-09T15:00:00+01:00' },
  { id: 'B3', employeeId: 'O', carParkId: 'g', date: '2026-12-14', part: 'am', status: 'noShow', releaseId: 'L3', createdAt: '2026-12-11T15:00:00+01:00' },
  { id: 'B4', employeeId: 'H', visitor: 'Ms Visitor', carParkId: 'g', poolId: 'g-visitor', date: '2026-12-10', part: 'full', status: 'granted', createdAt: '2026-12-09T15:00:00+01:00' },
  { id: 'B5', employeeId: 'S', carParkId: 'g', poolId: 'g-occasional', date: '2026-12-11', part: 'full', status: 'cancelled', createdAt: '2026-12-09T15:00:00+01:00' },
];
const ctx = context({ people, grants: [permit, half, sub, bike], releases, bookings });
const emps = people.map(employee);

group('ledger', () => {
  const lines = ledgerForMonth('2026-12', ctx, emps);
  const of = (kind: string, who?: string) => lines.filter((l) => l.kind === kind && (!who || l.employeeId === who));

  it('charges spaces, prorated by the days they run in the month', () => {
    expect(of('permitFee').map((l) => [l.employeeId, l.chf, l.basis])).toEqual([
      ['H', 110, 'month'],
      ['O', 53.25, '15/31 days'],
    ]);
  });

  it('charges occasional days and half days, and visitor days to the host’s cost centre', () => {
    expect(of('occasionalFee').map((l) => [l.employeeId, l.chf])).toEqual([
      ['S', 8],
      ['S', 4],
      ['O', 4],
    ]);
    expect(of('visitorCharge')).toEqual([{ month: '2026-12', kind: 'visitorCharge', chf: 8, costCentre: 'CC-1', ref: 'B4', carParkId: 'g', basis: '2026-12-10 Full day' }]);
  });

  it('credits every released day, rebooked or not, half for a half day', () => {
    expect(of('releaseCredit').map((l) => [l.ref, l.chf])).toEqual([
      ['L1', -4],
      ['L2', -4],
      ['L3', -2],
    ]);
  });

  it('credits only rebooked days when the company sets it so', () => {
    const onlyRebooked = ledgerForMonth('2026-12', { ...ctx, config: { ...CONFIG, releaseCredit: { ...CONFIG.releaseCredit, onlyWhenRebooked: true } } }, emps);
    expect(onlyRebooked.filter((l) => l.kind === 'releaseCredit').map((l) => [l.ref, l.chf])).toEqual([
      ['L1', -4],
      ['L3', -2],
    ]);
  });

  it('pays yearly subsidies in twelfths and purchases in the month attributed', () => {
    expect(of('ptSubsidy')[0]).toMatchObject({ employeeId: 'S', chf: -50 });
    expect(of('bikeSubsidy')[0]).toMatchObject({ employeeId: 'S', chf: -600 });
    expect(ledgerForMonth('2027-01', ctx, emps).filter((l) => l.kind === 'bikeSubsidy')).toEqual([]);
  });

  it('nets per employee and month for payroll, without visitor charges', () => {
    const rows = payrollRows(lines);
    expect(rows).toEqual([
      { month: '2026-12', employeeId: 'H', costCentre: 'CC-1', permitFee: 110, occasionalFee: 0, releaseCredit: -10, subsidies: 0, net: 100 },
      { month: '2026-12', employeeId: 'O', costCentre: 'CC-2', permitFee: 53.25, occasionalFee: 4, releaseCredit: 0, subsidies: 0, net: 57.25 },
      { month: '2026-12', employeeId: 'S', costCentre: 'CC-1', permitFee: 0, occasionalFee: 12, releaseCredit: 0, subsidies: -650, net: -638 },
    ]);
    expect(payrollCsv(rows).split('\n')[1]).toBe('2026-12;H;CC-1;110.00;0.00;-10.00;0.00;100.00');
  });
});

group('occupancy', () => {
  it('per pool and half day: held by spaces and not released, booked, released, free', () => {
    const cells = occupancy('g', '2026-12-10', '2026-12-10', ctx);
    const cell = (pool: string, part: string) => cells.find((c) => c.poolId === pool && c.part === part)!;
    // Yearly pool: H and O... O starts on the 17th, so only H holds, and H released the day; S rebooked it.
    // A released space counts once (R4): released in the yearly pool, which lends it to the
    // occasional pool for the day; S's booking on it counts there.
    expect(cell('g-yearly', '07:00-13:00')).toMatchObject({ capacity: 299, granted: 0, booked: 0, released: 1, free: 299 });
    expect(cell('g-occasional', '07:00-13:00')).toMatchObject({ capacity: 4, booked: 1, free: 3 });
    expect(cell('g-occasional', '13:00-19:00')).toMatchObject({ capacity: 4, booked: 2, free: 2 });
    expect(cell('g-visitor', '13:00-19:00')).toMatchObject({ booked: 1, free: 1 });
    for (const c of cells) expect(c.granted + c.booked, `${c.poolId} ${c.part}`).toBeLessThanOrEqual(c.capacity);
    const later = occupancy('g', '2026-12-14', '2026-12-14', ctx);
    expect(later.find((c) => c.poolId === 'g-yearly' && c.part === '07:00-13:00')).toMatchObject({ granted: 0, released: 1, booked: 0 });
    expect(later.find((c) => c.poolId === 'g-occasional' && c.part === '07:00-13:00')).toMatchObject({ capacity: 4, booked: 1 });
    expect(later.find((c) => c.poolId === 'g-yearly' && c.part === '13:00-19:00')).toMatchObject({ granted: 1, released: 0, booked: 0 });
  });

  it('one count of spaces left (R4): pools plus open releases; the pools alone go first', () => {
    // 11 Dec: H released the full day, nobody rebooked it; the occasional pool (3) is empty.
    expect(freeSpaces(['g'], '2026-12-11', { slotId: 'full' }, ctx)).toBe(4);
    expect(poolFreeSpaces(['g'], '2026-12-11', { slotId: 'full' }, ctx)).toBe(3);
    // 10 Dec: the release is rebooked by S; S also booked a pool space in the afternoon.
    expect(freeSpaces(['g'], '2026-12-10', { slotId: 'am' }, ctx)).toBe(3);
    expect(freeSpaces(['g'], '2026-12-10', { slotId: 'full' }, ctx)).toBe(2);
    expect(poolFreeSpaces(['g'], '2026-12-10', { slotId: 'pm' }, ctx)).toBe(2);
  });

  it('counts a carpool crew’s space once', () => {
    const crew = (id: string, e: string): Grant => ({ id, requestId: id, employeeId: e, offerId: 'carpool', kind: 'carpoolPermit', carParkId: 'g', poolId: 'g-carpool', from: '2026-01-01', to: '2026-12-31', crew: ['L', 'S'] });
    const c = context({ people, grants: [crew('G1', 'S'), crew('G2', 'L')] });
    expect(occupancy('g', '2026-12-10', '2026-12-10', c).find((x) => x.poolId === 'g-carpool')).toMatchObject({ granted: 1, free: 0 });
  });
});

group('outside review F1: payroll rows by cost centre', () => {
  it("keeps the person's cost centre whatever the line order; a refund charged elsewhere is its own row", () => {
    const lines = [
      { month: '2026-12', kind: 'travelRefund' as const, chf: -50, employeeId: 'H', costCentre: 'CC-9', ref: 'C1' },
      { month: '2026-12', kind: 'permitFee' as const, chf: 110, employeeId: 'H', costCentre: 'CC-1', ref: 'GH' },
      { month: '2026-12', kind: 'travelRefund' as const, chf: -20, employeeId: 'H', costCentre: 'CC-1', ref: 'C2' },
    ];
    for (const ls of [lines, [...lines].reverse()]) {
      const rows = payrollRows(ls);
      expect(rows.map((r) => [r.costCentre, r.permitFee, r.subsidies, r.net])).toEqual([
        ['CC-1', 110, -20, 90],
        ['CC-9', 0, -50, -50],
      ]);
    }
  });
});
