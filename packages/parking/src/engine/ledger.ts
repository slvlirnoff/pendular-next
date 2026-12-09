/**
 * The monthly ledger and payroll rows (spec, "Finance and reports"). Amounts are from the
 * company's side: positive = charged to the employee or a cost centre, negative = paid out
 * (subsidy, release credit). Permits and subsidies are prorated by the days they run in the month.
 */
import type { Employee, IsoMonth, LedgerKind, LedgerLine, Offer, OfferType, PayrollRow } from '../types.js';
import { chf, isPermit, offerFor, partsOf } from './common.js';
import type { ProcessContext } from './context.js';
import { daysInMonth, firstOfMonth, lastOfMonth, monthOf, overlapDays } from './dates.js';
import { fmtChf } from '../format.js';

const SUBSIDY_KIND: Partial<Record<OfferType, LedgerKind>> = {
  ptSubsidy: 'ptSubsidy',
  bikeSubsidy: 'bikeSubsidy',
  mobilityBudget: 'mobilityBudget',
};

function dayShare(parts: number): number {
  return parts === 2 ? 1 : 0.5;
}

/**
 * Ledger lines of a month: permit fees (prorated), occasional days and half days, visitor days
 * charged to the host's cost centre, release credits (only for rebooked days when the setting
 * says so), and subsidies (yearly ones in twelfths, purchases in the month they were granted).
 */
export function ledgerForMonth(month: IsoMonth, ctx: ProcessContext, employees: Employee[]): LedgerLine[] {
  const first = firstOfMonth(month);
  const last = lastOfMonth(month);
  const days = daysInMonth(month);
  const emp = new Map(employees.map((e) => [e.id, e]));
  const offers = new Map<string, Offer>(ctx.offers.map((o) => [o.id, o]));
  // T7: a grant or booking carries its version, else its request's (the same in the API and mock mode).
  const versionOf = (x: { offerVersion?: number; requestId?: string }) => x.offerVersion ?? (x.requestId ? ctx.requestVersion?.(x.requestId) : undefined);
  const cc = (id: string) => emp.get(id)?.costCentre ?? 'unknown';
  const lines: LedgerLine[] = [];

  for (const g of ctx.grants) {
    const end = g.endedOn ?? g.to;
    const n = overlapDays(g.from, end, first, last);
    // T7: the unit and subsidy of the version the grant was made under.
    const offer = offers.has(g.offerId) ? offerFor(ctx, { offerId: g.offerId, offerVersion: versionOf(g) }) : undefined;
    if (isPermit(g)) {
      if (n === 0 || !g.priceChf) continue;
      // priceChf is per unit of the offer's price: a yearly price is paid in twelfths.
      const monthly = offer?.price?.unit === 'year' ? g.priceChf / 12 : g.priceChf;
      const amount = chf((monthly * n) / days);
      if (amount !== 0) lines.push({ month, kind: 'permitFee', chf: amount, employeeId: g.employeeId, costCentre: cc(g.employeeId), ref: g.id, basis: n === days ? 'month' : `${n}/${days} days` });
      continue;
    }
    const kind = offer ? SUBSIDY_KIND[offer.type] : g.kind === 'budget' ? 'mobilityBudget' : undefined;
    if (!kind || !g.subsidyChf) continue;
    const per = offer?.subsidy?.per ?? (g.kind === 'budget' ? 'year' : 'purchase');
    let amount = 0;
    let basis = '';
    if (per === 'purchase') {
      if (monthOf(g.from) !== month) continue;
      amount = g.subsidyChf;
      basis = 'purchase';
    } else {
      if (n === 0) continue;
      const monthly = per === 'year' ? g.subsidyChf / 12 : g.subsidyChf;
      amount = (monthly * n) / days;
      basis = per === 'year' ? `${fmtChf(g.subsidyChf)} a year` : `${fmtChf(g.subsidyChf)} a month`;
      // T13: a leaver's (or joiner's) part month says how many days it pays.
      if (n < days) basis += `, ${n}/${days} days`;
    }
    lines.push({ month, kind, chf: -chf(amount), employeeId: g.employeeId, costCentre: cc(g.employeeId), ref: g.id, basis });
  }

  const occasional = ctx.offers.find((o) => o.type === 'occasional');
  const visitor = ctx.offers.find((o) => o.type === 'visitor');
  const poolCat = new Map(ctx.pools.map((p) => [p.id, p.category]));
  for (const b of ctx.bookings) {
    if (monthOf(b.date) !== month || !(b.status === 'granted' || b.status === 'noShow')) continue;
    const isVisitor = !!b.visitor || (b.poolId !== undefined && poolCat.get(b.poolId) === 'visitor');
    // Visitor days (C1, CompanyConfig.visitor.billing): to the host's cost centre, free (a line at
    // CHF 0 so the day still shows), or not tracked (no line).
    const billing = ctx.config.visitor.billing;
    if (isVisitor && billing === 'notTracked') continue;
    const base = isVisitor ? visitor : occasional;
    const offer = base ? offerFor(ctx, { offerId: base.id, offerVersion: versionOf(b) }) : undefined;
    const price = isVisitor && billing === 'free' ? 0 : (offer?.price?.byCarPark?.[b.carParkId] ?? offer?.price?.chf ?? 0);
    // A price per half day counts each half booked; a price per day is halved for a half day.
    const halves = partsOf(b.part).length;
    const amount = chf(offer?.price?.unit === 'halfDay' ? price * halves : price * dayShare(halves));
    if (amount === 0 && !(isVisitor && billing === 'free')) continue;
    lines.push({
      month,
      kind: isVisitor ? 'visitorCharge' : 'occasionalFee',
      chf: amount,
      ...(isVisitor ? {} : { employeeId: b.employeeId }),
      costCentre: cc(b.employeeId),
      ref: b.id,
      basis: `${b.date} ${b.part}${isVisitor && billing === 'free' ? ', free' : ''}`,
    });
  }

  const credit = ctx.config.releaseCredit.chf;
  const bookingById = new Map(ctx.bookings.map((b) => [b.id, b]));
  for (const r of ctx.releases) {
    if (monthOf(r.date) !== month || r.undoneAt) continue;
    const onlyRebooked = ctx.config.releaseCredit.onlyWhenRebooked;
    if (onlyRebooked && !r.rebookedBy) continue;
    // Credited for the half days actually reused when the credit depends on a rebooking.
    const reb = r.rebookedBy ? bookingById.get(r.rebookedBy) : undefined;
    const halves = onlyRebooked && reb ? partsOf(r.part).filter((p) => partsOf(reb.part).includes(p)).length : partsOf(r.part).length;
    if (halves === 0) continue;
    const amount = chf(credit * dayShare(halves));
    if (amount === 0) continue;
    lines.push({ month, kind: 'releaseCredit', chf: -amount, employeeId: r.employeeId, costCentre: cc(r.employeeId), ref: r.id, basis: `${r.date} ${r.part}${r.rebookedBy ? ', rebooked' : ''}` });
  }
  return lines;
}

/**
 * Payroll rows: per employee and month, the fees deducted and the credits and subsidies paid
 * (company side, as the ledger: positive is deducted from salary, negative is paid). Visitor
 * charges go to cost centres, not to payroll.
 */
export function payrollRows(lines: LedgerLine[]): PayrollRow[] {
  const rows = new Map<string, PayrollRow>();
  for (const l of lines) {
    if (!l.employeeId || l.kind === 'visitorCharge' || l.kind === 'rentedSpaces') continue;
    const key = `${l.month}|${l.employeeId}`;
    const r = rows.get(key) ?? { month: l.month, employeeId: l.employeeId, costCentre: l.costCentre, permitFee: 0, occasionalFee: 0, releaseCredit: 0, subsidies: 0, net: 0 };
    if (l.kind === 'permitFee') r.permitFee += l.chf;
    else if (l.kind === 'occasionalFee') r.occasionalFee += l.chf;
    else if (l.kind === 'releaseCredit') r.releaseCredit += l.chf;
    else r.subsidies += l.chf;
    rows.set(key, r);
  }
  return [...rows.values()]
    .map((r) => {
      const out = { ...r, permitFee: chf(r.permitFee), occasionalFee: chf(r.occasionalFee), releaseCredit: chf(r.releaseCredit), subsidies: chf(r.subsidies) };
      out.net = chf(out.permitFee + out.occasionalFee + out.releaseCredit + out.subsidies);
      return out;
    })
    .sort((a, b) => a.month.localeCompare(b.month) || a.employeeId.localeCompare(b.employeeId));
}

/** The payroll rows as CSV (semicolon separated, as Swiss payroll tools read it). */
export function payrollCsv(rows: PayrollRow[]): string {
  const head = 'month;employee_id;cost_centre;permit_fee_chf;occasional_fee_chf;release_credit_chf;subsidies_chf;net_chf';
  const body = rows.map((r) => [r.month, r.employeeId, r.costCentre, r.permitFee, r.occasionalFee, r.releaseCredit, r.subsidies, r.net].map((x) => (typeof x === 'number' ? x.toFixed(2) : x)).join(';'));
  return [head, ...body].join('\n') + '\n';
}

