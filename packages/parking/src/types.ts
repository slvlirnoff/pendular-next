/**
 * Pendular, the parking tool: domain types.
 *
 * Eight objects carry the product (spec, "Concepts and data model"): company, site, car park,
 * space pool, employee, offer, request, grant. Around them: allocation rounds and their tiers,
 * daily bookings and releases, and ledger lines for payroll and finance.
 *
 * Plain data only: no class, no Date (times are strings), so the same objects travel over HTTP,
 * sit in JSON fixtures and in the memory store. Every value marked (guess) in the spec is a
 * setting in `CompanySettings`, not a constant.
 */
import type { LatLon, TimeWindow, Weekday } from '@pareto/engine/types';

export type { LatLon, TimeWindow, Weekday };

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

/** Where a saved figure came from and when (T9): saved = recorded or stored, live = fetched now. */
export interface DataFreshness {
  fetchedAt: IsoDateTime;
  source: 'saved' | 'live';
}

// ---------------------------------------------------------------------------------------------
// Company, sites, car parks, pools
// ---------------------------------------------------------------------------------------------

/** Every (guess) of the spec, as a setting with the demo's default (see data/demo/company.json). */
export interface CompanySettings {
  /** Credit per released day, and whether it is paid only when someone rebooked the day (default false: paid on release). */
  releaseCreditChf: Chf;
  releaseCreditOnlyWhenRebooked: boolean;
  /** PT subscription subsidy: share of the pass and yearly cap. */
  ptSubsidyPct: number;
  ptSubsidyCapChf: Chf;
  /** Occasional days a month left open to holders of a PT subsidy or a mobility budget. */
  occasionalDaysForSubsidyHolders: number;
  /** Daily round: when requests close and the round runs, and until when leftovers are first come. */
  dailyRoundAt: ClockTime;
  leftoversUntil: ClockTime;
  /** Days an employee has to accept a yearly permit before it goes to the waitlist. */
  acceptWithinDays: number;
  /** No yearly permit for homes under this distance or PT time (exclusion zone). */
  exclusionZone: { maxKm: number; maxPtMin: number };
  /** Maps and finder counts hide cells and groups with fewer people than this. */
  privacyThreshold: number;
  carpool: { maxDetourMin: number; maxDetourPct: number; arrivalWindowMin: number; crewMin: number; crewMax: number };
  shuttle: { minPeople: number; windowMin: number; vehicleHourChf: Chf };
  /** Yearly value of one space (permit revenue or rent), for "spaces it could free". */
  spaceValuePerYearChf: Chf;
  /** Desk can run a tiered round with a renewal tier and a department floor; both off by default. */
  renewalTierDefault: boolean;
  departmentFloorPctDefault: number | null;
  /** Geocoder used after swisstopo and MOTIS ("pelias" only if confirmed). */
  geocoders: ('swisstopo' | 'motis' | 'pelias')[];
  /**
   * The mobility survey must be answered before asking for any offer (T12). Absent = false.
   * An offer can ask for it on its own with `Offer.requiresSurvey`.
   */
  surveyRequiredForRequests?: boolean;
}

export interface Company {
  id: CompanyId;
  name: string;
  legalEntities: string[];
  /** First month of the fiscal year, 1 = January. */
  fiscalYearStartMonth: number;
  currency: 'CHF';
  languages: Lang[];
  timezone: string;
  settings: CompanySettings;
  /** Slots bookable across the company (T6); a site or car park can override them. Absent = full, am, pm. */
  slotTypes?: SlotType[];
}

/**
 * A bookable slot of a day (T6): full day, morning, afternoon or a shift, configured per company
 * and overridden per site or car park. `kind` maps it onto the older `DayPart`.
 */
export interface SlotType {
  id: SlotTypeId;
  kind: 'full' | 'am' | 'pm' | 'shift';
  from: ClockTime;
  to: ClockTime;
  label: Localized;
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
  /** Overrides the company's slots for this site (T6). */
  slotTypes?: SlotType[];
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
  /** Overrides the site's slots for this car park (T6). */
  slotTypes?: SlotType[];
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
  | 'reserve';

export interface SpacePool {
  id: PoolId;
  carParkId: CarParkId;
  category: PoolCategory;
  spaces: number;
  /** Named spaces ("-2/105") when the pool has them. */
  namedSpaces?: string[];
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
  /** Which geocoder gave the location. */
  geocoder?: 'swisstopo' | 'motis' | 'pelias' | 'desk' | 'synthetic';
}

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
   * Employment dates (T13): a joiner starts mid-year, a leaver has `to`. Absent = employed for
   * the whole demo period. Grants and requests end with `to`.
   */
  employment?: { from: IsoDate; to?: IsoDate };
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
  /** The move date the employee gives; the new address counts from it. */
  effectiveOn: IsoDate;
  status: 'pending' | 'approved' | 'refused' | 'cancelled';
  decidedAt?: IsoDateTime;
  decidedBy?: DeskUserId;
  reason?: string;
  /** The desk moved the pin before approving. */
  fixedLocation?: LatLon;
  /** Requests and grants whose rules may change with the new address, for the desk to see. */
  affects?: { requestIds: RequestId[]; grantIds: GrantId[] };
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
  /** Minutes between the first PT arrival and the shift start; positive = PT arrives too late. */
  | 'shiftGapMin'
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

export type PersonalField = 'reducedMobility' | 'dependants' | 'carpoolConfirmed' | 'businessCarUse' | 'hasPlate';

/** What the employee holds today, so a rule can say "holds a permit". */
export type HoldingField = 'holdsPermit' | 'holdsPtSubsidy' | 'holdsBudget';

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
  shiftGapMin: 'access',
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
  holdsPermit: 'holding',
  holdsPtSubsidy: 'holding',
  holdsBudget: 'holding',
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
  | 'occasional'
  | 'carpool'
  | 'visitor'
  | 'release'
  | 'ptSubsidy'
  | 'bikeSubsidy'
  | 'mobilityBudget';

/** The four allocation processes (spec, "Allocation processes and calendar"). */
export type ProcessKind = 'instant' | 'firstCome' | 'tieredRound' | 'deskReview';

export type PriceUnit = 'month' | 'day' | 'halfDay' | 'year' | 'oneOff' | 'free';

export interface OfferPrice {
  unit: PriceUnit;
  chf: Chf;
  /** Per car park when it differs ("CHF 80 to 150 per month, by car park"). */
  byCarPark?: Record<CarParkId, Chf>;
  /** Half price, free, or charged to the host's cost centre. */
  note?: Localized;
}

export interface OfferSubsidy {
  /** Share of a purchase or pass, and a cap; or a fixed amount. */
  pct?: number;
  capChf?: Chf;
  fixedChf?: Chf;
  per: 'year' | 'month' | 'purchase';
  /** "once per 3 years". */
  everyYears?: number;
}

export interface OfferCalendar {
  /** Yearly round: opens, closes, runs; the permit period. */
  opensOn?: IsoDate;
  closesOn?: IsoDate;
  runsOn?: IsoDate;
  period: 'calendarYear' | 'anniversary' | 'month' | 'day' | 'halfDay' | 'shift' | 'oneOff';
  /** Monthly permits: day of the month requests open for the next month. */
  opensDayOfMonth?: number;
  /** Daily round: closes and runs at this time the working day before. */
  runsAt?: ClockTime;
}

export type DocumentKind = 'disabilityCard' | 'ptReceipt' | 'bikeInvoice' | 'shiftSchedule' | 'other';

export interface Offer {
  id: OfferId;
  type: OfferType;
  name: Localized;
  /** Shown to employees. */
  description: Localized;
  siteIds: SiteId[];
  carParkIds: CarParkId[];
  /** All must hold; null = everyone. */
  eligibility: Condition | null;
  exclusivityGroupId?: Id;
  price?: OfferPrice;
  subsidy?: OfferSubsidy;
  process: ProcessKind;
  calendar: OfferCalendar;
  /** Occasional days per month and person, per period. */
  quota?: { perMonth?: number; perYear?: number };
  documents: DocumentKind[];
  /** Fields the request form asks for. */
  declaredFields: PersonalField[];
  /** For a tiered round: the tier policy it is decided with. */
  roundPolicyId?: Id;
  active: boolean;
  /**
   * Versions (T7): an offer is never edited once it has requests; a new version replaces it for
   * new requests, while requests and grants keep the version they were made under. Absent = 1.
   */
  version?: number;
  /** The offer this version replaces, and the one that replaced it (then `active` is false). */
  replaces?: OfferId;
  replacedBy?: OfferId;
  /** From when the version takes new requests. */
  validFrom?: IsoDate;
  /** The mobility survey must be answered before asking for this offer (T12). */
  requiresSurvey?: boolean;
}

export interface ExclusivityGroup {
  id: Id;
  name: Localized;
  /** "one of" the offers, or "not together in the same month". */
  rule: 'oneOf' | 'notSameMonth';
  offerIds: OfferId[];
  /** What stays open anyway ("occasional parking up to 4 days a month"). */
  exception?: Localized;
}

// ---------------------------------------------------------------------------------------------
// Requests and grants
// ---------------------------------------------------------------------------------------------

export type RequestStatus = 'draft' | 'submitted' | 'needsCheck' | 'waitlisted' | 'granted' | 'refused' | 'cancelled' | 'expired';

/** Why a request sits in the desk's inbox (spec, "Inbox rules"). */
export type InboxReason = 'manualProcess' | 'proofToCheck' | 'tieAtCutOff' | 'addressFailed' | 'appeal' | 'carpoolPartner' | 'quota' | 'spotCheck';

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
  | 'fixAddress';

/** Inbox filter chips (T1): each groups one or more reasons. */
export type InboxGroup = 'toDecide' | 'proofs' | 'appeals' | 'spotCheck' | 'carpoolPartner' | 'address' | 'quota';

export const INBOX_GROUPS: Record<InboxGroup, InboxReason[]> = {
  toDecide: ['manualProcess', 'tieAtCutOff'],
  proofs: ['proofToCheck'],
  appeals: ['appeal'],
  spotCheck: ['spotCheck'],
  carpoolPartner: ['carpoolPartner'],
  address: ['addressFailed'],
  quota: ['quota'],
};

/** One carpool partner on a request (T3). */
export interface CarpoolPartner {
  employeeId: EmployeeId;
  confirmed: boolean;
  confirmedAt?: IsoDateTime;
  declinedAt?: IsoDateTime;
  /** Last reminder, by the requester or the desk; reminders are rate-limited. */
  remindedAt?: IsoDateTime;
}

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
  /** A history line the apps translate: key under d.hist.* with its params (R6). */
  say?: { key: HistoryKey; params?: Record<string, string | number> };
  /** A sentence already written in every language (the decision the employee reads, rule reasons). */
  sentence?: Localized;
}

/** History lines the API writes as keys (desk words d.hist.*). */
export type HistoryKey = 'replacedBy' | 'askedFor' | 'reminded' | 'proofChecked' | 'proofCleared';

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
  carpool?: { partners: CarpoolPartner[] };
  /**
   * A switch from something the person holds (T4, T5): that grant ends the day before
   * `period.from`, once this request is granted.
   */
  switchFrom?: { grantId: GrantId; offerId: OfferId; endsOn: IsoDate };
  /** The employee ticked "I understand" for what the request gives up. */
  acknowledgedGivesUp?: boolean;
  /** Made after its round closed (T2): never ranked, goes to the end of the waitlist in arrival order. */
  late?: boolean;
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
  appeal?: { at: IsoDateTime; text: string; proofs: Proof[]; outcome?: 'upheld' | 'rejected'; decidedAt?: IsoDateTime };
  history: RequestEvent[];
}

export type GrantKind = 'permit' | 'booking' | 'subsidy' | 'budget' | 'carpoolPermit';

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
  /** What the company pays the employee per the offer's subsidy unit. */
  subsidyChf?: Chf;
  /** Carpool crew members sharing the grant. */
  crew?: EmployeeId[];
  /**
   * Carpool crew grant (T3): one shared space, the price split evenly. One entry per member,
   * requester included; each member's own permit ends the day before `from`.
   */
  crewShares?: { employeeId: EmployeeId; priceShareChf: Chf }[];
  /** The slot (T6), when the grant is for one. */
  slotId?: SlotTypeId;
  /** Ended early (returned permit, switched benefit): the last day it runs, inclusive. Before `from`: it never runs. */
  endedOn?: IsoDate;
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
}

export type RoundKind = 'yearly' | 'monthly' | 'daily';
export type RoundStatus = 'open' | 'closed' | 'simulated' | 'published';

export interface Round {
  id: RoundId;
  kind: RoundKind;
  offerId: OfferId;
  name: Localized;
  carParkIds: CarParkId[];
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
}

export interface OccupancyCell {
  carParkId: CarParkId;
  poolId: PoolId;
  date: IsoDate;
  part: DayPart;
  capacity: number;
  /** Held by a permit on that day (not released). */
  granted: number;
  booked: number;
  released: number;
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
  | 'ptSubsidy'
  | 'bikeSubsidy'
  | 'mobilityBudget'
  | 'rentedSpaces';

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

export type SurveyLever = 'ptSubsidy75' | 'carpoolPartner' | 'guaranteedRideHome' | 'bikeParking' | 'shuttle' | 'flexibleStart';

export interface SurveyAnswer {
  employeeId: EmployeeId;
  year: number;
  submittedAt: IsoDateTime;
  /** Main mode per working day, and an optional second mode for combined trips. */
  week: Partial<Record<Weekday, { main: MainMode; second?: MainMode }>>;
  car?: { fuel: 'petrol' | 'diesel' | 'hybrid' | 'electric'; occupants: number };
  satisfaction: 1 | 2 | 3 | 4 | 5;
  /** Per alternative computed as realistic for that person, per lever. */
  willingness: { alternative: MainMode; lever: SurveyLever; answer: 'yes' | 'maybe' | 'no' }[];
  mainBarrier?: { choice: string; text?: string };
}

export type FinderId = 'badPt' | 'couldSwitch' | 'bikePotential' | 'parkRail' | 'shiftGap' | 'carpoolPotential';

export type Segment = 'goodPt' | 'cycling' | 'noAlternative';

// ---------------------------------------------------------------------------------------------
// Demo identity
// ---------------------------------------------------------------------------------------------

export type DeskRole = 'mobilityManager' | 'hr' | 'finance';

export interface DeskUser {
  id: DeskUserId;
  name: string;
  role: DeskRole;
  /** HR and finance read only (guess). */
  readOnly: boolean;
}
