/**
 * One row per employee with what every insight needs: the commute record, what they hold, what
 * they declared, and the access values the finders test. Built once per call.
 */
import { licenceValid } from '../fleet/licence.js';
import type { CommuteRecord, RoutingFile } from '../fixtures.js';
import type {
  CarpoolCrew,
  Booking,
  CarPark,
  SpacePool,
  ClockTime,
  CompanyConfig,
  Employee,
  EmployeeId,
  Grant,
  IsoDate,
  MainMode,
  Offer,
  ParkingRequest,
  Release,
  RuleField,
  Site,
  SurveyAnswer,
} from '../types.js';
import { homeGap, outsideZone, ptCarRatioOf, SHIFT_ARRIVAL_BUFFER_MIN } from '../engine/rules.js';
import { DEFAULT_INSIGHTS_OPTIONS, optionsForConfig, type InsightsOptions } from './options.js';
import { ptConnectionsOf } from '../ptFrequency.js';
import { modulesOf } from '../config.js';

export interface InsightsInput {
  /** The company configuration (C1): privacy, carpool, shuttle, exclusion zone, working weeks. */
  config: CompanyConfig;
  employees: Employee[];
  commutes: CommuteRecord[];
  grants: Grant[];
  survey: SurveyAnswer[];
  /** Site names and shifts: for corridor names and shift starts. Optional. */
  sites?: Site[];
  /** Offer types tell a PT subsidy from a bike subsidy; without them, offer ids are read. */
  offers?: Offer[];
  /** For the observed car share. Optional. */
  bookings?: Booking[];
  releases?: Release[];
  /** R1: measured figures (data/demo/routing.json): carpool by road, PT at other starts, station trains. Optional. */
  routing?: RoutingFile | null;
  /** R8: carpool crews, for opted-in people who ride with nobody. Optional. */
  crews?: CarpoolCrew[];
  /** Findings (14 Dec): car parks and pools, for idle spaces. Optional. */
  carParks?: CarPark[];
  pools?: SpacePool[];
  /** G2: requests, for the usual mode people state with them ("reported"). Optional. */
  requests?: ParkingRequest[];
  /** Grants are counted when active on this day; without it, every grant not ended counts. */
  today?: IsoDate;
  /** Car share of earlier years without survey answers here, for the trend. */
  history?: { year: number; carSharePct: number }[];
  /**
   * Who sees the result. "desk" (default): the mobility desk, which sees every person, so nothing
   * is hidden (Cyprien, 9 Dec). "shared": shown outside the desk; groups under the company's
   * privacyThreshold are hidden or merged, and no employee ids are given.
   */
  audience?: 'desk' | 'shared';
  /** Thresholds that are guesses; defaults in DEFAULT_INSIGHTS_OPTIONS. */
  options?: Partial<InsightsOptions>;
}

/** What the company pays for, one per person (A10 "allocated"). */
export type Allocated = 'permit' | 'carpoolPermit' | 'ptSubsidy' | 'bikeSubsidy' | 'budget' | 'none';

export interface Person {
  employee: Employee;
  commute: CommuteRecord | null;
  grants: Grant[];
  allocated: Allocated;
  holdsPermit: boolean;
  /** The latest survey answer, if any. */
  answer: SurveyAnswer | null;
  /** Declared days a week per main mode (off left out). */
  declaredDays: Partial<Record<MainMode, number>>;
  /** Start of the working day: the shift's start for shift workers, else the usual arrival. */
  start: ClockTime;
  /** End of the working day: the shift's end for shift workers, else the usual departure. */
  end: ClockTime;
  /** Drives to work: a permit, a declared car week, or no alternative and no PT or bike subsidy. */
  drives: boolean;
  /** Minutes on site before the start, from the company configuration (C1 shiftArrivalBufferMin). */
  shiftBufferMin?: number;
}

export const minutesOf = (t: ClockTime) => {
  const [h, m] = t.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export const clockOf = (min: number): ClockTime => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function isActive(g: Grant, today?: IsoDate): boolean {
  if (!today) return !g.endedOn;
  // endedOn is the last day the grant runs, inclusive.
  return g.from <= today && today <= (g.endedOn ?? g.to);
}

export function allocatedOf(grants: Grant[], offers?: Map<string, Offer>): Allocated {
  const typeOf = (g: Grant) => offers?.get(g.offerId)?.type;
  if (grants.some((g) => g.kind === 'permit')) return 'permit';
  if (grants.some((g) => g.kind === 'carpoolPermit')) return 'carpoolPermit';
  if (grants.some((g) => g.kind === 'subsidy' && (typeOf(g) === 'ptSubsidy' || (!typeOf(g) && /^pt[-_]|[-_]pt$|^pt$/i.test(g.offerId))))) return 'ptSubsidy';
  if (grants.some((g) => g.kind === 'subsidy' && (typeOf(g) === 'bikeSubsidy' || (!typeOf(g) && /bike/i.test(g.offerId))))) return 'bikeSubsidy';
  if (grants.some((g) => g.kind === 'budget')) return 'budget';
  return 'none';
}

export interface Context {
  input: InsightsInput;
  config: CompanyConfig;
  opts: InsightsOptions;
  /** Smallest group shown: 1 for the desk, the privacy threshold when shared. */
  minGroup: number;
  /** Employee ids may be given (desk only). */
  ids: boolean;
  people: Person[];
  byId: Map<EmployeeId, Person>;
}

export function buildContext(raw: InsightsInput): Context {
  // SV0: with the survey module off, answers stay stored but no figure reads them (benefits and colleagues instead).
  const input = modulesOf(raw.config).survey ? raw : { ...raw, survey: [] };
  // Working weeks are the company's (C1) unless the call overrides them; so is the bad-PT connection minimum (C2).
  const opts = optionsForConfig(input.config, { workingWeeksPerYear: input.config.workingWeeksPerYear, ...(input.options ?? {}) });
  const commuteOf = new Map<string, CommuteRecord>();
  for (const r of input.commutes) commuteOf.set(`${r.employeeId}|${r.siteId}`, r);
  const grantsOf = new Map<string, Grant[]>();
  for (const g of input.grants) if (isActive(g, input.today)) grantsOf.set(g.employeeId, [...(grantsOf.get(g.employeeId) ?? []), g]);
  const answerOf = new Map<string, SurveyAnswer>();
  for (const a of input.survey) {
    const cur = answerOf.get(a.employeeId);
    if (!cur || a.year > cur.year || (a.year === cur.year && (a.weekAt ?? a.submittedAt) > (cur.weekAt ?? cur.submittedAt))) answerOf.set(a.employeeId, a);
  }
  const offers = input.offers ? new Map(input.offers.map((o) => [o.id, o])) : undefined;
  const shiftStart = new Map<string, ClockTime>();
  const shiftEnd = new Map<string, ClockTime>();
  for (const s of input.sites ?? []) for (const sh of s.shifts) {
    shiftStart.set(`${s.id}|${sh.id}`, sh.start);
    shiftEnd.set(`${s.id}|${sh.id}`, sh.end);
  }

  const people = input.employees.map((employee): Person => {
    const commute = commuteOf.get(`${employee.id}|${employee.siteId}`) ?? null;
    const grants = grantsOf.get(employee.id) ?? [];
    const allocated = allocatedOf(grants, offers);
    const answer = answerOf.get(employee.id) ?? null;
    const declaredDays: Partial<Record<MainMode, number>> = {};
    // SV1: a winter mode takes its months' share of each commuting day (telework days stay telework).
    const winter = answer?.winter && answer.winter.months > 0 ? answer.winter : null;
    const wShare = winter ? Math.min(6, winter.months) / 12 : 0;
    for (const d of Object.values(answer?.week ?? {})) {
      if (!d || d.main === 'off') continue;
      if (winter && d.main !== 'telework' && d.main !== winter.mode) {
        declaredDays[d.main] = (declaredDays[d.main] ?? 0) + 1 - wShare;
        declaredDays[winter.mode] = (declaredDays[winter.mode] ?? 0) + wShare;
      } else declaredDays[d.main] = (declaredDays[d.main] ?? 0) + 1;
    }
    const wp = employee.workPattern;
    const start = (wp.shiftId && shiftStart.get(`${employee.siteId}|${wp.shiftId}`)) || wp.start;
    const end = (wp.shiftId && shiftEnd.get(`${employee.siteId}|${wp.shiftId}`)) || wp.end;
    const holdsPermit = allocated === 'permit' || allocated === 'carpoolPermit';
    let drives: boolean;
    if (holdsPermit) drives = true;
    else if (answer) {
      const work = Object.values(declaredDays).reduce((a, x) => a + (x ?? 0), 0) - (declaredDays.telework ?? 0);
      const car = (declaredDays.carAlone ?? 0) + (declaredDays.carpool ?? 0);
      drives = work > 0 && car * 2 >= work;
    } else drives = !!commute && commute.segment === 'noAlternative' && allocated !== 'ptSubsidy' && allocated !== 'bikeSubsidy';
    return { employee, commute, grants, allocated, holdsPermit, answer, declaredDays, start, end, drives, shiftBufferMin: input.config.shiftArrivalBufferMin ?? SHIFT_ARRIVAL_BUFFER_MIN };
  });
  const shared = input.audience === 'shared';
  return { input, config: input.config, opts, minGroup: shared ? Math.max(1, input.config.privacyThreshold) : 1, ids: !shared, people, byId: new Map(people.map((p) => [p.employee.id, p])) };
}

/**
 * How far PT misses the working day, in minutes; positive = it misses. The way in (first PT arrival
 * after the start) and, when recorded, the way home (first PT leaving later than the end; none that
 * evening = a whole day), the larger of the two (Cyprien 14 Dec). Null without a record.
 */
export function shiftGapOf(commute: CommuteRecord | null, start: ClockTime, end?: ClockTime, bufferMin: number = SHIFT_ARRIVAL_BUFFER_MIN): number | null {
  if (!commute) return null;
  // On site `bufferMin` before the start, as the round rules count it (C1 shiftArrivalBufferMin).
  const wayIn = commute.firstPtArrival ? minutesOf(commute.firstPtArrival) - (minutesOf(start) - bufferMin) : 24 * 60; // no PT at all in the morning
  const home = end ? homeGap(commute, end) : null;
  return home === null ? wayIn : Math.max(wayIn, home);
}

export function shiftGapMin(p: Person): number | null {
  return shiftGapOf(p.commute, p.start, p.end, p.shiftBufferMin);
}

/** Park and Rail is useful: a short drive to the station and a train that beats PT by enough. */
export function parkRailUsefulOf(r: CommuteRecord | null, o: InsightsOptions = DEFAULT_INSIGHTS_OPTIONS): boolean {
  if (!r?.parkRail || !r.modes.parkRail) return false;
  const pt = r.modes.pt?.minutes ?? Infinity;
  return r.parkRail.driveMin <= o.parkRail.maxDriveMin && r.modes.parkRail.minutes <= pt - o.parkRail.minSavingMin;
}

export function parkRailUseful(p: Person, o: InsightsOptions): boolean {
  return parkRailUsefulOf(p.commute, o);
}

/** The end of the working day: the shift's end for shift workers, else the usual departure. */
export function endOf(e: Employee, sites?: Site[]): ClockTime {
  const sh = e.workPattern.shiftId ? sites?.find((s) => s.id === e.siteId)?.shifts.find((x) => x.id === e.workPattern.shiftId) : undefined;
  return sh?.end ?? e.workPattern.end;
}

/** The start of the working day: the shift's start for shift workers, else the usual arrival. */
export function startOf(e: Employee, sites?: Site[]): ClockTime {
  const sh = e.workPattern.shiftId ? sites?.find((s) => s.id === e.siteId)?.shifts.find((x) => x.id === e.workPattern.shiftId) : undefined;
  return sh?.start ?? e.workPattern.start;
}

/**
 * The access, corporate and holding values a finder rule reads. The allocation engine (W2) owns
 * the full evaluator; finders only need these fields, so they are read here directly.
 */
export function valueOf(field: RuleField, p: Person, o: InsightsOptions, zone?: CompanyConfig['exclusionZone']): number | string | boolean | null {
  const r = p.commute;
  const e = p.employee;
  switch (field) {
    case 'carMin': return r?.modes.car?.minutes ?? null;
    case 'ptMin': return r?.modes.pt?.minutes ?? null;
    case 'ptCarRatio': return ptCarRatioOf(r);
    case 'ptChanges': return r?.modes.pt?.changes ?? null;
    case 'parkRailExists': return r ? parkRailUseful(p, o) : null;
    case 'bikeKm': return r?.modes.bike?.km ?? r?.modes.ebike?.km ?? null;
    case 'ebikeMin': return r?.modes.ebike?.minutes ?? null;
    case 'bikeClimbM': return r?.bikeClimbM ?? null;
    case 'homeKm': return r?.homeKm ?? null;
    case 'outsideExclusionZone': return outsideZone(r, zone);
    case 'shiftGapMin': return shiftGapMin(p);
    case 'ptConnections': return ptConnectionsOf(r)?.count ?? null;
    case 'walkMin': return r?.modes.walk?.minutes ?? null;
    case 'segment': return r?.segment ?? null;
    case 'siteId': return e.siteId;
    case 'department': return e.department;
    case 'grade': return e.hr.grade;
    case 'seniorityYears': return e.hr.seniorityYears;
    case 'contractPct': return e.contractPct;
    case 'onCall': return e.hr.onCall;
    case 'shiftWork': return e.hr.shiftWork;
    case 'companyCar': return e.hr.companyCar;
    case 'reducedMobility': return !!e.declared.reducedMobility;
    case 'dependants': return e.declared.dependants ?? 0;
    case 'carpoolConfirmed': return !!e.declared.carpoolPartnerIds?.length;
    case 'businessCarUse': return !!e.declared.businessCarUse;
    case 'hasPlate': return !!e.declared.plates?.length;
    case 'drivingLicence': return licenceValid(e);
    case 'holdsPermit': return p.holdsPermit;
    case 'holdsPtSubsidy': return p.allocated === 'ptSubsidy';
    case 'holdsBudget': return p.allocated === 'budget';
    case 'isCarpoolPassenger': return p.grants.some((g) => g.crewRole === 'passenger');
  }
}

/** The best option per person from the commute record (A10 "modelled"), as a survey mode. */
export function modelledMode(p: Person, o: InsightsOptions): MainMode | null {
  const r = p.commute;
  if (!r) return null;
  if (r.modes.walk && r.modes.walk.minutes <= o.walkMaxMin) return 'walk';
  if (r.segment === 'goodPt') return 'pt';
  if (r.segment === 'cycling') return (r.modes.bike?.km ?? Infinity) <= o.bike.bikeKm ? 'bike' : 'ebike';
  return parkRailUseful(p, o) ? 'parkRail' : 'carAlone';
}
