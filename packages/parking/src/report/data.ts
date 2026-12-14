/**
 * The figures of the commuting and parking report (PDF) and of the Scope 3 workbook, computed once
 * from the same data as the desk screens: the insights compute (A9, A10) for staff, modes and CO2,
 * and parking figures (occupancy, releases, finance) that the caller computes with the engine and
 * passes in. Pure: no I/O, no clock.
 *
 * Outline (research, 9 Dec 2026, https://claude.ai/artifact/382sdcCM8nCjZm31cUNzZw): a Vaud/Geneva
 * mobility-plan diagnostic (scope, site access, modal split, distances, parking) with a GHG
 * Protocol Scope 3 category 7 page, then shift potential, measures and the method.
 */
import type { ClimateView } from '../contract/climateTypes.js';
import { UNREACHED, type Field } from '@pareto/reach/types';
import { modulesOf, siteAccessOf, TOOL_DEFAULTS } from '../config.js';
import { measuresKnown } from '../survey/answer.js';
import { count, WAYS, type Layer, type Stats, type View } from '@pareto/reach/stats';
import { cellIndex, placeOnField } from '@pareto/reach/place';
import type { ModalSplitView, Scope3Row, SplitPart } from '../contract/dto.js';
import type { ParkingUseView } from '../contract/parkingUse.js';
import {
  buildContext,
  carpoolCorridors,
  DIRECT_FACTORS_VERSION,
  DEFAULT_INSIGHTS_OPTIONS,
  FACTORS_VERSION,
  factorValue,
  insightsView,
  modalSplit,
  runFinder,
  shuttleCandidates,
  type InsightsInput,
} from '../insights/index.js';
import { daysByMode } from '../insights/modalSplit.js';
import { scope3Rows } from '../insights/scope3.js';
import type { CarPark, Company, SiteAccess, EmployeeId, FinderId, IsoDate, MainMode, PoolCategory, Site, SpacePool, Weekday } from '../types.js';
import { fmtChf, ratioUsable } from '../format.js';

/** Parking figures for the year, from the engine (occupancy), releases, the waitlist and the ledger. */
export interface ParkingStats {
  byCarPark: { carParkId: string; name: string; siteId: string; kind: CarPark['kind']; spaces: number; permits: number; avgOccupancyPct: number; peakOccupancyPct: number }[];
  /** Mean occupied share of spaces (held, booked) per weekday, working days of the year up to today. */
  occupancyByWeekday: { weekday: Weekday; pct: number }[];
  /** Active permits by the pool's category (tier families: yearly, reduced mobility, carpool...). */
  permitsByCategory: { category: PoolCategory | 'other'; count: number }[];
  releases: { released: number; rebooked: number };
  /** Permit requests (yearly and monthly permits) waiting today. */
  waitlist: number;
  /** U0 (reports review): parking use of the year, per car park (percentiles, days, unmet, releases). */
  use?: ParkingUseView;
  /** U1: money per car park, year to date; `spaceYearlyChf` = the yearly cost of one space used. */
  money?: ParkingMoneyRow[];
  /** Year to date, CHF; costs negative. */
  finance: { lines: { kind: string; chf: number }[]; revenueChf: number; costChf: number; netChf: number };
  /** First and last day the occupancy covers. */
  from: IsoDate;
  to: IsoDate;
}

/** U1: one car park's money of the year to date (CHF; credits negative). */
export interface ParkingMoneyRow {
  carParkId: string;
  name: string;
  spaces: number;
  /** Permit fees, day parking and visitor charges. */
  revenueChf: number;
  /** Release and closure credits (negative). */
  creditsChf: number;
  /** Of the release credits, those on days nobody rebooked (negative). */
  creditsEmptyChf: number;
  /** Yearly cost of one space (the car park's, else the company's). */
  spaceYearlyChf: number;
  /** Cost of the spaces for the share of the year passed (negative). */
  costChf: number;
}

export interface ReportInput {
  insights: InsightsInput;
  company: Company;
  sites: Site[];
  carParks: CarPark[];
  pools: SpacePool[];
  year: number;
  today: IsoDate;
  /** Null when the caller has no engine (mock mode): the parking section then says so. */
  parking: ParkingStats | null;
  /** Narrow the report to one site. */
  siteId?: string;
  /** G5: business travel, pool vehicles and the travel policy (climate report); absent = commuting only. */
  climate?: ClimateView | null;
  /** G7: costs by cost centre, year to date (parking and costs report). */
  costCentres?: CostCentreYear[] | null;
  /** H3: Prism's whole field of each site (recorded); the site access pages are drawn from it. */
  prism?: { siteId: string; generatedAt: string; field: Field }[];
}

/**
 * H3: one site as Prism counts it, with the staff homes as the points analysed: the counts of
 * Prism's charts (Stats) and the map class of every hectare for each map, for the staff and for
 * the working-age residents behind them (paler, as Prism draws its own datasets).
 */
export interface PrismSite {
  siteId: string;
  name: string;
  generatedAt: string;
  field: Field;
  view: View;
  staff: number;
  placed: number;
  outside: number;
  /** Staff per hectare of the field. */
  w: Uint32Array;
  stats: Stats;
  maps: Partial<Record<Layer, { staff: Uint8Array; back: Uint8Array }>>;
  /** Prism's own minutes to park in the recorded field, before the company's value replaced them. */
  recordedParkMin: number;
}

/** The report's settings for Prism, from the company's site access settings (Cyprien, 10 Dec 2026: the company's options, not Prism's defaults). */
export function prismView(sa: SiteAccess): View {
  return { D: sa.maxMin, cap: sa.goodPtMaxChanges, freq: sa.goodPtPerHour, walk: sa.walkMin, bike: sa.bikeMin, ebike: sa.ebikeMin, bikeOn: sa.bikeCounts, ebikeOn: sa.ebikeCounts, layer: 'best' };
}
/** Prism's defaults (45 minutes door to door), for a caller without a company. */
export const PRISM_VIEW: View = prismView(TOOL_DEFAULTS.siteAccess);
const PRISM_LAYERS: Layer[] = ['best', 'time', 'ratio', 'zones', 'rail', 'ride'];

/**
 * The field with the company's minutes to park at the site: a field recorded with Prism's own
 * estimate (parking around the site) gets its car times moved by the difference, so a field
 * recorded before the company's value was passed to Prism still reads right.
 */
export function withParkMin(f: Field, parkMin: number): Field {
  const was = f.meta.parkMin;
  if (was === parkMin) return f;
  const car = new Uint8Array(f.car.length);
  for (let i = 0; i < car.length; i++) {
    const t = f.car[i]!;
    car[i] = t === UNREACHED ? t : Math.max(1, Math.min(254, t - was + parkMin));
  }
  return { ...f, car, meta: { ...f.meta, parkMin } };
}

export function prismSite(f0: Field, site: { id: string; name: string }, homes: { lat: number; lon: number }[], generatedAt: string, sa: SiteAccess = TOOL_DEFAULTS.siteAccess): PrismSite {
  const f = withParkMin(f0, sa.parkMin);
  const view = prismView(sa);
  const on = placeOnField(f, cellIndex(f), homes.map((at) => ({ n: 1, at })));
  const maps: PrismSite['maps'] = {};
  let stats: Stats | null = null;
  for (const layer of PRISM_LAYERS) {
    if (layer === 'ride' && !f.rideParks.length) continue;
    if (layer === 'zones' && !f.meta.zones) continue;
    const staff = new Uint8Array(f.n);
    const back = new Uint8Array(f.n);
    const st = count(f, on.w, { ...view, layer }, staff);
    count(f, f.wa, { ...view, layer }, back);
    stats ??= st;
    maps[layer] = { staff, back };
  }
  return { siteId: site.id, name: site.name, generatedAt, field: f, view, staff: homes.length, placed: on.placed, outside: on.outside, w: on.w, stats: stats!, maps, recordedParkMin: f0.meta.parkMin };
}

/** G7: one cost centre's year to date: parking net, pool vehicle charges, refunded claims. */
export interface CostCentreYear {
  costCentre: string;
  parkingChf: number;
  fleetChf: number;
  claimsChf: number;
}

export type ModeKey = Scope3Row['mode'];

export interface SiteFigures {
  siteId: string;
  name: string;
  address: string;
  headcount: number;
  fte: number;
  withAddress: number;
  surveyed: number;
  /** Without a survey answer, with a usual mode on a request form. */
  benefit: number;
  spaces: number;
  within: { pt: { m30: number; m45: number; m60: number }; bike: { m30: number; m45: number; m60: number }; car: { m30: number; m45: number; m60: number } };
  ptCarRatio: number | null;
  /** Hectare cells around the site: metres east and north of the site, people, main segment. */
  cells: { dx: number; dy: number; people: number; segment: 'goodPt' | 'cycling' | 'noAlternative' }[];
  /** The CO2 basis split of the site, on site days. */
  declared: SplitPart[];
  tCo2e: number;
  tCo2eDirect: number;
}

export interface ReportData {
  company: { name: string; legalEntities: string[] };
  scopeName: string;
  year: number;
  today: IsoDate;
  baseYear: number;
  factorVersion: string;
  directFactorVersion: string;
  sites: SiteFigures[];
  /** `answered`: survey answers this year; `surveyed`: those used as answered; `benefit`: people taking the mode of a benefit held, `benefitAfterSurvey` of them answered before getting it. */
  totals: { headcount: number; fte: number; withAddress: number; answered: number; surveyed: number; benefit: number; benefitAfterSurvey: number; extrapolated: number; spaces: number; commuters: number };
  /**
   * Commuting splits, as shares of the days on site (telework left out: it is shown with the days
   * on site), each person split by their days. Named by source (Cyprien, 10 Dec 2026): `basis` is
   * what the CO2 uses (survey, overridden by a benefit that started after it, else the benefit
   * held, else similar colleagues), `survey` the answers alone, `observed` the benefits held, `best`
   * the best option (Prism's best way when a field is recorded, else the commute records).
   */
  split: {
    allocated: SplitPart[];
    basis: SplitPart[];
    survey: SplitPart[];
    best: SplitPart[];
    /** Where `best` comes from. */
    bestSource: 'prism' | 'records';
    observedCarPct: number | null;
    observedBasis: string | null;
    /** G2: observed from grants per working day, among the days with a benefit; `observedKnownPct` of all days have one. */
    observed: SplitPart[];
    observedKnownPct: number;
    observedDays: number;
    observedFrom: IsoDate | null;
    observedTo: IsoDate | null;
    /** Drive-alone share of the days on site, per year (this year from `basis`). */
    trend: { year: number; pct: number }[];
    coverage: { surveyedPct: number; benefitPct: number; extrapolatedPct: number; modelledPct: number };
  };
  /** G5: survey results (latest year): response, satisfaction 1 to 5, main barriers. */
  survey: {
    /** SV0: false when the company does not run the survey in the tool (module off): the section says so. */
    on: boolean;
    year: number | null; responded: number; staff: number; satisfaction: { score: number; people: number }[]; barriers: { choice: string; people: number }[];
    /** SV7: the company's measures and how many who answered knew each (English names). */
    known: { label: string; people: number }[];
    /** People who gave another mode for the winter months. */
    winter: number;
  };
  /** G5: business travel and pool vehicles (null: not given, commuting only). */
  climate: ClimateView | null;
  /**
   * The weekdays the business travel data covers against the year's, and the factor that brings
   * the figures to a full year (1 when the data covers the year; trip data may start later).
   */
  travelYear: { from: IsoDate; to: IsoDate; weekdays: number; yearWeekdays: number; factor: number } | null;
  /** G7: costs by cost centre, year to date (null: not given). */
  costCentres: CostCentreYear[] | null;
  /** H3: sites with Prism's field recorded, counted with the staff homes. */
  prism: PrismSite[];
  carDriverPct: number;
  /** Distance bands of the one-way road distance, people. */
  distanceBands: { label: string; people: number }[];
  medianKm: number;
  meanKm: number;
  /** People by days a week on site (declared or extrapolated). */
  daysOnSite: { days: number; people: number }[];
  teleworkPct: number;
  co2: {
    rows: Scope3Row[];
    directRows: Scope3Row[];
    total: number;
    totalDirect: number;
    byMode: { mode: ModeKey; t: number; tDirect: number; personKm: number }[];
    perFte: number;
    perCommuter: number;
    /** Share of staff who cause 80% of the tonnes. */
    top80StaffPct: number;
    /** Share of tonnes from surveyed, request-form, extrapolated and modelled person figures. */
    bySource: { surveyed: number; benefit: number; extrapolated: number; modelled: number };
  };
  parking: (ParkingStats & { spacesPer100Fte: number }) | null;
  potential: {
    finders: { id: FinderId; name: string; count: number }[];
    couldSwitchT: number;
    bikeT: number;
    carpool: { corridors: number; crews: number; people: number; spacesFreed: number };
    shuttles: { count: number; people: number; spacesFreed: number; yearlyCostChf: number };
    willingness: ModalSplitView['willingness'];
  };
  measures: { id: string; name: string; holders: number; chfYear: number | null; note: string }[];
  options: { workingWeeksPerYear: number; carpoolOccupants: number; ptMix: Record<string, number>; roadFactor: number };
  factors: { key: string; label: string; basis: 'pkm' | 'vkm'; lifecycle: number; direct: number }[];
}

export const MODE_NAMES: Record<string, string> = {
  car: 'Car (driver alone)',
  carAlone: 'Car alone',
  carpool: 'Carpool',
  motorbike: 'Motorbike',
  pt: 'Public transport',
  parkRail: 'Park and Rail',
  parkRide: 'Park and Ride',
  noWay: 'No way within the limits',
  bike: 'Bike',
  ebike: 'E-bike',
  walk: 'Walk',
  telework: 'Telework',
  permit: 'Parking permit',
  ptSubsidy: 'PT subsidy',
  bikeSubsidy: 'Bike subsidy',
  budget: 'Mobility budget',
  none: 'No benefit',
  unknown: 'Unknown',
};

const ORDER: ModeKey[] = ['car', 'carpool', 'parkRail', 'pt', 'ebike', 'bike', 'walk', 'telework'];

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

const FACTOR_LABELS: [string, string, 'pkm' | 'vkm'][] = [
  ['car', 'Car, fleet average (per vehicle-km)', 'vkm'],
  ['car_electric', 'Car, battery electric (per vehicle-km)', 'vkm'],
  ['rail_regional', 'Train, regional and S-Bahn', 'pkm'],
  ['rail_long', 'Train, long distance', 'pkm'],
  ['bus_city', 'Bus, 13 m diesel (also regional bus)', 'pkm'],
  ['tram', 'Tram (also metro)', 'pkm'],
  ['ebike', 'E-bike up to 25 km/h', 'pkm'],
  ['bike', 'Bike', 'pkm'],
  ['walk', 'Walk', 'pkm'],
];

/** A split without telework, as shares of the days on site. */
export function withoutTelework(parts: SplitPart[]): SplitPart[] {
  const xs = parts.filter((p) => p.label !== 'telework' && p.label !== 'off');
  const t = xs.reduce((a, p) => a + p.pct, 0);
  return t > 0 ? xs.map((p) => ({ ...p, pct: r1((p.pct / t) * 100) })) : xs;
}

/** Prism's best way of each staff home, over the sites with a field, as a split (labels of MODE_NAMES). */
function prismBest(list: PrismSite[]): SplitPart[] {
  const label: Record<string, string> = { walk: 'walk', bike: 'bike', ebike: 'ebike', pt: 'pt', rail: 'parkRail', ride: 'parkRide', car: 'carAlone' };
  const counts = new Map<string, number>();
  let placed = 0;
  for (const ps of list) {
    placed += ps.placed;
    let any = 0;
    WAYS.forEach((w, i) => {
      const n = ps.stats.best[i] ?? 0;
      any += n;
      counts.set(label[w]!, (counts.get(label[w]!) ?? 0) + n);
    });
    counts.set('noWay', (counts.get('noWay') ?? 0) + Math.max(0, ps.placed - any));
  }
  const order = ['carAlone', 'parkRail', 'parkRide', 'pt', 'ebike', 'bike', 'walk', 'noWay'];
  return order.filter((k) => (counts.get(k) ?? 0) > 0).map((k) => ({ label: k, count: counts.get(k)!, pct: placed ? r1((counts.get(k)! / placed) * 100) : 0 }));
}

function emp(input: InsightsInput, siteId?: string): InsightsInput {
  return siteId ? { ...input, employees: input.employees.filter((e) => e.siteId === siteId) } : input;
}

/** All the report's figures. */
export function buildReportData(ri: ReportInput): ReportData {
  const input: InsightsInput = { ...emp(ri.insights, ri.siteId), survey: modulesOf(ri.insights.config).survey ? ri.insights.survey.filter((a) => a.year <= ri.year) : [] };
  const sites = ri.sites.filter((s) => !ri.siteId || s.id === ri.siteId);
  const ctx = buildContext(input);
  const perPerson = new Map<EmployeeId, number>();
  const rows = scope3Rows(ctx, ri.year, 'lifecycle', perPerson);
  const directRows = scope3Rows(ctx, ri.year, 'direct');
  const ms = modalSplit(input);
  const surveyYear = Math.max(0, ...input.survey.map((a) => a.year));
  const days = daysByMode(ctx, ctx.people, surveyYear || undefined);

  const spacesOf = (siteId: string) => ri.carParks.filter((c) => c.siteId === siteId).reduce((a, c) => a + c.totalSpaces, 0);
  const siteFigures: SiteFigures[] = sites.map((s) => {
    const people = ctx.people.filter((p) => p.employee.siteId === s.id);
    const view = insightsView(s.id, input);
    const msSite = modalSplit(input, { siteId: s.id });
    const ratios = people.map((p) => p.commute?.ptCarRatio).filter(ratioUsable); // 9.99 = no usable PT: not a ratio (R4)
    const centre = view.cells.length ? siteLv95(s) : null;
    return {
      siteId: s.id,
      name: s.name,
      address: s.address,
      headcount: people.length,
      fte: r1(people.reduce((a, p) => a + p.employee.contractPct / 100, 0)),
      withAddress: people.filter((p) => p.commute).length,
      surveyed: people.filter((p) => days.get(p.employee.id)?.source === 'surveyed').length,
      benefit: people.filter((p) => days.get(p.employee.id)?.source === 'benefit').length,
      spaces: spacesOf(s.id),
      within: view.within,
      ptCarRatio: ratios.length ? r2(ratios.reduce((a, b) => a + b, 0) / ratios.length) : null,
      cells: centre
        ? view.cells.map((c) => {
            const seg = (Object.entries(c.bySegment) as ['goodPt' | 'cycling' | 'noAlternative', number][]).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'goodPt';
            return { dx: c.e - centre.e, dy: c.n - centre.n, people: c.people, segment: seg };
          })
        : [],
      declared: withoutTelework(msSite.declaredExtrapolated ?? msSite.declared),
      tCo2e: r2(rows.filter((r) => r.siteId === s.id).reduce((a, r) => a + r.tCo2e, 0)),
      tCo2eDirect: r2(directRows.filter((r) => r.siteId === s.id).reduce((a, r) => a + r.tCo2e, 0)),
    };
  });

  const headcount = ctx.people.length;
  const fte = r1(ctx.people.reduce((a, p) => a + p.employee.contractPct / 100, 0));
  const total = r2(rows.reduce((a, r) => a + r.tCo2e, 0));
  const totalDirect = r2(directRows.reduce((a, r) => a + r.tCo2e, 0));
  const byMode = ORDER.map((mode) => ({
    mode,
    t: r2(rows.filter((r) => r.mode === mode).reduce((a, r) => a + r.tCo2e, 0)),
    tDirect: r2(directRows.filter((r) => r.mode === mode).reduce((a, r) => a + r.tCo2e, 0)),
    personKm: rows.filter((r) => r.mode === mode).reduce((a, r) => a + r.personKm, 0),
  })).filter((m) => m.personKm > 0 || m.t > 0 || rows.some((r) => r.mode === m.mode));

  // Who causes 80% of the tonnes.
  const kgs = [...perPerson.values()].sort((a, b) => b - a);
  const kgTotal = kgs.reduce((a, b) => a + b, 0);
  let acc = 0;
  let n80 = 0;
  for (const k of kgs) {
    if (acc >= kgTotal * 0.8) break;
    acc += k;
    n80++;
  }
  const bySource = { surveyed: 0, benefit: 0, extrapolated: 0, modelled: 0 };
  for (const [id, kg] of perPerson) bySource[days.get(id)?.source ?? 'modelled'] += kg;
  const pctOf = (x: number) => (kgTotal > 0 ? r1((x / kgTotal) * 100) : 0);

  // Distances: one-way road km (car), else straight line x road factor.
  const kms = ctx.people.map((p) => p.commute?.modes.car?.km ?? (p.commute ? p.commute.homeKm * ctx.opts.roadFactor : null)).filter((x): x is number => x !== null);
  const bands: [string, number][] = [['under 2 km', 2], ['2 to 5 km', 5], ['5 to 10 km', 10], ['10 to 20 km', 20], ['20 to 40 km', 40], ['40 km and more', Infinity]];
  let lo = 0;
  const distanceBands = bands.map(([label, hi]) => {
    const people = kms.filter((k) => k >= lo && k < hi).length;
    lo = hi;
    return { label, people };
  });
  const sorted = [...kms].sort((a, b) => a - b);

  // Days on site a week: every mode but telework and off.
  const onSite = new Map<number, number>();
  let teleDays = 0;
  let allDays = 0;
  const dayTotals = new Map<string, number>();
  for (const p of ctx.people) {
    const x = days.get(p.employee.id);
    if (!x) continue;
    let d = 0;
    for (const [m, v] of x.days as Map<MainMode, number>) {
      if (m === 'off') continue;
      allDays += v;
      if (m === 'telework') teleDays += v;
      else d += v;
      if (m !== 'telework') dayTotals.set(m, (dayTotals.get(m) ?? 0) + v);
    }
    const k = Math.min(5, Math.round(d));
    onSite.set(k, (onSite.get(k) ?? 0) + 1);
  }
  const daysOnSite = [0, 1, 2, 3, 4, 5].map((d) => ({ days: d, people: onSite.get(d) ?? 0 }));

  // Drive alone: share of the days on site (telework is no way of coming), from the CO2 basis.
  // Outside review C4: the split of all days on site (the person-days the CO2 workbook sums in its
  // Cat 7 rows), not the mean of each person's shares, so the PDF and the workbook give one figure.
  const onSiteDays = allDays - teleDays;
  const personSplit = withoutTelework(ms.declaredExtrapolated ?? ms.declared);
  const basis: SplitPart[] =
    onSiteDays > 0
      ? [...new Set([...personSplit.map((p) => p.label), ...dayTotals.keys()])].filter((l) => dayTotals.has(l)).map((label) => ({ label, pct: r1(((dayTotals.get(label) ?? 0) / onSiteDays) * 100), count: personSplit.find((p) => p.label === label)?.count ?? 0 }))
      : personSplit;
  const carDriverPct = basis.find((s) => s.label === 'carAlone')?.pct ?? 0;
  const prism = (ri.prism ?? []).flatMap((x) => {
    const site = sites.find((y) => y.id === x.siteId);
    if (!site) return [];
    const homes = input.employees.filter((e) => e.siteId === site.id && e.home.location).map((e) => e.home.location!);
    return [prismSite(x.field, site, homes, x.generatedAt, siteAccessOf(input.config))];
  });
  const obsRaw = ms.observedSplit ?? [];
  const obsUnknown = obsRaw.find((p) => p.label === 'unknown')?.pct ?? 0;
  const obsKnown = obsRaw.filter((p) => p.label !== 'unknown');
  const obsT = obsKnown.reduce((a, p) => a + p.pct, 0);
  const spaces = siteFigures.reduce((a, s) => a + s.spaces, 0);
  const commuters = ctx.people.filter((p) => (perPerson.get(p.employee.id) ?? 0) > 0 || (days.get(p.employee.id) && [...days.get(p.employee.id)!.days.keys()].some((m) => m !== 'telework' && m !== 'off'))).length;

  // Shift potential.
  const finderIds: FinderId[] = ['couldSwitch', 'badPt', 'bikePotential', 'parkRail', 'shiftGap', 'carpoolPotential'];
  const finders = finderIds.map((id) => runFinder(id, input, { withIds: true }));
  // Yearly kg saved if the people a finder picks moved their car days to the alternative: the
  // record's yearly kg by car and by the alternative, times the share of their week driven alone.
  const byId = new Map(ctx.people.map((p) => [p.employee.id, p]));
  const kgDiff = (ids: EmployeeId[], to: 'pt' | 'ebike') =>
    r1(
      ids.reduce((a, id) => {
        const p = byId.get(id);
        const c = p?.commute;
        const x = days.get(id);
        if (!c || !x) return a;
        const week = [...x.days.entries()].filter(([m]) => m !== 'off').reduce((s, [, v]) => s + v, 0);
        const carShare = week > 0 ? (x.days.get('carAlone') ?? 0) / week : 0;
        const alt = c.modes[to]?.co2KgPerYear ?? c.modes.pt?.co2KgPerYear ?? 0;
        return a + Math.max(0, (c.modes.car?.co2KgPerYear ?? 0) - alt) * carShare;
      }, 0) / 1000,
    );
  const corridors = carpoolCorridors(input, undefined, { withIds: true });
  const shuttles = siteFigures.flatMap((s) => shuttleCandidates(input, s.siteId)).filter((s) => !s.belowMin);

  // Measures in place, from offers and active grants.
  const active = input.grants.filter((g) => !g.endedOn && g.from <= ri.today && g.to >= ri.today);
  const offerType = (id: string) => input.offers?.find((o) => o.id === id)?.type;
  const fin = new Map((ri.parking?.finance.lines ?? []).map((l) => [l.kind, l.chf]));
  // One source per value (C1): the PT subsidy from its offer, the release credit from the configuration.
  const cfg = input.config;
  const ptOffer = input.offers?.find((o) => o.type === 'ptSubsidy' && o.active) ?? input.offers?.find((o) => o.type === 'ptSubsidy');
  const ptNote = ptOffer?.subsidy ? `${ptOffer.subsidy.pct ?? 0}% of the pass${ptOffer.subsidy.capChf !== undefined ? `, cap ${fmtChf(ptOffer.subsidy.capChf)}` : ''}` : 'PT pass subsidy';
  const measures: ReportData['measures'] = [
    { id: 'paidParking', name: 'Paid parking permits', holders: active.filter((g) => g.kind === 'permit').length, chfYear: fin.get('permitFee') ?? null, note: 'Allocated in tiers: need first, then an open tier ranked by alternatives' },
    { id: 'carpool', name: 'Carpool permits', holders: active.filter((g) => g.kind === 'carpoolPermit').length, chfYear: null, note: `The driver holds one space for the crew at a carpool rate${cfg.carpool.discountPct ? ` (${cfg.carpool.discountPct}% off)` : ''}; ${cfg.carpool.graceDays} days of grace when left alone` },
    { id: 'ptSubsidy', name: 'PT subsidy', holders: active.filter((g) => offerType(g.offerId) === 'ptSubsidy').length, chfYear: fin.get('ptSubsidy') ?? null, note: ptNote },
    { id: 'bikeSubsidy', name: 'Bike subsidy', holders: active.filter((g) => offerType(g.offerId) === 'bikeSubsidy').length, chfYear: fin.get('bikeSubsidy') ?? null, note: 'Purchase subsidy, 3 years' },
    { id: 'mobilityBudget', name: 'Mobility budget', holders: active.filter((g) => g.kind === 'budget').length, chfYear: fin.get('mobilityBudget') ?? null, note: 'Instead of a permit' },
    { id: 'releaseCredit', name: 'Credit for released spaces', holders: (cfg.releaseCredit.onlyWhenRebooked ? ri.parking?.releases.rebooked : ri.parking?.releases.released) ?? 0, chfYear: fin.get('releaseCredit') ?? null, note: `${fmtChf(cfg.releaseCredit.chf)} a released day${cfg.releaseCredit.onlyWhenRebooked ? ' that someone rebooks' : ''}` },
  ];

  const fteAll = fte || 1;
  return {
    company: { name: ri.company.name, legalEntities: ri.company.legalEntities },
    scopeName: ri.siteId ? (sites[0]?.name ?? ri.siteId) : 'All sites',
    year: ri.year,
    today: ri.today,
    // No earlier year is in Pendular: the first reported year is the base year (guess, to confirm).
    baseYear: Math.min(ri.year, ...(ms.trend.length ? ms.trend.map((t) => t.year) : [ri.year])),
    factorVersion: FACTORS_VERSION,
    directFactorVersion: DIRECT_FACTORS_VERSION,
    sites: siteFigures,
    totals: {
      headcount,
      fte,
      withAddress: ctx.people.filter((p) => p.commute).length,
      answered: ctx.people.filter((p) => days.get(p.employee.id)?.source === 'surveyed' || days.get(p.employee.id)?.afterSurvey).length,
      surveyed: ctx.people.filter((p) => days.get(p.employee.id)?.source === 'surveyed').length,
      benefit: ctx.people.filter((p) => days.get(p.employee.id)?.source === 'benefit').length,
      benefitAfterSurvey: ctx.people.filter((p) => days.get(p.employee.id)?.afterSurvey).length,
      extrapolated: ctx.people.filter((p) => days.get(p.employee.id)?.source === 'extrapolated').length,
      spaces,
      commuters,
    },
    split: {
      allocated: ms.allocated,
      basis,
      survey: withoutTelework(ms.declared),
      best: prism.length ? prismBest(prism) : ms.modelled,
      bestSource: prism.length ? 'prism' : 'records',
      observedCarPct: ms.observed?.carSharePct ?? null,
      observedBasis: ms.observed?.basis ?? null,
      observed: obsT > 0 ? obsKnown.map((p) => ({ ...p, pct: r1((p.pct / obsT) * 100) })) : [],
      observedKnownPct: r1(100 - obsUnknown),
      observedDays: ms.observedDays?.days ?? 0,
      observedFrom: ms.observedDays?.from ?? null,
      observedTo: ms.observedDays?.to ?? null,
      // Earlier years from the history given (car share as it was reported then); this year from the basis.
      trend: [...ms.trend.filter((t) => t.year < ri.year).map((t) => ({ year: t.year, pct: t.carSharePct })), { year: ri.year, pct: carDriverPct }],
      coverage: { ...ms.coverage, benefitPct: ms.coverage.benefitPct ?? 0 },
    },
    survey: surveyResults(input, surveyYear, ctx.people.length),
    climate: ri.climate ?? null,
    travelYear: travelYearOf(ri.climate ?? null, ri.year),
    costCentres: ri.costCentres ?? null,
    prism,
    carDriverPct,
    distanceBands,
    medianKm: sorted.length ? r1(sorted[Math.floor(sorted.length / 2)]!) : 0,
    meanKm: sorted.length ? r1(sorted.reduce((a, b) => a + b, 0) / sorted.length) : 0,
    daysOnSite,
    teleworkPct: allDays > 0 ? r1((teleDays / allDays) * 100) : 0,
    co2: {
      rows,
      directRows,
      total,
      totalDirect,
      byMode,
      perFte: r2(total / fteAll),
      perCommuter: commuters ? r2(total / commuters) : 0,
      top80StaffPct: headcount ? r1((n80 / headcount) * 100) : 0,
      bySource: { surveyed: pctOf(bySource.surveyed), benefit: pctOf(bySource.benefit), extrapolated: pctOf(bySource.extrapolated), modelled: pctOf(bySource.modelled) },
    },
    parking: ri.parking ? { ...ri.parking, spacesPer100Fte: r1((spaces / fteAll) * 100) } : null,
    potential: {
      finders: finders.map((f) => ({ id: f.id, name: f.name.en ?? f.id, count: f.count })),
      couldSwitchT: kgDiff(finders.find((f) => f.id === 'couldSwitch')!.employeeIds, 'pt'),
      bikeT: kgDiff(finders.find((f) => f.id === 'bikePotential')!.employeeIds, 'ebike'),
      carpool: {
        corridors: corridors.length,
        crews: corridors.reduce((a, c) => a + c.crews.length, 0),
        people: corridors.reduce((a, c) => a + c.people, 0),
        spacesFreed: corridors.reduce((a, c) => a + c.spacesFreed, 0),
      },
      shuttles: {
        count: shuttles.length,
        people: shuttles.reduce((a, s) => a + s.people, 0),
        spacesFreed: shuttles.reduce((a, s) => a + s.spacesFreed, 0),
        yearlyCostChf: shuttles.reduce((a, s) => a + s.yearlyCostChf, 0),
      },
      willingness: ms.willingness,
    },
    measures,
    options: {
      workingWeeksPerYear: ctx.opts.workingWeeksPerYear ?? DEFAULT_INSIGHTS_OPTIONS.workingWeeksPerYear,
      carpoolOccupants: ctx.opts.carpoolOccupants,
      ptMix: ctx.opts.ptMix,
      roadFactor: ctx.opts.roadFactor,
    },
    factors: FACTOR_LABELS.map(([key, label, basis]) => ({ key, label, basis, lifecycle: r2(factorValue(key, 'lifecycle')), direct: r2(factorValue(key, 'direct')) })),
  };
}

/** Weekdays (Monday to Friday) from one date to another, both included. */
function weekdaysBetween(from: IsoDate, to: IsoDate): number {
  let n = 0;
  for (let t = Date.parse(`${from}T12:00:00Z`), end = Date.parse(`${to}T12:00:00Z`); t <= end; t += 86_400_000) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

/**
 * Business travel scaled to the year: the trips cover `from` to `to` (the first and last trip),
 * the year's weekdays over those weekdays. A first year whose trips start in September counts a
 * quarter of the year: its tonnes say so, and the full-year estimate is shown beside them. Data
 * over 90% of the year counts as the year (factor 1).
 */
function travelYearOf(c: ClimateView | null, year: number): ReportData['travelYear'] {
  if (!c?.travelFrom || !c.travelTo) return null;
  const yearWeekdays = weekdaysBetween(`${year}-01-01`, `${year}-12-31`);
  const weekdays = Math.max(1, weekdaysBetween(c.travelFrom, c.travelTo));
  return { from: c.travelFrom, to: c.travelTo, weekdays, yearWeekdays, factor: weekdays >= yearWeekdays * 0.9 ? 1 : Math.round((yearWeekdays / weekdays) * 100) / 100 };
}

/** G5: the latest survey's answers: how many, satisfaction, main barriers (the choices as given). */
function surveyResults(input: InsightsInput, year: number, staff: number): ReportData['survey'] {
  const latest = new Map<string, InsightsInput['survey'][number]>();
  for (const a of input.survey) if (a.year === year && (!latest.has(a.employeeId) || a.submittedAt > latest.get(a.employeeId)!.submittedAt)) latest.set(a.employeeId, a);
  const ids = new Set(input.employees.map((e) => e.id));
  const answers = [...latest.values()].filter((a) => ids.has(a.employeeId));
  const sat = [1, 2, 3, 4, 5].map((score) => ({ score, people: answers.filter((a) => a.satisfaction === score).length }));
  const bar = new Map<string, number>();
  for (const a of answers) if (a.mainBarrier?.choice) bar.set(a.mainBarrier.choice, (bar.get(a.mainBarrier.choice) ?? 0) + 1);
  const modules = modulesOf(input.config);
  const asked = answers.filter((a) => a.known);
  const known = asked.length ? measuresKnown(input.offers ?? [], modules).map((m) => ({ label: m.text.en ?? m.text.fr, people: asked.filter((a) => a.known!.includes(m.id)).length })) : [];
  return {
    on: modules.survey,
    year: year || null,
    responded: answers.length,
    staff,
    satisfaction: sat,
    barriers: [...bar.entries()].map(([choice, people]) => ({ choice, people })).sort((a, b) => b.people - a.people),
    known,
    winter: answers.filter((a) => a.winter).length,
  };
}

/** Swiss LV95 east and north of a site (approximate formulas of swisstopo), to place hectare cells. */
export function siteLv95(s: { location: { lat: number; lon: number } }): { e: number; n: number } {
  const phi = (s.location.lat * 3600 - 169028.66) / 10000;
  const lam = (s.location.lon * 3600 - 26782.5) / 10000;
  const e = 2600072.37 + 211455.93 * lam - 10938.51 * lam * phi - 0.36 * lam * phi * phi - 44.54 * lam ** 3;
  const n = 1200147.07 + 308807.95 * phi + 3745.25 * lam * lam + 76.63 * phi * phi - 194.56 * lam * lam * phi + 119.79 * phi ** 3;
  return { e, n };
}
