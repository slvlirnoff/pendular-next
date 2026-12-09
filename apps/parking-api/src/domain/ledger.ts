/**
 * Stand-in ledger and payroll until the allocation engine (W2) writes `ledgerForMonth` and
 * `payrollRows`. Amounts from the company's side: positive = revenue, negative = cost.
 */
import type { ProcessContext } from '@pareto/parking';
import type { Employee, IsoMonth, LedgerLine, PayrollRow } from '@pareto/parking/types';
import { firstOfMonth, lastOfMonth, round2 } from '../util.js';

/** Rent of one space in a rented car park, per month (guess; no field for it in the contract yet). */
export const RENT_PER_SPACE_MONTH_CHF = 90;

export function localLedgerForMonth(month: IsoMonth, ctx: ProcessContext, employees: Employee[]): LedgerLine[] {
  const cc = new Map(employees.map((e) => [e.id, e.costCentre]));
  const offer = new Map(ctx.offers.map((o) => [o.id, o]));
  const from = firstOfMonth(month);
  const to = lastOfMonth(month);
  const s = ctx.settings;
  const lines: LedgerLine[] = [];
  const add = (l: Omit<LedgerLine, 'month' | 'costCentre'> & { costCentre?: string }) => {
    if (!l.chf) return;
    lines.push({ month, costCentre: l.costCentre ?? (l.employeeId ? (cc.get(l.employeeId) ?? '') : ''), ...l, chf: round2(l.chf) });
  };

  for (const g of ctx.grants) {
    if (g.from > to || g.to < from || (g.endedOn && g.endedOn <= from)) continue;
    const o = offer.get(g.offerId);
    if (g.kind === 'permit' || g.kind === 'carpoolPermit') {
      add({ kind: 'permitFee', chf: g.priceChf ?? 0, employeeId: g.employeeId, ref: g.id, basis: g.carParkId ?? '' });
    } else if (g.kind === 'budget') {
      const yearly = g.subsidyChf ?? o?.subsidy?.fixedChf ?? 0;
      add({ kind: 'mobilityBudget', chf: -yearly / 12, employeeId: g.employeeId, ref: g.id, basis: `CHF ${yearly} a year` });
    } else if (g.kind === 'subsidy' && o?.type === 'bikeSubsidy') {
      if (g.from >= from && g.from <= to) add({ kind: 'bikeSubsidy', chf: -(g.subsidyChf ?? o.subsidy?.capChf ?? 0), employeeId: g.employeeId, ref: g.id, basis: 'purchase' });
    } else if (g.kind === 'subsidy') {
      const yearly = g.subsidyChf ?? 0;
      add({ kind: 'ptSubsidy', chf: -yearly / 12, employeeId: g.employeeId, ref: g.id, basis: `CHF ${yearly} a year` });
    }
  }

  const occasional = [...offer.values()].find((o) => o.type === 'occasional');
  const visitor = [...offer.values()].find((o) => o.type === 'visitor');
  const dayPrice = occasional?.price?.chf ?? 0;
  for (const b of ctx.bookings) {
    if (b.status !== 'granted' || b.date < from || b.date > to) continue;
    const half = b.part === 'am' || b.part === 'pm';
    if (b.visitor) add({ kind: 'visitorCharge', chf: visitor?.price?.chf ?? dayPrice, employeeId: b.employeeId, ref: b.id, basis: `visitor ${b.visitor}` });
    else add({ kind: 'occasionalFee', chf: half ? dayPrice / 2 : dayPrice, employeeId: b.employeeId, ref: b.id, basis: half ? 'half day' : 'day' });
  }

  for (const r of ctx.releases) {
    if (r.undoneAt || r.date < from || r.date > to) continue;
    if (s.releaseCreditOnlyWhenRebooked && !r.rebookedBy) continue;
    const half = r.part === 'am' || r.part === 'pm';
    add({ kind: 'releaseCredit', chf: -(half ? s.releaseCreditChf / 2 : s.releaseCreditChf), employeeId: r.employeeId, ref: r.id, basis: half ? 'half day released' : 'day released' });
  }

  for (const cp of ctx.carParks) {
    if (cp.kind !== 'rented') continue;
    add({ kind: 'rentedSpaces', chf: -cp.totalSpaces * RENT_PER_SPACE_MONTH_CHF, costCentre: 'company', ref: cp.id, basis: `${cp.totalSpaces} spaces at CHF ${RENT_PER_SPACE_MONTH_CHF}` });
  }
  return lines;
}

/** Net per employee and month; visitor charges go to the host's cost centre, not to payroll. */
export function localPayrollRows(lines: LedgerLine[]): PayrollRow[] {
  const rows = new Map<string, PayrollRow>();
  for (const l of lines) {
    if (!l.employeeId || l.kind === 'visitorCharge' || l.kind === 'rentedSpaces') continue;
    const k = `${l.month}|${l.employeeId}`;
    const r = rows.get(k) ?? { month: l.month, employeeId: l.employeeId, costCentre: l.costCentre, permitFee: 0, occasionalFee: 0, releaseCredit: 0, subsidies: 0, net: 0 };
    if (l.kind === 'permitFee') r.permitFee += l.chf;
    else if (l.kind === 'occasionalFee') r.occasionalFee += l.chf;
    else if (l.kind === 'releaseCredit') r.releaseCredit += l.chf;
    else r.subsidies += l.chf;
    rows.set(k, r);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, permitFee: round2(r.permitFee), occasionalFee: round2(r.occasionalFee), releaseCredit: round2(r.releaseCredit), subsidies: round2(r.subsidies), net: round2(r.permitFee + r.occasionalFee + r.releaseCredit + r.subsidies) }))
    .sort((a, b) => a.employeeId.localeCompare(b.employeeId));
}
