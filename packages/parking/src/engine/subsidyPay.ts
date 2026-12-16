/**
 * B6 (Y8, QW5, Cyprien 10 Dec Q6): what a yearly or monthly amount pays for the days it is held.
 * A subsidy granted "CHF 600 a year" pays a twelfth a month (M1: rounded up to 5 rappen, the same
 * every month), prorated by the days it runs in each month, exactly as the
 * ledger pays it (`ledgerForMonth`). The same words on every screen come from here.
 */
import type { Chf, Grant, IsoDate, IsoMonth, Offer, PayrollMonth } from '../types.js';
import { chf } from './common.js';
import { addDays, addYears, daysInMonth, firstOfMonth, lastOfMonth, monthOf, overlapDays } from './dates.js';
import { suspendedDays } from './grantActions.js';

export interface SubsidyPay {
  /** The amount as granted is per year or per month. */
  per: 'year' | 'month';
  /** As granted ("CHF 600 a year"). */
  rateChf: Chf;
  /** What a whole month pays (a twelfth of a yearly amount rounded up to 5 rappen, the same every month). */
  monthlyChf: Chf;
  /** First and last day held (the last day is the end date, or the day it ended early). */
  from: IsoDate;
  lastDay: IsoDate;
  /** Paid over those days, month by month prorated by day, suspended days left out: what payroll pays. */
  heldChf: Chf;
  /** The days held are not whole calendar years (or months): `heldChf` is prorated. */
  prorated: boolean;
  /** Suspended days (a long leave) that pay nothing. */
  suspendedDays: number;
  /**
   * The first payslip carrying it: the month it starts, or the first payroll month still open
   * (a month past its cut-off or closed pays on the next payslip). Absent once it has ended.
   */
  firstPay?: { month: IsoMonth; payOn: IsoDate };
}

/** Payroll days a company uses (defaults 18th cut-off, 25th payslip, as `payrollMonthOf`). */
export interface PayDays {
  cutOffDay?: number;
  payDay?: number;
  /** Months already closed by HR (or stored with their own dates). */
  months?: Pick<PayrollMonth, 'month' | 'status' | 'cutOffOn' | 'payOn'>[];
}

const nextMonthOf = (m: IsoMonth): IsoMonth => monthOf(addDays(lastOfMonth(m), 1));
const dayIn = (m: IsoMonth, day: number) => `${m}-${String(Math.min(Math.max(1, day), daysInMonth(m))).padStart(2, '0')}`;

/** The payroll month a change made today for `month` is paid in, with its payslip day. */
export function payslipFor(month: IsoMonth, today: IsoDate, days: PayDays = {}): { month: IsoMonth; payOn: IsoDate } {
  let m = month < monthOf(today) ? monthOf(today) : month;
  for (let i = 0; i < 24; i++) {
    const stored = days.months?.find((x) => x.month === m);
    const cutOffOn = stored?.cutOffOn ?? dayIn(m, days.cutOffDay ?? 18);
    const payOn = stored?.payOn ?? dayIn(m, days.payDay ?? 25);
    if (stored?.status !== 'closed' && today <= cutOffOn) return { month: m, payOn };
    m = nextMonthOf(m);
  }
  return { month: m, payOn: dayIn(m, days.payDay ?? 25) };
}

/**
 * M1 (Cyprien, 11 Dec): the monthly share of a yearly amount, a twelfth rounded UP to 5 rappen
 * (CHF 365 a year: 30.45). Every whole month pays it, the last one too: the employee gets at most
 * CHF 0.60 a year more, and the payslip stays the same all year.
 */
export function stableMonthlyChf(yearlyChf: Chf): Chf {
  return ceil5(yearlyChf / 12);
}

/** Up to the next 5 rappen (in whole rappen first, so 30.45 stays 30.45). */
const ceil5 = (x: number): Chf => Math.ceil(Math.round(x * 100 * 1e6) / 1e6 / 5) * 5 / 100;

/**
 * What a yearly (or monthly) amount pays in one month.
 * - Per year (M1, Cyprien 11 Dec): the same share every whole month (`stableMonthlyChf`); a month
 *   held in part pays it by the days held, rounded up to 5 rappen, suspended days left out.
 * - Per month (B8): the rounded running total minus the rounded running total to the month before.
 */
export function subsidyMonthChf(g: Pick<Grant, 'from' | 'to' | 'endedOn' | 'subsidyChf' | 'suspensions'>, per: 'year' | 'month', month: IsoMonth): Chf {
  if (!g.subsidyChf) return 0;
  const last = lastDayOf(g);
  if (last < g.from || month < monthOf(g.from) || month > monthOf(last)) return 0;
  const held = (m: IsoMonth): number => {
    const a = firstOfMonth(m) > g.from ? firstOfMonth(m) : g.from;
    const b = lastOfMonth(m) < last ? lastOfMonth(m) : last;
    return Math.max(0, overlapDays(a, b, a, b) - suspendedDays(g, a, b));
  };
  if (per === 'year') {
    const m = stableMonthlyChf(g.subsidyChf);
    const n = held(month);
    const dim = daysInMonth(month);
    return n === dim ? m : n === 0 ? 0 : ceil5((m * n) / dim);
  }
  const exact = (m: IsoMonth): number => (g.subsidyChf! * held(m)) / daysInMonth(m);
  let before = 0;
  for (let m = monthOf(g.from); m < month; m = nextMonthOf(m)) before += exact(m);
  return chf(chf(before + exact(month)) - chf(before));
}

/** The last day a grant is held: its end, or the day it ended early. */
const lastDayOf = (g: Pick<Grant, 'to' | 'endedOn'>): IsoDate => g.endedOn ?? g.to;

/**
 * What a subsidy grant pays for the days it is held. Only for amounts per year or per month
 * (a bike purchase is paid once): undefined otherwise, or when it never runs.
 */
export function subsidyPayOf(
  g: Pick<Grant, 'from' | 'to' | 'endedOn' | 'subsidyChf' | 'suspensions' | 'kind'>,
  offer: Pick<Offer, 'subsidy'> | undefined,
  today: IsoDate,
  days: PayDays = {},
): SubsidyPay | undefined {
  if (!g.subsidyChf) return undefined;
  const per = offer?.subsidy?.per ?? (g.kind === 'budget' ? 'year' : 'purchase');
  if (per !== 'year' && per !== 'month') return undefined;
  const last = lastDayOf(g);
  if (last < g.from) return undefined;
  const monthly = per === 'year' ? stableMonthlyChf(g.subsidyChf) : g.subsidyChf;
  let held = 0;
  let off = 0;
  for (let m = monthOf(g.from); m <= monthOf(last); m = nextMonthOf(m)) {
    const a = firstOfMonth(m) > g.from ? firstOfMonth(m) : g.from;
    const b = lastOfMonth(m) < last ? lastOfMonth(m) : last;
    off += suspendedDays(g, a, b);
    // As each payroll line pays it (B8: the months add up to the amount).
    held += subsidyMonthChf(g, per, m);
  }
  // Whole years from the start (1 Jan to 31 Dec, or 15 Dec to 14 Dec), or whole calendar months.
  const years = Number(last.slice(0, 4)) - Number(g.from.slice(0, 4));
  const whole = per === 'year' ? [years, years + 1].some((k) => k >= 1 && addDays(addYears(g.from, k), -1) === last) : g.from.slice(8) === '01' && last === lastOfMonth(monthOf(last));
  const firstPay = last >= today || monthOf(last) >= monthOf(today) ? payslipFor(monthOf(g.from), today, days) : undefined;
  return {
    per,
    rateChf: g.subsidyChf,
    monthlyChf: chf(monthly),
    from: g.from,
    lastDay: last,
    heldChf: chf(held),
    prorated: !whole || off > 0,
    suspendedDays: off,
    ...(firstPay ? { firstPay } : {}),
  };
}

/** What a yearly amount pays from `from` to `to` (a PT switch's preview), as `subsidyPayOf`. */
export function yearlyAmountFor(rateChf: Chf, from: IsoDate, to: IsoDate, today: IsoDate, days: PayDays = {}): SubsidyPay | undefined {
  return subsidyPayOf({ from, to, subsidyChf: rateChf, kind: 'subsidy' }, { subsidy: { per: 'year' } }, today, days);
}

/** Grants that cover a commute: a permit, a carpool place, a yearly subsidy or budget (not a bike purchase). */
export function coversCommute(g: Pick<Grant, 'kind' | 'offerId'>, offerType: (offerId: string) => Offer['type'] | undefined): boolean {
  if (g.kind === 'permit' || g.kind === 'carpoolPermit' || g.kind === 'budget') return true;
  if (g.kind !== 'subsidy') return false;
  const t = offerType(g.offerId);
  return t !== 'bikeSubsidy';
}

/**
 * Y8 / QW5: days with nothing before a start date: the person held a permit or a subsidy until a
 * day before `start` (still held today, or ended at most a day ago) and nothing covers the days
 * in between. Null when nothing ends before, or the days follow on.
 */
export function gapBefore(
  start: IsoDate,
  grants: Pick<Grant, 'id' | 'kind' | 'offerId' | 'from' | 'to' | 'endedOn'>[],
  offerType: (offerId: string) => Offer['type'] | undefined,
  today: IsoDate,
  except?: string,
): { from: IsoDate; to: IsoDate; endedOfferId: string } | null {
  const held = grants.filter((g) => g.id !== except && coversCommute(g, offerType) && lastDayOf(g) >= g.from);
  // Something already covers the day before the start: no gap.
  const dayBefore = addDays(start, -1);
  if (held.some((g) => g.from <= dayBefore && lastDayOf(g) >= dayBefore)) return null;
  const before = held.filter((g) => lastDayOf(g) < dayBefore && lastDayOf(g) >= addDays(today, -1)).sort((a, b) => lastDayOf(b).localeCompare(lastDayOf(a)))[0];
  if (!before) return null;
  const from = addDays(lastDayOf(before), 1);
  // A grant starting inside the gap fills its start: the gap is what is left before it.
  const fill = held.filter((g) => g.from > lastDayOf(before) && g.from < start).sort((a, b) => a.from.localeCompare(b.from))[0];
  const to = fill ? addDays(fill.from, -1) : dayBefore;
  return to >= from ? { from, to, endedOfferId: before.offerId } : null;
}

/**
 * The PT subsidy a person would get a year (as `runInstant` grants it): the offer's fixed amount,
 * else its share of the pass up to the cap. Undefined without a known pass price.
 */
export function ptSubsidyAmount(offer: Pick<Offer, 'subsidy'>, passYearlyChf: number | undefined): Chf | undefined {
  if (offer.subsidy?.fixedChf !== undefined) return chf(offer.subsidy.fixedChf);
  if (passYearlyChf === undefined) return undefined;
  const pct = offer.subsidy?.pct ?? 0;
  const cap = offer.subsidy?.capChf ?? Number.POSITIVE_INFINITY;
  return chf(Math.min((passYearlyChf * pct) / 100, cap));
}
