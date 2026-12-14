/**
 * Formats of the demo data in data/demo/ (plan, "What W0 fixes").
 *
 * The synthetic generator (data/demo/synth.ts) writes every file; the environment thread (W1)
 * later replaces them with files of the same shape recorded from the live stack. Fields added
 * later are optional. Every file says where it comes from in `source`.
 */
import type { CompareResult } from '@pareto/engine/types';
import type { TripFare, TripsAnswer } from '@pareto/paths/types';
import type {
  BusinessTrip,
  DamageReport,
  DrivingLicence,
  ExpenseClaim,
  FleetBooking,
  FleetVehicle,
  Place,
  PtPass,
  VehicleBlock,
  Contact,
  AddressChangeRequest,
  AddressAsk,
  HomeAddress,
  CarpoolCrew,
  Closure,
  Notification,
  OutboxEmail,
  CarpoolProfile,
  Booking,
  CarPark,
  ClockTime,
  Company,
  DeskUser,
  Employee,
  EmployeeId,
  ExclusivityGroup,
  Grant,
  IsoDate,
  IsoDateTime,
  LatLon,
  Offer,
  ParkingRequest,
  PayrollMonth,
  PersonaId,
  Release,
  Round,
  RoundPolicy,
  SavedRule,
  Segment,
  Site,
  SiteId,
  SpacePool,
  SurveyAnswer,
  SurveyCampaign,
  TimeWindow,
  Vehicle,
} from './types.js';

/** "synthetic": made up by data/demo/synth.ts; "recorded": from the live stack (W1). */
export type FixtureSource = 'synthetic' | 'recorded';

export interface FixtureHeader {
  source: FixtureSource;
  /** When and with what it was made: generator version, or data release and timetable year. */
  generatedAt: IsoDateTime;
  generator: string;
  /** Free notes, e.g. the timetable year or the MOTIS data release of a recording. */
  notes?: string;
}

/** data/demo/company.json: the demo client and how it is set up. */
export interface CompanyFile extends FixtureHeader {
  company: Company;
  sites: Site[];
  carParks: CarPark[];
  pools: SpacePool[];
  offers: Offer[];
  exclusivityGroups: ExclusivityGroup[];
  roundPolicies: RoundPolicy[];
  savedRules: SavedRule[];
  deskUsers: DeskUser[];
  /** The demo's "today": the clock starts here (Wednesday 9 December 2026; the mockups say Tuesday, the calendar says Wednesday). */
  demoToday: IsoDate;
}

/** data/demo/employees.json: the staff list, as the desk would upload it after geocoding. */
export interface EmployeesFile extends FixtureHeader {
  companyId: string;
  employees: Employee[];
  /** The six personas, by the role they play in the demo story. */
  personas: Record<PersonaId, EmployeeId>;
}

/**
 * data/demo/profiles.json (K5): what employees declare about how they travel (vehicles, carpool
 * opt-in), kept apart from the HR staff list, which is uploaded (or recorded) as a whole. The
 * loaders merge it into `Employee.vehicles` and `Employee.carpool` with `withProfiles`.
 */
export interface EmployeeProfile {
  employeeId: EmployeeId;
  vehicles?: Vehicle[];
  carpool?: CarpoolProfile;
}

export interface ProfilesFile extends FixtureHeader {
  profiles: EmployeeProfile[];
}

/** The staff list with each person's declared profile; absent file = unchanged. */
export function withProfiles(file: EmployeesFile, profiles: ProfilesFile | null | undefined): EmployeesFile {
  if (!profiles) return file;
  const by = new Map(profiles.profiles.map((p) => [p.employeeId, p]));
  return {
    ...file,
    employees: file.employees.map((e) => {
      const p = by.get(e.id);
      return p ? { ...e, ...(p.vehicles ? { vehicles: p.vehicles } : {}), ...(p.carpool ? { carpool: p.carpool } : {}) } : e;
    }),
  };
}

/**
 * data/demo/employment.json (T13): HR's first and last working days for joiners and leavers, kept
 * apart from the recorded staff list. The loaders merge it into `Employee.employment` with
 * `withEmployment`. `story` says why the demo picked the person (for the scenario script).
 */
export interface EmploymentFile extends FixtureHeader {
  employment: { employeeId: EmployeeId; from?: IsoDate; to?: IsoDate; story?: string }[];
  /** P8: internal phone numbers (`Employee.internalPhone`), by employee. */
  phones?: Record<EmployeeId, string>;
  /** Dashboard: work mobiles (`Employee.mobilePhone`), about half the staff. */
  mobiles?: Record<EmployeeId, string>;
}

/** The staff list with joiners' and leavers' dates; absent file = unchanged. */
export function withEmployment(file: EmployeesFile, employment: EmploymentFile | null | undefined): EmployeesFile {
  if (!employment) return file;
  const by = new Map(employment.employment.map((x) => [x.employeeId, x]));
  const phones = employment.phones ?? {};
  const mobiles = employment.mobiles ?? {};
  return {
    ...file,
    employees: file.employees.map((e) => {
      const x = by.get(e.id);
      const phone = phones[e.id];
      const mobile = mobiles[e.id];
      const out = phone || mobile ? { ...e, ...(phone ? { internalPhone: phone } : {}), ...(mobile ? { mobilePhone: mobile } : {}) } : e;
      return x ? { ...out, employment: { ...(x.from ? { from: x.from } : {}), ...(x.to ? { to: x.to } : {}) } } : out;
    }),
  };
}

/** Ways to commute a commute record has figures for. */
export type CommuteMode = 'pt' | 'car' | 'bike' | 'ebike' | 'parkRail' | 'walk';

export interface ModeFigures {
  /** Door to door at the site's arrival window, typical trip. */
  minutes: number;
  /** PT changes (0 for street modes). */
  changes: number;
  /** One way, km travelled (not straight line). */
  km: number;
  /** Full yearly cost for the person: passes, fuel and wear, parking; CHF. */
  yearlyChf: number;
  co2KgPerYear: number;
}

/** A zone pass as Pareto prices it: "Mobilis, zones 11 12 19 64, CHF 1305 a year". */
export interface ParetoZonePass {
  network: string;
  zones: string[];
  yearlyChf: number;
}

/** One P+Rail option: drive to the station, then the train; door to door and the full yearly cost. */
export interface ParkRailOption {
  station: string;
  driveMin: number;
  minutes: number;
  yearlyChf: number;
  /** Zones of the pass from the station, when Pareto priced one. */
  zones?: number;
  location: LatLon;
}

/**
 * data/demo/commutes.json: one record per employee and site (a new type; what Prism gives per
 * person, plus Pareto's yearly cost and CO2). Read by rules, tiers, finders and the screens.
 */
export interface CommuteRecord {
  employeeId: EmployeeId;
  siteId: SiteId;
  arrivalWindow: TimeWindow;
  /** Straight line, home to site. */
  homeKm: number;
  /** null when the mode does not apply (walk over 45 min, no P+Rail station near). */
  modes: Record<CommuteMode, ModeFigures | null>;
  /** PT door-to-door time over car door-to-door time. */
  ptCarRatio: number;
  segment: Segment;
  /** First PT arrival at the site in the morning; null when there is none. */
  firstPtArrival: ClockTime | null;
  /**
   * The way home (Cyprien 14 Dec: the tool only looked at the way in): the first PT trip leaving the
   * site after the end of the day (`departure`, door-to-door `minutes`, `changes`), from a search
   * leaving at the end (record.ts). null = no PT home that evening; absent = not recorded yet (the
   * rules then read the way in only).
   */
  ptHome?: { departure: ClockTime; minutes: number; changes: number } | null;
  /** Climb on the way, metres (home to site; the climb home is in `bikeClimbHomeM`). */
  bikeClimbM: number;
  bikeClimbHomeM?: number;
  /** P+Rail: the station the car is left at and the drive to it. */
  parkRail?: { station: string; driveMin: number; location: LatLon } | null;
  /** Every P+Rail option Pareto found (up to 3 stations, fastest first). Absent in older recordings. */
  parkRails?: ParkRailOption[];
  /** The zone pass Pareto prices the PT option with (network, zones). Absent in older recordings; null = no zone pass (GA, route). */
  ptPass?: ParetoZonePass | null;
  /** Simplified car route for carpool matching: [lon, lat] pairs, under ~30 points. */
  carRoute: { coordinates: [number, number][]; km: number; minutes: number };
  /** Hectare of the home (LV95 corner key as Prism names it: e*100000+n in 100 m units). */
  hectare?: number;
  /**
   * The last leg of the PT trip to the site (from Prism's per-person PT route), for the
   * last-mile shuttle finder: the stop it starts at, walk or vehicle, its minutes and, for a
   * vehicle, how often it runs. Optional: synthetic records have none, W1 records it.
   */
  ptLastLeg?: { from: string; mode: 'walk' | 'bus' | 'tram' | 'metro' | 'rail'; minutes: number; headwayMin?: number } | null;
  /**
   * PT arrivals at the site around the arrival window, local clock times (C2), from a Paths
   * "arrive by" search over the window (record.ts `pt-arrivals`). Absent: not recorded yet, the
   * count is estimated from `ptLastLeg.headwayMin` (see `ptConnectionsOf`).
   */
  ptArrivals?: ClockTime[];
  /** When the figures were fetched and whether from the saved recording or live (T9). Absent = saved with the fixtures. */
  fetchedAt?: IsoDateTime;
  source?: 'saved' | 'live';
}

export interface CommutesFile extends FixtureHeader {
  /** The timetable year and the date the figures are for. */
  timetableYear: number;
  referenceDate: IsoDate;
  records: CommuteRecord[];
}

/**
 * data/demo/hectares-<site>.json: Prism's layers for one site, cut to what the insights map
 * (A9) shows. Columns, one entry per hectare, same order in every column.
 */
export interface HectaresFile extends FixtureHeader {
  siteId: SiteId;
  arrivalWindow: TimeWindow;
  cellM: 100;
  /** Hectares within this distance of the site. */
  radiusKm: number;
  /** LV95 centre of each hectare. */
  e: number[];
  n: number[];
  /** Residents (STATPOP), for the "everyone" layer. */
  residents: number[];
  /** Door-to-door minutes from the hectare to the site; -1 = not reachable within the limit. */
  pt: number[];
  car: number[];
  bike: number[];
  ebike: number[];
  parkRail: number[];
  /** Fare zone count from the hectare, and the yearly pass price for it (CHF). */
  zones: number[];
  passChf: number[];
  /** P+Rail and P+R car parks shown as cards ("saves 5 min"). */
  parks: { id: string; name: string; lat: number; lon: number; kind: 'parkRail' | 'cityParkRide'; spaces?: number; savesMin?: number }[];
}

/** data/demo/trips/<persona>-<date>.json: a Paths answer for the persona's home to their site. */
export interface TripFile extends FixtureHeader {
  persona: PersonaId;
  employeeId: EmployeeId;
  date: IsoDate;
  /** What was asked: arrive by the site's window start. */
  query: { from: LatLon; to: LatLon; time: string; arriveBy: boolean };
  answer: TripsAnswer;
}

/** data/demo/pareto/<persona>.json: Pareto's comparison for the persona. */
export interface ParetoFile extends FixtureHeader {
  persona: PersonaId;
  employeeId: EmployeeId;
  result: CompareResult;
}

/**
 * data/demo/seed.json: a light starting state so the screens show something before the parking
 * API (W3) simulates a year of history: requests, grants, the 2027 yearly round, a few weeks of
 * bookings and releases, survey answers. W3 replaces it with its own seed.
 */
export interface SeedFile extends FixtureHeader {
  requests: ParkingRequest[];
  grants: Grant[];
  rounds: Round[];
  bookings: Booking[];
  releases: Release[];
  survey: SurveyAnswer[];
  /** Commute survey campaigns (desk). */
  surveys?: SurveyCampaign[];
  /** Address changes waiting for or decided by the desk (T8). Absent = none. */
  addressChanges?: AddressChangeRequest[];
  /** B8 (AG7): open and answered asks to confirm a home. Absent = none. */
  addressAsks?: AddressAsk[];
  /**
   * B8 (AG7): homes as the stories need them (a wrong pin, a corrected typo), over the recorded
   * employees.json, which is never edited. The API and the mock apply them when they load.
   */
  homes?: Record<EmployeeId, HomeAddress>;
  /** Driver-led carpool crews (K0 type; K5 seeds them, K2's API loads them). Absent = none. */
  crews?: CarpoolCrew[];
  /** P7: payroll months HR already closed (lines frozen when the demo loads). Absent = none. */
  payrollMonths?: PayrollMonth[];
  /** Calls and e-mails the desk logged (P2). Absent = none. */
  contacts?: Contact[];
  /** Car park closures with dates (P6). Absent = none. */
  closures?: Closure[];
  /** P5: news already sent to the personas, and their e-mails. Absent = none. */
  notifications?: Notification[];
  outbox?: OutboxEmail[];
}

/**
 * F0: data/demo/fleet.json: pool vehicles, places, and the fleet and trip history (F1 writes it with
 * data/demo/fleet.ts). The API seeds the fleet collections from it; mock mode reads the same file.
 * Absent file = no fleet (a company without one).
 */
export interface FleetFile extends FixtureHeader {
  vehicles: FleetVehicle[];
  /** Company places (customers, suppliers) and a few saved by personas. */
  places: Place[];
  blocks: VehicleBlock[];
  bookings: FleetBooking[];
  damage: DamageReport[];
  trips: BusinessTrip[];
  claims: ExpenseClaim[];
  /** Employee extras the seed puts on `Employee.ptPass` and `Employee.licence`. */
  passes?: Record<EmployeeId, PtPass>;
  licences?: Record<EmployeeId, DrivingLicence>;
}

/**
 * F0: data/demo/business-trips/<fromId>--<placeId>.json: a Paths answer for a trip for work, out
 * and back, with direct car and bike, and NOVA fares per connection (F3 records them on Cyprien's
 * WSL). `fromId` is a site id or `home-<employeeId>`. Times are UTC like every Paths answer.
 */
export interface BusinessTripFile extends FixtureHeader {
  fromId: string;
  placeId: string;
  date: IsoDate;
  query: { from: LatLon; to: LatLon; time: string; arriveBy: boolean; returnAt?: string };
  /** Outbound: PT connections in `trips`, car and bike in `direct`. */
  out: TripsAnswer;
  /** Back (leave the place at `returnAt`). */
  back?: TripsAnswer;
  /** Per Paths trip id: half-fare and full fare by class (NOVA), and the price per ride when known (pass coverage). */
  fares: Record<string, { halfFare?: TripFare; full?: TripFare; legs?: { from: string; to: string; line?: string; zones?: string[]; second: number; first?: number; halfFare: boolean }[] }>;
}

/** H2: data/demo/prism-<site>.json.gz once read: the recorded header and Prism's field. */
export interface PrismFile {
  source: 'recorded';
  generatedAt: string;
  generator: string;
  notes?: string;
  siteId: SiteId;
  field: import('@pareto/reach/types').Field;
}

/** Every fixture, loaded. Trips and comparisons are keyed by persona (and date). */
/** A PT trip door to door (R1 routing): minutes, changes, arrival at the site (local clock). */
export interface PtAt {
  minutes: number;
  changes: number;
  arrival: ClockTime;
}

/**
 * data/demo/routing.json (R1, engines doc 14 Dec): what the routing engines measure for the
 * insights beyond the commutes, recorded on the WSL by `record.ts routing`. Optional: without it
 * the insights keep their geometry.
 */
export interface RoutingFile extends FixtureHeader {
  referenceDate: IsoDate;
  /**
   * Rush-hour car minutes and km between two places (Valhalla matrix): `from`/`to` are an
   * employee id (their home, or their declared pick-up point when they opted in to carpooling) or
   * `site:<siteId>`. Only the pairs the carpool insight asks about: a driver to a rider on the way,
   * riders to the site, and riders of the same driver to each other.
   */
  car: { from: string; to: string; min: number; km: number }[];
  /**
   * PT at other starts, per person (MOTIS, arriving by): `early` 30 min before their start,
   * `late` 30 min after (R5 flexible start); `at0800` arriving by 08:00 for people who start
   * outside 07:30-08:30 (R4: far, or the shift time). null = no PT trip.
   */
  ptAt: Record<EmployeeId, { early?: PtAt | null; late?: PtAt | null; at0800?: PtAt | null }>;
  /**
   * R3 stations a shuttle could serve: the last train stops of the staff's PT trips near each site.
   * Train arrivals there in the morning (05:00-10:00) and departures in the evening (15:00-24:00),
   * local clock; the drive station to site and back at rush hour (Valhalla).
   */
  stations: { siteId: SiteId; name: string; location: LatLon; driveMin: number; driveKm: number; arrivals: ClockTime[]; departures: ClockTime[] }[];
}

export interface Fixtures {
  company: CompanyFile;
  employees: EmployeesFile;
  commutes: CommutesFile;
  seed: SeedFile;
  /** Loaded on demand: they are large or many. */
  hectares(siteId: SiteId): Promise<HectaresFile | null>;
  trip(persona: PersonaId, date: IsoDate): Promise<TripFile | null>;
  pareto(persona: PersonaId): Promise<ParetoFile | null>;
  /** F0: the fleet file; null when the demo has no fleet. Optional so older loaders compile. */
  fleet?: FleetFile | null;
  /** H2: Prism's whole field of a site (data/demo/prism-<site>.json.gz, recorded on the live stack); Node only. */
  prism?(siteId: SiteId): Promise<PrismFile | null>;
  /** R1: measured figures for the insights (data/demo/routing.json); null or absent = geometry. */
  routing?: RoutingFile | null;
  /** F0: a recorded business trip answer (data/demo/business-trips/<fromId>--<placeId>.json). */
  businessTrip?(fromId: string, placeId: string): Promise<BusinessTripFile | null>;
}

/** The demo dates trips are recorded for: the demo's today and the next working day. */
export const DEMO_DATES: IsoDate[] = ['2026-12-09', '2026-12-10'];

export const PERSONAS: PersonaId[] = ['badPt', 'couldSwitch', 'reducedMobility', 'earlyShift', 'carpool', 'cyclist'];

/**
 * Hours a year per option from its minutes and the trips a year (Pareto's own formula). The
 * recordings shortened the car's minutes (own space instead of Pareto's parking search) but kept
 * Pareto's hours, so the car read 29 min and 314 h. Applied when a Pareto file is loaded.
 */
export function withConsistentHours(f: ParetoFile): ParetoFile {
  const trips = f.result.stamp.tripsPerYear;
  if (!trips) return f;
  return { ...f, result: { ...f.result, options: f.result.options.map((o) => ({ ...o, hoursPerYear: Math.round((o.durationMin * trips) / 60) })) } };
}
