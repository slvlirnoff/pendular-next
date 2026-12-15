/**
 * Pendular, the parking tool: domain types.
 *
 * Eight objects carry the product (spec, "Concepts and data model"): company, site, car park,
 * space pool, employee, offer, request, grant. Around them: allocation rounds and their tiers,
 * daily bookings and releases, and ledger lines for payroll and finance.
 *
 * Plain data only: no class, no Date (times are strings), so the same objects travel over HTTP,
 * sit in JSON fixtures and in the memory store. Every value marked (guess) in the spec is a
 * setting in `CompanyConfig`, not a constant.
 */
import type { LatLon, TimeWindow, Weekday } from '@pareto/engine/types';
import type { DrivingLicence, PtPass, TravelPolicy, BusinessTripId, ClaimId, FleetBookingId } from './fleet/types.js';
import type { CommuteRecord } from './fixtures.js';
import type { AuditConfig } from './contract/audit.js';

export type { LatLon, TimeWindow, Weekday };
/** F0: fleet, business trips and claims (src/fleet/types.ts). */
export * from './fleet/types.js';

/** "YYYY-MM-DD", local date at the site. */
export type IsoDate = string;
/** ISO 8601 with offset, e.g. "2026-12-09T15:00:00+01:00". */
export type IsoDateTime = string;
/** "HH:MM", local wall-clock time. */
export type ClockTime = string;
/** "YYYY-MM". */
export type IsoMonth = string;
/** Swiss francs. Positive or negative as each field says. */
export type Chf = number;

export type Lang = 'fr' | 'de' | 'it' | 'en';
/** A text the employee or the desk reads, in the company's languages (French is the fallback). */
export type Localized = Partial<Record<Lang, string>> & { fr: string };

export type Id = string;
export type CompanyId = Id;
export type SiteId = Id;
export type CarParkId = Id;
export type PoolId = Id;
/** Pseudonymous HR id, e.g. "E-0412". */
export type EmployeeId = Id;
export type OfferId = Id;
export type RequestId = Id;
export type GrantId = Id;
export type RoundId = Id;
export type TierId = Id;
export type BookingId = Id;
export type ReleaseId = Id;
export type DeskUserId = Id;
export type SlotTypeId = Id;
export type AddressChangeId = Id;
export type FileId = Id;
/** Carpool crew (K0). */
export type CrewId = Id;
/** A message on a request (X0, filled by T18). */
export type MessageId = Id;
/** A monthly quota shared by several offers (X0). */
export type QuotaGroupId = Id;

/**
 * A text the screen translates: an i18n key and its parameters, e.g.
 * `{ key: 'inbox.why.appeal', params: { excerpt: 'My shift starts at 06:00' } }`. The app owning
 * the screen holds the EN/FR/DE/IT strings; `fallback` is English for logs and old clients.
 */
export interface TextRef {
  key: string;
  params?: Record<string, string | number>;
  fallback?: string;
}

// ---------------------------------------------------------------------------------------------
// Company, sites, car parks, pools
// ---------------------------------------------------------------------------------------------

/** Settings lock (audit Q11, Cyprien 10 Dec): frozen settings need a reason per change; open ones carry the opening reason. */
export interface SettingsLock {
  state: 'open' | 'frozen';
  at?: IsoDateTime;
  by?: string;
  /** Why they were opened (or frozen). */
  reason?: string;
}

/** Every (guess) of the spec, as a setting with the demo's default (see data/demo/company.json). */
export interface Company {
  /** Audit Q11: the settings lock; absent = open until a round is published, then frozen. */
  settingsLock?: SettingsLock;
  id: CompanyId;
  name: string;
  legalEntities: string[];
  /** First month of the fiscal year, 1 = January. */
  fiscalYearStartMonth: number;
  currency: 'CHF';
  languages: Lang[];
  timezone: string;
  /**
   * The one company configuration (X0; C1 made it the only source, T16 edits it). Read it with
   * `companyConfigOf` (config.ts), which fills what a company left out with the tool defaults.
   */
  config?: CompanyConfig;
}

/**
 * A bookable slot of a day (T6): a named time window from the company's one slot list
 * (`CompanyConfig.slotTypes`). Capacity is counted in the time segments between slot edges, so a
 * night-shift booking and an afternoon booking can share one space.
 */
export interface SlotType {
  id: SlotTypeId;
  label: Localized;
  from: ClockTime;
  /** `to <= from`: the slot ends the next day (night shift); it is booked on its start date. */
  to: ClockTime;
  /** What it counts against the monthly quota and the release credit: full day 1, half day 0.5. */
  weight: number;
  /** Made from a site shift (`Site.shifts`, same id and hours): shown to that shift's workers only, unless `CompanyConfig.shiftSlotsOpenToAll`. */
  shiftId?: Id;
  /** Car parks that sell it; absent = every car park whose access hours cover it. */
  carParkIds?: CarParkId[];
  /**
   * A shift slot bookable by anyone, not only that shift's workers (Cyprien 10 Dec: per slot, was
   * `CompanyConfig.shiftSlotsOpenToAll`). Absent = the company value.
   */
  openToAll?: boolean;
}

export interface Shift {
  id: Id;
  name: Localized;
  /** When the employee must be on site, and when they leave. */
  start: ClockTime;
  end: ClockTime;
  weekdays: Weekday[];
}

export interface Site {
  id: SiteId;
  name: string;
  address: string;
  location: LatLon;
  openingHours: TimeWindow;
  /** The arrival window commutes are computed for (Prism and Pareto). */
  arrivalWindow: TimeWindow;
  shifts: Shift[];
  /**
   * B5 (QW6): who to call when the barrier or a badge does not work (reception or the barrier
   * desk), and when they answer. Shown in the employee app (Today, Messages, a report).
   */
  helpLine?: { phone: string; hours?: string };
}

export type CarParkKind = 'owned' | 'rented' | 'external';

export interface CarPark {
  id: CarParkId;
  siteId: SiteId;
  name: string;
  address: string;
  location: LatLon;
  kind: CarParkKind;
  accessHours: TimeWindow | '24h';
  totalSpaces: number;
  /** Walk from the car park to the site's door. */
  walkToSiteMin: number;
  /** Shown on the setup card ("Released yearly spaces join the occasional pool for that day."). */
  notes?: string;
  /**
   * The slots this car park sells (Cyprien 10 Dec: slots belong to the car park). A slot with
   * `shiftId` takes its hours from that shift of the car park's site. Absent = the company list
   * (`CompanyConfig.slotTypes`). The engine reads the merged list: `withPlaceSlots()`.
   */
  slots?: SlotType[];
}

export type PoolCategory =
  | 'yearly'
  | 'occasional'
  | 'visitor'
  | 'carpool'
  | 'reducedMobility'
  | 'ev'
  | 'motorbike'
  | 'bike'
  | 'reserve'
  /** F1: spaces held by pool vehicles (cars and vans of the fleet); always taken, never booked. */
  | 'fleet';

/**
 * What a pool is for (K0). `category` mixes purpose and kind of space; `purpose` keeps the purpose
 * only, and what the spaces are goes in `features`. Absent = read from `category` by
 * `poolPurposeOf` (config.ts).
 */
export type PoolPurpose = 'yearly' | 'occasional' | 'visitor' | 'reserve' | 'carpool' | 'fleet';

/** What a space is (K0), independent of who it is for. One space can have several. */
export type SpaceFeature = 'ev' | 'accessible' | 'motorbike' | 'wide' | 'covered';

/** How many spaces of a pool have a feature (K0). Counts may overlap: an accessible space with a charger counts in both. */
export interface PoolFeatureCount {
  feature: SpaceFeature;
  spaces: number;
  /** Charger power, for `ev`. */
  kw?: number;
  /** Which named spaces have it, when the pool names them. */
  namedSpaces?: string[];
}

/**
 * What happens to a pool's spaces of one feature (accessible, EV…) when nobody with that need
 * takes them (K0, reworded after Cyprien, 10 Dec). It only ever concerns those featured spaces,
 * never the rest of the pool:
 * - `general`: ordinary spaces of the pool. People with the need get them first; whatever is left
 *   goes to anyone the pool serves (the yearly round for a yearly pool, the daily round for an
 *   occasional pool, visitors for a visitor pool). Default for EV, wide and covered.
 * - `daily`: kept out of the pool's yearly round (only people with the need hold them); on a day
 *   nobody holds one, the daily round books it like any space, in rank order (people with the
 *   need are put on it first among those granted; nobody jumps the ranking, Cyprien 11 Dec).
 * - `keep`: kept free for people with the need, in every round. Default for accessible and motorbike.
 */
export type UnusedGoesTo = 'keep' | 'daily' | 'general';

export interface SpacePool {
  id: PoolId;
  carParkId: CarParkId;
  /**
   * Older data mixed purpose and kind of space here. New pools use the purposes only
   * (yearly, occasional, visitor, carpool, reserve, fleet; motorbike and bike for two-wheelers);
   * `reducedMobility` and `ev` pools are read as features of the site's yearly pool (10 Dec).
   */
  category: PoolCategory;
  spaces: number;
  /** Named spaces ("-2/105") when the pool has them. */
  namedSpaces?: string[];
  /** K0: the purpose alone. Absent = from `category`. */
  purpose?: PoolPurpose;
  /** K0: what its spaces are ("258 of which 6 accessible and 14 EV"). */
  features?: PoolFeatureCount[];
  /**
   * @deprecated 10 Dec: reduced-mobility spaces are an `accessible` feature of a pool, kept free
   * by `unusedGoesTo.accessible: 'keep'`; nothing reads this any more.
   */
  restrictedTo?: Condition;
  /**
   * Per feature, what happens to that feature's spaces when nobody with the need takes them (see
   * `UnusedGoesTo`). Default: accessible and motorbike keep, the others general.
   */
  unusedGoesTo?: Partial<Record<SpaceFeature, UnusedGoesTo>>;
  /** K0: in the daily round, people passing this get the pool's featured spaces first (EV drivers, reduced mobility). */
  dailyFirst?: Partial<Record<SpaceFeature, Condition>>;
  /**
   * The whole pool (10 Dec): its spaces nobody holds or booked on a day can be booked in the daily
   * round, after the occasional pool and before released spaces. Default: on for yearly, carpool
   * and visitor pools (visitor since 14 Dec, less `keptForSameDay`), off for reserve pools (kept
   * for appeals; turn it on to lend). The occasional pool is the daily round's own; fleet pools never.
   */
  openToDaily?: boolean;
  /**
   * Visitor pools (Cyprien 14 Dec): spaces never lent to the daily round, so a visitor booked on the
   * day still finds one. Default: a quarter of the pool, rounded up.
   */
  keptForSameDay?: number;
}

// ---------------------------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------------------------

/** How well the home address was matched (spec, "Upload and geocoding"). */
export type GeocodeQuality = 'exact' | 'street' | 'locality' | 'failed';

export interface HomeAddress {
  address: string;
  postcode: string;
  town: string;
  /** Absent when geocoding failed. */
  location?: LatLon;
  quality: GeocodeQuality;
  /** Which geocoder gave the location (`employee`: the person placed or picked it, AG0). */
  geocoder?: 'swisstopo' | 'motis' | 'pelias' | 'desk' | 'employee' | 'synthetic';
  /**
   * AG1: why the match is doubtful, from the building register check and plausibility checks.
   * Absent or empty: nothing found against it.
   */
  doubts?: AddressDoubt[];
  /** AG0: who said this home is right, and when. A new address text (upload, move) drops it. */
  confirmed?: { by: 'employee' | 'desk' | 'hr'; at: IsoDateTime; userId?: string };
  /**
   * B2 (Y16): km between the point found and the centre of the postcode's town, when over the
   * limit (8 km): the address was likely matched to a street of the same name elsewhere. The
   * address waits in the fix queue like a town-only match (AG1: counts as the farFromTown doubt).
   */
  farFromTownKm?: number;
}

/**
 * AG1: why an address match is doubtful. postcode, houseNumber, noNumber, street, ambiguous: the
 * building register's candidate differs from the text on that field; fallback: the register had
 * nothing, another geocoder placed it; farFromTown: the point is far from the postcode's town.
 */
export type AddressDoubt = 'postcode' | 'houseNumber' | 'noNumber' | 'street' | 'ambiguous' | 'fallback' | 'farFromTown' | 'poBox' | 'abroad' | 'nearSite';

export interface WorkPatternHr {
  weekdays: Weekday[];
  /** Usual arrival and departure; a shift id when the person works shifts. */
  start: ClockTime;
  end: ClockTime;
  shiftId?: Id;
}

export interface HrFields {
  grade: string;
  seniorityYears: number;
  hiredOn: IsoDate;
  onCall: boolean;
  shiftWork: boolean;
  companyCar: boolean;
}

/** Declared by the employee; the desk checks each one before it counts. */
export interface DeclaredFields {
  reducedMobility?: boolean;
  dependants?: number;
  carpoolPartnerIds?: EmployeeId[];
  businessCarUse?: boolean;
  plates?: string[];
}

/** The six demo personas the screens start on (plan, W0 item 4). */
export type PersonaId = 'badPt' | 'couldSwitch' | 'reducedMobility' | 'earlyShift' | 'carpool' | 'cyclist';

export interface Employee {
  id: EmployeeId;
  firstName: string;
  lastName: string;
  email: string;
  language: Lang;
  siteId: SiteId;
  department: string;
  costCentre: string;
  /** 10 to 100. */
  contractPct: number;
  workPattern: WorkPatternHr;
  home: HomeAddress;
  hr: HrFields;
  declared: DeclaredFields;
  persona?: PersonaId;
  /**
   * Declared vehicles (K0); replaces `declared.plates`, which stays for older data. The kind is
   * declared and spot-checked like other declared fields; `seats` caps a carpool crew (seats - 1 passengers).
   */
  vehicles?: Vehicle[];
  /** Carpool opt-in (K0); absent = not open to carpooling, never listed to anyone. */
  carpool?: CarpoolProfile;
  /**
   * K4: the desk asked this person to opt in to carpooling (insights corridor nudge). The employee
   * app may show it as an invitation; it never names who else was asked.
   */
  carpoolNudge?: { at: IsoDateTime; by: DeskUserId; siteId: SiteId; corridorId: string; text?: Localized };
  /**
   * Employment dates (T13): `from` = a joiner's first working day, `to` = a leaver's last working
   * day (inclusive). Absent = employed for the whole demo period. Grants and requests end with `to`
   * (engine/employment.ts). `from` is optional so a leaver can be set without a known start.
   */
  employment?: { from?: IsoDate; to?: IsoDate };
  /** F0: the PT pass a refund leaves out (declared, or from the PT subsidy proof). Absent = not known yet. */
  ptPass?: PtPass;
  /** F0: driving licence the desk has seen (pool vehicles' `bookableBy` reads it). */
  licence?: DrivingLicence;
  /** D0 (P8): internal phone number, the one contact detail reception sees (from HR). */
  internalPhone?: string;
  /** Dashboard: work mobile number (from HR), for the desk's call link. Absent for about half the staff. */
  mobilePhone?: string;
  /** D0 (P5): how the person wants desk news by e-mail. Absent = `CompanyConfig.notifications.defaultEmail`. */
  notify?: { email: EmailPreference };
}

/** AG0: who started a change of home. */
export type AddressChangeOrigin = 'employee' | 'hr' | 'desk' | 'appeal' | 'ask' | 'upload';

/**
 * AG0: why an employee's correction waits for the mobility desk: a rule, tier or round result
 * changes from the corrected home, the register does not find the house, or the pin was moved
 * more than `CORRECTION_PIN_MAX_M` from the register's point.
 */
/** `employeeStated` (11 Dec): every employee's correction waits for the desk (an address the employee states is checked before it counts). */
export type CorrectionCheck = 'resultsChange' | 'notInRegister' | 'pinMoved' | 'employeeStated';

/**
 * AG3: the desk or HR asks the employee to confirm their home on the map (or give a more precise
 * address). Answered by confirming, correcting, or saying they are moving.
 */
export interface AddressAsk {
  id: Id;
  employeeId: EmployeeId;
  createdAt: IsoDateTime;
  by: DeskUserId;
  /** What the asker wrote ("Your house number is missing"). */
  text?: string;
  dueOn: IsoDate;
  status: 'open' | 'answered' | 'cancelled';
  remindedAt?: IsoDateTime;
  answeredAt?: IsoDateTime;
  answer?: 'confirmed' | 'corrected' | 'moving';
  /** The correction or move the answer made. */
  changeId?: AddressChangeId;
  /**
   * Who is asked (11 Dec): the employee (absent) or HR ("Ask HR": which address HR holds for this
   * person). A question to HR never reaches the employee.
   */
  to?: 'employee' | 'hr';
  /** What HR (or the employee, with "It is right") wrote back. */
  answerText?: string;
  /** The desk user who answered a question to HR. */
  answeredBy?: DeskUserId;
}

/**
 * The employee asks to change their home address (T8); the desk approves it, then the commute,
 * Prism, Pareto and Paths figures are fetched again (T9 refresh).
 */
export interface AddressChangeRequest {
  id: AddressChangeId;
  employeeId: EmployeeId;
  createdAt: IsoDateTime;
  /** The address held now and the one asked for, geocoded when it could be. */
  current: HomeAddress;
  requested: HomeAddress;
  /** The move date the employee gives; the new address counts from it. A correction: the day it was made. */
  effectiveOn: IsoDate;
  status: 'pending' | 'approved' | 'refused' | 'cancelled';
  /**
   * AG0: a move (true from `effectiveOn`) or a correction of the address on record (always true:
   * applies at once, rounds not yet published read it). Absent = move.
   */
  kind?: 'move' | 'correction';
  /** AG0: who started it. Absent = the employee (T8) or the desk (P9), as `decidedBy` says. */
  origin?: AddressChangeOrigin;
  /** AG3: the ask this answers. */
  askId?: Id;
  /** AG5: the appealed request the correction was made for. */
  appealOf?: RequestId;
  /** What the employee wrote with a correction ("the entrance is behind the mill"). */
  note?: string;
  /** AG0: why an employee's correction waits for the desk (pending only). */
  needsDesk?: CorrectionCheck[];
  /**
   * AG4: requests of a published round whose result would differ from the corrected home: each
   * went to the desk with inbox reason `addressCorrected` (never changed on its own).
   */
  reviews?: RequestId[];
  /**
   * The day the new home took effect (Cyprien, 10 Dec: on the move date). An approved change
   * without it waits for `effectiveOn`; the demo clock applies it when that day comes.
   */
  appliedOn?: IsoDate;
  /** The home the desk approved (its pin or address corrections included), kept until `appliedOn`. */
  approvedHome?: HomeAddress;
  /**
   * The commute from `approvedHome`, computed at approval (null: it could not be computed). Rounds
   * whose first day falls on or after `effectiveOn` read the person from this home and commute
   * (Cyprien, 10 Dec), before the clock applies the move.
   */
  approvedCommute?: CommuteRecord | null;
  decidedAt?: IsoDateTime;
  decidedBy?: DeskUserId;
  reason?: string;
  /** The desk moved the pin before approving. */
  fixedLocation?: LatLon;
  /**
   * Requests and grants whose rules may change with the new address, for the desk to see: when
   * asked, every open request and held grant; once approved, those sent to the desk to check
   * (rules no longer pass, or the address was waiting for a fix).
   */
  affects?: { requestIds: RequestId[]; grantIds: GrantId[] };
  /**
   * Run 5 C-01: on the desk's list of pending changes only, what the person holds today: grants
   * not ended and open requests (counted when the list is read, so it is never stale).
   */
  holds?: { grants: number; requests: number };
}

export type VehicleKind = 'car' | 'ev' | 'phev' | 'motorbike';

export interface Vehicle {
  plate: string;
  kind: VehicleKind;
  /** Seats including the driver; absent = 5 for a car, 2 for a motorbike. */
  seats?: number;
  /** Set when the desk checked the registration. */
  checkedAt?: IsoDateTime;
  /**
   * B3 (QW3): a temporary car (a partner's car this week) runs from `from` to `until`, both
   * included. On those days it is the person's car at the gate and reception, instead of the usual
   * one (one car a day). Absent: the usual car.
   */
  from?: IsoDate;
  until?: IsoDate;
}

// ---------------------------------------------------------------------------------------------
// Carpool (K0): opt-in profile, driver-led crew
// ---------------------------------------------------------------------------------------------

export type CarpoolRole = 'driver' | 'passenger' | 'either';

/** Where a passenger is picked up. The location is never shown to other employees. */
export interface PickUpPoint {
  kind: 'home' | 'station' | 'parkRide' | 'other';
  /** "Gare d'Echallens" for a station or P+R; absent for home. */
  name?: string;
  location?: LatLon;
}

/**
 * "I'm open to carpooling" (K0, K2 uses it, K3 edits it). Off by default; turning it off removes
 * the person from every match at once. Only opted-in colleagues of the same site see each other.
 */
export interface CarpoolProfile {
  optedIn: boolean;
  role: CarpoolRole;
  /** Seats offered to passengers, for a driver; at most the vehicle's seats - 1. */
  seatsOffered?: number;
  /** Plate of the vehicle used as a driver (one of `Employee.vehicles`). */
  plate?: string;
  days: Weekday[];
  /** Prefilled from the HR work pattern. */
  arrive: TimeWindow;
  depart: TimeWindow;
  pickUp: PickUpPoint;
  updatedAt: IsoDateTime;
}

/** A passenger in a crew (K0). */
export interface CrewPassenger {
  employeeId: EmployeeId;
  /** `asked`: the passenger asked the driver for a ride (10 Dec, "Ask to ride"); the driver answers. */
  state: 'asked' | 'invited' | 'confirmed' | 'declined' | 'left' | 'removed';
  invitedAt: IsoDateTime;
  /** From the match list, or by work email (only if the colleague opted in), or the passenger asked. */
  invitedVia: 'match' | 'email' | 'ask';
  answeredAt?: IsoDateTime;
  /** First day in the crew; the passenger's own permit ends the day before. */
  joinedOn?: IsoDate;
  /** R1 (K-04): the first day the passenger chose when asking or confirming (tomorrow at the earliest). */
  startOn?: IsoDate;
  /** Last day in the crew. */
  leftOn?: IsoDate;
  /** The passenger grant, once joined. */
  grantId?: GrantId;
  remindedAt?: IsoDateTime;
}

/**
 * A driver-led crew (K0, K2 runs it). The driver holds one carpool permit at the carpool rate;
 * passengers hold a passenger grant (no space). Granted once one passenger confirms; others
 * join later, up to the vehicle's seats - 1. When every passenger has left, `graceUntil` = +N days
 * (CompanyConfig.carpool.graceDays); after it the permit runs at the standard price.
 */
export interface CarpoolCrew {
  id: CrewId;
  driverId: EmployeeId;
  siteId: SiteId;
  /**
   * The driver's carpool permit request, and its grant once granted. Absent on a pending crew
   * (B4, Q1): colleagues asked a driver who has no carpool permit yet; the driver's one tap asks
   * for it with them aboard.
   */
  permitRequestId?: RequestId;
  grantId?: GrantId;
  plate?: string;
  /** Passenger seats: vehicle seats - 1. */
  seats: number;
  passengers: CrewPassenger[];
  status: 'forming' | 'active' | 'grace' | 'standardPrice' | 'ended';
  createdAt: IsoDateTime;
  graceUntil?: IsoDate;
  endedOn?: IsoDate;
  /**
   * B4 (QW7): days the driver does not drive (their carpool space released that day). Kept in
   * step with the driver's releases; passengers are told and come first for a day space then.
   */
  daysOff?: IsoDate[];
}

// ---------------------------------------------------------------------------------------------
// Rules: eligibility, tiers and finders share one rule type
// ---------------------------------------------------------------------------------------------

/** The three families of criteria (fairpark): computed access, HR fields, declared fields. */
export type RuleFamily = 'access' | 'corporate' | 'personal';

/** Computed from the employee's commute record for the site. */
export type AccessField =
  | 'carMin'
  | 'ptMin'
  | 'ptCarRatio'
  | 'ptChanges'
  | 'parkRailExists'
  | 'bikeKm'
  | 'ebikeMin'
  | 'bikeClimbM'
  | 'homeKm'
  /** C1: home outside the company's exclusion zone (CompanyConfig.exclusionZone): a walk to the site longer than maxWalkMin. */
  | 'outsideExclusionZone'
  /** Minutes between the first PT arrival and the shift start; positive = PT arrives too late. */
  | 'shiftGapMin'
  /** PT connections reaching the site in the arrival window (at least 60 min), C2; see `ptConnectionsOf`. */
  | 'ptConnections'
  /** Walk door to door, minutes; null when the walk is over 45 min (the record has none). */
  | 'walkMin'
  | 'segment';

export type CorporateField =
  | 'siteId'
  | 'department'
  | 'grade'
  | 'seniorityYears'
  | 'contractPct'
  | 'onCall'
  | 'shiftWork'
  | 'companyCar';

/** F0: `drivingLicence` = the desk has seen a valid driving licence (`Employee.licence`), for pool vehicles' `bookableBy`. */
export type PersonalField = 'reducedMobility' | 'dependants' | 'carpoolConfirmed' | 'businessCarUse' | 'hasPlate' | 'drivingLicence';

/** What the employee holds today, so a rule can say "holds a permit". */
/** `isCarpoolPassenger`: rides in a carpool crew (passenger grant, no space of their own). */
export type HoldingField = 'holdsPermit' | 'holdsPtSubsidy' | 'holdsBudget' | 'isCarpoolPassenger';

export type RuleField = AccessField | CorporateField | PersonalField | HoldingField;

export const RULE_FIELDS: Record<RuleField, RuleFamily | 'holding'> = {
  carMin: 'access',
  ptMin: 'access',
  ptCarRatio: 'access',
  ptChanges: 'access',
  parkRailExists: 'access',
  bikeKm: 'access',
  ebikeMin: 'access',
  bikeClimbM: 'access',
  homeKm: 'access',
  outsideExclusionZone: 'access',
  shiftGapMin: 'access',
  ptConnections: 'access',
  walkMin: 'access',
  segment: 'access',
  siteId: 'corporate',
  department: 'corporate',
  grade: 'corporate',
  seniorityYears: 'corporate',
  contractPct: 'corporate',
  onCall: 'corporate',
  shiftWork: 'corporate',
  companyCar: 'corporate',
  reducedMobility: 'personal',
  dependants: 'personal',
  carpoolConfirmed: 'personal',
  businessCarUse: 'personal',
  hasPlate: 'personal',
  drivingLicence: 'personal',
  holdsPermit: 'holding',
  holdsPtSubsidy: 'holding',
  holdsBudget: 'holding',
  isCarpoolPassenger: 'holding',
};

export type RuleOp = 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'neq' | 'in' | 'notIn' | 'between' | 'isTrue' | 'isFalse';

export type RuleValue = number | string | boolean | (number | string)[] | [number, number];

/** One test on one field, e.g. ptCarRatio gte 2.0. */
export interface Rule {
  field: RuleField;
  op: RuleOp;
  value?: RuleValue;
  /** As the desk wrote it, shown instead of a generated sentence when present. */
  label?: Localized;
}

/** Rules combined: an offer's eligibility is usually `{ all: [...] }`; a tier may use `any`. */
export type Condition = Rule | { all: Condition[] } | { any: Condition[] } | { not: Condition };

/** A rule saved from a finder or written by the desk, reusable in offers and tiers. */
export interface SavedRule {
  id: Id;
  name: Localized;
  condition: Condition;
  /** The finder it came from, if any. */
  finderId?: FinderId;
}

// ---------------------------------------------------------------------------------------------
// Offers and exclusivity
// ---------------------------------------------------------------------------------------------

export type OfferType =
  | 'yearlyPermit'
  | 'monthlyPermit'
  /**
   * A space for a set stay (medical certificate; process flows Q6, Cyprien 11 Dec). It takes a space
   * like a permit but is not one: its holder can still book days, releases give no credit, and an
   * upheld appeal grants it.
   */
  | 'temporaryPermit'
  | 'occasional'
  | 'carpool'
  | 'visitor'
  /** A day ticket for a motorbike space (Cyprien, 10 Dec): first come, for people who declared a motorbike. */
  | 'motorbike'
  | 'release'
  | 'ptSubsidy'
  | 'bikeSubsidy'
  | 'mobilityBudget'
  /**
   * JM task 2 (Cyprien 15 Dec 2026), business: a day at a car park for work (another site, or one's own
   * site to take a customer out). A day booking marked `work`: a reason or a trip, the cost centre pays,
   * outside the monthly days; same pools and the same never-over-capacity rule. First come.
   */
  | 'workDay'
  /** Business: ask the desk to add a customer or supplier place, with its cost centre, to the company's places. */
  | 'placeRequest'
  /** Operations: a taxi for a customer or a guest, booked by reception or the desk outside the tool; cost entered after the ride. */
  | 'taxi'
  /** Business or operations: a request the desk sets up with a title, help text and fixed fields (`requestFields`). */
  | 'genericRequest';

/**
 * JM task 2 (Cyprien 15 Dec 2026): what an offer is for. `commute`: what an employee gets for
 * themselves (spaces, days, subsidies; screens say "Offers"). `business`: for their job (work days,
 * places, other work requests; paid by a cost centre, never on payroll; screens say "Request types").
 * `operations`: done for someone else (visitors, taxis; the host's cost centre). Absent on an offer =
 * the default of its type (`categoryOf`, contract/categories.ts); a generic request says its own.
 */
export type OfferCategory = 'commute' | 'business' | 'operations';

/** The fixed fields a generic request can ask for (O9: switched on per offer; no form builder). */
export type RequestField = 'dates' | 'place' | 'estimatedCost' | 'costCentre' | 'file' | 'note';

/** The four allocation processes (spec, "Allocation processes and calendar"). */
export type ProcessKind = 'instant' | 'firstCome' | 'tieredRound' | 'deskReview';

export type PriceUnit = 'month' | 'day' | 'year' | 'oneOff' | 'free';

export interface OfferPrice {
  unit: PriceUnit;
  chf: Chf;
  /** Per car park when it differs ("CHF 80 to 150 per month, by car park"). */
  byCarPark?: Record<CarParkId, Chf>;
  /** Per slot (T6), when a slot does not cost the day price x its weight (a cheaper evening). */
  bySlot?: Record<SlotTypeId, Chf>;
  /** Half price, free, or charged to the host's cost centre. */
  note?: Localized;
}

export interface OfferSubsidy {
  /** Share of a purchase or pass, and a cap; or a fixed amount. */
  pct?: number;
  capChf?: Chf;
  fixedChf?: Chf;
  per: 'year' | 'month' | 'day' | 'purchase';
  /** "once per 3 years". */
  everyYears?: number;
  /** C1: caps per purchased item ("CHF 300 for a bike"); the item not named uses `capChf`. */
  itemCaps?: Partial<Record<ProofItem, Chf>>;
}

export interface OfferCalendar {
  /** Yearly round: opens, closes, runs; the permit period. */
  opensOn?: IsoDate;
  closesOn?: IsoDate;
  runsOn?: IsoDate;
  period: 'calendarYear' | 'anniversary' | 'month' | 'day' | 'oneOff';
  /** Monthly permits: day of the month requests open for the next month. */
  opensDayOfMonth?: number;
  /** Daily round: closes and runs at this time the working day before. */
  runsAt?: ClockTime;
}

export type DocumentKind = 'disabilityCard' | 'ptReceipt' | 'bikeInvoice' | 'shiftSchedule' | 'medicalCertificate' | 'other';

export interface Offer {
  id: OfferId;
  type: OfferType;
  /** JM task 2: commute, business or operations. Absent = the type's default (`categoryOf`). */
  category?: OfferCategory;
  /** JM task 2 (O9): the fields a generic request asks for, in order. Other types ignore it. */
  requestFields?: RequestField[];
  name: Localized;
  /** Shown to employees. */
  description: Localized;
  siteIds: SiteId[];
  carParkIds: CarParkId[];
  /** Slots it sells (T6); absent = the car park's non-shift slots, plus shift slots for that shift's workers. */
  slotIds?: SlotTypeId[];
  /** All must hold; null = everyone. */
  eligibility: Condition | null;
  exclusivityGroupId?: Id;
  price?: OfferPrice;
  subsidy?: OfferSubsidy;
  /**
   * The release offer's rules (Cyprien 10 Dec, was `CompanyConfig.release`): `partial` lets a person
   * release part of a day (a slot); `splitOnRebook` lets a released full day go out slot by slot.
   */
  releaseRules?: { partial: boolean; splitOnRebook: boolean };
  process: ProcessKind;
  calendar: OfferCalendar;
  /** Occasional days per month and person, per period; see `OfferQuota` (X0). */
  quota?: OfferQuota;
  documents: DocumentKind[];
  /** Fields the request form asks for. */
  declaredFields: PersonalField[];
  /** For a tiered round: the tier policy it is decided with. Changed in place (not a new version): it decides future rounds only. */
  roundPolicyId?: Id;
  /**
   * Company configuration review (Cyprien 10 Dec): a site's own tier policy for this offer's rounds
   * there (the daily rounds of that site's car parks). Absent site = `roundPolicyId`. Read it with `policyIdOf`.
   */
  roundPolicyBySite?: Partial<Record<SiteId, Id>>;
  active: boolean;
  /**
   * Versions (T7): an offer is never edited once it has requests (texts and `active` aside); a new
   * version replaces it for new requests from `validFrom`, while requests, grants and bookings keep
   * the version they were made under. The offer keeps its id: every version is an `OfferVersion`
   * record, and the offer itself is the version in force today. Absent = 1.
   */
  version?: number;
  /** From when the version takes new requests. Absent on version 1: since the offer exists. */
  validFrom?: IsoDate;
  /**
   * The week check must be answered before asking for this offer (T12; survey work package 14 Dec:
   * the usual week only, one pre-filled screen, any time of year; never the survey's views).
   */
  requiresSurvey?: boolean;
  /** Whether a published decision can be appealed, and what upholding it gives (X0, C2 builds it). Absent: `appealOf()` in config.ts (default by offer type). */
  appeal?: OfferAppeal;
  /** Proofs checked before the grant, or granted at once and spot-checked after (X0). Absent: `proofTimingOf()` in config.ts (bike invoice before, others after). */
  proofTiming?: 'before' | 'after';
  /**
   * B6 (Y3, Cyprien Q4): a temporary offer (medical parking): the person picks From and Until, at
   * most this many days; the grant ends on Until, reminder five days before, "extend" ask. Absent:
   * the offer's own period.
   */
  maxStayDays?: number;
}

/**
 * One version of an offer (T7). Version 1 has no record until the offer gets a second version.
 * The offer row is the version in force today; a version whose `validFrom` is still ahead is
 * "scheduled" and takes over on that day (the demo clock moving past it).
 */
export interface OfferVersion {
  /** "<offerId>@<version>" */
  id: string;
  offerId: OfferId;
  version: number;
  /** First day it takes new requests; absent on version 1 (since the offer exists). */
  validFrom?: IsoDate;
  createdAt?: IsoDateTime;
  /** Desk user id. */
  createdBy?: string;
  /** What differs from the version before, by offer field. */
  changes: OfferChange[];
  /** U8 (Q1): the new price also applies to current holders from this day (they were told). */
  holdersFrom?: IsoDate;
  /** U8 (Q1): how many holders' prices changed. */
  holdersChanged?: number;
  /** Typos fixed in place (texts only), newest last. */
  textFixes?: { at: IsoDateTime; by: string; fields: OfferChange[] }[];
  /** The whole offer as it is in this version. */
  offer: Offer;
}

/** Offer fields a version compares (T7). `name` and `description` are texts: fixed in place. */
export type OfferChange = Exclude<keyof Offer, 'id' | 'version' | 'validFrom'>;

/**
 * A quota on the request definition (X0, Cyprien Q1). `groupId` names a quota shared by several
 * offers (then the group's limits apply, see `QuotaGroup`). Over the limit: `strict` = the days
 * cannot be asked for; `deskApproval` = they go to the desk as a quota task, no maximum.
 * Absent `overQuota` = deskApproval. When `groupId` names a configured `QuotaGroup`, the group's
 * limits and policy apply, not these: read it with `quotaRuleOf()` (config.ts). An employee can
 * also ask for a higher quota (`QuotaIncrease`).
 */
export interface OfferQuota {
  perMonth?: number;
  perYear?: number;
  groupId?: QuotaGroupId;
  overQuota?: 'strict' | 'deskApproval';
  /**
   * Company configuration review (Cyprien 10 Dec): other monthly quotas for people who match a
   * condition, e.g. PT subsidy holders 4 days, carpool passengers 6 days. The first rule the person
   * matches wins; nobody matched = `perMonth` (or the group's). Read it with `personQuotaOf()`.
   */
  byCondition?: QuotaByCondition[];
}

/** A monthly quota for the people who match `when` (OfferQuota.byCondition). */
export interface QuotaByCondition {
  when: Condition;
  perMonth: number;
}

/** One quota shared by several offers (X0), e.g. occasional days across all car parks. */
export interface QuotaGroup {
  id: QuotaGroupId;
  name: Localized;
  perMonth?: number;
  perYear?: number;
  overQuota: 'strict' | 'deskApproval';
}

/** What an upheld appeal gives (X0): the offer itself, a reserve space else top of the waitlist, the subsidy, or top of the waitlist. */
export type AppealOutcome = 'grant' | 'reserveSpace' | 'topOfWaitlist' | 'subsidy';

export interface OfferAppeal {
  allowed: boolean;
  onUphold: AppealOutcome;
  /** Days after the decision an appeal is accepted. Absent = 14 days (`DEFAULT_APPEAL_DAYS`, Q3 process flows). */
  withinDays?: number;
}

export type ExclusivityRole = 'carpoolPassenger' | 'carpoolDriver';

export interface ExclusivityGroup {
  id: Id;
  name: Localized;
  /** "one of" the offers, or "not together in the same month". */
  rule: 'oneOf' | 'notSameMonth';
  offerIds: OfferId[];
  /**
   * Roles that count as holding an offer of the group (X0). "carpoolPassenger" in the PT
   * subsidy's group means a passenger cannot also take the subsidy; absent = allowed (Cyprien, Q5).
   */
  roles?: ExclusivityRole[];
  /** What stays open anyway ("occasional parking up to 4 days a month"). */
  exception?: Localized;
}

// ---------------------------------------------------------------------------------------------
// Requests and grants
// ---------------------------------------------------------------------------------------------

export type RequestStatus = 'draft' | 'submitted' | 'needsCheck' | 'waitlisted' | 'granted' | 'refused' | 'cancelled' | 'expired';

/** Why a request sits in the desk's inbox (spec, "Inbox rules"). */
/**
 * `addressChange` (T8): the desk approved a new home address and the offer's rules no longer pass
 * from it (inside the exclusion zone, PT now good): nothing is withdrawn on its own; the desk keeps
 * it (`keepAfterMove`) or refuses it (a held permit is then withdrawn from today).
 */
export type InboxReason = 'manualProcess' | 'proofToCheck' | 'tieAtCutOff' | 'addressFailed' | 'addressChange' | 'addressCorrected' | 'appeal' | 'carpoolPartner' | 'quota' | 'spotCheck' | 'lateRequest'
  /** JM task 2: a taxi to book (reception or the desk), then its cost to enter after the ride. */
  | 'taxiToBook'
  | 'taxiCost';

/**
 * @deprecated T6: kept one release as a label derived from the slot (`partOfSlot`), for exports
 * and older screens. The engine reads `slotId`.
 */
export type DayPart = 'full' | 'am' | 'pm' | 'shift';

/** What a receipt or an invoice is for (T11). */
export type ProofItem = 'bike' | 'ebike' | 'cargoBike' | 'ptPass' | 'other';

export interface Proof {
  id: Id;
  kind: DocumentKind;
  fileName: string;
  uploadedAt: IsoDateTime;
  /** Set when the desk checked it. */
  checkedAt?: IsoDateTime;
  checkedBy?: DeskUserId;
  ok?: boolean;
  /** The stored file (T11), served to the desk and the owner only; absent for name-only proofs. */
  fileId?: FileId;
  fileUrl?: string;
  mimeType?: string;
  /** Read from the document by the employee (and checked by the desk): invoice or receipt amount and date. */
  amountChf?: Chf;
  documentDate?: IsoDate;
  item?: ProofItem;
  /** The period a PT pass receipt covers. */
  coversPeriod?: { from: IsoDate; to: IsoDate };
  /** Why the desk did not accept it, when `ok` is false. */
  checkNote?: string;
}

/**
 * What the desk can do with a request, by inbox reason (T1). The first four are the older
 * `DeskDecision`; the rest are task verbs:
 * - proofValid / proofInvalid: the proof of a request in a round or under review; it stays in the round
 * - receiptOk / withdraw: a spot check of an instant grant passes, or the grant is taken back
 * - upholdAppeal / rejectAppeal: a reserve space if one is free, else top of the waitlist; or the decision stands
 * - allowOverQuota / refuseDays: per day, over the monthly quota (`DecideBody.days`)
 * - remindPartner: a carpool partner has not answered; the desk never confirms for them
 * - fixAddress: the desk moves the pin (`DecideBody.location`) and the request goes on
 * - keepAfterMove: after an approved address change (T8), the request or permit stays as it is
 */
export type DeskAction =
  | 'grant'
  | 'refuse'
  | 'waitlist'
  | 'askDocument'
  | 'proofValid'
  | 'proofInvalid'
  | 'receiptOk'
  | 'withdraw'
  | 'upholdAppeal'
  | 'rejectAppeal'
  | 'allowOverQuota'
  | 'refuseDays'
  | 'remindPartner'
  | 'fixAddress'
  | 'keepAfterMove'
  /** AG4: a published result reviewed after an address correction stays as it is. */
  | 'keepResult'
  /** JM task 2: the taxi is booked (`DecideBody.taxi`: company, reference). */
  | 'taxiBooked'
  /** JM task 2: the ride is done, with its cost (`DecideBody.costChf`). */
  | 'taxiDone';

/** Inbox filter chips (T1): each groups one or more reasons. */
export type InboxGroup = 'toDecide' | 'proofs' | 'appeals' | 'spotCheck' | 'carpoolPartner' | 'address' | 'quota';

export const INBOX_GROUPS: Record<InboxGroup, InboxReason[]> = {
  toDecide: ['manualProcess', 'tieAtCutOff', 'lateRequest', 'taxiToBook', 'taxiCost'],
  proofs: ['proofToCheck'],
  appeals: ['appeal'],
  spotCheck: ['spotCheck'],
  carpoolPartner: ['carpoolPartner'],
  address: ['addressFailed', 'addressChange', 'addressCorrected'],
  quota: ['quota'],
};

export interface RequestEvent {
  at: IsoDateTime;
  /** An employee id, a desk user id, or "system". */
  by: string;
  kind: 'created' | 'submitted' | 'proofAdded' | 'statusChanged' | 'placed' | 'decided' | 'appealed' | 'partnerConfirmed' | 'partnerDeclined' | 'reminded' | 'note' | 'cancelled';
  /** The desk action taken, when `kind` is decided (T1). */
  action?: DeskAction;
  status?: RequestStatus;
  /** English text, for exports and older records; the apps show `say` or `sentence` first (R6). */
  text?: string;
  /** For allowOverQuota / refuseDays (R1): the days this decision took. */
  days?: IsoDate[];
  /** A history line the apps translate: key under d.hist.* with its params (R6). */
  say?: { key: HistoryKey; params?: Record<string, string | number> };
  /** A sentence already written in every language (the decision the employee reads, rule reasons). */
  sentence?: Localized;
}

/** History lines the API writes as keys (desk words d.hist.*). */
export type HistoryKey = 'replacedBy' | 'askedFor' | 'reminded' | 'proofChecked' | 'proofCleared' | 'reasonCorrected';

export interface Decision {
  at: IsoDateTime;
  by: DeskUserId | 'system';
  outcome: 'granted' | 'refused' | 'waitlisted' | 'needsCheck';
  /** The desk's reason, free text. */
  reason?: string;
  /**
   * The sentence the employee reads, one a person can check (spec, "Rules shown to the
   * employee"): "Granted: your PT trip takes 82 min vs 28 by car (ratio 2.9)".
   */
  sentence: Localized;
}

export interface ParkingRequest {
  id: RequestId;
  employeeId: EmployeeId;
  offerId: OfferId;
  status: RequestStatus;
  createdAt: IsoDateTime;
  /**
   * A period (permits, subsidies) or days (occasional, release). For a switch (e.g. permit to
   * PT subsidy) `period.from` is the start date the employee picked, any date.
   */
  period?: { from: IsoDate; to: IsoDate };
  dates?: IsoDate[];
  part?: DayPart;
  /** The slot booked (T6); `part` stays as its kind for older screens. */
  slotId?: SlotTypeId;
  carParkId?: CarParkId;
  /** The offer version the request was made under (T7). Absent = 1. */
  offerVersion?: number;
  declared: DeclaredFields;
  proofs: Proof[];
  /** K0: the carpool crew this request is the driver's permit for. */
  crewId?: CrewId;
  /** K0: needs decide who and where (desk-checked or from the vehicle); wishes only steer which space. */
  needs?: RequestNeeds;
  wishes?: RequestWishes;
  /**
   * B3 (QW2): a permit holder's day at another site. Each day granted releases their own space that
   * day (`Release.pairedWith`); a day not granted leaves their space theirs.
   */
  pairRelease?: { grantId: GrantId };
  /**
   * X0: what the request asks for. Absent = 'offer' (the offer itself). 'quotaIncrease' = a higher
   * monthly quota for a period, decided by the desk (inbox reason `quota`); details in `quotaIncrease`.
   */
  kind?: 'offer' | 'quotaIncrease' | 'suspension';
  quotaIncrease?: QuotaIncrease;
  /** D0 (P9): kind 'suspension', a long leave on a held grant; granting it suspends the grant (P3 `suspend`). */
  suspension?: { grantId: GrantId; from: IsoDate; to: IsoDate; reason: string };
  /** D0 (P2): the desk made it for the person (from a call, an e-mail, at the desk). Skips the person's quota. */
  madeBy?: MadeByDesk;
  /** Grant model: the grants this request gave, oldest first (a move adds the next segment). Empty until granted. */
  grantIds?: GrantId[];
  /** X0 (T18): who has to answer next in the request's messages. Absent or null = nobody. */
  waitingOn?: 'desk' | 'employee' | null;
  /**
   * A switch from something the person holds (T4, T5): that grant ends the day before
   * `period.from`, once this request is granted.
   */
  switchFrom?: { grantId: GrantId; offerId: OfferId; endsOn: IsoDate };
  /** The employee ticked "I understand" for what the request gives up. */
  acknowledgedGivesUp?: boolean;
  /**
   * B6 (Y3): asks to extend this temporary grant (a new certificate): `period` runs from the day
   * after the grant ends; once granted the same grant runs to the new Until.
   */
  extendsGrantId?: GrantId;
  /** JM task 2: a work day (offer type `workDay`): why, and who pays. Its days are outside the monthly quota and the payroll. */
  work?: WorkDayDetails;
  /** JM task 2: a taxi (offer type `taxi`). */
  taxi?: TaxiDetails;
  /** JM task 2: a new company place asked for (offer type `placeRequest`). */
  placeAsk?: PlaceAsk;
  /** JM task 2: a generic request (offer type `genericRequest`), with the offer's `requestFields`. */
  generic?: GenericDetails;
  /** Made after its round closed (T2): never ranked, goes to the end of the waitlist in arrival order. */
  late?: boolean;
  /**
   * B1 (Y13): asked for a tiered offer when no round of its site took its period yet. It waits,
   * and joins the round as soon as there is one (`pullIntoRound`); the desk does not decide it alone.
   */
  awaitsRound?: true;
  /**
   * U1: made after its round closed but still ranked with the on-time requests: a reduced-mobility
   * need (need tiers are guaranteed first). Only before the round is published.
   */
  countsOnTime?: 'need';
  plate?: string;
  roundId?: RoundId;
  /** Where a round put it. */
  placement?: Placement;
  /** Reasons it waits for a person; empty when it does not. */
  inbox: InboxReason[];
  dueOn?: IsoDate;
  decision?: Decision;
  /**
   * An appeal is only against a published decision. Once decided (T1) `outcome` says how, and
   * the request's `decision` is the answer the employee reads.
   */
  appeal?: {
    at: IsoDateTime;
    text: string;
    proofs: Proof[];
    outcome?: 'upheld' | 'rejected';
    decidedAt?: IsoDateTime;
    /** Q4 (process flows, 11 Dec): an appeal against the desk ending or moving the permit; upheld = the change is reverted. */
    grant?: { id: GrantId; action: 'end' | 'move'; changeAt: IsoDateTime };
  };
  history: RequestEvent[];
}

/** K0: what decides whether and where a person parks. */
export interface RequestNeeds {
  /** Desk-checked (or from HR, per CompanyConfig.reducedMobility.source): reduced-mobility tier and an accessible space. */
  reducedMobility?: boolean;
  /** From the vehicle kind: the motorbike offer, not the car round. */
  motorbike?: boolean;
}

/** K0: steer which space a granted person gets, never whether they get one. */
export interface RequestWishes {
  /** Shown only with an EV or PHEV: an EV space if one is left at their rank, else the EV waitlist. */
  ev?: boolean;
  /** Car parks in order of preference; the first with room at their rank. */
  carParkPrefs?: CarParkId[];
}

/** X0: an employee asks for a higher quota for a period (Cyprien Q1). */
export interface QuotaIncrease {
  /** The offer's quota, or the shared group's. */
  offerId?: OfferId;
  groupId?: QuotaGroupId;
  currentPerMonth: number;
  askedPerMonth: number;
  period: { from: IsoDate; to: IsoDate };
  reason: string;
  /** What the desk granted, when it gave less than asked. */
  grantedPerMonth?: number;
}

/**
 * What a granted request gives (grant model, Cyprien 10 Dec 2026): every granted request has one grant.
 * 'days': occasional and motorbike days, its bookings are the days; 'visitor': a host's visitor days;
 * 'quota': more days a month for a period (a granted quota increase).
 */
export type GrantKind = 'permit' | 'subsidy' | 'budget' | 'carpoolPermit' | 'days' | 'visitor' | 'quota';

/** How a grant is on a day (computed from its dates, end and suspensions: `grantStateOn`). */
export type GrantState = 'starting' | 'active' | 'suspended' | 'ended';

/**
 * Why a grant ended before its last day (stored with `endedOn`). A grant that ran to `to` has none.
 * returned: the person gave it back (request cancelled); switched: replaced by another benefit of its
 * group (or a carpool permit); withdrawn: ended by the desk; leaver: last working day; moved: the
 * space changed (a new grant follows, `replacedBy`); crewEnded: the carpool crew ended;
 * conditionUnmet: a condition was not met by its date; daysCancelled: every day of a days grant was cancelled.
 */
export type GrantEndReason = 'returned' | 'switched' | 'withdrawn' | 'leaver' | 'moved' | 'crewEnded' | 'conditionUnmet' | 'daysCancelled';

export interface Grant {
  id: GrantId;
  requestId: RequestId;
  employeeId: EmployeeId;
  offerId: OfferId;
  kind: GrantKind;
  carParkId?: CarParkId;
  poolId?: PoolId;
  /** A named space, when the pool has them. */
  space?: string;
  from: IsoDate;
  to: IsoDate;
  part?: DayPart;
  /** What the employee pays per unit of the offer's price, after any reduction. */
  priceChf?: Chf;
  /**
   * U8 (Q1): later prices from a date, when a new offer version applied to current holders
   * ("applies to current holders from …"). `priceChf` holds until the first change. See `priceOn`.
   */
  priceChanges?: { from: IsoDate; priceChf: Chf; offerVersion: number }[];
  /** What the company pays the employee per the offer's subsidy unit. */
  subsidyChf?: Chf;
  /** Carpool crew members sharing the grant. */
  crew?: EmployeeId[];
  /** The slot (T6), when the grant is for one. */
  slotId?: SlotTypeId;
  /** Ended early (returned permit, switched benefit): the last day it runs, inclusive. Before `from`: it never runs. */
  endedOn?: IsoDate;
  /** K0: the crew a carpool permit (driver) or passenger grant belongs to. */
  crewId?: CrewId;
  /** K0: 'driver' on the carpool permit, 'passenger' on a passenger grant (kind 'carpoolPermit', no space, no price). */
  crewRole?: 'driver' | 'passenger';
  /** K0: what the assignment pass gave (which space features), for the employee card and the gate. */
  features?: SpaceFeature[];
  /** The offer version of its request (T7): the ledger reads the price unit and subsidy from it. Absent = 1. */
  offerVersion?: number;
  /** D0 (P3): the desk looks at it again on this date (M5 "Due this week"). */
  reviewOn?: IsoDate;
  /** D0 (P3): something the person must still send, by a date, and what happens if it never comes. */
  condition?: GrantCondition;
  /** D0 (P3): long leaves: no fee, the space goes to the occasional pool, the place is kept. */
  suspensions?: GrantSuspension[];
  /** D0 (P3): every change after the grant (vehicle, move, suspend, end, review), oldest first. */
  changes?: GrantChange[];
  /** D0 (P3): the plate the gate list shows for this grant, when it differs from the person's first vehicle. */
  plate?: string;
  /** D0 (P2, P3): granted by the desk outside a round or the inbox (from a contact). */
  madeBy?: MadeByDesk;
  /** Grant model: why it ended before `to` (with `endedOn`), and when it was recorded. */
  endReason?: GrantEndReason;
  endedAt?: IsoDateTime;
  /** Grant model: the grant that carries on from this one (a move to another space). */
  replacedBy?: GrantId;
  /** Grant model, kinds 'days' and 'visitor': the granted days, sorted (each is a booking with this `grantId`). */
  dates?: IsoDate[];
  /** Grant model, kind 'visitor': the visitor's name. */
  visitor?: string;
  /** Grant model, kind 'quota': the monthly days granted for the period, and for which offer or shared quota. */
  quota?: { perMonth: number; offerId?: OfferId; groupId?: QuotaGroupId };
  /** B6 (Y3): the "ends in five days" reminder of a temporary grant was sent. */
  endReminderAt?: IsoDateTime;
  /**
   * R6 (N-15): last year's permit runs on day by day (same space, same fee) while the yearly round of
   * the new period is not published. `since` is its own last day; publishing the round ends it.
   */
  carriedOver?: { roundId: RoundId; since: IsoDate };
}

// ---------------------------------------------------------------------------------------------
// Allocation rounds and tiers
// ---------------------------------------------------------------------------------------------

/** How a tier ranks its candidates: one criterion, then tie-breakers, then a logged lottery. */
export interface RankKey {
  field: RuleField | 'requestedAt' | 'score';
  dir: 'asc' | 'desc';
}

/** Optional weighted score inside a tier ("ranked by: score"); not the main tool. */
export interface WeightedScore {
  parts: { field: RuleField; weight: number; /** Value giving full points; linear below. */ full: number; dir: 'asc' | 'desc' }[];
}

export interface Tier {
  id: TierId;
  name: Localized;
  /** Who is in it: rules that must hold. */
  who: Condition;
  /** One criterion then tie-breakers; the lottery comes last, always. */
  rankedBy: RankKey[];
  score?: WeightedScore;
  /** Optional maximum, in spaces, crews, or % of capacity. */
  cap?: { spaces?: number; crews?: number; pct?: number };
  /** Pools it draws from, in order ("reduced mobility pool, then general"). */
  poolIds: PoolId[];
  /** K0: pool purposes it draws from, in order, on every car park of the round's site; replaces `poolIds` once K1 lands. */
  poolPurposes?: PoolPurpose[];
  /**
   * Daily rounds (Cyprien, 11 Dec): the tier also takes spaces holders released for the day, after
   * the purposes it ticks (released spaces are given last). What a daily tier hands out comes only
   * from its policy: the occasional pool, yearly, carpool or reserve spaces nobody holds that day
   * (`poolPurposes`) and released spaces (this); nothing is added by the code.
   */
  releasedSpaces?: boolean;
  ifNotGranted: 'nextTier' | 'waitlist';
  /** Everyone in it is granted without ranking (reduced mobility). */
  grantAll?: boolean;
}

export interface RoundPolicy {
  id: Id;
  name: Localized;
  tiers: Tier[];
  /** For the final waitlist of people eligible but in no tier. */
  waitlistRankedBy: RankKey[];
  /** Current holders keep their permit if they still meet their original tier (guess: off). */
  renewalTier: boolean;
  /** Each department gets at least this % of granted permits (guess: off). */
  departmentFloorPct: number | null;
  lotterySeed: number;
  /** X0: how ties are broken. Absent = CompanyConfig.tieBreak (default seeded lottery). */
  tieBreak?: TieBreak;
  /**
   * Cyprien 13 Dec: a yearly request made after the round was published (a joiner, someone who moved).
   * `waitlist` (default): end of the waitlist, granted at once when the round left a space free.
   * `desk`: the desk decides (a free space, or the waitlist at the top, ranked, or at the end).
   */
  lateRequests?: 'waitlist' | 'desk';
  /**
   * Company configuration review (Cyprien 10 Dec): what the policy decides. `daily` = the daily
   * rounds of the occasional-day offer, `yearly` = a yearly permit round. Absent: read from the
   * offers that name it (`policyKindOf`).
   */
  kind?: 'yearly' | 'daily';
  /** Daily policy: the round runs at this time the working day before. Absent = `CompanyConfig.dailyRoundAt`. */
  runsAt?: ClockTime;
  /** Daily policy: days left after the round are first come until this time on the day. Absent = `CompanyConfig.leftoversUntil`. */
  leftoversUntil?: ClockTime;
  /** Not read since process flows Q2 (11 Dec): round results and promotions need no acceptance; only a space the desk offers waits, for `CompanyConfig.acceptWithinDays`. */
  acceptWithinDays?: number;
  /**
   * Daily policy (Cyprien 14 Dec): people who pass this tier, or any tier above it, have no monthly
   * quota on day requests. Their days go to the daily round like any day and wait on its waitlist
   * when it is full, instead of being refused or sent to the desk for the quota (e.g. the shift
   * tier: no PT before the shift). Absent = everyone has the quota.
   */
  quotaExemptUpToTierId?: string;
}

/** Seeded lottery by default; seniority only as a company option (Cyprien). */
export type TieBreak = 'lottery' | 'seniority';

export type RoundKind = 'yearly' | 'monthly' | 'daily';
export type RoundStatus = 'open' | 'closed' | 'simulated' | 'published';

export interface Round {
  id: RoundId;
  kind: RoundKind;
  offerId: OfferId;
  name: Localized;
  carParkIds: CarParkId[];
  /** K0: one yearly round per site covering all its car parks. */
  siteId?: SiteId;
  opensAt: IsoDateTime;
  closesAt: IsoDateTime;
  runsAt: IsoDateTime;
  /** The period granted: a year, a month, a day. */
  covers: { from: IsoDate; to: IsoDate };
  status: RoundStatus;
  policy: RoundPolicy;
  /** Spaces handed out in the general pool; the desk can try another figure. */
  capacity: number;
  /** Desk overrides kept across simulations. */
  overrides: RoundOverride[];
  /** The latest simulation or the published result. */
  result?: RoundResult;
  publishedAt?: IsoDateTime;
  /** R6 (N-13): the desk user who published it; absent when the clock did (daily rounds). The results news is signed by the desk then. */
  publishedBy?: string;
  /** D0 (P5): announce, reminders, close, results and appeal window, with their messages. */
  campaign?: RoundCampaign;
  /**
   * B1 (Y13): the offer's round dates (calendar opensOn/closesOn/runsOn) this yearly round was made
   * from. While it is not published, an edit of those dates on the offer moves the round's own.
   */
  offerDates?: { opensOn?: IsoDate; closesOn?: IsoDate; runsOn?: IsoDate };
}

export interface RoundOverride {
  employeeId: EmployeeId;
  action: 'pinIn' | 'pinOut' | 'moveCarPark';
  carParkId?: CarParkId;
  reason: string;
  by: DeskUserId;
  at: IsoDateTime;
}

/** One person's place in a round. */
export interface Placement {
  employeeId: EmployeeId;
  requestId: RequestId;
  /** The tier they were ranked in; null on the final waitlist. */
  tierId: TierId | null;
  /** 1-based, inside the tier (or the waitlist). */
  rank: number;
  /** The value of the tier's first ranking criterion, as shown in the list ("2.21", "95 min"). */
  key: number | string;
  granted: boolean;
  poolId?: PoolId;
  carParkId?: CarParkId;
  /** Tiers they qualified for and fell through, in order. */
  fellFrom?: TierId[];
  /** "tie, seniority 12 y", "moved here on appeal", "pinned in by the desk". */
  note?: string;
  /** "You are in tier 4, rank 191, the cut-off was rank 184." */
  sentence: Localized;
  score?: { total: number; parts: { field: RuleField; points: number; max: number }[] };
  /** K0: what the assignment pass gave a granted person. */
  assigned?: SpaceAssignment;
  /** ST0 (storage review): the commute version the person was ranked on (`CommuteVersion.id`); ST5 fills it. */
  commuteVersionId?: string;
  /** ST0: the sentence as a key and its values, written out in the reader's language when shown (ST2 fills it; `sentence` stays until then). */
  say?: TextRef;
}

/** K0: which space a granted person got, and how their needs and wishes fared. */
export interface SpaceAssignment {
  carParkId: CarParkId;
  poolId: PoolId;
  space?: string;
  features: SpaceFeature[];
  /** 1 = first preferred car park; absent when they named none. */
  prefRank?: number;
  /** EV wish: got an EV space, or a standard space and a place on the EV waitlist. */
  ev?: 'met' | 'listed';
  /** Reduced-mobility need on a standard space (accessible supply ran out). */
  accessibleOverflow?: boolean;
  /** Daily round: the space is a holder's release (the tier ticks released spaces); publish books it on the release. */
  released?: boolean;
}

export interface TierResult {
  tierId: TierId;
  candidates: number;
  granted: number;
  /** Last granted rank; null when everyone or no one was granted. */
  cutOffRank: number | null;
  placements: Placement[];
}

export interface RoundResult {
  roundId: RoundId;
  ranAt: IsoDateTime;
  capacity: number;
  /** Spaces granted from pools other than the general one (reduced mobility, carpool). */
  ownPools: Record<PoolId, number>;
  tiers: TierResult[];
  waitlist: Placement[];
  /** Each draw of the lottery, so a tie can be checked afterwards. */
  lottery: { seed: number; draws: { tierId: TierId; employeeIds: EmployeeId[] }[] };
  /** Requests made after the round closed (T2): unranked, at the end of the waitlist in arrival order. */
  late?: Placement[];
  /** Id of the simulation this result is (T2): publish names it so it applies what the desk saw. */
  simulationId?: string;
  /**
   * Run 5 D-06, daily rounds: where the capacity comes from at the busiest moment of the day: the
   * occasional pool, yearly and carpool spaces nobody holds that day, spaces holders released.
   */
  sources?: { pool: number; unheld: number; released: number };
  /** K0: overflow of the assignment pass, for the pre-publish check. */
  assignment?: {
    /** Reduced-mobility holders on standard spaces. */
    accessibleOverflow: EmployeeId[];
    /** EV wishes on a standard space, in round order (the EV waitlist). */
    evList: EmployeeId[];
  };
  /**
   * R6 (N-13, D-06), daily rounds: per time segment ("07:00-12:00"), the round's spaces left and
   * how many people not granted needed that segment while it was full.
   */
  segments?: { seg: string; free: number; waiting: number }[];
}

/** Two results of the same round compared: "moving carpool above shift workers changes 9 people". */
export interface RoundDiff {
  changed: { employeeId: EmployeeId; before: Placement | null; after: Placement | null }[];
  summary: Localized;
}

// ---------------------------------------------------------------------------------------------
// Daily bookings, releases, occupancy
// ---------------------------------------------------------------------------------------------

export type BookingStatus = 'requested' | 'granted' | 'waitlisted' | 'cancelled' | 'noShow';

export interface Booking {
  id: BookingId;
  employeeId: EmployeeId;
  /** Visitor bookings: the host is `employeeId`, the visitor's name here. */
  visitor?: string;
  /** The car's plate: a visitor's car (Cyprien 10 Dec), or another car than the employee's own. */
  plate?: string;
  /** B8 (Y12): a visitor's expected arrival, "HH:MM" (on the gate list and the reception list). */
  arrival?: string;
  /** Cyprien 14 Dec: reception ticked the visitor in (when, who). */
  arrivedAt?: IsoDateTime;
  arrivedBy?: DeskUserId;
  /** The host's one note that nobody had arrived 30 minutes after `arrival`. */
  lateNoticeAt?: IsoDateTime;
  carParkId: CarParkId;
  poolId?: PoolId;
  date: IsoDate;
  part: DayPart;
  status: BookingStatus;
  requestId?: RequestId;
  roundId?: RoundId;
  space?: string;
  createdAt: IsoDateTime;
  /** The release it reuses, if the space was released by a holder. */
  releaseId?: ReleaseId;
  /** The slot (T6); `part` stays as its kind. */
  slotId?: SlotTypeId;
  /** Waiting for the daily round: when it is decided (T4). */
  decidedAt?: IsoDateTime;
  /** On the waitlist: position, 1 first. */
  waitlistPosition?: number;
  /** The offer version of its request (T7): the ledger prices the day with it. Absent = 1. */
  offerVersion?: number;
  /** D0 (P2): booked by the desk for the person (or their visitor). */
  madeBy?: MadeByDesk;
  /** Grant model: the days or visitor grant this granted day belongs to. */
  grantId?: GrantId;
  /**
   * B5 (QW1): the space given to someone whose own space was taken or whose area was full: no
   * charge (the incident it answers).
   */
  incidentId?: IncidentId;
  /** JM task 2: a work day (offer type `workDay`): charged to the cost centre, outside the monthly quota and the payroll. */
  work?: WorkDayDetails;
}

/** JM task 2 (O4): why a work day, and the cost centre that pays it. One of `reason` or `tripId`. */
export interface WorkDayDetails {
  reason?: string;
  /** The business trip it serves (BT-…). */
  tripId?: string;
  costCentre: string;
}

/** Where a taxi picks up or drops off: a company place, a site, or an address typed. */
export interface TaxiStop {
  label: string;
  placeId?: string;
  siteId?: SiteId;
  location?: LatLon;
}

/** JM task 2 (O6): a taxi for a guest. Asked, then booked outside the tool, then done with its cost. */
export interface TaxiDetails {
  /** The guest's name: desk, reception and the host only, never other employees. */
  guest: string;
  passengers?: number;
  pickUp: TaxiStop;
  /** Pick-up time. */
  at: IsoDateTime;
  dropOff: TaxiStop;
  costCentre: string;
  note?: string;
  /** Booked by reception or the desk: the taxi company and its reference. */
  booking?: { company: string; reference?: string; at: IsoDateTime; by: DeskUserId };
  /** After the ride: what it cost (the invoice or the receipt). */
  costChf?: Chf;
  doneAt?: IsoDateTime;
}

/** JM task 2 (O5): a place an employee asks the desk to add to the company's places. */
export interface PlaceAsk {
  name: string;
  kind: 'customer' | 'supplier' | 'site' | 'event' | 'other';
  address: string;
  town: string;
  location?: LatLon;
  costCentre: string;
  contact?: { name?: string; phone?: string; email?: string };
  /** Set when the desk approves it: the company place made from it. */
  placeId?: string;
}

/** JM task 2 (O9): what a generic request says, field by field (`Offer.requestFields`). */
export interface GenericDetails {
  dates?: IsoDate[];
  place?: string;
  estimatedChf?: Chf;
  costCentre?: string;
  fileIds?: FileId[];
  note?: string;
  /** Entered by the desk once known; goes to the cost centre. */
  costChf?: Chf;
}

/**
 * A plate reception added to a day's access (Cyprien 10 Dec): a visitor without a booking, or an
 * employee in another car. On the gate list and the plate lookup for that day only.
 */
export interface DayAccess {
  id: string;
  carParkId: CarParkId;
  date: IsoDate;
  plate: string;
  /** Who drives in: a visitor's name, or the employee's name. */
  name: string;
  /** The employee it is for (their other car), or the host of a visitor. */
  employeeId?: EmployeeId;
  note?: string;
  /** The desk user who added it, and when. */
  by: string;
  at: IsoDateTime;
}

export interface Release {
  id: ReleaseId;
  grantId: GrantId;
  employeeId: EmployeeId;
  carParkId: CarParkId;
  date: IsoDate;
  part: DayPart;
  createdAt: IsoDateTime;
  /** Undone before the day's round ran. */
  undoneAt?: IsoDateTime;
  /** The booking that reused it; the credit depends on it only when `releaseCreditOnlyWhenRebooked` is set. */
  rebookedBy?: BookingId;
  /** The slot released (T6). */
  slotId?: SlotTypeId;
  /** D0 (P2): released by the desk for the person. */
  madeBy?: MadeByDesk;
  /**
   * B3 (QW2): made with a day at another site (the request asking it). Made only once that day is
   * granted; cancelling the day takes the release back while nobody rebooked the space.
   */
  pairedWith?: RequestId;
}

export interface OccupancyCell {
  carParkId: CarParkId;
  poolId: PoolId;
  date: IsoDate;
  /**
   * `full` = the day (the busiest segment's figures, free = free all day); else a time segment
   * of the car park's day, "07:00-13:00" (T6: cut at every slot edge).
   */
  part: string;
  capacity: number;
  /** Held by a permit on that day (not released). */
  granted: number;
  booked: number;
  released: number;
  free: number;
  /** D0 (P6): spaces out that day by a closure (already taken off `capacity`). */
  closed?: number;
  /**
   * 10 Dec: the pool's accessible and EV spaces and how many are used (held by a permit on such a
   * space, or booked on one by the daily round). Absent when the pool has none.
   */
  features?: { feature: SpaceFeature; spaces: number; used: number }[];
  /**
   * 10 Dec (option A): how the pool's own spaces were used, for the desk grid. The pool keeps its
   * size (`size` = spaces less closed); a released space stays in its holder's pool. The parts
   * held + releasedRebooked + releasedEmpty + booked + vehicles + free add up to `size`.
   */
  use?: OccupancyUse;
}

export interface OccupancyUse {
  /** The pool's spaces that day, less closed ones. */
  size: number;
  /** Held by a permit whose holder did not release it. */
  held: number;
  /** Released by the holder and booked by a colleague. */
  releasedRebooked: number;
  /** Released by the holder (or suspended) and left empty. */
  releasedEmpty: number;
  /** Booked for the day on this pool's own spaces (not on a released space). */
  booked: number;
  /** Of `booked`, day bookings on a pool that is not for day bookings (yearly, carpool, reserve spare spaces). */
  lent: number;
  /** Fleet pools: spaces held by pool vehicles. */
  vehicles: number;
  free: number;
}

// ---------------------------------------------------------------------------------------------
// Ledger and finance
// ---------------------------------------------------------------------------------------------

export type LedgerKind =
  | 'permitFee'
  | 'occasionalFee'
  | 'visitorCharge'
  | 'releaseCredit'
  /** P6: what a permit holder gets for days a closure left them without a space. */
  | 'closureCredit'
  | 'ptSubsidy'
  | 'bikeSubsidy'
  | 'mobilityBudget'
  | 'rentedSpaces'
  /** F0: a trip's mobility cost refunded with the salary (claims, paid as a negative line). */
  | 'travelRefund'
  /** F0: pool vehicle use charged to a cost centre (internal; no employee line). */
  | 'fleetUsage'
  /**
   * JM task 2: business and operations costs on a cost centre, never on payroll (no employee line): work
   * days at a car park (charged to the cost centre, positive like a visitor day), taxis and other requests
   * with a cost (paid out, negative).
   */
  | 'requestCost';

/**
 * One amount for one month. `chf` is from the company's side: positive = revenue (fee charged
 * to the employee or a cost centre), negative = cost (subsidy, credit, rent).
 */
export interface LedgerLine {
  month: IsoMonth;
  kind: LedgerKind;
  chf: Chf;
  /** Absent for company-level lines (rent of P+Rail spaces). */
  employeeId?: EmployeeId;
  costCentre: string;
  /** Grant, booking or release it comes from. */
  ref?: Id;
  /** "20 days", "pass CHF 1,480". */
  basis?: string;
  /** D0 (P7): the payroll wage type, from `CompanyConfig.payroll.wageCodes`. */
  wageCode?: string;
  /** D0 (P7): a correction of a closed month, decided after it closed. */
  correctionOf?: IsoMonth;
  /** U6: the days a credit is for (closed parking days), for the statement and Payments. */
  dates?: IsoDate[];
  /** ST10b: the car park of a day or visitor line (its booking's), so per-car-park sums need no booking. */
  carParkId?: CarParkId;
  /**
   * U7 (B3): a payroll line of days (occasional days, release credits): full days, days at part of
   * the rate (a half day, an evening slot) and the full-day rate, so a statement can say "2 days at
   * CHF 4 and 1 half day" instead of "3 days".
   */
  dayParts?: { full: number; part: number; rateChf: Chf; /** R1 (E-17): of `part`, the days at half the rate. */ half?: number };
  /** R1 (E-17): the offer a day line is priced with (occasional, motorbike): Payments has one line per offer. */
  offerId?: OfferId;
}

/** One row of the payroll CSV: net per employee and month. */
export interface PayrollRow {
  month: IsoMonth;
  employeeId: EmployeeId;
  costCentre: string;
  permitFee: Chf;
  occasionalFee: Chf;
  releaseCredit: Chf;
  subsidies: Chf;
  /** Deducted from salary when positive, paid when negative. */
  net: Chf;
}

// ---------------------------------------------------------------------------------------------
// Survey and insights (insights computed by W7 in src/insights)
// ---------------------------------------------------------------------------------------------

export type MainMode = 'carAlone' | 'carpool' | 'pt' | 'parkRail' | 'bike' | 'ebike' | 'walk' | 'motorbike' | 'telework' | 'off';

/**
 * A measure a survey asks about ("would you come by train if …"). `ptSubsidy75` is the fixed lever of
 * the first survey (2026 answers); the survey work package (14 Dec 2026) asks about the company's own
 * measures instead: its live offers (`ptSubsidy`, `bikeSubsidy`, `carpoolPartner`) and the measures the
 * desk plans and names in the campaign (`SurveyCampaign.measures`).
 */
export type SurveyLever = 'ptSubsidy75' | 'ptSubsidy' | 'bikeSubsidy' | 'carpoolPartner' | 'guaranteedRideHome' | 'bikeParking' | 'shuttle' | 'flexibleStart';

/** A measure the desk plans and may ask about in a campaign (not an offer yet). */
export type SurveyMeasure = 'guaranteedRideHome' | 'bikeParking' | 'shuttle' | 'flexibleStart';

/** What a person agrees to be contacted about after the survey (the only way a view becomes a named contact). */
export type SurveyContact = 'carpool' | 'ptSubsidy' | 'bikeSubsidy';

export interface SurveyAnswer {
  employeeId: EmployeeId;
  year: number;
  submittedAt: IsoDateTime;
  /** Main mode per working day, and an optional second mode for combined trips. */
  week: Partial<Record<Weekday, { main: MainMode; second?: MainMode }>>;
  car?: { fuel: 'petrol' | 'diesel' | 'hybrid' | 'electric'; occupants: number };
  /**
   * 1 to 5. Absent on an answer made by a week check alone (the survey's views not given), and when
   * the person skipped it (survey work package: views are never required).
   */
  satisfaction?: 1 | 2 | 3 | 4 | 5;
  /** Per alternative computed as realistic for that person, per lever. */
  willingness: { alternative: MainMode; lever: SurveyLever; answer: 'yes' | 'maybe' | 'no' }[];
  mainBarrier?: { choice: string; text?: string };
  /** Survey work package (14 Dec 2026). Absent on older answers. */
  /** The week was last confirmed then (a week check, or the survey itself); the climate report counts the week from that day. */
  weekAt?: IsoDateTime;
  /** `survey`: the yearly survey's screens; `weekCheck`: only the week, from a request or an event. */
  via?: 'survey' | 'weekCheck';
  /** Comes differently in winter: that mode on commuting days for that many months. */
  winter?: { mode: MainMode; months: number };
  /** Company measures the person knew about (offer types and planned measures). */
  known?: string[];
  /** Agreed to be contacted about these. */
  contact?: SurveyContact[];
  /** Company questions: question id -> choice indexes, a 1-5 score or a text. */
  company?: Record<string, number[] | number | string>;
}

/** Survey work package (14 Dec 2026): one company question of a campaign. */
export interface SurveyQuestion {
  id: string;
  /** In the languages the desk wrote; a missing language shows English, then French. */
  text: Localized;
  kind: 'one' | 'many' | 'scale' | 'text';
  choices?: Localized[];
  /** Who sees it: everyone, one site, people with a car day, people with a PT day. */
  ask: 'all' | 'carDay' | 'ptDay' | { siteId: SiteId };
  /** Taken from the question bank (`SURVEY_BANK`). */
  bankId?: string;
}

export type SurveyReward = { kind: 'none' } | { kind: 'draw'; prize: Localized; winners: number } | { kind: 'credit'; chf: Chf };

/**
 * Survey work package (14 Dec 2026): the yearly commute survey the desk runs. One per year, kept in
 * the company meta (`Meta.surveys`). The core questions are the tool's and stay the same every year;
 * the desk adds up to five of its own. `launchedAt`: the desk opened it (it opens to people on
 * `opensOn`); `closedAt`: the desk closed it early (else it closes after `closesOn`).
 */
export interface SurveyCampaign {
  year: number;
  /** Absent = every site. */
  siteIds?: SiteId[];
  opensOn: IsoDate;
  closesOn: IsoDate;
  /** Reminders to those who have not answered: days after opening, and days before closing. */
  reminders: { afterDays: number[]; beforeCloseDays?: number };
  reward: SurveyReward;
  questions: SurveyQuestion[];
  /** Planned measures asked about on top of the live offers. */
  measures: SurveyMeasure[];
  /** Answer share the desk aims for (percent). */
  targetPct: number;
  createdAt: IsoDateTime;
  launchedAt?: IsoDateTime;
  closedAt?: IsoDateTime;
  /** What the tool sent: the opening news, and each reminder's day. */
  sent?: { opened?: IsoDateTime; reminders: IsoDate[]; closed?: IsoDateTime };
  /** The prize draw, once made (seeded, in the audit log). */
  draw?: { at: IsoDateTime; seed: string; winners: EmployeeId[] };
}

export type FinderId = 'badPt' | 'couldSwitch' | 'bikePotential' | 'parkRail' | 'shiftGap' | 'carpoolPotential';

export type Segment = 'goodPt' | 'cycling' | 'noAlternative';

// ---------------------------------------------------------------------------------------------
// Demo identity
// ---------------------------------------------------------------------------------------------

/** D0 (P8): `reception` sees today's gate list and a plate lookup only (M9); `ROLE_ACCESS` in contract/daily.ts. */
/** Q4 (Cyprien 10 Dec): `viewer` (CSR, management) reads the reports only, with no names. */
/** Dashboard (Cyprien 10 Dec): `fleetManager` runs the pool vehicles (fleet area) and nothing else. */
export type DeskRole = 'mobilityManager' | 'hr' | 'finance' | 'reception' | 'viewer' | 'fleetManager' | 'auditor';

export interface DeskUser {
  id: DeskUserId;
  name: string;
  role: DeskRole;
  /** HR and finance read only (guess). */
  readOnly: boolean;
  /** D0 (P8): sign-in e-mail, for the users list. */
  email?: string;
  /** D0 (P8): sites and car parks the user works for (reception: the car parks of its gate). Absent = all. */
  siteIds?: SiteId[];
  carParkIds?: CarParkId[];
  /**
   * A0 (audit Q10): the desk user's own employee record, when they are staff too. They may not
   * decide on it (decisions, money): another desk user does, and the attempt is logged.
   */
  employeeId?: EmployeeId;
}

// ---------------------------------------------------------------------------------------------
// Messages on a request (X0, T18 builds them)
// ---------------------------------------------------------------------------------------------

/**
 * One message on a request, between the desk and the employee who made it. `askDocument` asks for
 * a proof (answered by sending one), `offerSpace` proposes something else (answered accepted or
 * declined), `clarify` asks a question, `text` is a plain note.
 */
export interface RequestMessage {
  id: MessageId;
  requestId: RequestId;
  from: 'desk' | 'employee';
  /** Desk user or employee id. */
  by: string;
  at: IsoDateTime;
  kind: 'text' | 'askDocument' | 'offerSpace' | 'clarify';
  body: string;
  /** Documents sent with it (stored files, as proofs). */
  attachments?: Proof[];
  /** For `askDocument`: the kind of document asked for. */
  document?: DocumentKind;
  /** For `offerSpace`: what the desk proposes. */
  proposal?: { carParkId: CarParkId; spaceId?: string; dates?: IsoDate[]; period?: { from: IsoDate; to: IsoDate }; /** R5 review: the site's name when the car park is not at the person's own site (set by the API). */ otherSite?: string; /** M2: the price of a permit at that car park, for a permit request (set by the API). */ price?: { chf: number; unit: PriceUnit } };
  /** The employee's answer to `offerSpace` (or `askDocument` once a document came). */
  /** `expired`: not answered within `CompanyConfig.acceptWithinDays` (process flows Q2): the offer is withdrawn. */
  answer?: 'accepted' | 'declined' | 'expired';
  answeredAt?: IsoDateTime;
  /** R5 (N-04): a declined offer waits on the desk until the desk writes or decides again. */
  followedUpAt?: IsoDateTime;
  /** When the other side read it. */
  readAt?: IsoDateTime;
}

// ---------------------------------------------------------------------------------------------
// Company configuration (X0; C1 loads it, T16 makes it editable)
// ---------------------------------------------------------------------------------------------

/** HR fields a company maps at onboarding; a field it lacks is hidden from rules. */
export type HrFieldKey = keyof HrFields | 'department' | 'costCentre' | 'contractPct' | 'workPattern' | 'reducedMobility';

export interface HrFieldMapping {
  /** Where the value comes from: an upload column, an LDAP attribute, or not available. */
  source: 'upload' | 'ldap' | 'hrExport' | 'none';
  /** Column or attribute name. */
  column?: string;
}

/**
 * One object holding every company-specific rule of the rules review (scope "company" or "tool
 * default"). Offers, tiers and exclusivity groups stay as their own lists. Money in CHF, times local.
 */
export interface CompanyConfig {
  /**
   * No yearly permit for homes within this walk of the site: the computed walk door to door
   * (`CommuteRecord.modes.walk`), not a straight line (Cyprien, 10 Dec). 0 = no zone. Walks are
   * computed up to 45 min, so a limit above 45 works as 45.
   */
  exclusionZone: { maxWalkMin: number };
  /** How reduced mobility is known (HR field, or declared with a proof the desk checks) and whether it has dedicated spaces. */
  reducedMobility: { source: 'hr' | 'declaredProof' | 'both' };
  /** Mapping of HR fields; absent key = not available. */
  hrFields: Partial<Record<HrFieldKey, HrFieldMapping>>;
  /** The company's one slot list (T6); a `full` slot always exists. Car parks sell the slots their access hours cover (`SlotType.carParkIds` narrows it). */
  slotTypes: SlotType[];
  /**
   * Releases by slot (T6): `partial` lets a holder release one slot of a day (a morning);
   * `splitOnRebook` lets a released full day be handed out slot by slot, else only to a full-day booking.
   */
  release?: { partial: boolean; splitOnRebook: boolean };
  /** Shift slots bookable by anyone, not only that shift's workers (T6, Q5). Default off. */
  shiftSlotsOpenToAll?: boolean;
  /** Visitor days: charged to the host's cost centre, free, or not tracked. */
  visitor: { billing: 'hostCostCentre' | 'free' | 'notTracked' };
  /** Credit per released day; paid on release unless `onlyWhenRebooked`. */
  releaseCredit: { chf: Chf; onlyWhenRebooked: boolean };
  carpool: {
    /** Crew size counting the driver; the maximum follows the driver's vehicle seats. */
    crewMin: number;
    /** The driver's rate: a discount on the standard permit, or a fixed monthly price. */
    discountPct?: number;
    driverPriceChf?: Chf;
    /** Days a driver left alone keeps the carpool rate. */
    graceDays: number;
    maxDetourMin: number;
    maxDetourPct: number;
    arrivalWindowMin: number;
    departureWindowMin: number;
    /** C1: a company cap on crew size (driver included); the driver's vehicle seats limit it too (K2). */
    crewMax?: number;
  };
  tieBreak: TieBreak;
  dailyRoundAt: ClockTime;
  leftoversUntil: ClockTime;
  /**
   * ST1 (Cyprien 15 Dec 2026): a waitlisted day closes when its slot starts; with a time here, already at
   * that time the day before (e.g. "18:00"). After closing nothing is offered from that day's waiting list.
   * Absent or null = the slot's start.
   */
  waitlistClosesAt?: ClockTime | null;
  acceptWithinDays: number;
  deskReviewWorkingDays: number;
  /** Public holidays: a Swiss canton ("VD") or none. Per site when sites are in several cantons. */
  holidayCalendar: {
    canton: string | null;
    bySite?: Record<SiteId, string>;
    /** C1: the company's own closing days (bridge days, end of year), on top of the canton's holidays. */
    closingDays?: IsoDate[];
  };
  workdays: Weekday[];
  timezone: string;
  workingWeeksPerYear: number;
  surveyRequired: boolean;
  shiftArrivalBufferMin: number;
  /** Declared fields that count on the employee's word (the others wait for the desk). */
  trustedDeclarations: PersonalField[];
  /** Bad PT also when fewer departures than this reach the site in the arrival window. */
  badPt: {
    minDeparturesInWindow: number;
    /** C1 (from R4): a PT/car ratio from this value up reads "no usable PT". Tool default 5. */
    noUsablePtRatio?: number;
  };
  /**
   * How site access is judged in the climate report and Prism's pages (Cyprien, 10 Dec 2026: the
   * company's options, not Prism's own defaults). Read it with `siteAccessOf(config)`.
   */
  siteAccess?: SiteAccess;
  /** Quotas shared by several offers (Offer.quota.groupId). */
  quotaGroups: QuotaGroup[];
  /** Groups smaller than this are hidden outside the desk. */
  privacyThreshold: number;
  /** C1: carpool matching and shuttle finder thresholds (the vehicle hour price is the company's). */
  shuttle?: { minPeople: number; windowMin: number; vehicleHourChf: Chf };
  /**
   * I6 (Cyprien 14 Dec): what one parking space costs the company a year (rent, upkeep, land).
   * Insights weigh a space freed against it (shuttles, findings). Unset: the tool default.
   */
  spaceYearlyChf?: Chf;
  /** Ids the screens default to (no demo ids in code). */
  defaultSiteId?: SiteId;
  mainCarParkId?: CarParkId;
  /** D0 (P6): what people who lose their space to a closure get when no other space is left, per day. */
  closureCompensation?: { kind: 'ptDayPass' | 'credit' | 'none'; chfPerDay: Chf };
  /** D0 (P7): wage types, cut-off and pay day, export layout of the payroll system. */
  payroll?: PayrollConfig;
  /** D0 (P5): e-mail defaults and the desk's answer time shown on "Ask the desk". */
  notifications?: {
    defaultEmail: EmailPreference;
    digestAt?: ClockTime;
    deskAnswerWorkingDays: number;
    /** W2: the employee app's address the e-mails link to (absent: the demo's `https://pendular.demo/`). */
    appUrl?: string;
  };
  /** F0: travel policy and fleet setup. Read it with `travelPolicyOf(config)`, which fills the tool defaults. */
  travel?: TravelPolicy;
  /**
   * Modules the company runs (Cyprien, 10 Dec 2026). Absent key = on. Read it with `modulesOf(config)`.
   * Planning a work trip always stays (CO2, alternatives); these switch off what needs a fleet,
   * an expense process or carpool matching.
   */
  modules?: Partial<CompanyModules>;
  /** A0: audit log retention (within the tool's limits) and alert rules. Absent = tool defaults (`AUDIT_RETENTION`, `AUDIT_ALERTS`). */
  audit?: AuditConfig;
}

/**
 * Site access settings (`CompanyConfig.siteAccess`): minutes door to door that count as a
 * reasonable commute; what a good public transport connection is; the minutes accepted on foot,
 * by bike and by e-bike; whether the bike and the e-bike count as ways of coming; and the
 * minutes from the car to the door at the site (the company's own car park, not a search for a space).
 */
export interface SiteAccess {
  maxMin: number;
  /** Most changes of a good PT connection: 0 to 2, 3 = any. */
  goodPtMaxChanges: 0 | 1 | 2 | 3;
  /** Connections an hour a good PT connection needs at least: 0 (any), 2 or 4. */
  goodPtPerHour: 0 | 2 | 4;
  walkMin: number;
  bikeMin: number;
  ebikeMin: number;
  bikeCounts: boolean;
  ebikeCounts: boolean;
  /** Minutes from parking the car to the door at the site. */
  parkMin: number;
}

/** The optional modules a company switches on or off (`CompanyConfig.modules`). */
export interface CompanyModules {
  /**
   * Parking (split of 14 Dec 2026, a travel-only company): car parks, offers, requests, rounds, permits,
   * daily bookings and releases, reception. Off also turns carpool off (the carpool permit is a parking space).
   * Absent = on, like the others.
   */
  parking: boolean;
  /** Pool vehicles: booking, keys, check-out and return, damage, the desk's fleet screens. */
  fleet: boolean;
  /** Travel expenses: claims for work trips, the travel policy's refund verdicts, the desk's claims screens. */
  travelExpense: boolean;
  /** Carpooling: the profile, matches, crews and the carpool permit. */
  carpool: boolean;
  /**
   * JM task 2 (O7, Cyprien 15 Dec 2026): operations, done for someone else: visitor spaces (these also
   * need parking), taxis and other operations requests, the desk's Operations group. Absent = on.
   */
  operations: boolean;
  /**
   * The commute survey (14 Dec 2026): the yearly survey, the week check before an offer or after a
   * change, the desk's Survey screen. Off: the climate report counts benefits held and similar
   * colleagues only; answers already given are kept. Absent = on.
   */
  survey: boolean;
}
export type CompanyModule = keyof CompanyModules;

// ---------------------------------------------------------------------------------------------
// Daily-task screens (D0, 9 Dec 2026): contacts, grant terms, notifications, closures, payroll,
// reception, desk thread. Mockups M1-M10; tasks P1-P9 fill them (contract/README.md).
// ---------------------------------------------------------------------------------------------

export type ContactId = Id;
export type NotificationId = Id;
export type ClosureId = Id;
export type IncidentId = Id;

/** D0 (P2): something the desk did for the person, and from which contact. */
export interface MadeByDesk {
  deskUserId: DeskUserId;
  at: IsoDateTime;
  contactId?: ContactId;
}

/** D0 (P2): how the person reached the desk, or the desk reached them. */
export type ContactChannel = 'phone' | 'email' | 'desk' | 'teams' | 'letter';

/**
 * D0 (P2): a call, e-mail or visit the desk logged (M3). Counted for the manager (desk load);
 * files are private to the desk like proofs and join a request's proofs when one is made from it.
 */
export interface Contact {
  id: ContactId;
  employeeId: EmployeeId;
  channel: ContactChannel;
  direction: 'in' | 'out';
  /** When it happened (received, called). */
  at: IsoDateTime;
  /** Who logged it, and when. */
  by: DeskUserId;
  loggedAt: IsoDateTime;
  /** What they said, in the operator's words. */
  summary: string;
  files?: Proof[];
  /** "Call back": open until `doneAt` (M5 "Calls to follow up"). */
  followUp?: { on?: IsoDate; doneAt?: IsoDateTime; doneBy?: DeskUserId; note?: string };
  /** What the desk made from it. */
  requestIds?: RequestId[];
  bookingIds?: BookingId[];
  releaseIds?: ReleaseId[];
}

/** D0 (P3): a document the person must still send for a grant to stay (M4). */
export interface GrantCondition {
  document: DocumentKind;
  /** What exactly, in the desk's words ("medical certificate with end date"). */
  text?: string;
  by: IsoDate;
  /** If it does not come: remind only, remind then end the grant on `endOn`, or put it in the inbox. */
  ifMissing: 'remind' | 'remindThenEnd' | 'askDesk';
  endOn?: IsoDate;
  /** The T18 `askDocument` message that carries it. */
  messageId?: MessageId;
  remindedAt?: IsoDateTime;
  /** Set when the document came and the desk accepted it. */
  metAt?: IsoDateTime;
}

/** D0 (P3): a long leave on a grant: no fee, space to the occasional pool, place kept. */
export interface GrantSuspension {
  from: IsoDate;
  /** Last day away, inclusive. */
  to: IsoDate;
  reason: string;
  at: IsoDateTime;
  by: string;
  /** The employee's suspension request (P9), when it came from one. */
  requestId?: RequestId;
  /**
   * B5 (Y5): the leave runs past the last grant held (maternity leave over New Year before the
   * next year's permit is granted): its last day. The next grant of the same kind carries the rest
   * when it is made (`carrySuspensions`).
   */
  carriesTo?: IsoDate;
}

export type GrantActionKind = 'changeVehicle' | 'move' | 'suspend' | 'resume' | 'end' | 'review' | 'conditionMet' | 'terms';

/** D0 (P3): one change to a grant after it was given, from a date. */
export interface GrantChange {
  at: IsoDateTime;
  by: string;
  action: GrantActionKind;
  /** First day the change counts. */
  from: IsoDate;
  /** What changed, in words the person page and the employee read (keys `grant.change.<action>`). */
  text: TextRef;
  /** Values before the change (car park, space, plate, to…), for the history. */
  before?: Record<string, string | number | null>;
}

/** D0 (P5): how a person gets desk news by e-mail. */
export type EmailPreference = 'each' | 'digest' | 'off';

export type NotificationKind =
  | 'decision'
  | 'waitlistOffer'
  | 'deskMessage'
  | 'condition'
  | 'grantChange'
  | 'campaign'
  | 'reminder'
  | 'closure'
  | 'statement'
  /** F0: a pool vehicle booking changed (moved, cancelled by a block), a return is late. */
  | 'fleet'
  /** F0: a trip approved or refused, a claim decided. */
  | 'travel'
  /** U5: the desk did something on the person's behalf (released days, booked, an address decided). */
  | 'deskAction'
  /** U5: a carpool crew changed (a passenger confirmed or left). */
  | 'carpool'
  /** Q3: welcome to a joiner (on upload, and 5 working days before the first day). */
  | 'welcome'
  /** Survey work package (14 Dec 2026): the yearly survey opened, a reminder, the draw; a week check is due. */
  | 'survey';

/**
 * D0 (P5): news for one employee: a card on Home (M10) and, per their preference, an e-mail with
 * the same sentence in their language. Written in every language when made, like decisions.
 */
export interface Notification {
  id: NotificationId;
  employeeId: EmployeeId;
  at: IsoDateTime;
  kind: NotificationKind;
  title: Localized;
  body: Localized;
  requestId?: RequestId;
  grantId?: GrantId;
  roundId?: RoundId;
  closureId?: ClosureId;
  /** F0: the booking, trip or claim the news is about. */
  fleetBookingId?: FleetBookingId;
  tripId?: BusinessTripId;
  claimId?: ClaimId;
  /** The one thing to do, when there is one. */
  action?: { kind: 'open' | 'sendDocument' | 'answerOffer' | 'appeal' | 'request' | 'statement' | 'fleetBooking' | 'trip' | 'claim' | 'survey' | 'weekCheck'; requestId?: RequestId; label: Localized };
  /** Set when an e-mail was written to the outbox (the demo sends nothing). */
  emailedAt?: IsoDateTime;
  readAt?: IsoDateTime;
  /**
   * B4 (Y2): who the news is signed by: the mobility desk when a desk user did or wrote something,
   * Pendular when the tool did it alone (a crew change, a round's result). Absent: by kind (`senderOf`).
   */
  from?: 'desk' | 'pendular';
}

/** D0 (P5): an e-mail the tool would send; the demo keeps it in an outbox the desk can read. */
export interface OutboxEmail {
  id: Id;
  employeeId: EmployeeId;
  to: string;
  lang: Lang;
  subject: string;
  body: string;
  at: IsoDateTime;
  notificationId?: NotificationId;
  roundId?: RoundId;
  digest?: boolean;
  /** U5: not sent yet: the day's digest as it stands, going out at `at` (the outbox lists it, nothing is stored). */
  scheduled?: boolean;
}

export type CampaignStep = 'announce' | 'reminder' | 'close' | 'results' | 'appealsClose';
export type CampaignOutcome = 'granted' | 'waitlisted' | 'refused' | 'otherOffer';

/** D0 (P5): one dated step of a round's campaign (M6). */
export interface CampaignDate {
  id: Id;
  step: CampaignStep;
  on: IsoDate;
  /** Reminders: everyone, or only people who have not asked yet. */
  audience?: 'all' | 'notAsked';
  sentAt?: IsoDateTime;
  /** How many people it reached. */
  reached?: number;
}

/** D0 (P5): the messages of a campaign, in every language. */
export interface CampaignMessage {
  subject: Localized;
  body: Localized;
}

export interface RoundCampaign {
  dates: CampaignDate[];
  announce?: CampaignMessage;
  reminder?: CampaignMessage;
  /** One per outcome; `{firstName}`, `{place}`, `{appealUntil}` are filled per person. */
  results?: Partial<Record<CampaignOutcome, CampaignMessage>>;
  /** Days after results to appeal: a copy of the offer's window (Q3, 11 Dec: the offer sets it; the campaign does not). */
  appealWithinDays?: number;
}

/**
 * D0 (P6): spaces out of a car park for dates (works, events, snow), or with no end (`to: null`,
 * "what if we lose this car park"). Occupancy and the rounds read capacity less the closure.
 */
export interface Closure {
  id: ClosureId;
  carParkId: CarParkId;
  /** Pools hit; absent = spread over the car park's pools. */
  poolIds?: PoolId[];
  spaces: number;
  /** Of which with these features (EV, accessible…), so moves can follow K1 rules. */
  features?: { feature: SpaceFeature; spaces: number }[];
  namedSpaces?: string[];
  from: IsoDate;
  /** Last day closed, inclusive; null = no end. */
  to: IsoDate | null;
  /** Shown to the people hit. */
  reason: Localized;
  status: 'draft' | 'applied' | 'cancelled';
  createdAt: IsoDateTime;
  by: DeskUserId;
  appliedAt?: IsoDateTime;
  /** What each person hit gets, as applied. */
  fixes?: ClosureFix[];
}

/** D0 (P6): what one person hit by a closure gets. */
export interface ClosureFix {
  employeeId: EmployeeId;
  grantId?: GrantId;
  bookingId?: BookingId;
  dates: IsoDate[];
  fix: 'move' | 'compensate' | 'cancel' | 'none';
  to?: { carParkId: CarParkId; poolId?: PoolId; space?: string };
  compensation?: { kind: 'ptDayPass' | 'credit'; chfPerDay: Chf };
}

/** D0 (P7): one payroll wage type ("5410 Parking permit"). */
export interface WageCode {
  code: string;
  label: string;
}

/** D0 (P7): the company's payroll settings (onboarding). */
export interface PayrollConfig {
  /** Per ledger kind; `byOffer` wins for an offer that has its own. */
  wageCodes: Partial<Record<LedgerKind, WageCode>>;
  byOffer?: Record<OfferId, WageCode>;
  /** Day of the month changes must be in by, and the payslip day. */
  cutOffDay: number;
  payDay: number;
  /** Column layout of the export for the payroll system. */
  layout: 'generic' | 'abacus' | 'sap' | 'swissSalary';
}

/** D0 (P7): a payroll month: open until HR closes it; a later decision is a correction next month. */
export interface PayrollMonth {
  month: IsoMonth;
  status: 'open' | 'closed';
  cutOffOn: IsoDate;
  payOn: IsoDate;
  closedAt?: IsoDateTime;
  closedBy?: DeskUserId;
  /** Totals frozen at close (CHF, company side as `LedgerLine`). */
  frozen?: { lines: number; deductionsChf: Chf; allowancesChf: Chf };
  /**
   * P7: the lines paid in this month, frozen at close: one per person and ledger kind (and per
   * month corrected), company side as `LedgerLine`, wage code set. Later decisions are compared
   * with them and paid as corrections in the next open month.
   */
  lines?: LedgerLine[];
}

/** D0 (P8): something reception or the desk noted at a car park (a car blocking the exit…). */
export interface Incident {
  id: IncidentId;
  at: IsoDateTime;
  /** The desk user who logged it, or (`reportedBy: 'employee'`) the employee who reported it. */
  by: DeskUserId | EmployeeId;
  carParkId: CarParkId;
  /** The plate of the car in the wrong place; empty when an employee reports a full area. */
  plate: string;
  /** Who the plate belongs to, when known; the incident joins their history (M2). */
  employeeId?: EmployeeId;
  /** B5 (QW1): `full` = an employee found the area full. */
  kind: 'blocking' | 'noRight' | 'damage' | 'other' | 'full';
  text: string;
  /** B5 (QW1): reported from the employee app ("Someone is in my space", "Area full"). */
  reportedBy?: 'employee';
  /** B5 (QW1): the space the employee found taken. */
  space?: string;
  /** B5 (QW1): the day space the employee was given instead. */
  bookingId?: BookingId;
  /** B5 (QW1): the desk closed it (dashboard to-do); absent = open. */
  closedAt?: IsoDateTime;
  closedBy?: DeskUserId;
  /** sim-world-1: what the desk did about it (asked when closing). */
  closeReason?: string;
}

/** D0 (P9): what changed in the person's life ("Something changed?", M10). */
export type LifeEventKind = 'moving' | 'newVehicle' | 'temporaryNeed' | 'longLeave' | 'carpool';

/**
 * D0 (P9): a message in the person's general thread with the desk ("Ask the desk"): the T18
 * message rules, not tied to a request.
 */
export interface DeskThreadMessage {
  id: MessageId;
  employeeId: EmployeeId;
  from: 'desk' | 'employee';
  /** Desk user or employee id. */
  by: string;
  at: IsoDateTime;
  body: string;
  topic?: LifeEventKind | 'payment' | 'other';
  attachments?: Proof[];
  /** An employee message the desk answered (a desk message after it). */
  answeredAt?: IsoDateTime;
  readAt?: IsoDateTime;
}

/** Desk note (Cyprien 10 Dec): what an internal note is written on. */
export type DeskNoteKind = 'person' | 'request' | 'grant';

/**
 * Desk note (Cyprien 10 Dec): the desk's internal working note on a person, a request or a grant.
 * One note per subject, edited in place; each save keeps the text before it in `versions`. Never
 * sent to the employee: no /api/me route reads this collection.
 */
export interface DeskNote {
  /** `<kind>:<subject id>`, e.g. "grant:G-00001". */
  id: string;
  kind: DeskNoteKind;
  subjectId: string;
  /** The person the subject belongs to (the person page shows the notes of their requests and grants). */
  employeeId: EmployeeId;
  /** Empty once cleared; the earlier text stays in `versions`. */
  text: string;
  at: IsoDateTime;
  /** Desk user id. */
  by: string;
  /** Earlier texts, newest first. */
  versions: { text: string; at: IsoDateTime; by: string }[];
}

// ---------------------------------------------------------------------------------------------
// ST0 (storage at scale, 15 Dec 2026): records the relational store adds
// ---------------------------------------------------------------------------------------------

/**
 * Pareto and Paths figures of one person and site at a date. A new version is written only when the
 * figures change; `commutes` keeps the current one. A placement points to the version it was ranked on.
 */
export interface CommuteVersion {
  /** "<employeeId>@<siteId>#<hash>" */
  id: string;
  employeeId: EmployeeId;
  siteId: SiteId;
  /** When these figures were first seen. */
  at: IsoDateTime;
  /** Short hash of the figures, so an unchanged refresh writes nothing. */
  hash: string;
  /** The commute record as it was (CommuteRecord in fixtures.ts). */
  record: CommuteRecord;
}

/**
 * Per person and month, what quotas, reports, insights and the person page count. Settled when payroll
 * closes the next month (closing month M settles M-1); until then computed from the bookings.
 */
export interface MonthCount {
  /** "<employeeId>@<YYYY-MM>" */
  id: string;
  employeeId: EmployeeId;
  month: string;
  /** Days granted (slot weights: a half day 0.5), per quota group or offer id. */
  daysBooked: Record<string, number>;
  daysReleased: number;
  noShows: number;
  settledAt?: IsoDateTime;
}
