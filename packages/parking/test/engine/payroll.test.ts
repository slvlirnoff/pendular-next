import { describe, expect, it } from 'vitest';
import { closeMonth, closeProblem, freezeSeededMonths, grantsAsOf, ledgerForMonth, paidLines, payrollMonthView, payrollYear, statementOf, type PayrollInputs } from '../../src/process.js';
import type { Grant, PayrollMonth } from '../../src/types.js';
import { CONFIG, context, employee } from './build.js';

const people = [{ id: 'H', costCentre: 'CC-1' }, { id: 'S', costCentre: 'CC-2' }];
const permit: Grant = { id: 'GH', requestId: 'RH', employeeId: 'H', offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31', priceChf: 110 };
const sub: Grant = { id: 'GS', requestId: 'RS', employeeId: 'S', offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-01-01', to: '2026-12-31', subsidyChf: 600 };
const config = { ...CONFIG, payroll: { wageCodes: { permitFee: { code: '5410', label: 'Parking space' }, ptSubsidy: { code: '6120', label: 'PT subsidy' } }, cutOffDay: 18, payDay: 25, layout: 'generic' as const } };

function world(grants: Grant[], months: PayrollMonth[], today = '2026-12-09'): PayrollInputs {
  const ctx = { ...context({ people, grants }), config };
  const employees = people.map(employee);
  return { today, config, employees, ledger: (m) => ledgerForMonth(m, ctx, employees), months, grants, bookings: [], releases: [], offers: ctx.offers };
}

describe('payroll months (P7)', () => {
  it('an open month pays the ledger with wage codes; months close in order, once, not ahead', () => {
    const inp = world([permit, sub], []);
    expect(paidLines('2026-12', inp).map((l) => [l.employeeId, l.kind, l.chf, l.wageCode])).toEqual([
      ['H', 'permitFee', 110, '5410'],
      ['S', 'ptSubsidy', -50, '6120'],
    ]);
    expect(closeProblem('2026-12', inp)).toBe('previousOpen');
    expect(closeProblem('2027-01', inp)).toBe('future');
    const nov = closeMonth('2026-11', { ...inp, months: [] }, 'hr', '2026-11-18T15:00:00Z');
    expect(closeProblem('2026-11', { ...inp, months: [nov] })).toBe('alreadyClosed');
  });

  it('a decision after a month closed is paid as a correction in the next open month, once', () => {
    const before = world([permit, sub], []);
    // Everything up to November closed with the subsidy running.
    let months: PayrollMonth[] = [];
    for (let m = 1; m <= 11; m++) months.push(closeMonth(`2026-${String(m).padStart(2, '0')}`, { ...before, months }, 'hr', '2026-11-18T15:00:00Z'));
    // Then the subsidy is ended from 16 Nov.
    const ended: Grant = { ...sub, endedOn: '2026-11-15', changes: [{ at: '2026-12-02T10:00:00+01:00', by: 'desk', action: 'end', from: '2026-11-16', text: { key: 'x' }, before: { endedOn: null } }] };
    const after = world([permit, ended], months);
    const dec = payrollMonthView('2026-12', after);
    expect(dec.corrections).toEqual([
      expect.objectContaining({ employeeId: 'S', kind: 'ptSubsidy', correctionOf: '2026-11', previousChf: 50, chf: -25, wageCode: '6120', why: expect.objectContaining({ key: 'payroll.why.correctionEnded' }) }),
    ]);
    // December itself: the subsidy ended, a change with its reason.
    expect(dec.changes).toEqual([expect.objectContaining({ employeeId: 'S', kind: 'ptSubsidy', previousChf: 50, chf: 0, why: expect.objectContaining({ key: 'payroll.why.ended' }) })]);
    // Close December: the correction is frozen there, January owes nothing more.
    months = [...months, closeMonth('2026-12', after, 'hr', '2026-12-18T15:00:00Z')];
    const jan = world([permit, ended], months, '2027-01-05');
    expect(payrollMonthView('2027-01', jan).corrections).toEqual([]);
    // The year as paid: 11 × 50 − 25 for S.
    expect(payrollYear(2026, jan).find((r) => r.employeeId === 'S')!.subsidiesChf).toBe(525);
    const st = statementOf('S', 2026, jan);
    expect(st.months[0]!.lines.map((l) => [l.text.en, l.chf])).toEqual([['Correction for November: PT subsidy', -25]]);
    expect(st.totals).toEqual({ receivedChf: 550, paidChf: 25, netChf: 525 });
  });

  it('seeded closed months freeze as the attributions stood when they closed', () => {
    const ended: Grant = { ...sub, endedOn: '2026-11-15', changes: [{ at: '2026-12-02T10:00:00+01:00', by: 'desk', action: 'end', from: '2026-11-16', text: { key: 'x' }, before: { endedOn: null } }] };
    expect(grantsAsOf([ended], '2026-11-18T15:00:00Z')[0]!.endedOn).toBeUndefined();
    expect(grantsAsOf([ended], '2026-12-03T00:00:00Z')[0]!.endedOn).toBe('2026-11-15');
    const inp = world([permit, ended], [{ month: '2026-11', status: 'closed', cutOffOn: '2026-11-18', payOn: '2026-11-25', closedAt: '2026-11-18T15:00:00Z' }]);
    const ctx = { ...context({ people, grants: [permit, ended] }), config };
    const months = freezeSeededMonths(inp, (m, at) => ledgerForMonth(m, { ...ctx, grants: grantsAsOf(ctx.grants, at) }, inp.employees));
    expect(months[0]!.lines!.find((l) => l.employeeId === 'S')!.chf).toBe(-50);
    expect(payrollMonthView('2026-12', { ...inp, months }).corrections.map((c) => c.chf)).toEqual([-25]);
  });
});
