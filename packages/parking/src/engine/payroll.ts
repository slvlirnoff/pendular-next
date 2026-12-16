/**
 * P7: the payroll month (M8) and the statement per person (M10).
 *
 * The ledger (ledger.ts) says what a month costs on today's state. Payroll adds time to it:
 *
 * - a month is open until HR closes it; closing freezes its lines (`PayrollMonth.lines`), one per
 *   person and ledger kind, with the wage code from `CompanyConfig.payroll`;
 * - a decision taken after a month closed (an ended subsidy, a booking added for a past day)
 *   changes that month's ledger; the difference with the frozen lines is paid as a correction
 *   line (`correctionOf`) in the next open month, never by changing a closed month;
 * - "changes since last month" compares the month's lines with the previous month's, person by
 *   person, and says why in words (keys `payroll.why.*`);
 * - the statement and yearly totals read the lines as paid: frozen lines of closed months, the
 *   ledger plus outstanding corrections for open ones.
 *
 * Amounts in `LedgerLine` stay company side (positive = deducted from salary); the views
 * (`PayrollChange`, `Statement`, `PayrollYearRow.byKind`) are employee side: + received, − paid.
 */
import type { Booking, Chf, CompanyConfig, Employee, EmployeeId, Grant, IsoDate, IsoDateTime, IsoMonth, LedgerKind, LedgerLine, Localized, Offer, OfferType, PayrollMonth, Release, TextRef, WageCode } from '../types.js';
import type { PayrollChange, PayrollMonthView, PayrollTravelRow, PayrollYearRow, Statement, StatementLine, StatementMonth } from '../contract/daily.js';
import { chf } from './common.js';
import { daysInMonth, firstOfMonth, lastOfMonth, overlapDays } from './dates.js';
import type { WageLine } from '../report/workbooks.js';

/** Ledger kinds that reach payroll (visitor charges go to cost centres, rent is the company's). */
export const PAYROLL_KINDS: LedgerKind[] = ['permitFee', 'occasionalFee', 'releaseCredit', 'closureCredit', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget', 'travelRefund'];
/** F7: refunds per trip, not a standing amount: paid and exported, but not listed as "changes since last month". */
const PER_TRIP_KINDS: LedgerKind[] = ['travelRefund'];
const SUBSIDY_TYPE: Partial<Record<LedgerKind, OfferType>> = { ptSubsidy: 'ptSubsidy', bikeSubsidy: 'bikeSubsidy', mobilityBudget: 'mobilityBudget' };
const DAY_KINDS: LedgerKind[] = ['occasionalFee', 'releaseCredit'];
/** What the person pays (the rest of the payroll kinds is paid to them). */
const FEE_KINDS: LedgerKind[] = ['permitFee', 'occasionalFee'];
/** Below half a rappen a difference is rounding, not a change. */
const EPS = 0.025;

/** What the payroll functions read: the state as the API or the mock holds it. */
export interface PayrollInputs {
  today: IsoDate;
  config: CompanyConfig;
  employees: Employee[];
  /** The engine's ledger of a month on the current state (cached by the caller if it likes). */
  ledger(month: IsoMonth): LedgerLine[];
  /** Stored payroll months; a month not stored is open. */
  months: PayrollMonth[];
  grants: Grant[];
  bookings: Booking[];
  releases: Release[];
  offers: Offer[];
}

// --- months -------------------------------------------------------------------------------------

export function prevMonth(m: IsoMonth): IsoMonth {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
}
export function nextMonth(m: IsoMonth): IsoMonth {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}
const dayIn = (m: IsoMonth, day: number) => `${m}-${String(Math.min(Math.max(1, day), daysInMonth(m))).padStart(2, '0')}`;

/** The payroll month as stored, else open with the company's cut-off and pay days (18th and 25th by default). */
export function payrollMonthOf(month: IsoMonth, inp: Pick<PayrollInputs, 'months' | 'config'>): PayrollMonth {
  const stored = inp.months.find((m) => m.month === month);
  if (stored) return stored;
  const p = inp.config.payroll;
  return { month, status: 'open', cutOffOn: dayIn(month, p?.cutOffDay ?? 18), payOn: dayIn(month, p?.payDay ?? 25) };
}

/** The payroll system's wage type for a line: the offer's own, else the ledger kind's. */
export function wageCodeOf(config: CompanyConfig, kind: LedgerKind, offerId?: string): WageCode | undefined {
  const p = config.payroll;
  if (!p) return undefined;
  return (offerId ? p.byOffer?.[offerId] : undefined) ?? p.wageCodes[kind];
}

// --- lines --------------------------------------------------------------------------------------

// R1 (E-17): day lines of different offers (occasional, motorbike) stay apart. Outside review F1:
// so do travel refunds charged to different cost centres (the other kinds carry the person's).
const keyOf = (l: { employeeId?: string; kind: LedgerKind; correctionOf?: string; offerId?: string; costCentre?: string }) => `${l.employeeId}|${l.kind}|${l.correctionOf ?? ''}|${l.offerId ?? ''}|${l.costCentre ?? ''}`;

/** The offer a ledger line comes from (for `byOffer` wage codes). */
function offerOfLine(l: LedgerLine, inp: PayrollInputs, grants: Map<string, Grant>, bookings: Set<string>, releases: Map<string, Release>): string | undefined {
  if (l.offerId) return l.offerId;
  if (!l.ref) return undefined;
  const g = grants.get(l.ref);
  if (g) return g.offerId;
  if (bookings.has(l.ref)) return inp.offers.find((o) => o.type === 'occasional')?.id;
  if (releases.has(l.ref)) return inp.offers.find((o) => o.type === 'release')?.id;
  return undefined;
}

/**
 * The month's ledger as payroll lines: one per person and kind, with the wage code. `basis` says
 * "3 days" for day kinds, the ledger's basis ("month", "15/31 days", "CHF 600 a year") otherwise.
 */
export function payrollLines(month: IsoMonth, ledger: LedgerLine[], inp: PayrollInputs): LedgerLine[] {
  const hit = LINES.get(ledger);
  if (hit) return hit;
  const { grants, bookings, releases } = lookupsOf(inp);
  const groups = new Map<string, LedgerLine[]>();
  for (const l of ledger) {
    if (!l.employeeId || !PAYROLL_KINDS.includes(l.kind)) continue;
    const k = keyOf(l);
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const out: LedgerLine[] = [];
  for (const ls of groups.values()) {
    const first = ls[0]!;
    const total = chf(ls.reduce((a, l) => a + l.chf, 0));
    const offerId = offerOfLine(first, inp, grants, bookings, releases);
    const wage = wageCodeOf(inp.config, first.kind, offerId);
    const basis = DAY_KINDS.includes(first.kind) ? `${ls.length} days` : PER_TRIP_KINDS.includes(first.kind) ? `${ls.length} claim${ls.length === 1 ? '' : 's'}` : ls.map((l) => l.basis ?? '').filter(Boolean).join('; ');
    out.push({ month, kind: first.kind, chf: total, employeeId: first.employeeId!, costCentre: first.costCentre, ...(first.ref && ls.length === 1 ? { ref: first.ref } : {}), ...(basis ? { basis } : {}), ...(wage ? { wageCode: wage.code } : {}), ...(DAY_KINDS.includes(first.kind) ? { dayParts: dayPartsOf(ls) } : {}), ...(first.offerId ? { offerId: first.offerId } : {}) });
  }
  const sorted = sortLines(out);
  LINES.set(ledger, sorted);
  return sorted;
}

/** U7: full days, part days (half day, evening) and the full-day rate of a month's day lines. */
function dayPartsOf(ls: LedgerLine[]): { full: number; part: number; rateChf: number; half?: number } {
  const rate = Math.max(...ls.map((l) => Math.abs(l.chf)));
  const full = ls.filter((l) => Math.abs(Math.abs(l.chf) - rate) < EPS).length;
  // R1 (E-17): a day at half the rate is a half day (as the calendar says), not a "part day".
  const half = ls.filter((l) => Math.abs(Math.abs(l.chf) - rate / 2) < EPS).length;
  return { full, part: ls.length - full, rateChf: rate, ...(half ? { half } : {}) };
}

/** Payroll lines per ledger array: callers cache ledgers until the state changes, so these follow. */
const LINES = new WeakMap<LedgerLine[], LedgerLine[]>();
/** Grants, bookings and releases by id, per state (the arrays the caller passes). */
const LOOKUPS = new WeakMap<Booking[], { grants: Map<string, Grant>; bookings: Set<string>; releases: Map<string, Release> }>();
function lookupsOf(inp: PayrollInputs) {
  let x = LOOKUPS.get(inp.bookings);
  if (!x || x.grants.size !== inp.grants.length || x.bookings.size !== inp.bookings.length || x.releases.size !== inp.releases.length) {
    x = { grants: new Map(inp.grants.map((g) => [g.id, g])), bookings: new Set(inp.bookings.map((b) => b.id)), releases: new Map(inp.releases.map((r) => [r.id, r])) };
    LOOKUPS.set(inp.bookings, x);
  }
  return x;
}

function sortLines(ls: LedgerLine[]): LedgerLine[] {
  return ls.sort((a, b) => (a.employeeId ?? '').localeCompare(b.employeeId ?? '') || PAYROLL_KINDS.indexOf(a.kind) - PAYROLL_KINDS.indexOf(b.kind) || (a.correctionOf ?? '').localeCompare(b.correctionOf ?? ''));
}

const sumBy = (ls: LedgerLine[]) => {
  const m = new Map<string, LedgerLine>();
  for (const l of ls) {
    const k = `${l.employeeId}|${l.kind}`;
    const x = m.get(k);
    m.set(k, x ? { ...x, chf: chf(x.chf + l.chf) } : { ...l });
  }
  return m;
};

/**
 * Corrections that land in `month` (open): for every closed month right before it (and the closed
 * ones before those, in a row), what that month's ledger says today minus what it paid (its frozen
 * lines plus corrections already paid for it in later closed months).
 */
export function outstandingCorrections(month: IsoMonth, inp: PayrollInputs): LedgerLine[] {
  const stored = new Map(inp.months.map((m) => [m.month, m]));
  const out: LedgerLine[] = [];
  const between: PayrollMonth[] = [];
  for (let c = prevMonth(month); stored.get(c)?.status === 'closed'; c = prevMonth(c)) {
    const closed = stored.get(c)!;
    const paid = [...(closed.lines ?? []).filter((l) => !l.correctionOf), ...between.flatMap((b) => (b.lines ?? []).filter((l) => l.correctionOf === c))];
    const should = sumBy(payrollLines(c, inp.ledger(c), inp));
    const had = sumBy(paid);
    for (const k of new Set([...should.keys(), ...had.keys()])) {
      const s = should.get(k);
      const h = had.get(k);
      const d = chf((s?.chf ?? 0) - (h?.chf ?? 0));
      if (Math.abs(d) < EPS) continue;
      const base = (s ?? h)!;
      out.push({ month, kind: base.kind, chf: d, employeeId: base.employeeId!, costCentre: base.costCentre, correctionOf: c, basis: 'correction', ...(base.wageCode ? { wageCode: base.wageCode } : {}) });
    }
    between.push(closed);
  }
  return sortLines(out);
}

/** The lines paid in a month: frozen ones once closed, else the ledger plus outstanding corrections. */
export function paidLines(month: IsoMonth, inp: PayrollInputs): LedgerLine[] {
  const m = inp.months.find((x) => x.month === month);
  if (m?.status === 'closed') return m.lines ?? [];
  return sortLines([...payrollLines(month, inp.ledger(month), inp), ...outstandingCorrections(month, inp)]);
}

function totalsOf(lines: LedgerLine[]): { deductionsChf: Chf; allowancesChf: Chf } {
  return { deductionsChf: chf(lines.filter((l) => l.chf > 0).reduce((a, l) => a + l.chf, 0)), allowancesChf: chf(-lines.filter((l) => l.chf < 0).reduce((a, l) => a + l.chf, 0)) };
}

// --- closing ------------------------------------------------------------------------------------

export type CloseProblem = 'alreadyClosed' | 'future' | 'previousOpen';

/** Why a month cannot close, or null: not twice, not before it starts, and in order (the month before closed, or it paid nothing). */
export function closeProblem(month: IsoMonth, inp: PayrollInputs): CloseProblem | null {
  if (payrollMonthOf(month, inp).status === 'closed') return 'alreadyClosed';
  if (firstOfMonth(month) > inp.today) return 'future';
  const prev = prevMonth(month);
  if (payrollMonthOf(prev, inp).status !== 'closed' && paidLines(prev, inp).length > 0) return 'previousOpen';
  return null;
}

/** The month closed: its paid lines frozen with their totals. The caller stores it. */
export function closeMonth(month: IsoMonth, inp: PayrollInputs, by: string, at: IsoDateTime): PayrollMonth {
  const lines = paidLines(month, inp);
  return { ...payrollMonthOf(month, inp), status: 'closed', closedAt: at, closedBy: by, frozen: { lines: lines.length, ...totalsOf(lines) }, lines };
}

/**
 * The grants as they stood at `at`: changes made after it are undone (their `before` values put
 * back), so a month closed before a decision freezes without it.
 */
export function grantsAsOf(grants: Grant[], at: IsoDateTime): Grant[] {
  return grants.map((g) => {
    const later = (g.changes ?? []).filter((c) => c.at > at && c.before);
    if (!later.length) return g;
    const x: Grant & Record<string, unknown> = { ...g };
    for (const c of [...later].reverse()) {
      for (const [k, v] of Object.entries(c.before!)) {
        if (!['endedOn', 'to', 'priceChf', 'subsidyChf', 'carParkId', 'space'].includes(k)) continue;
        if (v === null) delete x[k];
        else x[k] = v;
      }
    }
    return x;
  });
}

/**
 * Seeded closed months (demo data) get their lines, in month order, each frozen from the ledger
 * as it stood when it closed (`ledgerAt`: the ledger on `grantsAsOf(closedAt)`).
 */
export function freezeSeededMonths(inp: PayrollInputs, ledgerAt: (month: IsoMonth, at: IsoDateTime) => LedgerLine[]): PayrollMonth[] {
  const out: PayrollMonth[] = [];
  // The grants differ between two close times only when a grant change falls between them: one ledger per month and state.
  const changes = inp.grants.flatMap((g) => g.changes ?? []).map((c) => c.at);
  const cache = new Map<string, LedgerLine[]>();
  const ledgerOf = (month: IsoMonth, at: IsoDateTime) => {
    const key = `${month}|${changes.filter((x) => x <= at).length}`;
    let l = cache.get(key);
    if (!l) cache.set(key, (l = ledgerAt(month, at)));
    return l;
  };
  for (const m of [...inp.months].sort((a, b) => a.month.localeCompare(b.month))) {
    if (m.status !== 'closed' || m.lines) {
      out.push(m);
      continue;
    }
    const at = m.closedAt ?? `${lastOfMonth(m.month)}T23:59:00Z`;
    const asOf: PayrollInputs = { ...inp, months: [...out], ledger: (x) => ledgerOf(x, at) };
    const lines = paidLines(m.month, asOf);
    out.push({ ...m, frozen: { lines: lines.length, ...totalsOf(lines) }, lines });
  }
  return out;
}

// --- why ----------------------------------------------------------------------------------------

const ref = (key: string, fallback: string, params?: Record<string, string | number>): TextRef => ({ key, fallback, ...(params ? { params } : {}) });
const daysOf = (basis?: string) => Number(/^(\d+) days$/.exec(basis ?? '')?.[1] ?? 0);
const prorated = (basis?: string) => {
  const m = /(\d+)\/(\d+) days/.exec(basis ?? '');
  return m ? { n: Number(m[1]), of: Number(m[2]) } : null;
};

/** Perf: grants by employee and offers by id, built once per inputs (was a scan of every grant per line). */
const indexOf = new WeakMap<PayrollInputs, { byEmployee: Map<EmployeeId, Grant[]>; offers: Map<string, PayrollInputs['offers'][number]> }>();
function indexFor(inp: PayrollInputs) {
  let ix = indexOf.get(inp);
  if (!ix) {
    const byEmployee = new Map<EmployeeId, Grant[]>();
    for (const g of inp.grants) {
      const xs = byEmployee.get(g.employeeId);
      if (xs) xs.push(g);
      else byEmployee.set(g.employeeId, [g]);
    }
    ix = { byEmployee, offers: new Map(inp.offers.map((o) => [o.id, o])) };
    indexOf.set(inp, ix);
  }
  return ix;
}

function grantsFor(kind: LedgerKind, emp: EmployeeId, inp: PayrollInputs): Grant[] {
  const type = SUBSIDY_TYPE[kind];
  const { byEmployee, offers } = indexFor(inp);
  return (byEmployee.get(emp) ?? []).filter((g) => {
    if (kind === 'permitFee') return !!g.priceChf;
    return !!g.subsidyChf && (offers.get(g.offerId)?.type === type || (kind === 'mobilityBudget' && g.kind === 'budget'));
  });
}

/** Why a person's amount for a kind moved between the previous month and this one, in words. */
function whyOf(month: IsoMonth, kind: LedgerKind, emp: Employee | undefined, prev: LedgerLine | undefined, now: LedgerLine | undefined, inp: PayrollInputs): TextRef {
  const p = prev?.chf ?? 0;
  const n = now?.chf ?? 0;
  const first = firstOfMonth(month);
  const last = lastOfMonth(month);
  const days = daysInMonth(month);
  if (DAY_KINDS.includes(kind)) {
    // Martin (run 3): a day count, never `prev` (which the desk shows as CHF): "(1 day last month)".
    const d = daysOf(now?.basis);
    const was = daysOf(prev?.basis);
    return kind === 'occasionalFee'
      ? ref('payroll.why.occasionalDays', `Days this month: ${d} · last month: ${was}`, { n: d, prevDays: was })
      : ref('payroll.why.releasedDays', `Released days this month: ${d} · last month: ${was}`, { n: d, prevDays: was });
  }
  const leaves = emp?.employment?.to;
  if (leaves && leaves >= first && leaves < last) {
    const k = overlapDays(first, leaves, first, last);
    return ref('payroll.why.leaves', `Leaves ${leaves} · ${k} of ${days} days`, { date: leaves, n: k, days });
  }
  const joins = emp?.employment?.from;
  if (joins && joins > first && joins <= last && n !== 0) {
    const k = overlapDays(joins, last, first, last);
    return ref('payroll.why.joins', `Joins ${joins} · ${k} of ${days} days`, { date: joins, n: k, days });
  }
  const gs = grantsFor(kind, emp?.id ?? '', inp);
  const starts = gs.find((g) => g.from >= first && g.from <= last && (g.endedOn ?? g.to) >= g.from);
  if (starts && n !== 0) {
    const k = overlapDays(starts.from, starts.endedOn ?? starts.to, first, last);
    if (starts.crewRole === 'driver') return ref('payroll.why.carpoolFrom', `Carpool driver rate from ${starts.from}`, { date: starts.from });
    return k < days ? ref('payroll.why.startsPart', `Starts ${starts.from} · ${k} of ${days} days`, { date: starts.from, n: k, days }) : ref('payroll.why.starts', `Starts ${starts.from}`, { date: starts.from });
  }
  const ends = gs.find((g) => {
    const e = g.endedOn ?? g.to;
    return e >= first && e < last && g.from <= e;
  });
  if (ends) {
    const e = ends.endedOn ?? ends.to;
    const k = overlapDays(ends.from, e, first, last);
    return ref('payroll.why.endsPart', `Ends ${e} · ${k} of ${days} days`, { date: e, n: k, days });
  }
  if (n === 0 && p !== 0) {
    const ended = gs.filter((g) => (g.endedOn ?? g.to) < first).sort((a, b) => (b.endedOn ?? b.to).localeCompare(a.endedOn ?? a.to))[0];
    if (ended) return ref('payroll.why.ended', `Ended ${ended.endedOn ?? ended.to}`, { date: ended.endedOn ?? ended.to });
    if (prev?.basis === 'purchase') return ref('payroll.why.purchaseLast', 'One-off subsidy paid last month');
    return ref('payroll.why.nothing', 'Nothing this month');
  }
  if (now?.basis === 'purchase') return ref('payroll.why.purchase', 'One-off subsidy, paid this month');
  if (p === 0) return ref('payroll.why.new', 'New this month');
  const pp = prorated(prev?.basis);
  if (pp && !prorated(now?.basis)) return ref('payroll.why.fullMonth', `Full month (last month ${pp.n} of ${pp.of} days)`, { n: pp.n, days: pp.of });
  return ref('payroll.why.amount', 'Amount changed', { prev: Math.abs(p), now: Math.abs(n) });
}

/** Why a correction: the grant change made after the month closed, when there is one. */
function whyCorrection(c: LedgerLine, inp: PayrollInputs): TextRef {
  const closedAt = payrollMonthOf(c.correctionOf!, inp).closedAt ?? '';
  const change = grantsFor(c.kind, c.employeeId!, inp)
    .flatMap((g) => g.changes ?? [])
    .filter((x) => x.at > closedAt)
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  const month = c.correctionOf!;
  if (change?.action === 'end') return ref('payroll.why.correctionEnded', `Ended from ${change.from}, decided after ${month} closed`, { month, date: change.from, at: change.at.slice(0, 10) });
  return ref('payroll.why.correction', `Decided after ${month} closed`, { month });
}

// --- views --------------------------------------------------------------------------------------

const nameOf = (e: Employee | undefined, id: string) => (e ? `${e.firstName} ${e.lastName}` : id);

/** GET /api/payroll/:month (M8): changes against the previous month, corrections, totals. */
export function payrollMonthView(month: IsoMonth, inp: PayrollInputs): PayrollMonthView {
  const emp = new Map(inp.employees.map((e) => [e.id, e]));
  const lines = paidLines(month, inp);
  const prevAll = paidLines(prevMonth(month), inp);
  const now = sumBy(lines.filter((l) => !l.correctionOf));
  const prev = sumBy(prevAll.filter((l) => !l.correctionOf));
  const changes: PayrollChange[] = [];
  for (const k of new Set([...now.keys(), ...prev.keys()])) {
    const a = prev.get(k);
    const b = now.get(k);
    const dayCount = (l?: LedgerLine) => (l && DAY_KINDS.includes(l.kind) ? daysOf(l.basis) : null);
    if (Math.abs((a?.chf ?? 0) - (b?.chf ?? 0)) < EPS && dayCount(a) === dayCount(b)) continue;
    const base = (b ?? a)!;
    if (PER_TRIP_KINDS.includes(base.kind)) continue;
    const e = emp.get(base.employeeId!);
    const wage = b?.wageCode ?? a?.wageCode ?? wageCodeOf(inp.config, base.kind)?.code;
    changes.push({ employeeId: base.employeeId!, name: nameOf(e, base.employeeId!), costCentre: e?.costCentre ?? base.costCentre, kind: base.kind, ...(wage ? { wageCode: wage } : {}), previousChf: -(a?.chf ?? 0) || 0, chf: -(b?.chf ?? 0) || 0, why: whyOf(month, base.kind, e, a, b, inp) });
  }
  // A correction: chf = the amount paid now for the month corrected (employee side); previousChf = what that month paid.
  const corrections: PayrollChange[] = lines
    .filter((l) => l.correctionOf)
    .map((l) => {
      const e = emp.get(l.employeeId!);
      const was = sumBy(payrollMonthOf(l.correctionOf!, inp).lines?.filter((x) => !x.correctionOf) ?? []).get(`${l.employeeId}|${l.kind}`);
      return { employeeId: l.employeeId!, name: nameOf(e, l.employeeId!), costCentre: e?.costCentre ?? l.costCentre, kind: l.kind, ...(l.wageCode ? { wageCode: l.wageCode } : {}), previousChf: -(was?.chf ?? 0) || 0, chf: -l.chf || 0, why: whyCorrection(l, inp), correctionOf: l.correctionOf! };
    });
  const byName = (a: PayrollChange, b: PayrollChange) => a.name.localeCompare(b.name) || PAYROLL_KINDS.indexOf(a.kind) - PAYROLL_KINDS.indexOf(b.kind);
  const t = totalsOf(lines);
  const pt = totalsOf(prevAll);
  return {
    month: withoutLines(payrollMonthOf(month, inp)),
    totals: { ...t, previousDeductionsChf: pt.deductionsChf, previousAllowancesChf: pt.allowancesChf, people: new Set([...lines, ...prevAll].map((l) => l.employeeId)).size, peopleWithChange: new Set([...changes, ...corrections].map((c) => c.employeeId)).size },
    changes: changes.sort(byName),
    corrections: corrections.sort(byName),
    travel: travelRows(lines, emp, inp.config),
  };
}

/** J3 (Cyprien 10 Dec): the month's business travel refunds per person (wage type of `travelRefund`), paid to the person. */
function travelRows(lines: LedgerLine[], emp: Map<string, Employee>, config: CompanyConfig): PayrollTravelRow[] {
  const code = wageCodeOf(config, 'travelRefund')?.code;
  const by = new Map<string, PayrollTravelRow>();
  for (const l of lines) {
    if (l.kind !== 'travelRefund' || !l.employeeId) continue;
    const e = emp.get(l.employeeId);
    const n = Number(/^(\d+) claims?$/.exec(l.basis ?? '')?.[1] ?? 1);
    const row = by.get(l.employeeId) ?? { employeeId: l.employeeId, name: nameOf(e, l.employeeId), costCentre: e?.costCentre ?? l.costCentre, ...(l.wageCode ?? code ? { wageCode: (l.wageCode ?? code)! } : {}), claims: 0, chf: 0 };
    row.claims += n;
    row.chf = chf(row.chf - l.chf);
    by.set(l.employeeId, row);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The month without its frozen lines (the views list them their own way). */
export function withoutLines(m: PayrollMonth): PayrollMonth {
  const { lines: _lines, ...rest } = m;
  return rest;
}

/** Months of a year that payroll covers so far: January to the current month (all twelve for a past year). */
export function monthsSoFar(year: number, today: IsoDate): IsoMonth[] {
  const last = Number(today.slice(0, 4)) > year ? 12 : Number(today.slice(0, 4)) < year ? 0 : Number(today.slice(5, 7));
  return Array.from({ length: last }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
}

/** GET /api/payroll/year/:year: per person, the year as paid (salary certificate): fees paid and amounts received, each net of corrections. */
export function payrollYear(year: number, inp: PayrollInputs): PayrollYearRow[] {
  const emp = new Map(inp.employees.map((e) => [e.id, e]));
  const rows = new Map<string, PayrollYearRow>();
  for (const m of monthsSoFar(year, inp.today)) {
    for (const l of paidLines(m, inp)) {
      const id = l.employeeId!;
      const e = emp.get(id);
      const r = rows.get(id) ?? { employeeId: id, name: nameOf(e, id), costCentre: e?.costCentre ?? l.costCentre, feesChf: 0, subsidiesChf: 0, byKind: {} };
      // By kind, corrections included: a refunded subsidy lowers the subsidies, not a fee.
      r.byKind[l.kind] = chf((r.byKind[l.kind] ?? 0) - l.chf);
      if (FEE_KINDS.includes(l.kind)) r.feesChf = chf(r.feesChf + l.chf);
      else r.subsidiesChf = chf(r.subsidiesChf - l.chf);
      rows.set(id, r);
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// --- statement ----------------------------------------------------------------------------------

const KIND_TEXT: Record<LedgerKind, Localized> = {
  permitFee: { fr: 'Place de parc', en: 'Parking space', de: 'Parkplatz', it: 'Posto auto' },
  occasionalFee: { fr: 'Jours occasionnels', en: 'Occasional days', de: 'Gelegentliche Tage', it: 'Giorni occasionali' },
  releaseCredit: { fr: 'Crédit pour places libérées', en: 'Credit for released days', de: 'Gutschrift für freigegebene Tage', it: 'Credito per giorni liberati' },
  closureCredit: { fr: 'Compensation pour parking fermé', en: 'Credit for closed parking days', de: 'Gutschrift für geschlossene Parktage', it: 'Credito per giorni di parcheggio chiuso' },
  ptSubsidy: { fr: 'Subvention transports publics', en: 'PT subsidy', de: 'ÖV-Beitrag', it: 'Sussidio trasporti pubblici' },
  bikeSubsidy: { fr: 'Subvention vélo', en: 'Bike subsidy', de: 'Velobeitrag', it: 'Sussidio bici' },
  mobilityBudget: { fr: 'Budget mobilité', en: 'Mobility budget', de: 'Mobilitätsbudget', it: 'Budget mobilità' },
  visitorCharge: { fr: 'Visiteurs', en: 'Visitors', de: 'Besuchende', it: 'Visitatori' },
  rentedSpaces: { fr: 'Places louées', en: 'Rented spaces', de: 'Gemietete Plätze', it: 'Posti affittati' },
  travelRefund: { fr: 'Remboursement de déplacements professionnels', en: 'Business travel refund', de: 'Rückerstattung Geschäftsreisen', it: 'Rimborso trasferte di lavoro' },
  fleetUsage: { fr: 'Véhicules de la flotte', en: 'Fleet vehicles', de: 'Flottenfahrzeuge', it: 'Veicoli della flotta' },
  requestCost: { fr: 'Demandes professionnelles et services', en: 'Business and operations requests', de: 'Geschäfts- und Dienstanträge', it: 'Richieste di lavoro e servizi' },
};
const LANGS = ['fr', 'en', 'de', 'it'] as const;
const MONTH_NAMES: Record<(typeof LANGS)[number], string[]> = {
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  it: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
};

/** U7: ", 2 days at CHF 4 and 1 part day" in each language (part = a half day or a cheaper slot). */
function dayDetail(p: { full: number; part: number; rateChf: number; half?: number }): Record<'fr' | 'en' | 'de' | 'it', string> {
  const r = Number.isInteger(p.rateChf) ? String(p.rateChf) : p.rateChf.toFixed(2);
  const f = p.full;
  const hd = p.half ?? 0;
  const h = p.part - hd;
  const fr = [f ? `${f} jour${f > 1 ? 's' : ''} à CHF ${r}` : '', hd ? `${hd} demi-journée${hd > 1 ? 's' : ''}` : '', h ? `${h} partie${h > 1 ? 's' : ''} de jour` : ''].filter(Boolean).join(' et ');
  const en = [f ? `${f} day${f > 1 ? 's' : ''} at CHF ${r}` : '', hd ? `${hd} half day${hd > 1 ? 's' : ''}` : '', h ? `${h} part day${h > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ');
  const de = [f ? `${f} Tag${f > 1 ? 'e' : ''} zu CHF ${r}` : '', hd ? `${hd} halbe${hd > 1 ? '' : 'r'} Tag${hd > 1 ? 'e' : ''}` : '', h ? `${h} Teiltag${h > 1 ? 'e' : ''}` : ''].filter(Boolean).join(' und ');
  const it = [f ? `${f} giorn${f > 1 ? 'i' : 'o'} a CHF ${r}` : '', hd ? `${hd} mezz${hd > 1 ? 'e' : 'a'} giornat${hd > 1 ? 'e' : 'a'}` : '', h ? `${h} part${h > 1 ? 'i' : 'e'} di giorno` : ''].filter(Boolean).join(' e ');
  return { fr: `, ${fr}`, en: `, ${en}`, de: `, ${de}`, it: `, ${it}` };
}

/** One statement line in the person's words: "Parking permit, 15 of 31 days", "Correction for November: PT subsidy". */
export function statementText(l: LedgerLine, offerName?: Localized): Localized {
  // R1 (E-17): days of another offer than occasional parking (motorbike days) carry the offer's name.
  const name = offerName ?? KIND_TEXT[l.kind];
  const d = daysOf(l.basis);
  const pr = prorated(l.basis);
  const detail: Record<(typeof LANGS)[number], string> = { fr: '', en: '', de: '', it: '' };
  if (DAY_KINDS.includes(l.kind) && l.dayParts && (l.dayParts.full || l.dayParts.part)) Object.assign(detail, dayDetail(l.dayParts));
  else if (DAY_KINDS.includes(l.kind) && d) Object.assign(detail, { fr: `, ${d} jour${d > 1 ? 's' : ''}`, en: `, ${d} day${d > 1 ? 's' : ''}`, de: `, ${d} Tag${d > 1 ? 'e' : ''}`, it: `, ${d} giorn${d > 1 ? 'i' : 'o'}` });
  else if (l.kind === 'travelRefund' && /^(\d+) claims?$/.test(l.basis ?? '')) {
    const n = Number(/^(\d+)/.exec(l.basis!)![1]);
    Object.assign(detail, { fr: `, ${n} demande${n > 1 ? 's' : ''}`, en: `, ${n} claim${n > 1 ? 's' : ''}`, de: `, ${n} Antr${n > 1 ? 'äge' : 'ag'}`, it: `, ${n} richiest${n > 1 ? 'e' : 'a'}` });
  } else if (pr) Object.assign(detail, { fr: `, ${pr.n} jours sur ${pr.of}`, en: `, ${pr.n} of ${pr.of} days`, de: `, ${pr.n} von ${pr.of} Tagen`, it: `, ${pr.n} giorni su ${pr.of}` });
  else if (l.basis === 'purchase') Object.assign(detail, { fr: ', achat', en: ', purchase', de: ', Kauf', it: ', acquisto' });
  const out = {} as Localized;
  for (const lang of LANGS) {
    const base = `${name[lang] ?? name.fr}${detail[lang]}`;
    if (!l.correctionOf) {
      out[lang] = base;
      continue;
    }
    const mo = MONTH_NAMES[lang][Number(l.correctionOf.slice(5, 7)) - 1];
    out[lang] = { fr: `Correction pour ${mo} : ${base}`, en: `Correction for ${mo}: ${base}`, de: `Korrektur für ${mo}: ${base}`, it: `Correzione per ${mo}: ${base}` }[lang];
  }
  return out;
}

/** R1 (E-17): the name a day line takes from its offer when it is not occasional parking ("Motorbike days"). */
function dayOfferName(l: LedgerLine, offers: Offer[]): Localized | undefined {
  if (l.kind !== 'occasionalFee' || !l.offerId) return undefined;
  const o = offers.find((x) => x.id === l.offerId);
  return o && o.type === 'motorbike' ? { fr: 'Jours moto', en: 'Motorbike days', de: 'Motorradtage', it: 'Giorni moto' } : undefined;
}

/** GET /api/me/statement, GET /api/desk/people/:id/statement (M10): what the person pays and receives, newest month first. */
export function statementOf(employeeId: EmployeeId, year: number, inp: PayrollInputs): Statement {
  const months: StatementMonth[] = [];
  for (const m of monthsSoFar(year, inp.today)) {
    const lines: StatementLine[] = paidLines(m, inp)
      .filter((l) => l.employeeId === employeeId)
      .map((l) => ({ kind: l.kind, text: statementText(l, dayOfferName(l, inp.offers)), chf: -l.chf || 0, ...(l.correctionOf ? { correctionOf: l.correctionOf } : {}) }));
    if (!lines.length) continue;
    const pm = payrollMonthOf(m, inp);
    months.push({ month: m, status: pm.status, payOn: pm.payOn, lines, netChf: chf(lines.reduce((a, l) => a + l.chf, 0)) });
  }
  const all = months.flatMap((m) => m.lines);
  const receivedChf = chf(all.filter((l) => l.chf > 0).reduce((a, l) => a + l.chf, 0));
  const paidChf = chf(-all.filter((l) => l.chf < 0).reduce((a, l) => a + l.chf, 0));
  return { employeeId, year, months: months.reverse(), totals: { receivedChf, paidChf, netChf: chf(receivedChf - paidChf) } };
}

/** Lines of a month for the payroll export: every line, or only people with a change or a correction. */
export function exportLines(month: IsoMonth, inp: PayrollInputs, changesOnly: boolean): { lines: LedgerLine[]; changed: Set<EmployeeId> } {
  const view = payrollMonthView(month, inp);
  const changed = new Set([...view.changes, ...view.corrections].map((c) => c.employeeId));
  // U7: the changes file holds the changed lines only (what the screen lists), not every line of a person with a change.
  const keys = new Set(view.changes.map((c) => `${c.employeeId}|${c.kind}`));
  const lines = paidLines(month, inp);
  if (!changesOnly) return { lines, changed };
  const kept = lines.filter((l) => (l.correctionOf ? changed.has(l.employeeId!) : keys.has(`${l.employeeId}|${l.kind}`)));
  // A line that stopped (a subsidy ended) is a change to 0: the file says so with a 0 line.
  const has = new Set(kept.filter((l) => !l.correctionOf).map((l) => `${l.employeeId}|${l.kind}`));
  const stopped: LedgerLine[] = view.changes
    .filter((c) => !has.has(`${c.employeeId}|${c.kind}`))
    .map((c) => ({ month, kind: c.kind, chf: 0, employeeId: c.employeeId, costCentre: c.costCentre, basis: 'stopped', ...(c.wageCode ? { wageCode: c.wageCode } : {}) }));
  return { lines: sortLines([...kept, ...stopped]), changed };
}

/** The export's wage lines (employee side), with names and wage type labels; the people with a change. */
export function wageLinesOf(month: IsoMonth, inp: PayrollInputs, changesOnly: boolean): { lines: WageLine[]; changed: Set<EmployeeId> } {
  const { lines, changed } = exportLines(month, inp, changesOnly);
  const emp = new Map(inp.employees.map((e) => [e.id, e]));
  const p = inp.config.payroll;
  const labels = new Map<string, string>([...Object.values(p?.wageCodes ?? {}), ...Object.values(p?.byOffer ?? {})].map((w) => [w!.code, w!.label]));
  const out = lines.map((l) => ({
    employeeId: l.employeeId!,
    name: nameOf(emp.get(l.employeeId!), l.employeeId!),
    costCentre: l.costCentre,
    wageCode: l.wageCode ?? null,
    wageLabel: (l.wageCode ? labels.get(l.wageCode) : undefined) ?? KIND_TEXT[l.kind].en ?? l.kind,
    chf: -l.chf || 0,
    basis: l.basis ?? null,
    correctionOf: l.correctionOf ?? null,
  }));
  return { lines: out, changed };
}
