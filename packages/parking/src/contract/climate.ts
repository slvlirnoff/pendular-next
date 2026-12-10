/**
 * G1 to G3: the climate report view (`GET /api/reports/climate`) over the insights input (commuting)
 * and the fleet report store (business travel), the same for the API and the fixture API.
 *
 * - Commuting (cat. 7): the Scope 3 rows of the insights (`scope3`), life cycle and direct.
 * - Business travel (cat. 6): trips through Pendular except pool vehicles, km x mobitool v3.1.
 * - Pool vehicles: Scope 1 (fuel car, van) or 2 (electric car, e-bike), beside cat. 6.
 * - Travel splits: observed per pool (bookings), expensed (claims), searched (trip search).
 * - Policy: trips inside and outside the travel policy, claims auto-approved or checked.
 */
import type { BusinessTrip, EmployeeId, FleetVehicleKind, IsoDate, TripMode } from '../types.js';
import type { Scope3Row } from './dto.js';
import type { ClimateView, Emissions, ExpensedLine, FleetScopeLine, PolicyCounts, PoolUseLine, SearchedLine, TravelLine } from './climateTypes.js';
import { CAT6_MODES } from './climateTypes.js';
import { fleetReportInputOf, REPORT_MODES, tripCounts, tripFootprints, type FleetReportStore, type TripFootprint } from './fleetReport.js';
import { FleetDeskError } from './fleetDesk.js';
import { kmDriven } from '../fleet/usage.js';
import { DIRECT_FACTORS_VERSION, FACTORS_VERSION } from '../climate/factors.js';
import { scope3, type InsightsInput } from '../insights/index.js';

export interface ClimateQuery {
  year?: string | number | null;
  siteId?: string | null;
  department?: string | null;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const t3 = (kg: number) => Math.round(kg) / 1000;
const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
const pctChange = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

/** The year asked for, else the store's current year. */
export function climateYear(q: ClimateQuery, today: IsoDate): number {
  const year = q.year === undefined || q.year === null || q.year === '' ? Number(today.slice(0, 4)) : Number(q.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new FleetDeskError(400, 'badYear', 'year is a calendar year (YYYY)');
  return year;
}

/** Commuting rows (cat. 7) for the staff in the filter. */
export function commutingRows(insights: InsightsInput, year: number, filter: { siteId?: string; department?: string }): { lifecycle: Scope3Row[]; direct: Scope3Row[] } {
  const employees = insights.employees.filter((e) => (!filter.siteId || e.siteId === filter.siteId) && (!filter.department || e.department === filter.department));
  const input = { ...insights, employees };
  return { lifecycle: scope3(input, year), direct: scope3(input, year, 'direct') };
}

const emissionsOfRows = (lc: Scope3Row[], d: Scope3Row[]): Emissions => ({ tCo2e: r2(sum(lc.map((r) => r.tCo2e))), tCo2eDirect: r2(sum(d.map((r) => r.tCo2e))), pkm: Math.round(sum(lc.map((r) => r.personKm))) });
const emissionsOfFoot = (xs: TripFootprint[]): Emissions => ({ tCo2e: t3(sum(xs.map((f) => f.co2Kg))), tCo2eDirect: t3(sum(xs.map((f) => f.co2KgDirect))), pkm: Math.round(sum(xs.map((f) => f.km))) });

const KIND_OF: Record<TripFootprint['factor'], FleetVehicleKind> = { ev: 'ev', car: 'car', van: 'van', ebike: 'ebike', pt: 'car', none: 'car' };
const KIND_ORDER: FleetVehicleKind[] = ['car', 'van', 'ev', 'ebike', 'cargoBike'];

/** Business travel of a year, split into cat. 6 and pool vehicles (Scope 1/2), for the people in the filter. */
export function travelFootprints(s: FleetReportStore, year: number, filter: { siteId?: string; inFilter?: (id: EmployeeId) => boolean }): TripFootprint[] {
  // Up to today: planned trips of the coming days are not emissions yet.
  const end = `${year}-12-31` < s.today() ? `${year}-12-31` : s.today();
  if (end < `${year}-01-01`) return [];
  const input = fleetReportInputOf(s, `${year}-01-01`, end, filter.siteId);
  return tripFootprints(input).filter((f) => !filter.inFilter || filter.inFilter(f.employeeId));
}

/** The policy's pick of a trip: the option marked so, else (older trips) the first allowed one in the policy's order, never video. */
function pickOf(t: BusinessTrip) {
  return t.options.find((o) => o.verdict.level === 'pick') ?? t.options.find((o) => o.mode !== 'video' && o.verdict.level === 'allowed');
}

/** G3: the policy counts of the trips and claims of a year. */
export function policyCounts(trips: readonly BusinessTrip[], claims: ReturnType<FleetReportStore['claims']>): PolicyCounts & { carOverPtIds: EmployeeId[] } {
  const made = trips.filter((t) => t.chosen && t.status !== 'draft' && t.status !== 'cancelled');
  const car: TripMode[] = ['fleetCar', 'ownCar', 'partner'];
  // A car where the policy wanted PT: the person gave a reason, or the desk approved it.
  const overPt = made.filter((t) => car.includes(t.chosen!.mode) && pickOf(t)?.mode === 'pt' && (!!t.chosen!.reason || t.approval === 'approved' || t.approval === 'pending'));
  const sent = claims.filter((c) => c.status !== 'draft');
  return {
    trips: made.length,
    within: made.filter((t) => t.approval === 'none').length,
    approvedOutside: made.filter((t) => t.approval === 'approved').length,
    refusedOutside: made.filter((t) => t.approval === 'refused').length,
    pendingOutside: made.filter((t) => t.approval === 'pending').length,
    carOverPt: overPt.length,
    video: made.filter((t) => t.chosen!.mode === 'video' && t.approval !== 'refused').length,
    claims: {
      sent: sent.length,
      auto: sent.filter((c) => c.autoApproved).length,
      checked: sent.filter((c) => !c.autoApproved && (c.stops?.length ?? 0) > 0).length,
      refused: sent.filter((c) => c.status === 'refused').length,
      waiting: sent.filter((c) => c.status !== 'approved' && c.status !== 'paid' && c.status !== 'refused').length,
    },
    carOverPtIds: [...new Set(overPt.map((t) => t.employeeId))].sort(),
  };
}

/** GET /api/reports/climate */
export function climateOf(insights: InsightsInput, s: FleetReportStore, q: ClimateQuery): ClimateView {
  const year = climateYear(q, s.today());
  const siteId = q.siteId && q.siteId !== 'all' ? q.siteId : undefined;
  const department = q.department && q.department !== 'all' ? q.department : undefined;
  if (siteId && !s.sites().some((x) => x.id === siteId)) throw new FleetDeskError(404, 'notFound', `site ${siteId}`);
  const staff = insights.employees.filter((e) => (!siteId || e.siteId === siteId) && (!department || e.department === department));
  const deptOf = new Map(insights.employees.map((e) => [e.id, e.department]));
  const inDept = (id: EmployeeId) => !department || deptOf.get(id) === department;
  const siteOf = (id: EmployeeId) => s.employeeSite(id);
  const inFilter = (id: EmployeeId) => inDept(id) && (!siteId || siteOf(id) === siteId);

  // Commuting (cat. 7).
  const rows = commutingRows(insights, year, { ...(siteId ? { siteId } : {}), ...(department ? { department } : {}) });
  const commuting = emissionsOfRows(rows.lifecycle, rows.direct);
  const hadSurveyBefore = insights.survey.some((a) => a.year === year - 1);
  const before = hadSurveyBefore ? commutingRows(insights, year - 1, { ...(siteId ? { siteId } : {}), ...(department ? { department } : {}) }) : null;

  // Business travel (cat. 6) and pool vehicles (Scope 1/2).
  const foot = travelFootprints(s, year, { ...(siteId ? { siteId } : {}), inFilter: inDept });
  const cat6 = foot.filter((f) => f.scope === 'cat6');
  const fleetFoot = foot.filter((f) => f.scope !== 'cat6');
  const byMode: TravelLine[] = CAT6_MODES.map((mode) => {
    const xs = cat6.filter((f) => f.mode === mode);
    return { mode, trips: xs.length, ...emissionsOfFoot(xs) };
  }).filter((l) => l.trips > 0);
  const kinds = [...new Set(fleetFoot.map((f) => KIND_OF[f.factor]))].sort((a, b) => KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b));
  const byKind: FleetScopeLine[] = kinds.map((kind) => {
    const xs = fleetFoot.filter((f) => KIND_OF[f.factor] === kind);
    return { kind, scope: kind === 'car' || kind === 'van' ? 1 : 2, trips: xs.length, km: Math.round(sum(xs.map((f) => f.km))), tScope: t3(sum(xs.map((f) => f.scopeKg))), ...emissionsOfFoot(xs) };
  });
  const prevFoot = travelFootprints(s, year - 1, { ...(siteId ? { siteId } : {}), inFilter: inDept });

  // Travel splits, up to today.
  const upTo = s.today();
  const inYear = (d: string) => d.slice(0, 4) === String(year) && d.slice(0, 10) <= upTo;
  const vehicles = s.vehicles();
  const vehicleOf = new Map(vehicles.map((v) => [v.id, v]));
  const siteName = (id: string) => s.sites().find((x) => x.id === id)?.name ?? id;
  const pools = new Map<string, PoolUseLine>();
  for (const b of s.bookings()) {
    if (b.status !== 'returned' || !inYear(b.from) || !inFilter(b.employeeId)) continue;
    const v = b.vehicleId ? vehicleOf.get(b.vehicleId) : undefined;
    if (!v || (siteId && v.siteId !== siteId)) continue;
    const key = v.poolId ?? `site:${v.siteId}`;
    const line = pools.get(key) ?? { ...(v.poolId ? { poolId: v.poolId } : {}), siteId: v.siteId, label: siteName(v.siteId), kinds: [], bookings: 0, km: 0 };
    if (!line.kinds.includes(v.kind)) line.kinds.push(v.kind);
    line.bookings++;
    line.km += kmDriven(b) ?? 0;
    pools.set(key, line);
  }
  const observedPerPool = [...pools.values()].map((l) => ({ ...l, kinds: l.kinds.sort((a, b) => KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b)) })).sort((a, b) => b.bookings - a.bookings || a.label.localeCompare(b.label));

  const yearClaims = s.claims().filter((c) => inYear(c.date) && inFilter(c.employeeId));
  const refunded = yearClaims.filter((c) => c.status === 'approved' || c.status === 'paid');
  const expensed: ExpensedLine[] = (['ptTicket', 'kmAllowance', 'parking', 'other'] as const)
    .map((kind) => {
      const xs = refunded.filter((c) => c.kind === kind);
      return { kind, claims: xs.length, chf: r2(sum(xs.map((c) => c.approvedChf ?? 0))), km: Math.round(sum(xs.map((c) => c.km ?? 0))) };
    })
    .filter((l) => l.claims > 0);

  const yearTrips = s.trips().filter((t) => inYear(t.date) && inFilter(t.employeeId));
  const counted = yearTrips.filter(tripCounts);
  const searched: SearchedLine[] = REPORT_MODES.map((mode) => {
    const xs = counted.filter((t) => t.chosen!.mode === mode);
    return { mode, trips: xs.length, policyPick: xs.filter((t) => pickOf(t)?.id === t.chosen!.optionId).length };
  }).filter((l) => l.trips > 0);

  const { carOverPtIds, ...policy } = policyCounts(yearTrips, yearClaims);
  const dates = counted.map((t) => t.date).sort();
  const travel = { ...emissionsOfFoot(cat6), trips: cat6.length, byMode };
  const fleet = {
    ...emissionsOfFoot(fleetFoot),
    trips: fleetFoot.length,
    byKind,
    scope1T: t3(sum(fleetFoot.filter((f) => f.scope === 'scope1').map((f) => f.scopeKg))),
    scope2T: t3(sum(fleetFoot.filter((f) => f.scope === 'scope2').map((f) => f.scopeKg))),
  };
  const prevTravelT = t3(sum(prevFoot.map((f) => f.co2Kg)));
  return {
    year,
    siteId: siteId ?? 'all',
    department: department ?? 'all',
    staff: staff.length,
    factors: { lifecycle: FACTORS_VERSION, direct: DIRECT_FACTORS_VERSION },
    commuting,
    travel,
    fleet,
    perPersonKg: staff.length ? r1(((commuting.tCo2e + travel.tCo2e + fleet.scope1T + fleet.scope2T) * 1000) / staff.length) : 0,
    change: {
      commutingPct: before ? pctChange(commuting.tCo2e, sum(before.lifecycle.map((r) => r.tCo2e))) : null,
      travelPct: prevFoot.length ? pctChange(travel.tCo2e + fleet.tCo2e, prevTravelT) : null,
    },
    travelSplits: { observedPerPool, expensed, searched, imported: [] },
    policy,
    boundary: { out: ['flights', 'hotels', 'bookedElsewhere'] },
    carOverPtPeople: { employeeIds: carOverPtIds },
    travelFrom: dates[0] ?? null,
    travelTo: dates[dates.length - 1] ?? null,
  };
}
