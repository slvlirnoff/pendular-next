/** A7 occupancy and gate list, A8 finance and exports, A9 insights, A10 modal split and Scope 3. */
import { plateOn, suspendedOn } from '@pareto/parking';
import { financeBasisText, bookingPlateOn, replacedPlatesOf, dayAccessRows, dayAsksOf, temporaryCarOn, financeByCostCentre, nudgeCorridor } from '@pareto/parking/contract';
import { parkingUse, usePart, revenueByCarPark, type UsePart, type CarParkRevenueRow, type FinanceLine, type FinanceView, type GateRow, type InsightsView, type ParkingUseView, type WhatIfResult } from '@pareto/parking/contract';
import { accessWorkbook, buildReportData, parkingUseWorkbook, payrollWorkbook, scope3Workbook, type AccessRow, type ParkingStats, type PayrollLayout, type ReportData, type ReportInput } from '@pareto/parking/report';
import type { InsightsInput } from '@pareto/parking/insights';
import type { Booking, DayPart, ParkingRequest, Employee, FinderId, Grant, LedgerKind, PoolCategory, Segment, Weekday } from '@pareto/parking/types';
import { activeOn, engine } from '../domain/engine.js';
import { permitFixesOn } from '@pareto/parking';
import { DEFAULT_INSIGHTS_OPTIONS, optionsForConfig, FINDER_IDS, FINDER_NAMES, finderCondition, insightsView, modalSplit, runFinder, scope3, scope3Csv, startOf } from '@pareto/parking/insights';
import { type Service, type Who, HttpError, badRequest, isPermitGrant, notFound, dateParam, yearParam } from '../service.js';
import { addDays, addMonths, lastOfMonth, monthOf, pct, round2, toCsv } from '../util.js';
import type { ProcessContext } from '@pareto/parking';
import type { Handlers } from './router.js';
import { notifyEmployee } from '../notify.js';
import { fmtChf, fullSlot, payrollMonthOf, slotFor, slotWithin, wageLinesOf } from '@pareto/parking';
import { isPeriodGrant, modulesOf } from '@pareto/parking';
import { reportStore } from './fleet.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const LAYOUTS: PayrollLayout[] = ['generic', 'abacus', 'sap', 'swissSalary'];

/** A gate row with the expected times, for the access list workbook. */
type GateRowTimed = GateRow & { arrival: string | null; leaves: string | null };

/**
 * Who may park on a day (A7 gate list). One row per person, plate and slot: a second booking of
 * the same person for the same slot (B11-01, duplicate rows) is not listed twice.
 */
export function gate(svc: Service, carParkId: string, date: string): GateRowTimed[] {
  // A permit released for its whole day is off the list (a partial release keeps the holder for the rest, T6).
  const full = fullSlot(svc.config);
  const releasedGrants = new Set(svc.db.all('releases').filter((r) => r.date === date && r.carParkId === carParkId && !r.undoneAt && slotWithin(svc.config, { slotId: full.id }, r)).map((r) => r.grantId));
  const pools = new Map(svc.db.all('pools').map((p) => [p.id, p]));
  // ST10b: the grants running that day and the day's bookings, read for the day only (a plate
  // replaced on a grant counts when that grant ran in the last year).
  const dayGrants = svc.db.range('grants', date, date);
  const dayBookings = svc.db.range('bookings', date, date);
  svc.db.getMany('requests', [...dayGrants, ...dayBookings].map((x) => x.requestId).filter((x): x is string => !!x));
  svc.db.getMany('employees', [...dayGrants, ...dayBookings].map((x) => x.employeeId));
  // ST10c: vehicle changes live on period attributions (spaces): those of the last year, not a year of day attributions.
  const yearAgo = addDays(date, -366);
  const replaced = replacedPlatesOf([...(svc.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? []).filter((g) => g.from <= date && (g.endedOn ?? g.to) >= yearAgo), ...dayGrants.filter((g) => !isPeriodGrant(g))], date);
  const plateOf = (emp: string, requestId?: string) => (requestId ? svc.db.get('requests', requestId)?.plate : undefined) ?? svc.employee(emp).declared.plates?.[0] ?? null;
  const cp = svc.db.get('carParks', carParkId);
  const site = cp ? svc.db.meta.sites.find((s) => s.id === cp.siteId) : undefined;
  const times = (e: Employee, part: DayPart, slotId?: string): { arrival: string | null; leaves: string | null } => {
    // T6: a booked slot other than the full day gives its own times.
    const slot = slotId ? slotFor(svc.config, { slotId }) : undefined;
    if (slot && slot.id !== full.id) return { arrival: slot.from, leaves: slot.to };
    const start = startOf(e, svc.db.meta.sites);
    const shift = e.workPattern.shiftId ? site?.shifts.find((x) => x.id === e.workPattern.shiftId) : undefined;
    const end = shift?.end ?? e.workPattern.end;
    if (part === 'am') return { arrival: start, leaves: '12:30' < end ? '12:30' : end };
    if (part === 'pm') return { arrival: '12:30' > start ? '12:30' : start, leaves: end };
    return { arrival: start, leaves: end };
  };
  const rows: GateRowTimed[] = [];
  const seen = new Set<string>();
  const push = (r: GateRowTimed) => {
    const key = `${r.employeeId}|${r.visitor ?? ''}|${r.part}`;
    // A full day covers both half days.
    if (seen.has(key) || (!r.visitor && seen.has(`${r.employeeId}||full`))) return;
    seen.add(key);
    rows.push(r);
  };
  // P6: permits sent elsewhere by a closure are off this list; those sent here are on it.
  const { away, movedTo } = permitFixesOn(svc.db.all('closures'), date);
  for (const g of dayGrants) {
    // P3: a suspended permit is off the list; a vehicle change shows from its date.
    if (g.carParkId !== carParkId || !isPermitGrant(g) || !activeOn(g, date) || releasedGrants.has(g.id) || away.has(g.id) || suspendedOn(g, date)) continue;
    const e = svc.employee(g.employeeId);
    const cat = g.poolId ? pools.get(g.poolId)?.category : undefined;
    const part = g.part ?? 'full';
    // B3 (QW3): a temporary car on its days, else the permit's car.
    push({ plate: temporaryCarOn(e.vehicles, date)?.plate ?? plateOn(g, date) ?? plateOf(e.id, g.requestId), employeeId: e.id, name: svc.nameOf(e), why: g.kind === 'carpoolPermit' ? 'carpool' : cat === 'reducedMobility' || (g.features ?? []).includes('accessible') ? 'reducedMobility' : 'permit', ...(g.space ? { space: g.space } : {}), part, ...times(e, part) });
  }
  for (const f of movedTo(carParkId)) {
    const g = f.grantId ? svc.db.get('grants', f.grantId) : undefined;
    const e = svc.employee(f.employeeId);
    push({ plate: temporaryCarOn(e.vehicles, date)?.plate ?? plateOf(e.id, g?.requestId), employeeId: e.id, name: svc.nameOf(e), why: 'permit', ...(f.to?.space ? { space: f.to.space } : {}), part: 'full', ...times(e, 'full') });
  }
  // Full-day bookings first, so a half day of the same person is not listed again.
  const bookings = dayBookings.filter((b) => b.carParkId === carParkId && b.date === date && b.status === 'granted').sort((a, b) => (a.part === 'full' ? 0 : 1) - (b.part === 'full' ? 0 : 1));
  for (const b of bookings) {
    const e = svc.employee(b.employeeId);
    push({ plate: b.visitor ? (b.plate ?? null) : bookingPlateOn(e, date, b.plate, replaced, plateOf(e.id, b.requestId)), employeeId: e.id, name: svc.nameOf(e), ...(b.visitor ? { visitor: b.visitor, bookingId: b.id, ...(b.arrivedAt ? { arrivedAt: b.arrivedAt } : {}) } : {}), why: b.visitor ? 'visitor' : 'booking', ...(b.space ? { space: b.space } : {}), part: b.part, ...(b.visitor ? { arrival: b.arrival ?? null, leaves: null } : times(e, b.part, b.slotId)) });
  }
  // Cyprien 10 Dec: plates reception added for the day.
  for (const r of dayAccessRows(svc.db.meta.dayAccess ?? [], carParkId, date, (id) => (svc.db.get('employees', id) ? svc.nameOf(svc.employee(id)) : undefined))) rows.push(r);
  return rows.sort((a, b) => a.why.localeCompare(b.why) || a.name.localeCompare(b.name));
}

/** B8 (Y9, F-02): permit holders a new price hits, per car park (a holder whose price stays the same is not hit). */
function priceHoldersOf(permits: Pick<Grant, 'carParkId' | 'priceChf'>[], price: number | ((was: number) => number)): NonNullable<WhatIfResult['priceHolders']> {
  const by = new Map<string, { holders: number; change: number }>();
  for (const g of permits) {
    const d = (typeof price === 'function' ? price(g.priceChf ?? 0) : price) - (g.priceChf ?? 0);
    if (!g.carParkId || Math.abs(d) < 0.005) continue;
    const x = by.get(g.carParkId) ?? { holders: 0, change: 0 };
    x.holders += 1;
    x.change += d;
    by.set(g.carParkId, x);
  }
  return [...by].map(([carParkId, x]) => ({ carParkId, holders: x.holders, monthlyChangeChf: round2(x.change / x.holders) }));
}

const KINDS: LedgerKind[] = ['permitFee', 'occasionalFee', 'visitorCharge', 'releaseCredit', 'closureCredit', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget', 'travelRefund'];

/**
 * What the insights compute reads. With a year (perf B, Cyprien 10 Dec: reports per year), only
 * that year's bookings and releases, and "today" no later than its last day, so a report reads
 * its own year and stays the same size however many years are kept.
 */
export function insightsInput(svc: Service, year?: number): InsightsInput {
  const all = insightsInputAll(svc, false);
  const today = svc.today();
  const y = String(year ?? Number(today.slice(0, 4)));
  const last = `${y}-12-31`;
  const on = today < last ? today : last;
  // ST10c: what the figures read, not every table: the period attributions and those of the day (held
  // today), and the year's bookings and requests in a light copy kept per month (yearParts). Without a
  // year the figures read the current year (findings: usage, idle spaces), as before.
  const periods = svc.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? [];
  const lean = yearParts(svc, y);
  return {
    ...all,
    grants: [...periods, ...svc.db.range('grants', on, on).filter((g) => !isPeriodGrant(g))],
    bookings: lean.bookings,
    requests: lean.requests,
    ...(year === undefined ? {} : { releases: all.releases!.filter((r) => r.date.startsWith(y)), today: on }),
  };
}

/** ST10c: the fields of a booking the figures read. */
const lightBooking = (b: Booking): Booking => ({ id: b.id, employeeId: b.employeeId, carParkId: b.carParkId, ...(b.poolId ? { poolId: b.poolId } : {}), date: b.date, part: b.part, ...(b.slotId ? { slotId: b.slotId } : {}), status: b.status, ...(b.visitor ? { visitor: b.visitor } : {}) }) as Booking;

/** ST10c: the year's bookings and requests (light copies), kept per month; each month read alone. */
export function yearParts(svc: Service, y: string): { bookings: Booking[]; requests: ParkingRequest[] } {
  const bookings: Booking[] = [];
  const requests = new Map<string, ParkingRequest>();
  for (let i = 1; i <= 12; i++) {
    const m = `${y}-${String(i).padStart(2, '0')}`;
    let computed = false;
    const part = svc.monthMemo('insights', m, ['bookings', 'requests'], [], '', () => {
      computed = true;
      return {
        bookings: svc.db.range('bookings', `${m}-01`, lastOfMonth(m)).filter((b) => b.date.startsWith(m)).map(lightBooking),
        requests: svc.db.lightRequests(`${m}-01`, lastOfMonth(m)) as unknown as ParkingRequest[],
      };
    });
    if (computed) svc.dropLoaded();
    bookings.push(...part.bookings);
    for (const r of part.requests) requests.set(r.id, r);
  }
  return { bookings, requests: [...requests.values()] };
}

/** Everything (ST10c: the tests compare insightsInput with it). */
export function insightsInputAll(svc: Service, big = true): InsightsInput {
  return {
    config: svc.config,
    employees: svc.db.all('employees'),
    commutes: svc.db.all('commutes'),
    grants: big ? svc.db.all('grants') : [],
    survey: svc.db.all('survey'),
    sites: svc.db.meta.sites,
    offers: svc.db.all('offers'),
    bookings: big ? svc.db.all('bookings') : [],
    releases: svc.db.all('releases'),
    requests: big ? svc.db.all('requests') : [],
    carParks: svc.db.all('carParks'),
    pools: svc.db.all('pools'),
    crews: svc.db.all('crews'),
    // R1 recorded figures; R7: PT at other starts a live API fetched for this company wins.
    routing: svc.db.meta.ptAt ? { ...(svc.fx.routing ?? { source: 'recorded', generatedAt: '', generator: 'trips job', referenceDate: svc.today(), car: [], stations: [] }), ptAt: { ...(svc.fx.routing?.ptAt ?? {}), ...svc.db.meta.ptAt } } : (svc.fx.routing ?? null),
    today: svc.today(),
  };
}

const withText = (t: ReturnType<typeof financeBasisText>) => (t ? { basisText: t } : {});

/** A8 finance for a month: lines, cost centres, months, holders (also the payroll workbook's summary). */
function financeView(svc: Service, month: string): FinanceView {
  const year = Number(month.slice(0, 4));
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const upTo = months.filter((m) => m <= month);
  const ledger = new Map(months.map((m) => [m, svc.ledger(m, true)]));
  // ST10b: fees, subsidies and holders come from the period attributions (one slice, not every day's).
  const periodGrants = svc.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? [];
  const grantById = new Map(periodGrants.map((g) => [g.id, g]));
  const grantOf = (id: string) => grantById.get(id) ?? svc.db.get('grants', id);
  const sum = (ms: string[], f: (l: { kind: LedgerKind; chf: number; costCentre: string }) => boolean) => round2(ms.flatMap((m) => ledger.get(m)!).filter(f).reduce((a, l) => a + l.chf, 0));
  const basis = (kind: LedgerKind) => {
    const ls = ledger.get(month)!.filter((l) => l.kind === kind);
    const people = new Set(ls.map((l) => l.employeeId)).size;
    switch (kind) {
      case 'permitFee': {
        // All car parks of the company: say where they are, so 301 is not read against one pool of 240.
        const perCarPark = new Map<string, Set<string>>();
        for (const l of ls) {
          const g = l.ref ? grantOf(l.ref) : undefined;
          const cp = g?.carParkId ? svc.db.get('carParks', g.carParkId)?.name ?? g.carParkId : '?';
          perCarPark.set(cp, (perCarPark.get(cp) ?? new Set()).add(l.employeeId ?? ''));
        }
        const parts = [...perCarPark].sort((a, b) => b[1].size - a[1].size).map(([cp, set]) => `${cp} ${set.size}`);
        return `${people} spaces${parts.length > 1 ? ` (${parts.join(', ')})` : ''}`;
      }
      case 'occasionalFee': return `${ls.length} days and half days`;
      case 'visitorCharge': return `${ls.length} visits`;
      case 'releaseCredit': return `${ls.length} released days${svc.config.releaseCredit.onlyWhenRebooked ? ', rebooked' : ''}, ${fmtChf(svc.config.releaseCredit.chf)}`;
      case 'ptSubsidy': {
        // The PT subsidy offer is the one source of its share and cap (C1).
        const sub = svc.db.all('offers').find((o) => o.type === 'ptSubsidy')?.subsidy;
        return `${people} people${sub?.pct !== undefined ? `, ${sub.pct}% of the pass` : ''}${sub?.capChf !== undefined ? `, cap ${fmtChf(sub.capChf)}` : ''}`;
      }
      case 'bikeSubsidy': return `${ls.length} purchases`;
      case 'mobilityBudget': return `${people} people`;
      case 'closureCredit': return `${people} people, ${ls.length} closures`;
      case 'travelRefund': return `${ls.length} claims, ${people} people`;
    }
  };
  // P6: closure credits show only in a year that has some.
  const basisText = (kind: LedgerKind) => {
    const ls = ledger.get(month)!.filter((l) => l.kind === kind);
    const perCarPark = new Map<string, Set<string>>();
    if (kind === 'permitFee') for (const l of ls) {
      const g = l.ref ? grantOf(l.ref) : undefined;
      const cp = g?.carParkId ? svc.db.get('carParks', g.carParkId)?.name ?? g.carParkId : '?';
      perCarPark.set(cp, (perCarPark.get(cp) ?? new Set()).add(l.employeeId ?? ''));
    }
    const sub = svc.db.all('offers').find((o) => o.type === 'ptSubsidy')?.subsidy;
    return financeBasisText(kind, {
      people: new Set(ls.map((l) => l.employeeId)).size,
      lines: ls.length,
      perCarPark: [...perCarPark].sort((a, b) => b[1].size - a[1].size).map(([cp, set]) => [cp, set.size] as [string, number]),
      releaseCreditChf: svc.config.releaseCredit.chf,
      rebooked: svc.config.releaseCredit.onlyWhenRebooked,
      ...(sub?.pct !== undefined ? { ptPct: sub.pct } : {}),
      ...(sub?.capChf !== undefined ? { ptCapChf: sub.capChf } : {}),
    });
  };
  const lines: FinanceLine[] = KINDS.map((kind) => ({ kind, basis: basis(kind) ?? '', ...withText(basisText(kind)), month: sum([month], (l) => l.kind === kind), yearToDate: sum(upTo, (l) => l.kind === kind) })).filter((l) => (l.kind !== 'closureCredit' && l.kind !== 'travelRefund') || l.yearToDate !== 0);
  const holdersAt = (d: string) => {
    const g = periodGrants.filter((x) => activeOn(x, d));
    const offerType = (id: string) => svc.db.get('offers', id)?.type;
    return {
      'Yearly space (car)': g.filter((x) => x.kind === 'permit' && offerType(x.offerId) === 'yearlyPermit').length,
      'Monthly space': g.filter((x) => x.kind === 'permit' && offerType(x.offerId) === 'monthlyPermit').length,
      'Carpool space': g.filter((x) => x.kind === 'carpoolPermit').length,
      'PT subsidy': g.filter((x) => offerType(x.offerId) === 'ptSubsidy').length,
      'Bike subsidy (3 years)': g.filter((x) => offerType(x.offerId) === 'bikeSubsidy').length,
      'Mobility budget': g.filter((x) => x.kind === 'budget').length,
    } as Record<string, number>;
  };
  const end = lastOfMonth(month) < svc.today() ? lastOfMonth(month) : svc.today();
  const now = holdersAt(end);
  const start = holdersAt(`${year}-01-01`);
  return {
    year,
    month,
    lines,
    net: { month: round2(lines.reduce((a, l) => a + l.month, 0)), yearToDate: round2(lines.reduce((a, l) => a + l.yearToDate, 0)) },
    // G7: parking net, pool vehicles and travel claims per cost centre.
    ...financeByCostCentre(ledger, month, modulesOf(svc.config).fleet ? reportStore(svc) : null),
    byMonth: months.map((m) => ({ month: m, revenue: sum([m], (l) => l.chf > 0), cost: sum([m], (l) => l.chf < 0) })),
    holders: Object.keys(now).map((kind) => ({ kind, count: now[kind]!, changeYear: now[kind]! - (start[kind] ?? 0) })),
    ...(modulesOf(svc.config).parking ? { byCarPark: carParkRevenue(svc, upTo.flatMap((m) => ledger.get(m)!), end) } : {}),
  };
}

/** Fees, charges and credits per car park, over the ledger lines given (Finance, Parking and costs PDF). */
function carParkRevenue(svc: Service, lines: import('@pareto/parking/types').LedgerLine[], on: string, siteId?: string): CarParkRevenueRow[] {
  // ST10b: day lines name their car park; spaces and fees come from the period attributions only.
  const ext = svc.db.isExternal('grants');
  const grants = ext ? (svc.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? []) : svc.db.all('grants');
  const bookings = ext ? [] : svc.db.all('bookings');
  const ctx = svc.ctx(); // grants and bookings are read only when asked
  return revenueByCarPark({ lines, carParks: ctx.carParks.filter((c) => !siteId || c.siteId === siteId), pools: ctx.pools, grants, bookings, releases: ctx.releases, closures: ctx.closures, on });
}

export const reportRoutes: Handlers = {
  'GET /api/occupancy': ({ svc, who, query }) => {
    svc.deskRead(who);
    const carParkId = query.get('carParkId') ?? svc.db.all('carParks')[0]?.id ?? notFound('car park (none yet: add one in onboarding)');
    svc.db.get('carParks', carParkId) ?? notFound(`car park ${carParkId}`);
    const from = dateParam(query, 'from', svc.today());
    const to = query.get('to') ?? addDays(from, 4);
    if (!DATE.test(from) || !DATE.test(to) || to < from) badRequest('from and to are dates, from before to');
    if (addDays(from, 400) < to) badRequest('At most 400 days at a time');
    return { carParkId, from, to, cells: engine.occupancy(carParkId, from, to, svc.ctxWindow(from, to)), asks: dayAsksOf(svc.db.sliceMany('requests', 'status', (r) => r.status, ['submitted', 'needsCheck']), carParkId, from, to) };
  },
  'GET /api/occupancy/gate': ({ svc, who, query }) => {
    svc.deskRead(who);
    const carParkId = query.get('carParkId') ?? svc.db.all('carParks')[0]?.id ?? notFound('car park (none yet: add one in onboarding)');
    const date = dateParam(query, 'date', svc.today());
    if (!DATE.test(date)) badRequest('date is YYYY-MM-DD');
    return { carParkId, date, rows: gate(svc, carParkId, date).map(({ arrival: _a, leaves: _l, ...r }) => r) };
  },
  'GET /api/exports/access.csv': ({ svc, who, query }) => {
    svc.deskRead(who);
    const carParkId = query.get('carParkId') ?? svc.db.all('carParks')[0]?.id ?? notFound('car park (none yet: add one in onboarding)');
    const date = dateParam(query, 'date', svc.today());
    if (!DATE.test(date)) badRequest('date is YYYY-MM-DD');
    return toCsv(['date', 'carParkId', 'arrival', 'departure', 'plate', 'employeeId', 'name', 'visitor', 'why', 'space', 'part'], gate(svc, carParkId, date).map((r) => [date, carParkId, r.arrival, r.leaves, r.plate, r.employeeId, r.name, r.visitor, r.why, r.space, r.part]));
  },
  'GET /api/exports/access.xlsx': ({ svc, who, query }) => {
    svc.deskRead(who);
    const which = query.get('carParkId') ?? 'all';
    const date = dateParam(query, 'date', svc.today());
    if (!DATE.test(date)) badRequest('date is YYYY-MM-DD');
    const parks = svc.db.all('carParks').filter((c) => which === 'all' || c.id === which);
    if (!parks.length) notFound(`car park ${which}`);
    const rows: AccessRow[] = parks.flatMap((cp) => gate(svc, cp.id, date).map((r) => ({ date, carParkId: cp.id, carParkName: cp.name, plate: r.plate, arrival: r.arrival, leaves: r.leaves, part: r.part, space: r.space ?? null, why: r.why, employeeId: r.employeeId, name: r.name, visitor: r.visitor ?? null })));
    return accessWorkbook(rows, { date, generatedAt: svc.now, company: svc.db.meta.company.name, carParks: parks.map((c) => ({ id: c.id, name: c.name })) });
  },

  'GET /api/finance': ({ svc, who, query }) => {
    svc.deskRead(who);
    const month = query.get('month') ?? (query.get('year') ? `${query.get('year')}-12` : svc.today().slice(0, 7));
    if (!MONTH.test(month)) badRequest('month is YYYY-MM');
    return financeView(svc, month);
  },
  'POST /api/finance/whatif': ({ svc, who, body }) => {
    svc.deskRead(who);
    const today = svc.today();
    const ptSub = svc.db.all('offers').find((o) => o.type === 'ptSubsidy')?.subsidy;
    const s = { ptSubsidyPct: ptSub?.pct ?? 0, ptSubsidyCapChf: ptSub?.capChf ?? Number.POSITIVE_INFINITY };
    const permits = svc.db.all('grants').filter((g) => g.kind === 'permit' && activeOn(g, today));
    const out: WhatIfResult = { permitsLost: 0, permitsGained: 0, revenueChangeChf: 0, costChangeChf: 0, co2ChangeT: 0, people: [] };
    const subsidyFor = (emp: string, pctShare: number, cap: number) => {
      const r = svc.commuteOf(svc.employee(emp));
      return Math.min(cap, round2(((r?.modes.pt?.yearlyChf ?? 0) * pctShare) / 100));
    };
    if (body?.spacesPct) {
      // Fewer spaces: the permits of those with the best PT go first, and they take the PT subsidy.
      const n = Math.round((permits.length * Math.abs(body.spacesPct)) / 100);
      if (body.spacesPct < 0) {
        // Reduced-mobility holders keep their space whatever the count (need tier, R4 B8-01).
        const needs = (g: (typeof permits)[number]) => engine.fieldValue('reducedMobility', svc.subject(g.employeeId)) === true || (g.features ?? []).includes('accessible') || svc.db.get('pools', g.poolId ?? '')?.category === 'reducedMobility';
        const ranked = permits.filter((g) => !needs(g)).map((g) => ({ g, ratio: svc.commuteOf(svc.employee(g.employeeId))?.ptCarRatio ?? 99 })).sort((a, b) => a.ratio - b.ratio).slice(0, n);
        out.permitsLost = ranked.length;
        for (const { g } of ranked) {
          const r = svc.commuteOf(svc.employee(g.employeeId));
          out.revenueChangeChf -= (g.priceChf ?? 0) * 12;
          out.costChangeChf -= subsidyFor(g.employeeId, s.ptSubsidyPct, s.ptSubsidyCapChf);
          out.co2ChangeT -= ((r?.modes.car?.co2KgPerYear ?? 0) - (r?.modes.pt?.co2KgPerYear ?? 0)) / 1000;
          out.people.push({ employeeId: g.employeeId, change: 'losesPermit' }, { employeeId: g.employeeId, change: 'takesSubsidy' });
        }
      } else {
        const waiting = svc.db.all('requests').filter((r) => r.status === 'waitlisted' && r.period && r.period.to >= today).sort((a, b) => (a.placement?.rank ?? 1e9) - (b.placement?.rank ?? 1e9)).slice(0, n);
        out.permitsGained = waiting.length;
        for (const r of waiting) {
          const c = svc.commuteOf(svc.employee(r.employeeId));
          out.revenueChangeChf += (svc.db.get('offers', r.offerId)?.price?.chf ?? 0) * 12;
          out.co2ChangeT += ((c?.modes.car?.co2KgPerYear ?? 0) - (c?.modes.pt?.co2KgPerYear ?? 0)) / 1000;
          out.people.push({ employeeId: r.employeeId, change: 'gainsPermit' });
        }
      }
    }
    if (body?.permitPriceChf !== undefined) {
      for (const g of permits) out.revenueChangeChf += (body.permitPriceChf - (g.priceChf ?? 0)) * 12;
      out.priceHolders = priceHoldersOf(permits, body.permitPriceChf);
    }
    // Run 5 F-02: "+10" on every car park's price, each holder from their own price.
    if (body?.permitPriceChangeChf !== undefined && body.permitPriceChf === undefined) {
      const d = body.permitPriceChangeChf;
      // A price cannot go below 0: a holder at CHF 5 with -10 loses 5, not 10.
      for (const g of permits) if (g.carParkId) out.revenueChangeChf += (Math.max(0, (g.priceChf ?? 0) + d) - (g.priceChf ?? 0)) * 12;
      out.priceHolders = priceHoldersOf(permits, (was) => Math.max(0, was + d));
    }
    if (body?.ptSubsidyPct !== undefined || body?.ptSubsidyCapChf !== undefined) {
      const holders = svc.db.all('grants').filter((g) => g.kind === 'subsidy' && svc.db.get('offers', g.offerId)?.type === 'ptSubsidy' && activeOn(g, today));
      for (const g of holders) out.costChangeChf -= subsidyFor(g.employeeId, body.ptSubsidyPct ?? s.ptSubsidyPct, body.ptSubsidyCapChf ?? s.ptSubsidyCapChf) - (g.subsidyChf ?? 0);
    }
    return { ...out, revenueChangeChf: round2(out.revenueChangeChf), costChangeChf: round2(out.costChangeChf), co2ChangeT: round2(out.co2ChangeT) };
  },
  'GET /api/exports/payroll.csv': ({ svc, who, query }) => {
    svc.deskRead(who);
    const month = query.get('month') ?? svc.today().slice(0, 7);
    if (!MONTH.test(month)) badRequest('month is YYYY-MM');
    const rows = engine.payrollRows(svc.ledger(month));
    return toCsv(['month', 'employeeId', 'costCentre', 'permitFee', 'occasionalFee', 'releaseCredit', 'subsidies', 'net'], rows.map((r) => [r.month, r.employeeId, r.costCentre, r.permitFee, r.occasionalFee, r.releaseCredit, r.subsidies, r.net]));
  },

  'GET /api/exports/payroll.xlsx': ({ svc, who, query }) => {
    svc.deskRead(who);
    const month = query.get('month') ?? svc.today().slice(0, 7);
    if (!MONTH.test(month)) badRequest('month is YYYY-MM');
    // P7: ?layout= adds the wage lines in the payroll system's layout first; ?changesOnly=true keeps people with a change or correction.
    const layoutQ = query.get('layout');
    const changesOnly = query.get('changesOnly') === 'true';
    if (layoutQ && !LAYOUTS.includes(layoutQ as PayrollLayout)) badRequest(`layout is one of ${LAYOUTS.join(', ')}`);
    const wage = layoutQ || changesOnly ? wageLinesOf(month, svc.payrollInputs(), changesOnly) : null;
    const layout = (layoutQ as PayrollLayout | null) ?? svc.config.payroll?.layout ?? 'generic';
    const rows = engine
      .payrollRows(svc.ledger(month))
      .filter((r) => !wage || !changesOnly || wage.changed.has(r.employeeId))
      .map((r) => ({ ...r, name: svc.nameOf(svc.employee(r.employeeId)) }));
    const ledger = svc.ledger(month);
    const parks = new Map(svc.db.all('carParks').map((c) => [c.id, c.name]));
    const visitors = ledger
      .filter((l) => l.kind === 'visitorCharge')
      .map((l) => {
        const b = l.ref ? svc.db.get('bookings', l.ref) : undefined;
        const host = b ? svc.employee(b.employeeId) : undefined;
        return { date: b?.date ?? (l.basis ?? '').slice(0, 10), part: b?.part ?? '', visitor: b?.visitor ?? '', hostId: host?.id ?? '', hostName: host ? svc.nameOf(host) : '', costCentre: l.costCentre, carPark: b ? (parks.get(b.carParkId) ?? b.carParkId) : '', chf: l.chf };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.costCentre.localeCompare(b.costCentre));
    const costCentreLines = ledger.map((l) => ({ costCentre: l.costCentre, kind: l.kind, chf: l.chf }));
    return payrollWorkbook(rows, {
      month,
      generatedAt: svc.now,
      company: svc.db.meta.company.name,
      finance: { ...financeView(svc, month), costCentreLines, visitors },
      ...(wage ? { wage: { lines: wage.lines, layout, changesOnly, status: payrollMonthOf(month, svc.payrollInputs()).status } } : {}),
    });
  },

  'GET /api/insights/:siteId': ({ svc, who, params }) => {
    svc.deskRead(who);
    const site = svc.site(params.siteId);
    return insightsView(site.id, insightsInput(svc), { withIds: true });
  },
  // K4: ask a carpool corridor's people who have not opted in yet to do so.
  'POST /api/desk/carpool/nudge': ({ svc, who, body }) => {
    const by = svc.deskWrite(who);
    return nudgeCorridor(
      {
        now: svc.now,
        corridors: (siteId) => insightsView(svc.site(siteId).id, insightsInput(svc), { withIds: true }).carpool,
        employee: (id) => svc.db.get('employees', id),
        putEmployee: (e) => void svc.db.put('employees', e),
        tell: (news) => void notifyEmployee(svc, news),
        fail: (status, code, message) => {
          throw new HttpError(status, code, message);
        },
      },
      body,
      by,
    );
  },
  'GET /api/insights/:siteId/hectares': async ({ svc, who, params }) => {
    svc.deskRead(who);
    return svc.fx.hectares(params.siteId);
  },
  'POST /api/insights/finders/:id/save': ({ svc, who, params, query, body }) => {
    svc.deskWrite(who);
    const id = FINDER_IDS.find((x) => x === params.id) ?? notFound(`finder ${params.id}`);
    if (!['tierRule', 'eligibilityRule', 'campaignList'].includes(body?.as)) badRequest('as is tierRule, eligibilityRule or campaignList');
    const name = body.name ?? FINDER_NAMES[id];
    if (body.as === 'campaignList') {
      const siteId = query.get('siteId') ?? undefined;
      const res = runFinder(id, insightsInput(svc), { ...(siteId ? { siteId } : {}), withIds: true });
      const campaign = { id: svc.db.nextId('campaign-'), name, employeeIds: res.employeeIds, createdAt: svc.now, finderId: id };
      svc.db.put('campaigns', campaign);
      return { campaign: { id: campaign.id, name, employeeIds: campaign.employeeIds } };
    }
    const rule = { id: svc.db.nextId('rule-'), name, condition: finderCondition(id, optionsForConfig(svc.config)), finderId: id };
    svc.db.put('savedRules', rule);
    return { rule };
  },

  'GET /api/modal-split': ({ svc, who, query }) => {
    svc.deskRead(who);
    const siteId = query.get('siteId') ?? undefined;
    const department = query.get('department') ?? undefined;
    return modalSplit(insightsInput(svc, yearParam(query, Number(svc.today().slice(0, 4)))), { ...(siteId ? { siteId } : {}), ...(department ? { department } : {}) });
  },
  'GET /api/exports/scope3': ({ svc, who, query }) => {
    svc.deskRead(who);
    const year = yearParam(query, Number(svc.today().slice(0, 4)));
    return scope3(insightsInput(svc, year), year);
  },
  'GET /api/exports/scope3.csv': ({ svc, who, query }) => {
    svc.deskRead(who);
    const year = yearParam(query, Number(svc.today().slice(0, 4)));
    return scope3Csv(insightsInput(svc, year), year);
  },
  'GET /api/reports/parking-use': ({ svc, who, query }) => {
    svc.deskRead(who);
    return parkingUseFor(svc, who, query);
  },
  'GET /api/exports/parking-use.xlsx': ({ svc, who, query }) => {
    svc.deskRead(who);
    const v = parkingUseFor(svc, who, query);
    const site = v.siteId ? svc.db.meta.sites.find((x) => x.id === v.siteId) : undefined;
    return parkingUseWorkbook(v, { company: svc.db.meta.company.name, generatedAt: svc.now, ...(site ? { siteName: site.name } : {}) });
  },
  'GET /api/exports/scope3.xlsx': ({ svc, who, query }) => {
    svc.deskRead(who);
    const year = yearParam(query, Number(svc.today().slice(0, 4)));
    return scope3Workbook(reportData(svc, year, query.get('siteId') ?? undefined, false), { generatedAt: svc.now });
  },
};

/** U0 (reports review, 14 Dec): parking use of a period; grade in the permit share for HR only (Q4). */
export function parkingUseFor(svc: Service, who: Who, query: URLSearchParams): ParkingUseView {
  const year = svc.today().slice(0, 4);
  const from = dateParam(query, 'from', `${year}-01-01`);
  const to = dateParam(query, 'to', `${year}-12-31`);
  if (to < from) badRequest('to is on or after from');
  const siteId = query.get('siteId') || undefined;
  if (siteId) svc.site(siteId);
  // ST10c: the day figures are kept per month (useParts).
  const base = svc.ctx();
  const ds = Object.getOwnPropertyDescriptors(base) as Record<string, PropertyDescriptor>;
  delete ds.grants;
  delete ds.bookings;
  // Attributions are read for the last day only (permits held then), after the day figures.
  const yesterday = addDays(svc.today(), -1);
  const last = to < yesterday ? to : yesterday;
  const ctx = Object.defineProperties({ bookings: [] }, { ...ds, grants: { get: () => svc.db.range('grants', last, last), enumerable: true } }) as unknown as ProcessContext;
  return parkingUse({
    ctx,
    part: (a, b) => useParts(svc, a, b),
    employees: svc.db.all('employees'),
    homeKm: new Map(svc.db.all('commutes').map((c) => [c.employeeId, c.homeKm])),
    from,
    to,
    today: svc.today(),
    siteId,
    // A call without a desk user (curl, no sign-in) gets no grade either.
    withGrade: who.kind === 'desk' && who.user.role === 'hr',
  });
}

/** ST10c: what one month of parking use reads, by month and whole. */
const USE_MONTHLY = ['grants', 'bookings', 'releases', 'requests'] as const;
const USE_WHOLE = ['carParks', 'pools', 'closures', 'offers', 'crews', 'exclusivityGroups'] as const;

/**
 * ST10c: the day figures of every car park from..last, kept per month: a write recomputes the months it
 * touched (and their neighbours: a window reads two days either side). Each month reads only its own
 * days (attributions, bookings, day requests); with the store, they are dropped once its figures are kept.
 */
export function useParts(svc: Service, from: string, last: string): UsePart {
  const out: UsePart = { days: {}, booked: {} };
  if (from > last) return out;
  for (let m = monthOf(from); m <= monthOf(last); m = addMonths(m, 1)) {
    const a = `${m}-01` < from ? from : `${m}-01`;
    const b = lastOfMonth(m) > last ? last : lastOfMonth(m);
    let computed = false;
    const part = svc.monthMemo('parkingUse', m, USE_MONTHLY, USE_WHOLE, `${a}..${b}`, () => {
      computed = true;
      // The requests in light copies (the fields the day figures read), one narrow load.
      return usePart(svc.ctxWindow(a, b), svc.db.lightRequests(a, b) as unknown as ParkingRequest[], a, b);
    }, [addMonths(m, -1), addMonths(m, 1)], true);
    if (computed) svc.dropLoaded();
    for (const [cp, days] of Object.entries(part.days)) (out.days[cp] ??= []).push(...days);
    Object.assign(out.booked, part.booked);
  }
  return out;
}

/** The report's figures: insights plus, for the PDF, the parking year from the engine. */
export function reportData(svc: Service, year: number, siteId: string | undefined, withParking: boolean, extra: Pick<ReportInput, 'climate' | 'costCentres' | 'prism'> = {}): ReportData {
  if (siteId) svc.site(siteId);
  return buildReportData({
    insights: insightsInput(svc, year),
    company: svc.db.meta.company,
    sites: svc.db.meta.sites,
    carParks: svc.db.all('carParks'),
    pools: svc.db.all('pools'),
    year,
    today: svc.today(),
    parking: withParking ? parkingStats(svc, year, siteId) : null,
    ...(siteId ? { siteId } : {}),
    ...extra,
  });
}

const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const PERMIT_OFFERS = new Set(['yearlyPermit', 'monthlyPermit', 'carpool']);


/** Occupancy, permits, releases, waitlist and money of the year, for the report's parking section. */
function parkingStats(svc: Service, year: number, siteId?: string): ParkingStats {
  const today = svc.today();
  const from = `${year}-01-01`;
  const to = `${year}-12-31` < today ? `${year}-12-31` : today;
  const parks = svc.db.all('carParks').filter((c) => !siteId || c.siteId === siteId);
  const pools = new Map(svc.db.all('pools').map((p) => [p.id, p]));
  const permitsNow = svc.db.all('grants').filter((g) => isPermitGrant(g) && activeOn(g, to));
  const weekday = new Map<Weekday, { used: number; cap: number }>();
  const byCarPark = parks.map((cp) => {
    // Per working day and time segment (T6): spaces held or booked over spaces; the day is its busiest segment.
    const perDay = new Map<string, Map<string, [number, number]>>();
    for (const c of from <= to ? engine.occupancy(cp.id, from, to, svc.ctx()) : []) {
      if (!svc.holidays.isWorkingDay(c.date) || c.part === 'full') continue;
      const d = perDay.get(c.date) ?? new Map<string, [number, number]>();
      const x = d.get(c.part) ?? [0, 0];
      x[0] += c.granted + c.booked;
      x[1] += c.capacity;
      d.set(c.part, x);
      perDay.set(c.date, d);
    }
    const shares: number[] = [];
    for (const [date, d] of perDay) {
      const segs = [...d.values()];
      const used = Math.max(0, ...segs.map((x) => x[0]));
      const cap = Math.max(0, ...segs.map((x) => x[1])) || cp.totalSpaces;
      shares.push(used / cap);
      const wd = WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]!;
      const w = weekday.get(wd) ?? { used: 0, cap: 0 };
      w.used += used;
      w.cap += cap;
      weekday.set(wd, w);
    }
    return {
      carParkId: cp.id,
      name: cp.name,
      siteId: cp.siteId,
      kind: cp.kind,
      spaces: cp.totalSpaces,
      permits: permitsNow.filter((g) => g.carParkId === cp.id).length,
      avgOccupancyPct: shares.length ? Math.round((shares.reduce((a, b) => a + b, 0) / shares.length) * 1000) / 10 : 0,
      peakOccupancyPct: shares.length ? Math.round(Math.max(...shares) * 1000) / 10 : 0,
    };
  });
  const parkIds = new Set(parks.map((c) => c.id));
  const cats = new Map<string, number>();
  for (const g of permitsNow) {
    if (!parkIds.has(g.carParkId ?? '')) continue;
    const cat = g.kind === 'carpoolPermit' ? 'carpool' : ((g.poolId ? pools.get(g.poolId)?.category : undefined) ?? 'other');
    cats.set(cat, (cats.get(cat) ?? 0) + 1);
  }
  const releases = svc.db.all('releases').filter((r) => !r.undoneAt && r.date >= from && r.date <= to && parkIds.has(r.carParkId));
  const fin = financeView(svc, to.slice(0, 7));
  const offerType = new Map(svc.db.all('offers').map((o) => [o.id, o.type as string]));
  // A request's site: its car park, else its round's site, else the person's site.
  const siteOfPark = new Map(svc.db.all('carParks').map((c) => [c.id, c.siteId]));
  const roundSite = new Map(svc.db.all('rounds').map((r) => [r.id, r.siteId]));
  const requestSite = (r: { carParkId?: string; roundId?: string; employeeId: string }) => (r.carParkId && siteOfPark.get(r.carParkId)) || (r.roundId && roundSite.get(r.roundId)) || svc.db.get('employees', r.employeeId)?.siteId;
  const months = Array.from({ length: Number(to.slice(5, 7)) }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const use = parkingUse({ ctx: svc.ctx(), requests: svc.db.all('requests'), employees: svc.db.all('employees'), from, to, today, siteId });
  return {
    byCarPark,
    occupancyByWeekday: (['mon', 'tue', 'wed', 'thu', 'fri'] as Weekday[]).map((wd) => {
      const w = weekday.get(wd);
      return { weekday: wd, pct: w && w.cap ? Math.round((w.used / w.cap) * 1000) / 10 : 0 };
    }),
    permitsByCategory: [...cats.entries()].map(([category, count]) => ({ category: category as PoolCategory | 'other', count })).sort((a, b) => b.count - a.count),
    releases: { released: releases.length, rebooked: releases.filter((r) => r.rebookedBy).length },
    // Reports review: permit requests only (a day request waits for its day, then is history).
    waitlist: svc.db.all('requests').filter((r) => r.status === 'waitlisted' && PERMIT_OFFERS.has(offerType.get(r.offerId) ?? '') && (!r.period || r.period.to >= today) && (!siteId || requestSite(r) === siteId)).length,
    use,
    money: carParkRevenue(svc, months.flatMap((m) => svc.ledger(m)), to, siteId),
    finance: {
      lines: fin.lines.map((l) => ({ kind: l.kind, chf: l.yearToDate })),
      revenueChf: round2(fin.lines.filter((l) => l.yearToDate > 0).reduce((a, l) => a + l.yearToDate, 0)),
      costChf: round2(fin.lines.filter((l) => l.yearToDate < 0).reduce((a, l) => a + l.yearToDate, 0)),
      netChf: fin.net.yearToDate,
    },
    from,
    to,
  };
}

