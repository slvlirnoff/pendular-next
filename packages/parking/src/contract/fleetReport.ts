/**
 * F8: the fleet and travel report (A18, `GET /api/reports/fleet`) and the rows of the Scope 3
 * category 6 workbook (business travel). Pure: the API and the fixture API pass their own data and
 * get the same answer.
 *
 * Every trip's km come from, in this order: the pool vehicle's odometer (returned bookings), the
 * option as it was shown (trips searched since F6/F9 keep their options), else the same distance
 * model as the demo history and the trip estimate (`distanceFacts`). G1: CO2 is km x mobitool v3.1
 * (climate/factors.ts), life cycle and direct, whatever the option showed at the time; pool
 * vehicles are Scope 1 (fuel) or 2 (charging), the rest Scope 3 category 6.
 */
import type { BusinessTrip, Chf, CompanyConfig, DamageReport, EmployeeId, Grant, ExpenseClaim, FleetBooking, FleetVehicle, FleetVehicleKind, FleetVehicleShape, IsoDate, LatLon, Place, TextRef, TravelPolicy, TripMode, VehicleBlock } from '../types.js';
import type { FleetCostCentreLine, FleetReport } from './fleet.js';
import { addDays, eachDate, isWeekend } from '../engine/dates.js';
import { bookedPct, internalCharge, isElectric, kmDriven, shapeOf, usageOf, workingDays, type VehicleUse } from '../fleet/usage.js';
import { co2PerKm } from '../fleet/policy.js';
import { scopeGPerKm, travelKgPerKm } from '../climate/factors.js';
import { distanceFacts, ptPriceEstimate } from './tripEstimate.js';
import { FleetDeskError } from './fleetDesk.js';
import { travelPolicyOf } from '../config.js';

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Booked share under which a vehicle counts as idle (the report suggests moving or dropping it). */
export const IDLE_BELOW_PCT = 30;
/** Own-car customer trips in the period that make a permit holder a pool car case. */
export const PERMIT_DRIVER_MIN_TRIPS = 4;
/** A site whose cars are booked at least this much on average (not idle) could take an idle car from another site. */
export const BUSY_FROM_PCT = IDLE_BELOW_PCT;
/** Order of the modes in the report and the workbook. */
export const REPORT_MODES: TripMode[] = ['pt', 'fleetCar', 'ownCar', 'fleetBike', 'partner', 'video'];
/** English names for the workbook (the screen translates `travel.mode.*`). */
export const REPORT_MODE_NAMES: Record<TripMode, string> = { pt: 'Train and bus', fleetCar: 'Fleet car', ownCar: 'Own car', fleetBike: 'Fleet e-bike', partner: 'Car sharing', video: 'Held by video' };

export interface FleetReportInput {
  from: IsoDate;
  to: IsoDate;
  siteId?: string;
  trips: readonly BusinessTrip[];
  bookings: readonly FleetBooking[];
  vehicles: readonly FleetVehicle[];
  claims: readonly ExpenseClaim[];
  places: readonly Place[];
  policy: TravelPolicy;
  /** The employee's site (trips from home have none of their own). */
  siteOf(employeeId: EmployeeId): string | undefined;
  /** Employees holding a parking permit some time between the two dates. */
  permitHolders(from: IsoDate, to: IsoDate): ReadonlySet<EmployeeId>;
  isWorkingDay?(d: IsoDate): boolean;
  /** Site names for the idle text ("could move to Lausanne HQ"). */
  siteName?(siteId: string): string;
  /** G6: off-service blocks (out of service in the period). */
  blocks?: readonly VehicleBlock[];
  /** Fleet screens: damage reports (count in the period). */
  damage?: readonly DamageReport[];
}

/** One trip as the report counts it (also a row of the category 6 workbook). */
/** Q4: footprints for the viewer role (reports without people): the employee id is left blank. */
export function withoutPeople(foot: TripFootprint[]): TripFootprint[] {
  return foot.map((f) => ({ ...f, employeeId: '' }));
}

export interface TripFootprint {
  tripId: string;
  employeeId: EmployeeId;
  date: IsoDate;
  siteId: string | undefined;
  mode: TripMode;
  /** Kind of the pool vehicle (fleet trips), else of the factor used. */
  factor: 'pt' | 'ev' | 'car' | 'van' | 'ebike' | 'none';
  /** Both ways. */
  km: number;
  /** Life cycle kg CO2e (mobitool v3.1). */
  co2Kg: number;
  /** G1: direct only (tank-to-wheel). */
  co2KgDirect: number;
  /** The figure of its scope: Scope 1 = direct (fuel), Scope 2 = energy chain (electricity); cat. 6 = life cycle. */
  scopeKg: number;
  /** G1: pool vehicles are the company's: Scope 1 (fuel car, van) or 2 (electric car, e-bike); the rest is cat. 6. */
  scope: 'cat6' | 'scope1' | 'scope2';
  /** Where km come from. */
  basis: 'odometer' | 'option' | 'estimate';
  costCentre: string;
  to: { label: string; town?: string; placeId?: string; kind?: Place['kind']; location: LatLon };
  /** Held by video: what it saved against the policy pick. */
  saves?: { minutes: number; chf: Chf; co2Kg: number };
}

/** Sep to Nov when today is in December: the last three full months. */
export function defaultReportPeriod(today: IsoDate): { from: IsoDate; to: IsoDate } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const first = (yy: number, mm: number) => `${yy + Math.floor((mm - 1) / 12)}-${String(((((mm - 1) % 12) + 12) % 12) + 1).padStart(2, '0')}-01`;
  const start = first(y, m - 3);
  const end = addDays(first(y, m), -1);
  return { from: start, to: end };
}

/** Trips that happened or are planned (chosen, not cancelled, not refused). */
export const tripCounts = (t: BusinessTrip) => !!t.chosen && (t.status === 'done' || t.status === 'planned') && t.approval !== 'refused';

const vehicleFactor = (k: FleetVehicleKind): TripFootprint['factor'] => (k === 'ebike' || k === 'cargoBike' ? 'ebike' : k);

/** Every counted trip between two dates (inclusive), with its km and CO2. */
export function tripFootprints(input: Pick<FleetReportInput, 'from' | 'to' | 'siteId' | 'trips' | 'bookings' | 'vehicles' | 'places' | 'policy' | 'siteOf'>): TripFootprint[] {
  const { policy } = input;
  const bookingOf = new Map(input.bookings.map((b) => [b.id, b]));
  const vehicleOf = new Map(input.vehicles.map((v) => [v.id, v]));
  const placeOf = new Map(input.places.map((p) => [p.id, p]));
  const out: TripFootprint[] = [];
  for (const t of input.trips) {
    if (t.date < input.from || t.date > input.to || !tripCounts(t)) continue;
    const siteId = t.from.siteId ?? input.siteOf(t.employeeId);
    if (input.siteId && siteId !== input.siteId) continue;
    const mode = t.chosen!.mode;
    const place = t.to.placeId ? placeOf.get(t.to.placeId) : undefined;
    const ways = t.returnAt === null ? 1 : 2;
    const booking = t.fleetBookingId ? bookingOf.get(t.fleetBookingId) : undefined;
    const vehicle = booking?.vehicleId ? vehicleOf.get(booking.vehicleId) : undefined;
    const factor: TripFootprint['factor'] =
      mode === 'video' ? 'none' : mode === 'pt' ? 'pt' : mode === 'fleetBike' ? 'ebike' : mode === 'fleetCar' ? (vehicle ? vehicleFactor(vehicle.kind) : t.chosen!.optionId.includes('van') ? 'van' : t.chosen!.optionId.includes('ev') ? 'ev' : 'car') : 'car';
    const option = t.options.find((o) => o.id === t.chosen!.optionId) ?? t.options.find((o) => o.mode === mode);
    const facts = distanceFacts(t.from.location, t.to.location, place?.town);
    let km: number;
    let basis: TripFootprint['basis'];
    const driven = booking ? kmDriven(booking) : null;
    if (mode === 'video') {
      km = 0;
      basis = option ? 'option' : 'estimate';
    } else if (driven !== null && driven > 0) {
      km = driven;
      basis = 'odometer';
    } else if (option?.km) {
      km = option.km * ways;
      basis = 'option';
    } else {
      km = facts.road * ways;
      basis = 'estimate';
    }
    const oneWay = km / ways;
    const co2Kg = factor === 'none' ? 0 : r1(km * travelKgPerKm(factor, 'lifecycle', oneWay));
    const co2KgDirect = factor === 'none' ? 0 : r1(km * travelKgPerKm(factor, 'direct', oneWay));
    const scope: TripFootprint['scope'] = mode === 'fleetCar' || mode === 'fleetBike' ? (factor === 'car' || factor === 'van' ? 'scope1' : 'scope2') : 'cat6';
    // Pool vehicles: Scope 1 (fuel, direct) or Scope 2 (electricity, energy chain); cat. 6: the life cycle.
    const scopeKg = scope === 'cat6' ? co2Kg : r1((km * scopeGPerKm(factor)) / 1000);
    let saves: TripFootprint['saves'];
    if (mode === 'video') {
      saves = option?.saves ?? { minutes: facts.ptMin * ways, chf: r2(ptPriceEstimate(facts.road) * ways), co2Kg: r1(facts.road * ways * co2PerKm('pt', policy)) };
    }
    out.push({
      tripId: t.id,
      employeeId: t.employeeId,
      date: t.date,
      siteId,
      mode,
      factor,
      km: Math.round(km),
      co2Kg,
      co2KgDirect,
      scopeKg,
      scope,
      basis,
      costCentre: t.costCentre,
      to: { label: t.to.label, ...(place ? { town: place.town, placeId: place.id, kind: place.kind } : {}), location: t.to.location },
      ...(saves ? { saves } : {}),
    });
  }
  return out;
}

/** Fleet bookings charged in the period (returned ones, by their start day). */
function chargedBookings(input: Pick<FleetReportInput, 'from' | 'to' | 'siteId' | 'bookings' | 'vehicles'>) {
  const vehicleOf = new Map(input.vehicles.map((v) => [v.id, v]));
  return input.bookings
    .filter((b) => b.status === 'returned' && b.from.slice(0, 10) >= input.from && b.from.slice(0, 10) <= input.to)
    .map((b) => ({ b, v: b.vehicleId ? vehicleOf.get(b.vehicleId) : undefined }))
    .filter((x) => !input.siteId || x.v?.siteId === input.siteId)
    .map(({ b, v }) => ({ booking: b, chf: b.chargeChf ?? (v ? internalCharge(b, v) : 0) }));
}

/** G7: pool vehicle charges per cost centre in the period (Finance). */
export function fleetChargesByCostCentre(input: Pick<FleetReportInput, 'from' | 'to' | 'siteId' | 'bookings' | 'vehicles'>): Map<string, number> {
  const by = new Map<string, number>();
  for (const { booking, chf } of chargedBookings(input)) by.set(booking.costCentre, r2((by.get(booking.costCentre) ?? 0) + chf));
  return by;
}

/** Claims refunded for trips in the period (approved or paid, by trip date); site = the trip's, as for trips. */
function refundedClaims(input: Pick<FleetReportInput, 'from' | 'to' | 'siteId' | 'claims' | 'siteOf' | 'trips'>) {
  const tripSite = input.siteId ? new Map(input.trips.map((t) => [t.id, t.from.siteId ?? input.siteOf(t.employeeId)])) : null;
  const siteOfClaim = (c: ExpenseClaim) => (c.tripId && tripSite?.has(c.tripId) ? tripSite.get(c.tripId) : input.siteOf(c.employeeId));
  return input.claims.filter((c) => (c.status === 'approved' || c.status === 'paid') && c.date >= input.from && c.date <= input.to && (!input.siteId || siteOfClaim(c) === input.siteId));
}

export type CostCentreLine = FleetCostCentreLine;

/** What each cost centre was charged: pool vehicles (internal price) and refunded claims. */
export function costCentreLines(input: FleetReportInput, foot = tripFootprints(input)): CostCentreLine[] {
  const by = new Map<string, CostCentreLine>();
  const line = (cc: string) => by.get(cc) ?? (by.set(cc, { costCentre: cc, trips: 0, fleetBookings: 0, fleetKm: 0, fleetChf: 0, claims: 0, claimsChf: 0, co2Kg: 0 }).get(cc)!);
  for (const f of foot) {
    const l = line(f.costCentre);
    l.trips++;
    l.co2Kg = r1(l.co2Kg + f.co2Kg);
  }
  for (const { booking, chf } of chargedBookings(input)) {
    const l = line(booking.costCentre);
    l.fleetBookings++;
    l.fleetKm += kmDriven(booking) ?? 0;
    l.fleetChf = r2(l.fleetChf + chf);
  }
  for (const c of refundedClaims(input)) {
    const l = line(c.costCentre);
    l.claims++;
    l.claimsChf = r2(l.claimsChf + (c.approvedChf ?? 0));
  }
  return [...by.values()].sort((a, b) => b.fleetChf + b.claimsChf - (a.fleetChf + a.claimsChf) || a.costCentre.localeCompare(b.costCentre));
}

const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);

/** A18: the fleet and travel report between two dates. */
export function fleetReport(input: FleetReportInput): FleetReport & { byCostCentre: CostCentreLine[] } {
  const working = input.isWorkingDay ?? ((d: IsoDate) => !isWeekend(d));
  const foot = tripFootprints(input);
  // The period before, as long as this one: the CO2 change.
  const days = eachDate(input.from, input.to).length;
  const before = tripFootprints({ ...input, from: addDays(input.from, -days), to: addDays(input.from, -1) });
  const co2 = sum(foot.map((f) => f.co2Kg));
  const co2Before = sum(before.map((f) => f.co2Kg));
  const fleetChf = r2(sum(chargedBookings(input).map((x) => x.chf)));
  const claimsChf = r2(sum(refundedClaims(input).map((c) => c.approvedChf ?? 0)));

  const byMode = REPORT_MODES.map((mode) => ({ mode, trips: foot.filter((f) => f.mode === mode).length })).filter((m) => m.trips > 0);
  const vehicles = input.vehicles.filter((v) => v.status === 'active' && (!input.siteId || v.siteId === input.siteId));
  const SHAPES: FleetVehicleShape[] = ['car', 'van', 'ebike', 'cargoBike'];
  const pctOf = (v: FleetVehicle) => bookedPct(v.id, input.bookings, input.from, input.to, input.policy, working);
  const useOf = (v: FleetVehicle): VehicleUse => usageOf(v, input.bookings, input.from, input.to, input.policy, working);
  const site = (id: string) => input.siteName?.(id) ?? id;
  type Row = FleetReport['byVehicle'][number] & { siteId: string; use: VehicleUse; shape: FleetVehicleShape };
  // Fleet screens (11 Dec): every vehicle on its own row, grouped by shape, each judged on its shape's target.
  const byVehicle: Row[] = vehicles
    .map((v) => ({ vehicleId: v.id, label: v.name, bookedPct: pctOf(v), kind: v.kind, shape: shapeOf(v.kind), electric: isElectric(v), siteId: v.siteId, siteName: site(v.siteId), use: useOf(v) }))
    .sort((a, b) => SHAPES.indexOf(a.shape) - SHAPES.indexOf(b.shape) || a.siteName.localeCompare(b.siteName) || a.label.localeCompare(b.label, 'en', { numeric: true }));
  const booked = vehicles.length ? Math.round(sum(vehicles.map(pctOf)) / vehicles.length) : 0;
  const wdays = workingDays(input.from, input.to, working);
  const avg = (rows: Row[]) => (rows.length ? rows[0]!.use.measure === 'hours' ? Math.round(sum(rows.map((r) => r.use.value)) / rows.length) : Math.round((sum(rows.map((r) => r.use.trips)) / rows.length / Math.max(1, wdays)) * 100) / 100 : 0);
  const byShape = SHAPES.flatMap((shape) => {
    const rows = byVehicle.filter((r) => r.shape === shape);
    if (!rows.length) return [];
    const target = input.policy.fleet.usageTarget?.[shape];
    const value = avg(rows);
    return [{ shape, count: rows.length, trips: sum(rows.map((r) => r.use.trips)), measure: rows[0]!.use.measure, value, ...(target !== undefined ? { target } : {}), low: target !== undefined && value < target }];
  });

  // Little used vehicles, and one that could move to a site where the same shape is used well above target.
  const idle = byVehicle.filter((v) => v.use.low);
  let move: { vehicle: string; site: string; value: number; measure: VehicleUse['measure'] } | undefined;
  // The least used against its target first: it gains most from a move.
  for (const v of [...idle].sort((a, b) => a.use.value / (a.use.target || 1) - b.use.value / (b.use.target || 1))) {
    const target = v.use.target ?? 0;
    const busy = [...new Set(input.vehicles.map((x) => x.siteId))]
      .filter((s) => s !== v.siteId)
      .map((s) => ({ s, rows: input.vehicles.filter((x) => x.status === 'active' && x.siteId === s && shapeOf(x.kind) === v.shape).map(useOf) }))
      .filter((x) => x.rows.length)
      .map((x) => ({ s: x.s, value: v.use.measure === 'hours' ? Math.round(sum(x.rows.map((u) => u.value)) / x.rows.length) : Math.round((sum(x.rows.map((u) => u.value)) / x.rows.length) * 100) / 100 }))
      .filter((x) => target > 0 && x.value >= target * 1.1)
      .sort((a, b) => b.value - a.value)[0];
    if (busy) {
      move = { vehicle: v.label, site: site(busy.s), value: busy.value, measure: v.use.measure };
      break;
    }
  }
  const names = idle.map((v) => v.label).join(', ');
  const idleText: TextRef | undefined = idle.length
    ? move
      ? move.measure === 'hours'
        ? { key: 'fleetReport.underMove', fallback: `Under target: ${names}. The ${move.vehicle} could move to ${move.site}, where the same vehicles are booked ${move.value} % of the time.`, params: { names, vehicle: move.vehicle, site: move.site, busy: move.value } }
        : { key: 'fleetReport.underMoveBike', fallback: `Under target: ${names}. The ${move.vehicle} could move to ${move.site}, where the same bikes make ${move.value} trips a day.`, params: { names, vehicle: move.vehicle, site: move.site, busy: move.value } }
      : { key: 'fleetReport.under', fallback: `Under target: ${names}.`, params: { names } }
    : undefined;

  // Damage reported in the period, and working days lost off service.
  const inPeriod = (t: string) => t.slice(0, 10) >= input.from && t.slice(0, 10) <= input.to;
  const ids = new Set(vehicles.map((v) => v.id));
  const reports = (input.damage ?? []).filter((d) => ids.has(d.vehicleId) && inPeriod(d.at));
  const lost = { damage: 0, service: 0, other: 0 };
  for (const b of input.blocks ?? []) {
    if ((b.status !== 'applied' && b.status !== 'ended') || !ids.has(b.vehicleId)) continue;
    const a = b.from.slice(0, 10) > input.from ? b.from.slice(0, 10) : input.from;
    const z = b.to && b.to.slice(0, 10) < input.to ? b.to.slice(0, 10) : input.to;
    if (z < a) continue;
    const n = workingDays(a, z, working);
    if (b.reason === 'damage') lost.damage += n;
    else if (b.reason === 'service' || b.reason === 'inspection' || b.reason === 'tyres') lost.service += n;
    else lost.other += n;
  }

  const ptPct = foot.length ? Math.round((foot.filter((f) => f.mode === 'pt').length / foot.length) * 100) : 0;
  const headline: TextRef = !foot.length
    ? { key: 'fleetReport.headlineEmpty', fallback: 'No business trips in this period' }
    : idle.length
      ? { key: 'fleetReport.headlineUnder', fallback: `Train and bus: ${ptPct} % of business trips · ${idle.length} vehicles under their target`, params: { pct: ptPct, n: idle.length } }
      : { key: 'fleetReport.headlineOnTarget', fallback: `Train and bus: ${ptPct} % of business trips · every vehicle on target`, params: { pct: ptPct } };

  // Where trips go: by town (places of one town together), else by the trip's label.
  const dest = new Map<string, { label: string; location: LatLon; trips: number }>();
  for (const f of foot) {
    if (f.mode === 'video') continue;
    const key = f.to.town ?? f.to.label;
    const d = dest.get(key) ?? { label: key, location: f.to.location, trips: 0 };
    d.trips++;
    dest.set(key, d);
  }
  const destinations = [...dest.values()].sort((a, b) => b.trips - a.trips || a.label.localeCompare(b.label));

  // Permit holders who often drive to customers in their own car.
  const holders = input.permitHolders(input.from, input.to);
  const ownToCustomers = new Map<EmployeeId, number>();
  for (const f of foot) if (f.mode === 'ownCar' && f.to.kind === 'customer' && holders.has(f.employeeId)) ownToCustomers.set(f.employeeId, (ownToCustomers.get(f.employeeId) ?? 0) + 1);
  const employeeIds = [...ownToCustomers].filter(([, n]) => n >= PERMIT_DRIVER_MIN_TRIPS).map(([id]) => id).sort();

  const video = foot.filter((f) => f.mode === 'video');
  return {
    ...operations(input),
    from: input.from,
    to: input.to,
    headline,
    trips: foot.length,
    co2Kg: r1(co2),
    co2ChangePct: before.length && co2Before > 0 ? Math.round(((co2 - co2Before) / co2Before) * 100) : null,
    costChf: { fleet: fleetChf, claims: claimsChf },
    bookedPct: booked,
    video: { trips: video.length, savedMin: sum(video.map((f) => f.saves?.minutes ?? 0)), savedChf: r2(sum(video.map((f) => f.saves?.chf ?? 0))) },
    byMode,
    byVehicle: byVehicle.map(({ siteId: _s, ...v }) => v),
    byShape,
    ...(input.damage ? { damage: { reports: reports.length, blocking: reports.filter((d) => d.severity === 'blocks').length, daysLost: lost } } : {}),
    idleBelowPct: input.policy.fleet.usageTarget?.car ?? IDLE_BELOW_PCT,
    ...(idleText ? { idleText } : {}),
    destinations,
    permitDrivers: { count: employeeIds.length, minTrips: PERMIT_DRIVER_MIN_TRIPS, employeeIds },
    byCostCentre: costCentreLines(input, foot),
  };
}

/** G6: approvals outside the policy, claims by where they stand, vehicles out of service. */
function operations(input: FleetReportInput): Required<Pick<FleetReport, 'approvals' | 'claims' | 'outOfService'>> {
  const inPeriod = (d: IsoDate) => d >= input.from && d <= input.to;
  const onSite = (employeeId: EmployeeId) => !input.siteId || input.siteOf(employeeId) === input.siteId;
  const asked = input.trips.filter((t) => t.approval !== 'none' && t.status !== 'draft' && inPeriod(t.date) && onSite(t.employeeId));
  const hoursTaken = asked
    .filter((t) => t.approvalDecision)
    .map((t) => (Date.parse(t.approvalDecision!.at) - Date.parse(t.createdAt)) / 3_600_000)
    .filter((h) => h >= 0)
    .sort((a, b) => a - b);
  const median = hoursTaken.length ? Math.round((hoursTaken.length % 2 ? hoursTaken[(hoursTaken.length - 1) / 2]! : (hoursTaken[hoursTaken.length / 2 - 1]! + hoursTaken[hoursTaken.length / 2]!) / 2) * 10) / 10 : null;
  const claims = input.claims.filter((c) => c.status !== 'draft' && inPeriod(c.date) && onSite(c.employeeId));
  const refunded = claims.filter((c) => c.status === 'approved' || c.status === 'paid');
  // Days a vehicle was off service inside the period (a block without an end runs to the period end).
  const vehicles = new Map(input.vehicles.map((v) => [v.id, v]));
  const out = new Map<string, { vehicleId: string; label: string; days: Set<IsoDate>; reasons: Set<string> }>();
  for (const b of input.blocks ?? []) {
    if (b.status !== 'applied' && b.status !== 'ended') continue;
    const v = vehicles.get(b.vehicleId);
    if (!v || (input.siteId && v.siteId !== input.siteId)) continue;
    const a = b.from.slice(0, 10) > input.from ? b.from.slice(0, 10) : input.from;
    const z = b.to && b.to.slice(0, 10) < input.to ? b.to.slice(0, 10) : input.to;
    if (z < a) continue;
    const row = out.get(v.id) ?? { vehicleId: v.id, label: v.name, days: new Set<IsoDate>(), reasons: new Set<string>() };
    for (const d of eachDate(a, z)) row.days.add(d);
    row.reasons.add(b.reason);
    out.set(v.id, row);
  }
  return {
    approvals: { pending: asked.filter((t) => t.approval === 'pending').length, approved: asked.filter((t) => t.approval === 'approved').length, refused: asked.filter((t) => t.approval === 'refused').length, medianHours: median },
    claims: {
      sent: claims.length,
      auto: claims.filter((c) => c.autoApproved).length,
      waiting: claims.filter((c) => c.status === 'sent').length,
      approved: refunded.length,
      refused: claims.filter((c) => c.status === 'refused').length,
      refundedChf: r2(sum(refunded.map((c) => c.approvedChf ?? 0))),
    },
    outOfService: [...out.values()].map((x) => ({ vehicleId: x.vehicleId, label: x.label, days: x.days.size, reasons: [...x.reasons], shape: shapeOf(vehicles.get(x.vehicleId)!.kind), siteName: input.siteName?.(vehicles.get(x.vehicleId)!.siteId) ?? vehicles.get(x.vehicleId)!.siteId })).sort((a, b) => b.days - a.days || a.label.localeCompare(b.label)),
  };
}

// ---------------------------------------------------------------------------------------------
// The two routes over a store (API and mock alike)
// ---------------------------------------------------------------------------------------------

export interface FleetReportStore {
  trips(): readonly BusinessTrip[];
  bookings(): readonly FleetBooking[];
  vehicles(): readonly FleetVehicle[];
  claims(): readonly ExpenseClaim[];
  places(): readonly Place[];
  grants(): readonly Grant[];
  employeeSite(id: EmployeeId): string | undefined;
  sites(): readonly { id: string; name: string }[];
  config(): Pick<CompanyConfig, 'travel'>;
  companyName(): string;
  today(): IsoDate;
  now(): string;
  isWorkingDay(d: IsoDate): boolean;
  blocks?(): readonly VehicleBlock[];
  damage?(): readonly DamageReport[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date (2026-02-31 is not). */
const isDate = (d: string) => DATE.test(d) && addDays(d, 0) === d;

export function fleetReportInputOf(s: FleetReportStore, from: IsoDate, to: IsoDate, siteId?: string): FleetReportInput {
  const grants = s.grants();
  const sites = s.sites();
  return {
    from,
    to,
    ...(siteId ? { siteId } : {}),
    trips: s.trips(),
    bookings: s.bookings(),
    vehicles: s.vehicles(),
    claims: s.claims(),
    places: s.places(),
    policy: travelPolicyOf(s.config()),
    siteOf: (id) => s.employeeSite(id),
    // A grant ended before it started (endedOn < from) never ran.
    permitHolders: (a, z) =>
      new Set(
        grants
          .filter((g) => {
            const end = g.endedOn ?? g.to;
            return g.kind === 'permit' && end >= g.from && g.from <= z && a <= end;
          })
          .map((g) => g.employeeId),
      ),
    isWorkingDay: (d) => s.isWorkingDay(d),
    siteName: (id) => sites.find((x) => x.id === id)?.name ?? id,
    ...(s.blocks ? { blocks: s.blocks() } : {}),
    ...(s.damage ? { damage: s.damage() } : {}),
  };
}

/** GET /api/reports/fleet?from=&to=&siteId=: default the last three full months, at most a year. */
export function fleetReportOf(s: FleetReportStore, q: { from?: string | null; to?: string | null; siteId?: string | null }): FleetReport {
  const def = defaultReportPeriod(s.today());
  const from = q.from || def.from;
  const to = q.to || def.to;
  if (!isDate(from) || !isDate(to)) throw new FleetDeskError(400, 'badDate', 'from and to are dates (YYYY-MM-DD)');
  if (to < from) throw new FleetDeskError(400, 'badPeriod', 'to is before from');
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 >= 366) throw new FleetDeskError(400, 'badPeriod', 'The report covers a year at most');
  if (q.siteId && !s.sites().some((x) => x.id === q.siteId)) throw new FleetDeskError(404, 'notFound', `site ${q.siteId}`);
  return fleetReport(fleetReportInputOf(s, from, to, q.siteId || undefined));
}

/** GET /api/exports/scope3-cat6.xlsx?year=: the calendar year's trips (this year by default). */
export function scope3Cat6Of(s: FleetReportStore, q: { year?: string | null }): { year: number; foot: TripFootprint[]; lines: CostCentreLine[]; policy: TravelPolicy; siteName(id: string): string } {
  const year = q.year ? Number(q.year) : Number(s.today().slice(0, 4));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new FleetDeskError(400, 'badYear', 'year is a calendar year (YYYY)');
  // Up to today: planned trips of the coming days are not emissions yet (G1).
  const end = `${year}-12-31` < s.today() ? `${year}-12-31` : s.today();
  const input = fleetReportInputOf(s, `${year}-01-01`, end < `${year}-01-01` ? `${year}-01-01` : end);
  const foot = tripFootprints(input);
  return { year, foot, lines: costCentreLines(input, foot), policy: input.policy, siteName: input.siteName! };
}
