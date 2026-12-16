/**
 * The monthly ledger and payroll rows (spec, "Finance and reports"). Amounts are from the
 * company's side: positive = charged to the employee or a cost centre, negative = paid out
 * (subsidy, release credit). Permits and subsidies are prorated by the days they run in the month.
 */
import type { Employee, IsoMonth, LedgerKind, LedgerLine, Offer, OfferType, PayrollRow } from '../types.js';
import { chf, isPermit, offerFor } from './common.js';
import { priceOf, slotFor, slotWithin, weightOf } from './slots.js';
import type { ProcessContext } from './context.js';
import { daysInMonth, firstOfMonth, lastOfMonth, monthOf, overlapDays } from './dates.js';
import { fmtChf } from '../format.js';
import { suspendedDays } from './grantActions.js';
import { priceSpans } from '../offerVersions.js';
import { compensatedDays } from './closures.js';
import { subsidyMonthChf } from './subsidyPay.js';
import { requestCostOf } from '../contract/requestTypes.js';

const SUBSIDY_KIND: Partial<Record<OfferType, LedgerKind>> = {
  ptSubsidy: 'ptSubsidy',
  bikeSubsidy: 'bikeSubsidy',
  mobilityBudget: 'mobilityBudget',
};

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
    // P3: suspended days (a long leave) pay no fee and get no subsidy.
    const off = suspendedDays(g, first < g.from ? g.from : first, last > end ? end : last);
    const n = Math.max(0, overlapDays(g.from, end, first, last) - off);
    // T7: the unit and subsidy of the version the grant was made under.
    const offer = offers.has(g.offerId) ? offerFor(ctx, { offerId: g.offerId, offerVersion: versionOf(g) }) : undefined;
    if (isPermit(g)) {
      if (n === 0) continue;
      // priceChf is per unit of the offer's price: a yearly price is paid in twelfths.
      const monthlyOf = (p: number) => (offer?.price?.unit === 'year' ? p / 12 : p);
      if (!g.priceChanges?.length) {
        if (!g.priceChf) continue;
        const amount = chf((monthlyOf(g.priceChf) * n) / days);
        if (amount !== 0) lines.push({ month, kind: 'permitFee', chf: amount, employeeId: g.employeeId, costCentre: cc(g.employeeId), ref: g.id, basis: n === days ? 'month' : `${n}/${days} days${off ? `, ${off} suspended` : ''}` });
        continue;
      }
      // U8 (Q1): a price change for holders from a date: one line per price in the month.
      for (const sp of priceSpans(g)) {
        const a = sp.from > first ? sp.from : first;
        const b = sp.to < last ? sp.to : last;
        if (a > b || !sp.priceChf) continue;
        const spOff = suspendedDays(g, a, b);
        const k = Math.max(0, overlapDays(a, b, a, b) - spOff);
        const amount = chf((monthlyOf(sp.priceChf) * k) / days);
        if (amount !== 0) lines.push({ month, kind: 'permitFee', chf: amount, employeeId: g.employeeId, costCentre: cc(g.employeeId), ref: g.id, basis: `${k === days ? 'month' : `${k}/${days} days`} at ${fmtChf(sp.priceChf)}${spOff ? `, ${spOff} suspended` : ''}` });
      }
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
      // M1: a yearly amount pays the same share every month (a twelfth rounded up to 5 rappen).
      amount = subsidyMonthChf(g, per === 'year' ? 'year' : 'month', month);
      basis = per === 'year' ? `${fmtChf(g.subsidyChf)} a year` : `${fmtChf(g.subsidyChf)} a month`;
      // T13: a leaver's (or joiner's) part month says how many days it pays.
      if (n < days) basis += `, ${n}/${days} days${off ? `, ${off} suspended` : ''}`;
    }
    lines.push({ month, kind, chf: -chf(amount), employeeId: g.employeeId, costCentre: cc(g.employeeId), ref: g.id, basis });
  }

  const occasional = ctx.offers.find((o) => o.type === 'occasional');
  const visitor = ctx.offers.find((o) => o.type === 'visitor');
  const motorbike = ctx.offers.find((o) => o.type === 'motorbike');
  const poolCat = new Map(ctx.pools.map((p) => [p.id, p.category]));
  for (const b of ctx.bookings) {
    if (monthOf(b.date) !== month || !(b.status === 'granted' || b.status === 'noShow')) continue;
    // B5 (QW1): a space given because the person's own was taken, or their area full: no charge.
    if (b.incidentId) continue;
    // JM task 2 (O4): a work day goes to its cost centre at the day price, never on payroll (no employee line).
    if (b.work) {
      const offer = occasional ? offerFor(ctx, { offerId: occasional.id, offerVersion: versionOf(b) }) : undefined;
      const slot = slotFor(ctx.config, b);
      const amount = chf(priceOf(offer, b.carParkId, slot) ?? 0);
      lines.push({ month, kind: 'requestCost', chf: amount, costCentre: b.work.costCentre, ref: b.id, basis: `${b.date} ${slot.label.en ?? slot.id}, work day` });
      continue;
    }
    const isVisitor = !!b.visitor || (b.poolId !== undefined && poolCat.get(b.poolId) === 'visitor');
    // Visitor days (C1, CompanyConfig.visitor.billing): to the host's cost centre, free (a line at
    // CHF 0 so the day still shows), or not tracked (no line).
    const billing = ctx.config.visitor.billing;
    if (isVisitor && billing === 'notTracked') continue;
    // A day in the motorbike pool: the motorbike day ticket's price.
    const base = isVisitor ? visitor : b.poolId !== undefined && poolCat.get(b.poolId) === 'motorbike' && motorbike ? motorbike : occasional;
    const offer = base ? offerFor(ctx, { offerId: base.id, offerVersion: versionOf(b) }) : undefined;
    // T6: the slot's own price, else the day price times the slot's weight (a half day 0.5).
    const slot = slotFor(ctx.config, b);
    const amount = isVisitor && billing === 'free' ? 0 : chf(priceOf(offer, b.carParkId, slot) ?? 0);
    if (amount === 0 && !(isVisitor && billing === 'free')) continue;
    lines.push({
      month,
      kind: isVisitor ? 'visitorCharge' : 'occasionalFee',
      chf: amount,
      ...(base && !isVisitor ? { offerId: base.id } : {}),
      ...(isVisitor ? {} : { employeeId: b.employeeId }),
      costCentre: cc(b.employeeId),
      ref: b.id,
      carParkId: b.carParkId,
      basis: `${b.date} ${slot.label.en ?? slot.id}${isVisitor && billing === 'free' ? ', free' : ''}`,
    });
  }

  // JM task 2: taxis and other requests with a cost, in the month the cost was entered: paid out by the company (negative).
  for (const r of ctx.requestCosts ?? []) {
    const c = requestCostOf(r);
    if (!c || monthOf(c.at.slice(0, 10)) !== month) continue;
    lines.push({ month, kind: 'requestCost', chf: -chf(c.chf), costCentre: c.costCentre || cc(r.employeeId), ref: r.id, basis: r.taxi ? `taxi ${r.taxi.at.slice(0, 10)}` : `request ${r.id}` });
  }

  const credit = ctx.config.releaseCredit.chf;
  const bookingById = new Map(ctx.bookings.map((b) => [b.id, b]));
  for (const r of ctx.releases) {
    if (monthOf(r.date) !== month || r.undoneAt) continue;
    const onlyRebooked = ctx.config.releaseCredit.onlyWhenRebooked;
    if (onlyRebooked && !r.rebookedBy) continue;
    // T6: credit times the weight of the slot released; when the credit depends on a rebooking,
    // of what was reused (the booking's slot when it lies inside the release).
    const reb = r.rebookedBy ? bookingById.get(r.rebookedBy) : undefined;
    const weight = onlyRebooked && reb && slotWithin(ctx.config, reb, r) ? Math.min(weightOf(ctx.config, reb), weightOf(ctx.config, r)) : weightOf(ctx.config, r);
    const amount = chf(credit * weight);
    if (amount === 0) continue;
    const label = slotFor(ctx.config, r);
    lines.push({ month, kind: 'releaseCredit', chf: -amount, employeeId: r.employeeId, costCentre: cc(r.employeeId), ref: r.id, basis: `${r.date} ${label.label.en ?? label.id}${r.rebookedBy ? ', rebooked' : ''}` });
  }

  // P6: days a permit holder lost their space to a closure and got the company's compensation.
  for (const { closure, fix, days: n } of compensatedDays(ctx.closures, month)) {
    const amount = chf(fix.compensation!.chfPerDay * n.length);
    if (amount === 0) continue;
    lines.push({ month, kind: 'closureCredit', chf: -amount, employeeId: fix.employeeId, costCentre: cc(fix.employeeId), ref: closure.id, basis: `${n.length} closed day${n.length === 1 ? '' : 's'}, ${fix.compensation!.kind === 'ptDayPass' ? 'PT day pass' : 'credit'} ${fmtChf(fix.compensation!.chfPerDay)} a day`, dates: [...n].sort() });
  }
  // F7: trip mobility costs (travel claims) refunded with the salary of the payroll month they were approved for.
  for (const c of ctx.claims ?? []) {
    if (c.payrollMonth !== month || (c.status !== 'approved' && c.status !== 'paid') || !c.approvedChf) continue;
    lines.push({ month, kind: 'travelRefund', chf: -chf(c.approvedChf), employeeId: c.employeeId, costCentre: c.costCentre, ref: c.id, basis: `${c.date} ${c.description}` });
  }
  return lines;
}

/**
 * Payroll rows: per employee, month and cost centre, the fees deducted and the credits and
 * subsidies paid (company side, as the ledger: positive is deducted from salary, negative is paid).
 * Visitor charges go to cost centres, not to payroll. Every line carries the person's cost centre
 * except travel refunds, which carry the claim's: a refund charged to another cost centre is a row
 * of its own, so the rows summed by cost centre match the ledger's cost centres (outside review F1).
 */
export function payrollRows(lines: LedgerLine[]): PayrollRow[] {
  const rows = new Map<string, PayrollRow>();
  for (const l of lines) {
    if (!l.employeeId || l.kind === 'visitorCharge' || l.kind === 'rentedSpaces') continue;
    const key = `${l.month}|${l.employeeId}|${l.costCentre}`;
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
    .sort((a, b) => a.month.localeCompare(b.month) || a.employeeId.localeCompare(b.employeeId) || a.costCentre.localeCompare(b.costCentre));
}

/** The payroll rows as CSV (semicolon separated, as Swiss payroll tools read it). */
export function payrollCsv(rows: PayrollRow[]): string {
  const head = 'month;employee_id;cost_centre;permit_fee_chf;occasional_fee_chf;release_credit_chf;subsidies_chf;net_chf';
  const body = rows.map((r) => [r.month, r.employeeId, r.costCentre, r.permitFee, r.occasionalFee, r.releaseCredit, r.subsidies, r.net].map((x) => (typeof x === 'number' ? x.toFixed(2) : x)).join(';'));
  return [head, ...body].join('\n') + '\n';
}

