/**
 * What the HTTP API sends and receives, beyond the domain types themselves. One response type per
 * screen where a screen needs a view the domain objects do not give directly.
 */
import type { CompareResult } from '@pareto/engine/types';
import type { TripsAnswer } from '@pareto/paths/types';
import type { CommuteMode, CommuteRecord, HectaresFile } from '../fixtures.js';
import type { SubsidyPay } from '../engine/subsidyPay.js';
import type {
  GenericDetails,
  PlaceAsk,
  TaxiDetails,
  WorkDayDetails,
  RequestStatus,
  Lang,
  Vehicle,
  AddressChangeRequest,
  AddressAsk,
  AddressDoubt,
  Booking,
  CarPark,
  Chf,
  ClockTime,
  Company,
  Condition,
  DayPart,
  DeclaredFields,
  DeskAction,
  DeskUser,
  DocumentKind,
  Employee,
  GrantId,
  OfferId,
  CarParkId,
  RequestId,
  EmployeeId,
  ExclusivityGroup,
  FinderId,
  GeocodeQuality,
  Grant,
  HomeAddress,
  InboxGroup,
  InboxReason,
  IsoDate,
  IsoDateTime,
  IsoMonth,
  LatLon,
  LedgerKind,
  Localized,
  MainMode,
  Offer,
  OfferType,
  OfferVersion,
  OccupancyCell,
  ParkingRequest,
  PersonaId,
  Placement,
  PoolCategory,
  ProofItem,
  Release,
  Round,
  RoundDiff,
  RoundOverride,
  RoundPolicy,
  SavedRule,
  Segment,
  Site,
  SiteId,
  SlotTypeId,
  SpacePool,
  SurveyAnswer,
  SurveyCampaign,
  SurveyMeasure,
  SurveyQuestion,
  TextRef,
  Tier,
  CarpoolCrew,
  CarpoolProfile,
  CarpoolRole,
  CompanyConfig,
  CrewPassenger,
  QuotaGroup,
  QuotaGroupId,
  RequestMessage,
  RequestNeeds,
  RequestWishes,
  SpaceFeature,
  Weekday,
  HrFieldKey,
} from '../types.js';
import type { DeskArea, DueItem, GrantPreview, GrantTerms, InboxTiles, LastContact, ThreadSummary, WaitingItem } from './daily.js';
import type { Contact, Incident, Notification } from '../types.js';
import type { FleetBookingView } from './fleet.js';
import type { ContactDetails, InboxSiteLine } from './dashboard.js';
import type { ObservedSplitInfo } from './climateTypes.js';
import type { SurveyProgress } from '../survey/results.js';
import type { RuleCheck } from '../engine/ruleWords.js';

// ---------------------------------------------------------------------------------------------
// Demo identity and clock
// ---------------------------------------------------------------------------------------------

/** Who the request is from: the X-Demo-User header holds a desk user id or an employee id. */
export const DEMO_USER_HEADER = 'X-Demo-User';
/**
 * A3: "Open their app" (`?as=<employee>&deskView=1&by=<desk user>`): the desk user looking. The API
 * logs the reads as theirs (`viewAs` the employee) and refuses every write.
 */
export const DESK_VIEW_HEADER = 'X-Demo-View-By';
/**
 * Demo companies (workspaces, 14 Dec 2026): which company of the demo server a call is for. Absent or
 * unknown = the server's main company (Demo SA). The apps send the company kept at sign-in.
 */
export const DEMO_COMPANY_HEADER = 'X-Demo-Company';
/** Q11: the user's reason for a change whose body has no room for one (settings, roles), URI-encoded. */
export const AUDIT_REASON_HEADER = 'X-Audit-Reason';
/**
 * Writes the desk view may try without keeping anything (the API runs them and rolls back, logged
 * as a read): a trip search, so the desk can see the person's options with them on the phone.
 */
export const DESK_VIEW_TRY: ReadonlySet<string> = new Set(['POST /api/me/trips/search']);

export type Me =
  /** D0 (P8): `access` = the role's areas (`ROLE_ACCESS`), for the shell's nav. */
  | { kind: 'desk'; user: DeskUser; access?: { see: DeskArea[]; write: DeskArea[] } }
  | { kind: 'employee'; employee: Employee };

export interface DemoUsers {
  desk: DeskUser[];
  /** The six personas first, then a few others for the switcher. */
  employees: { id: EmployeeId; name: string; persona?: PersonaId; siteId: SiteId; department: string }[];
}

export interface DemoClock {
  /** The demo's "now", local time with offset. */
  now: IsoDateTime;
  /** Rounds that ran because the clock moved past their time. */
  ran?: string[];
}

export interface Health {
  ok: true;
  service: 'parking-api';
  version: string;
  /** Where the data comes from: fixtures (mock), memory store, or Postgres. */
  store: 'fixtures' | 'memory' | 'postgres';
  dataSource: 'synthetic' | 'recorded' | 'mixed';
  /**
   * Split of 14 Dec 2026: `demo` (role switcher, ?as=, ?sim=, mock, clock, reset, demo companies) or
   * `production` (a real company: password sign-in, session cookie, real clock, no demo route).
   * Absent = demo (older APIs). The apps read it at start.
   */
  mode?: 'demo' | 'production';
  /** Production: the ways to sign in. `sso` names the company sign-in (button "Sign in with Infomaniak", GET /api/auth/sso/start). */
  signIn?: { password: boolean; sso?: string; /** E-mail domains that go to the company sign-in (PARKING_OIDC_DOMAINS). */ ssoDomains?: string[] };
  /**
   * Usage statistics (14 Dec 2026, apps/parking-api/STATS.md): the Umami site the apps count for and where
   * they post (same host, the server's Caddy hands it to Umami). Absent = the apps send nothing.
   */
  stats?: { website: string; send: string };
}

// ---------------------------------------------------------------------------------------------
// Company and setup (A4)
// ---------------------------------------------------------------------------------------------

export interface CompanySetup {
  company: Company;
  sites: Site[];
  carParks: CarPark[];
  pools: SpacePool[];
}

/** `id` (T16): the desk may name a new car park's id (a slug, unused); absent = made from the name. Ignored on PUT. */
export type CarParkInput = Omit<CarPark, 'id'> & { id?: CarParkId; pools: Omit<SpacePool, 'id' | 'carParkId'>[] };

// ---------------------------------------------------------------------------------------------
// A1 inbox
// ---------------------------------------------------------------------------------------------

export interface InboxStats {
  /** Today at the main site. */
  occupancyToday: { siteId: SiteId; used: number; capacity: number; releasedRebooked: number };
  openRequests: { total: number; needCheck: number; waitingForRound: number };
  nextRound: { roundId: string; name: Localized; runsAt: IsoDateTime; requests: number; spaces: number } | null;
  yearly: { roundId: string; name: Localized; granted: number; waitlisted: number; appealsOpen: number } | null;
}

/** What the request asks for, in one line (T1): the inbox's Request column and the task card. */
export interface AskedSummary {
  offerType: Offer['type'];
  /** B8 (B6 review): a temporary offer (medical parking, `maxStayDays`): said as such, with its dates. */
  temporary?: boolean;
  period?: { from: IsoDate; to: IsoDate };
  dates?: IsoDate[];
  part?: DayPart;
  slotId?: SlotTypeId;
  carParkId?: string;
  /** Amount at stake: invoice or receipt amount, subsidy to pay (capped), or the permit price. */
  amountChf?: Chf;
  /** Carpool partners, by name (the desk sees names). */
  partners?: { employeeId: EmployeeId; name: string; confirmed: boolean; declined: boolean }[];
}

export interface InboxItem {
  requestId: string;
  employee: { id: EmployeeId; name: string; department: string; siteId: SiteId };
  offer: { id: string; name: Localized };
  reasons: InboxReason[];
  /** Why it is here, to translate (keys `inbox.why.<reason>`). */
  whyText: TextRef;
  /** Rank against the cut-off or the process, to translate (keys `inbox.standing.*`). */
  standingText: TextRef;
  dueOn?: IsoDate;
  /** The actions that fit the reasons, first = the usual one (T1). Others go behind "Other decision". */
  expectedActions: DeskAction[];
  /** What the desk checks before deciding, one line each (keys `inbox.check.*`). */
  whatToCheck: TextRef[];
  asked: AskedSummary;
  /** Filter chips the item counts in. */
  groups: InboxGroup[];
  /** X0 (T18): messages from the employee the desk has not read, and who answers next. */
  unread?: number;
  waitingOn?: 'desk' | 'employee' | null;
  /** D0 (P4): the last call, e-mail or message with the person (M5 "Last contact"). */
  lastContact?: LastContact;
}

export interface Inbox {
  today: IsoDate;
  stats: InboxStats;
  items: InboxItem[];
  /** Items per filter chip. */
  groups: Record<InboxGroup, number>;
  /** X0 (T18): unread employee messages across all requests. */
  unreadMessages?: number;
  /** D0 (P4): M5's tiles. */
  tiles?: InboxTiles;
  /** D0 (P4): requests waiting on the employee, oldest first. */
  waiting?: WaitingItem[];
  /** D0 (P4): conditions, reviews, grant ends and follow-ups due this week (from P3 terms, P2 contacts). */
  due?: DueItem[];
  /** D0 (P4): logged contacts with an open "call back". */
  followUps?: Contact[];
  /** D0 (P9 fills, P4 shows): desk threads waiting on the desk. */
  threads?: ThreadSummary[];
  /** Dashboard (10 Dec): one line per site of the desk user (occupancy, next daily round, yearly round). */
  sites?: InboxSiteLine[];
  /** B5 (QW1): open incidents (employee reports and reception's), newest first, with the person's name when known. */
  incidents?: InboxIncident[];
}

/** B5 (QW1): an open incident on the dashboard's to-do. */
export interface InboxIncident {
  incident: Incident;
  /** Who reported it (employee reports), or whose car it is (reception's). */
  employee?: { id: EmployeeId; name: string; department: string; siteId: SiteId };
  carParkName: string;
}

/** The older four decisions; still accepted. */
export type DeskDecision = 'grant' | 'refuse' | 'askDocument' | 'waitlist';

export interface DecideBody {
  requestIds: string[];
  /** One of the four decisions or a task verb (T1). See `DeskAction` for what each does. */
  decision: DeskAction;
  /** Required for refuse, proofInvalid, withdraw, rejectAppeal, refuseDays. */
  reason?: string;
  /** For askDocument. */
  document?: DocumentKind;
  /** For waitlist on a request of a published yearly round (Cyprien 13 Dec): where it goes. Default end. */
  waitlistAt?: 'top' | 'ranked' | 'end';
  /** For allowOverQuota and refuseDays: the days decided; the others stay in the inbox. */
  days?: IsoDate[];
  /** For fixAddress: where the desk put the pin. */
  location?: LatLon;
  /** For fixAddress: the address picked in the search with the pin (street and number kept, B2-03; T8 replaces R2's pin label). */
  address?: AddressText;
  /** D0 (P3): for grant (and upholdAppeal when it grants): car park, space, dates, review, condition (M4). */
  terms?: GrantTerms;
  /** P4: for grant on a quota increase, fewer days a month than asked (more than the quota now). Absent = as asked. */
  grantedPerMonth?: number;
  /** D0 (P3): save nothing; `DecideResult.preview` says what each person would read. */
  preview?: boolean;
  /** JM task 2: for taxiBooked, the taxi company and its reference. */
  taxi?: { company: string; reference?: string };
  /** JM task 2: for taxiDone, and for grant on a generic request when the cost is known: what it cost. */
  costChf?: number;
}

/** Street with number, postcode and town, as typed or picked in the address search (T8). */
export type AddressText = Pick<HomeAddress, 'address' | 'postcode' | 'town'>;

export interface DecideResult {
  updated: ParkingRequest[];
  /** Requests that could not take the decision, with why. */
  rejected: { requestId: string; why: string }[];
  /** What happened, per request, for the "Saved" message ("Granted from the reserve pool"): keys `desk.done.<action>[.<variant>]`. */
  done?: { requestId: string; action: DeskAction; text: TextRef }[];
  /** D0 (P3): with `DecideBody.preview`, nothing saved. */
  preview?: GrantPreview[];
}

/** One day of a request over the monthly quota (T1): used against the limit, and room that day. */
export interface QuotaDay {
  date: IsoDate;
  used: number;
  limit: number;
  free: number;
  /** I7 (Insights review, 14 Dec): other people waiting for a space that day at these car parks. */
  waiting?: number;
  /** R1: the day's own state; only waiting days can be ticked and decided. */
  state?: 'waiting' | 'allowed' | 'refused' | 'cancelled';
  /** Who decided it (desk user id) and when, and the refusal reason. */
  by?: string;
  at?: IsoDateTime;
  reason?: string;
}

/** The task card on A2 (T1): the inbox item's task with the figures to decide it. */
export interface DeskTask {
  reasons: InboxReason[];
  whyText: TextRef;
  expectedActions: DeskAction[];
  whatToCheck: TextRef[];
  asked: AskedSummary;
  /** For a quota reason: each day asked. */
  quotaDays?: QuotaDay[];
  /** For an appeal: what upholding it gives (a reserve space if one is free, else top of the waitlist). */
  appealCapacity?: { reserveFree: number; carParkId?: string; waitlistLength: number };
}

// ---------------------------------------------------------------------------------------------
// A2 request detail
// ---------------------------------------------------------------------------------------------

export interface RequestDetail {
  request: ParkingRequest;
  employee: Employee;
  offer: Offer;
  commute: CommuteRecord | null;
  /** What the person holds now (permit 2026, subsidy). */
  holdings: Grant[];
  /** U2: grants that start later (this request's own grant from next week, next year's permit or subsidy). */
  coming?: Grant[];
  /** The round placement, when the request was in one. */
  placement: Placement | null;
  /**
   * Perf H: the request's round as A2 shows it (name, status, tier names and cut-offs), so the
   * page does not load the round list and the whole round with every placement.
   */
  round?: RequestRound;
  /** Other requests of the same person. */
  related: ParkingRequest[];
  /** The task to do, when the request is in the inbox (T1). */
  task?: DeskTask;
}

/** The round of a request, as its page shows it (perf H). */
export interface RequestRound {
  id: string;
  name: Localized;
  status: Round['status'];
  tiers: { id: string; name: Localized; cutOffRank: number | null }[];
  /** R5 (N-03): the request's person was in a tie the seeded lottery decided. */
  drawn?: { seed: number };
}

// ---------------------------------------------------------------------------------------------
// A3 rounds
// ---------------------------------------------------------------------------------------------

export interface RoundSummary {
  id: string;
  kind: Round['kind'];
  name: Localized;
  /** The site the round decides for (one yearly round per site; a daily round per car park). */
  siteId?: string;
  status: Round['status'];
  runsAt: IsoDateTime;
  covers: Round['covers'];
  capacity: number;
  requests: number;
  /** Published round: requests made after publication, in `requests` but not ranked by the round (`afterPublishOf`). */
  afterPublish?: number;
  granted: number | null;
  waitlisted: number | null;
  /** The round's policy (its tiers), so a screen finds an offer's round without opening each round (perf H). */
  policyId?: string;
}

export interface SimulateBody {
  /** Try another capacity or another tier order without saving them. */
  capacity?: number;
  policy?: RoundPolicy;
  overrides?: RoundOverride[];
}

export interface Simulation {
  round: Round;
  /** Against the round's current result, or the previous simulation. */
  diff: RoundDiff | null;
  /** Names this simulation, so publish applies exactly it (T2). Also in `round.result.simulationId`. */
  simulationId?: string;
}

/** One thing to clear before publishing a round (T2). */
export interface PrepublishItem {
  /**
   * M2: `carpoolPending` is no longer listed (carpool never enters the yearly round); kept for old data.
   * `addressToFix` / `notInRound`: a request of the round's offer and period left out of the round
   * (its address could not be placed / the desk decides it first).
   */
  kind: 'openAppeal' | 'carpoolPending' | 'proofToCheck' | 'addressToFix' | 'notInRound' | 'lateRequest';
  requestId: string;
  employee: { id: EmployeeId; name: string };
  /** "Appeal against the eligibility refusal of 2 Dec", to translate (keys `prepublish.<kind>`). */
  text: TextRef;
  /** Desk route of the request, e.g. "/requests/R-0012". */
  link: string;
}

/** GET /api/rounds/:id/prepublish: what to clear first; publish stays possible after a confirm. */
export interface PrepublishCheck {
  roundId: string;
  /** True when no item is open. */
  clear: boolean;
  items: PrepublishItem[];
  counts: Record<PrepublishItem['kind'], number>;
  /** Who is told on publish: granted, waitlisted, refused. */
  notifies: { granted: number; waitlisted: number; refused: number };
  /**
   * K0 (K1 fills it): what the assignment pass could not meet. Not items to clear: the desk may
   * mark more spaces accessible or EV, or publish as is.
   */
  assignment?: { accessibleOverflow: number; evList: number; text: TextRef[] };
  /**
   * T13: people in the round whose last working day falls in the period it covers. Not items to
   * clear: their permit ends on that day and the space goes down the waitlist at once.
   */
  leavers?: { requestId: string; employee: { id: EmployeeId; name: string }; lastDay: IsoDate }[];
  /**
   * R1 (D-07b): people in the round whose home may change their tier: a doubtful pin, a move or a
   * correction waiting for the desk. Not items to clear: check them, or publish as is.
   */
  addresses?: { requestId: string; employee: { id: EmployeeId; name: string }; why: 'doubtfulHome' | 'pendingMove' | 'pendingCorrection' }[];
  /** R6 (N-15): requests of the round the desk already granted or refused: publish leaves them as they are. */
  outside?: { granted: number; refused: number };
  /** R6 (N-15): the round publishes after its period started (the day, the period's first day). */
  late?: { today: IsoDate; periodFrom: IsoDate };
}

/**
 * Publishes the simulation on screen (T2). Without `simulationId` the stored result is
 * published, as before. `confirmOpenItems` is required when the pre-publish check is not clear.
 */
export interface PublishBody {
  simulationId?: string;
  /** The capacity, policy and overrides of that simulation, when the API does not keep it. */
  capacity?: number;
  policy?: RoundPolicy;
  overrides?: RoundOverride[];
  confirmOpenItems?: boolean;
}

export interface OverrideBody {
  employeeId: EmployeeId;
  action: RoundOverride['action'];
  carParkId?: string;
  reason: string;
}

// ---------------------------------------------------------------------------------------------
// A5 offers
// ---------------------------------------------------------------------------------------------

export interface OffersView {
  offers: Offer[];
  exclusivityGroups: ExclusivityGroup[];
  savedRules: SavedRule[];
  /** X0: quotas shared by several offers (`Offer.quota.groupId`), from the company configuration. */
  quotaGroups?: QuotaGroup[];
  /** T7: every version of every offer (version 1 included), oldest first per offer. */
  versions?: OfferVersionInfo[];
}

/** One version of an offer for the desk's offer page (T7). */
export interface OfferVersionInfo extends Omit<OfferVersion, 'offer'> {
  status: 'past' | 'current' | 'scheduled';
  /** Requests made under this version, any status. */
  requests: number;
  /** Grants of those requests running today or later. */
  grants: number;
  /** Run 5 D-10: of those, the grants running today (current holders, who keep their price unless told). */
  holdersNow?: number;
  /** Days granted to those requests, today or later (occasional, visitor). */
  days: number;
  offer: Offer;
}

/** How many employees pass each rule, and all of them together ("1,214 employees · 443 eligible"). */
export interface EligibilityCount {
  employees: number;
  eligible: number;
  /** Per top-level rule, in order; null for declared fields nobody can know yet. */
  perRule: (number | null)[];
}

// ---------------------------------------------------------------------------------------------
// A6 employees
// ---------------------------------------------------------------------------------------------

export interface EmployeeRow {
  id: EmployeeId;
  name: string;
  siteId: SiteId;
  department: string;
  town: string;
  quality: GeocodeQuality;
  segment: Segment | null;
  ptMin: number | null;
  carMin: number | null;
  ptCarRatio: number | null;
  holds: Grant['kind'][];
  /** T13: a joiner's first day or a leaver's last day. */
  employment?: Employee['employment'];
  /** Dashboard: work e-mail and phones, for the desk's call and e-mail links. */
  contact?: ContactDetails;
}

export interface EmployeeList {
  total: number;
  page: number;
  pageSize: number;
  rows: EmployeeRow[];
  /** Counts for the filter chips. */
  bySegment: Record<Segment, number>;
  byQuality: Record<GeocodeQuality, number>;
  /** Tables review (15 Dec): people per PT/car ratio band (RATIO_BANDS), for the ratio menu. */
  byRatio?: Record<'lt15' | '15to25' | 'gt25', number>;
  /** B2 (Y16): of those, homes found far from their postcode's town (in the fix queue). */
  farFromTown?: number;
}

export interface EmployeeDetail {
  employee: Employee;
  commutes: CommuteRecord[];
  grants: Grant[];
  requests: ParkingRequest[];
  /** Address changes asked by the person (T8). */
  addressChanges?: AddressChangeRequest[];
}

/** What to fetch again (T9): commute record, Pareto's comparison, Paths trips on dates. */
export type RefreshWhat = 'commute' | 'pareto' | 'trips';

export interface RefreshBody {
  what?: RefreshWhat[];
  /** For trips: the dates; default the demo's today and next working day. */
  dates?: IsoDate[];
}

export interface RefreshResult {
  employeeId: EmployeeId;
  /**
   * `changed` (X0, for R5): false when the fetched answer equals the one saved before, true when
   * it differs or nothing was saved. Absent = not compared (older API).
   */
  refreshed: { what: RefreshWhat; date?: IsoDate; fetchedAt: IsoDateTime; source: 'saved' | 'live'; changed?: boolean }[];
  /** Not fetched, and why ("offline": no network in mock mode). */
  unavailable: { what: RefreshWhat; date?: IsoDate; why: 'offline' | 'noAddress' | 'error'; message?: string }[];
  /** X0: true when any refreshed item changed; false when all were compared and unchanged. Absent = not compared. */
  changed?: boolean;
}

export interface RefreshManyBody extends RefreshBody {
  employeeIds: EmployeeId[];
}

/** Address changes for the desk (T8). */
export interface AddressChangeDecideBody {
  approve: boolean;
  /** Required to refuse: the employee reads it. */
  reason?: string;
  /** The desk moves the pin before approving. */
  location?: LatLon;
  /** The desk corrects the address text (picked in the search) before approving. */
  address?: AddressText;
}

/** CSV columns the desk maps once ("Map columns, saved for next upload"). */
export type UploadColumn =
  | 'id'
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'site'
  | 'department'
  | 'costCentre'
  | 'address'
  | 'postcode'
  | 'town'
  | 'contractPct'
  | 'grade'
  | 'hiredOn'
  | 'shift'
  /** T13: last working day of a leaver ("date de sortie"). A future `hiredOn` makes a joiner. */
  | 'leavesOn'
  /** T16: HR columns the company maps at onboarding (CompanyConfig.hrFields). */
  | 'language'
  | 'workdays'
  | 'start'
  | 'end'
  | 'onCall'
  | 'shiftWork'
  | 'companyCar'
  | 'reducedMobility'
  /** B2: a car plate (added to the person's vehicles when they have none with it). */
  | 'plate'
  | 'ignore';

export interface UploadBody {
  csv: string;
  /** CSV header to column; the saved mapping when absent. */
  mapping?: Record<string, UploadColumn>;
  /** Only check and report, store nothing. */
  dryRun?: boolean;
  /**
   * T13: the file is the whole staff list, so people not in it leave. Absent or false: the file
   * only adds and updates people (nobody leaves). The dry run reports `diff` either way.
   */
  fullList?: boolean;
  /** T13: the last working day of the people not in a full list. Default: today. */
  missingLeaveOn?: IsoDate;
}

/** T13: one person in an upload's diff. */
export interface UploadPerson {
  employeeId: EmployeeId;
  name: string;
  /** Joiner: first working day (from a future `hiredOn`). Leaver: last working day. */
  on?: IsoDate;
  /** Leaver: what they hold today or later (permit, subsidy...), for the desk to see what moves. */
  holds?: Grant['kind'][];
  /** Leaver: not in a full list (as opposed to a `leavesOn` column). */
  missing?: boolean;
}

export interface UploadResult {
  rows: number;
  added: number;
  updated: number;
  geocoded: Record<GeocodeQuality, number>;
  errors: { line: number; message: string }[];
  mapping: Record<string, UploadColumn>;
  /**
   * T13: who joins and who leaves with this file ("3 leave, 3 join"). Leavers include people not
   * in a full list only when `fullList` is set; `notInList` counts them either way.
   */
  diff?: { joining: UploadPerson[]; leaving: UploadPerson[]; notInList: number };
  /** U1: each line the API took, added or updated as counted in `added` / `updated` (lines with an error are in `errors`). */
  lines?: { line: number; id: string; outcome: 'added' | 'updated' }[];
  /**
   * New or changed addresses: the upload saves the people, a background job finds these
   * addresses, then commutes and trips (`GET /api/data-jobs`). `geocoded` counts the others.
   */
  toLocate?: number;
  /**
   * AG6 (Q5): file addresses not taken. `spelling`: the same place as the home on record, written
   * another way (a correction or the register's spelling wins); `move`: the person has an approved
   * move waiting for its date and the file still has the old or the new home.
   */
  addressesKept?: { line: number; employeeId: EmployeeId; file: string; record: string; why: 'spelling' | 'move' | 'corrected' }[];
  /** AG6: people whose file address really changed: a move from today, requests checked again once located. */
  addressesMoved?: number;
  /** B2 (Y16): lines taken but worth a look (the same e-mail, id or plate twice, an odd e-mail). */
  warnings?: UploadWarning[];
  /** B2: HR fields the upload's columns filled in the company's HR data mapping (real upload only). */
  hrFieldsMapped?: HrFieldKey[];
}

/** B2 (Y16): a line of an upload that was taken but should be checked. */
export interface UploadWarning {
  line: number;
  kind: 'duplicateId' | 'duplicateEmail' | 'emailTaken' | 'oddEmail' | 'duplicatePlate' | 'plateTaken' | 'oddPlate';
  /** English sentence; screens use `kind` and `params`. */
  text: string;
  params: Record<string, string | number>;
}

/** One background job on employee data: what is left and what it did since it last had nothing to do. */
export interface DataJob {
  /** People still to do. */
  left: number;
  /** Done since the job last started (the bar's progress is done / (done + left)). */
  done: number;
  /** Of `done`, people the job could not do (address not found, no commute). */
  failed: number;
}

/**
 * Cyprien 10 Dec: an upload saves the people at once; their addresses, commutes (Pareto) and
 * trips (Paths) are looked up by three background jobs that do not wait on each other. The
 * desk shows a banner while `busy`; running or publishing a round is refused until then.
 */
export interface EmployeeDataStatus {
  addresses: DataJob;
  /** Commute figures and the yearly comparison (Pareto). */
  commutes: DataJob;
  /** Trips on the demo dates (Paths). Skipped when the API runs on recorded data (`offline`). */
  trips: DataJob & { offline?: boolean };
  /** Addresses or commutes left: rounds wait. Trips do not hold rounds back. */
  busy: boolean;
}

/** T13: the desk sets a person's last working day (HR told them). */
export interface LeaveBody {
  /** Last working day, inclusive. */
  lastDay: IsoDate;
  /** Only say what would change. */
  dryRun?: boolean;
}

/** T13: what a last day changes, for the desk to see before and after. */
export interface LeaveResult {
  employeeId: EmployeeId;
  lastDay: IsoDate;
  dryRun: boolean;
  /** Grants that end on the last day (or never run). */
  grantsEnded: { grantId: GrantId; offerId: OfferId; kind: Grant['kind']; endedOn: IsoDate }[];
  requestsClosed: RequestId[];
  requestsShortened: RequestId[];
  bookingsCancelled: number;
  /** Spaces and days handed on: a permit space from a date, or a booked day. */
  freed: { carParkId: CarParkId; from?: IsoDate; date?: IsoDate }[];
  /** Who got them (after the change; empty on a dry run). The desk sees names, the employee never sees the leaver's. */
  promoted: { requestId: RequestId; employeeId: EmployeeId; name: string; from?: IsoDate; date?: IsoDate }[];
  /**
   * U2: each grant and request the last day touches, named ("Yearly parking permit 2027, 1 Jan to
   * 31 Dec: ends 29 Jan"), so the preview never says "1 grant ends" without saying which.
   */
  named?: { kind: 'grant' | 'request'; id: string; offerName: Localized; from?: IsoDate; to?: IsoDate; change: 'ends' | 'neverRuns' | 'closed' | 'shortened'; on?: IsoDate; pay?: { rateChf: Chf; per: 'year' | 'month'; heldChf: Chf } }[];
  /** B6 (Y8): the last day is not a working day (weekend or holiday): the working day before. */
  notWorkingDay?: { why: 'weekend' | 'holiday'; workingDayBefore: IsoDate };
}

/**
 * B6 (Y8, QW5): a grant as its holder reads it: a yearly or monthly subsidy says what it pays for
 * the days held and on which payslip; `gapBefore` names days with no permit and no subsidy before it.
 */
export type MyGrant = Grant & {
  pay?: SubsidyPay;
  gapBefore?: { from: IsoDate; to: IsoDate; endedOfferId: string };
};

export interface FixQueueItem {
  employeeId: EmployeeId;
  address: string;
  matched: string | null;
  quality: GeocodeQuality;
  location?: LatLon;
  /** B2 (Y16): found this far (km) from its postcode's town: likely the wrong street. */
  farFromTownKm?: number;
  /** AG4: the person's name and site, for the "Addresses to check" list. */
  name?: string;
  siteId?: SiteId;
  /** AG1: why the match is doubtful. */
  doubts?: AddressDoubt[];
  /** AG3: the open ask, when someone asked the person to confirm. */
  ask?: Pick<AddressAsk, 'id' | 'createdAt' | 'dueOn' | 'remindedAt'>;
  /** Run 5 C-02: the last ask the person answered, when no ask is open (asked, then answered). */
  answered?: Pick<AddressAsk, 'id' | 'createdAt' | 'answeredAt' | 'answer'>;
  /** AG4: the person has a request in an open yearly round (checked first). */
  inOpenRound?: boolean;
}

/** AG0: the employee (or the desk, HR) corrects the address on record. No date: it was always so. */
export interface AddressCorrectionBody {
  address: string;
  postcode: string;
  town: string;
  /** The point picked in the register search or dragged on the map; else the geocoder's. */
  location?: LatLon;
  /** What the employee adds ("the entrance is behind the mill"). */
  note?: string;
}

/** AG4/AG5: the desk or HR corrects; `appealOf` names the appealed request it is made for. */
export interface DeskCorrectionBody extends AddressCorrectionBody {
  appealOf?: RequestId;
}

/** Commute figures from one home, for a before/after line. */
export interface CommuteFigures {
  ptMin: number | null;
  carMin: number | null;
  ptCarRatio: number | null;
}

/**
 * AG0: what a correction would change, before it is saved: commute, each open or held request's
 * rules, and the person's place in published yearly rounds (the round run again for them alone,
 * nothing saved).
 */
export interface CorrectionPreview {
  home: HomeAddress;
  before: CommuteFigures | null;
  after: CommuteFigures | null;
  /** Metres between the pin on record and the new one; null when one has no pin. */
  movedM: number | null;
  /** Metres between the new pin and the register's point for the text; null when not compared. */
  fromRegisterM: number | null;
  rules: { requestId: RequestId; offerName: Localized; before: 'pass' | 'fail' | 'check'; after: 'pass' | 'fail' | 'check' }[];
  rounds: { requestId: RequestId; roundId: string; before: { granted: boolean; tier: number | null; rank: number | null }; after: { granted: boolean; tier: number | null; rank: number | null } }[];
  /** A rule, a tier or a round result differs (an employee's correction then waits for the desk). */
  resultsChange: boolean;
}

/** AG3: ask one or more people to confirm their home. */
export interface AddressAskBody {
  employeeIds: EmployeeId[];
  text?: string;
}

export interface LocationBody {
  location: LatLon;
  /** The address picked in the search, kept with the pin (T8, B6-03: the town stayed the file's). */
  address?: AddressText;
}

// ---------------------------------------------------------------------------------------------
// A7 occupancy
// ---------------------------------------------------------------------------------------------

export interface OccupancyView {
  carParkId: string;
  from: IsoDate;
  to: IsoDate;
  cells: OccupancyCell[];
  /** B8: day asks still waiting for their round, per date (absent or empty when none). */
  asks?: { date: IsoDate; n: number }[];
}

export interface GateRow {
  plate: string | null;
  employeeId: EmployeeId;
  name: string;
  visitor?: string;
  why: 'permit' | 'booking' | 'visitor' | 'carpool' | 'reducedMobility' | 'added';
  /** `why: 'added'`: the day access reception added (its id, for removing it), and who added it. */
  accessId?: string;
  addedBy?: string;
  /** `why: 'visitor'`: the booking (reception ticks the visitor in) and when they arrived. */
  bookingId?: string;
  arrivedAt?: IsoDateTime;
  space?: string;
  /** K0: features of the space (EV, accessible…). */
  features?: SpaceFeature[];
  part: DayPart;
}

export interface GateList {
  carParkId: string;
  date: IsoDate;
  rows: GateRow[];
}

// ---------------------------------------------------------------------------------------------
// A8 finance
// ---------------------------------------------------------------------------------------------

export interface FinanceLine {
  kind: LedgerKind;
  /** English, for exports and older clients; screens use `basisText`. */
  basis: string;
  /** W2: the basis as a key and figures (`r.fin.b.*`), written in the screen's language. */
  basisText?: TextRef;
  month: Chf;
  yearToDate: Chf;
  budget?: Chf;
}

export interface FinanceView {
  year: number;
  month: IsoMonth;
  lines: FinanceLine[];
  net: { month: Chf; yearToDate: Chf; budget?: Chf };
  /**
   * `month`/`yearToDate`: parking (fees and charges less credits); `subsidies`: PT, bike, mobility budget (costs, negative). G7: `fleet` (pool vehicles at the internal price) and
   * `claims` (refunded travel claims) per cost centre, when the fleet or travel module is on.
   */
  byCostCentre: { costCentre: string; month: Chf; yearToDate: Chf; subsidies?: { month: Chf; yearToDate: Chf }; fleet?: { month: Chf; yearToDate: Chf }; claims?: { month: Chf; yearToDate: Chf }; /** JM task 2: work days, taxis and other requests (`requestCost`). */ requests?: { month: Chf; yearToDate: Chf } }[];
  /** G7: totals of pool vehicle charges and refunded claims (month, year to date). */
  mobility?: { fleet: { month: Chf; yearToDate: Chf }; claims: { month: Chf; yearToDate: Chf } };
  byMonth: { month: IsoMonth; revenue: Chf; cost: Chf }[];
  /** Holders by benefit and change over the year ("PT subsidy 210, +34"). */
  holders: { kind: string; count: number; changeYear: number }[];
  /** Year to date per car park: fees, charges and credits (no space cost: the company keeps that elsewhere). */
  byCarPark?: import('./carParkRevenue.js').CarParkRevenueRow[];
}

export interface WhatIfBody {
  /** Fewer or more spaces in the general pool, in % (−20 = 20% fewer). */
  spacesPct?: number;
  permitPriceChf?: Chf;
  /** Run 5 F-02: a change in CHF a month added to each holder's own price (+10: every car park 10 more). */
  permitPriceChangeChf?: Chf;
  ptSubsidyPct?: number;
  ptSubsidyCapChf?: Chf;
}

export interface WhatIfResult {
  /** People who would lose or gain a permit. */
  permitsLost: number;
  permitsGained: number;
  revenueChangeChf: Chf;
  costChangeChf: Chf;
  co2ChangeT: number;
  people: { employeeId: EmployeeId; change: 'losesPermit' | 'gainsPermit' | 'takesSubsidy' }[];
  /** B8 (Y9, F-02): with a new permit price, the holders it hits, per car park, and what each pays more (or less) a month. */
  priceHolders?: { carParkId: string; holders: number; monthlyChangeChf: Chf }[];
}

// ---------------------------------------------------------------------------------------------
// A9 insights (numbers computed by src/insights, W7)
// ---------------------------------------------------------------------------------------------

export interface FinderResult {
  id: FinderId;
  name: Localized;
  /** The rule it stands for; saved as a tier rule or an eligibility rule. */
  condition: Condition;
  count: number;
  /** Ids only when the caller may see them (the desk); under the privacy threshold: empty. */
  employeeIds: EmployeeId[];
}

export interface CarpoolCorridor {
  id: string;
  /** "Echallens to Lausanne HQ" (English; screens build it from `nameParts`). */
  name: string;
  /** W2: the name's parts, so the desk writes it in its language: sector key, top towns, places left out, site. */
  nameParts?: { direction: string; towns: string[]; more: number; site: string };
  people: number;
  crews: EmployeeId[][];
  spacesFreed: number;
  /** K4: people of the corridor (crew members) already opted in to carpooling. */
  optedIn?: number;
}

export interface ShuttleCandidate {
  id: string;
  kind: 'lastMile' | 'feeder';
  /** Where it picks people up: the stop the PT trip's last leg starts at, a station, or a town. */
  from?: string;
  /** "Renens VD → Lausanne HQ". */
  name: string;
  /** Arrivals at the site it serves: one window for a feeder, first to last run for a last mile. */
  window: { from: ClockTime; to: ClockTime };
  /** Runs each morning, one per arrival window with people. */
  runs?: number;
  /** Fewer people than the company's minimum (but at least half): shown as a near miss. */
  belowMin?: boolean;
  people: number;
  yearlyCostChf: Chf;
  spacesFreed: number;
  /**
   * I6 (Cyprien 14 Dec): drivers expected to leave the car for it (each driver weighted by how
   * often people accept a PT trip that much slower than their car, read from the year's commutes),
   * what their spaces are worth a year (`CompanyConfig.spaceYearlyChf`), and whether that pays the shuttle.
   */
  driversMoved?: number;
  spaceValueChf?: Chf;
  pays?: boolean;
  /**
   * R3 (engines doc): a timetable built on the trains (data/demo/routing.json): one run per train
   * its riders arrive by (`in`, the train's arrival at the stop) and per train they leave on in the
   * evening (`out`), merged within 5 min; the drive stop to site measured at rush hour; vehicles a
   * run needs. Absent = estimated from the arrival windows.
   */
  timetable?: { in: ClockTime[]; out: ClockTime[]; rideMin: number; vehicles: number };
}

/**
 * Insights review (14 Dec): a finding is a fact of the year that changes a decision, ranked by what
 * it costs: people turned away first, then spaces, then CO2, then commutes to look after.
 */
export type FindingKind = 'hurt' | 'space' | 'co2' | 'care';
export type FindingId = 'turnedAway' | 'shortWalk' | 'idleSpaces' | 'ptInReach' | 'parkRail' | 'bike' | 'carpoolPairs' | 'optedAlone' | 'flexStart' | 'longPt';

/** One person of a finding, with the figures of its columns (minutes, days, km, kg). */
export interface FindingRow {
  employeeId: EmployeeId;
  name: string;
  /** Column key to value; text for towns and stations. */
  cells: Record<string, number | string | null>;
}

/** A space nobody used (idle spaces finding): a pool's most used day, or releases nobody was offered. */
export interface IdleSpaceRow {
  carParkId: string;
  poolId?: string;
  kind: 'pool' | 'releases';
  spaces: number;
  /** Pool: the most spaces used on one day of the year. Releases: released days. */
  used: number;
  /** Releases: days rebooked. */
  rebooked?: number;
  /** The car park lends them to the daily round today. */
  openToDaily: boolean;
}

export interface Finding {
  id: FindingId;
  kind: FindingKind;
  /** The headline figure, in `unit`. */
  figure: number;
  unit: 'days' | 'people' | 'spaces' | 'tCo2';
  people: number;
  /** Values for the finding's sentence (desk i18n `r.fd.<id>.sentence`). */
  facts: Record<string, number | string>;
  /** Column keys of `rows`, in order (labels `r.fd.col.<key>`). */
  columns: string[];
  rows: FindingRow[];
  idle?: IdleSpaceRow[];
  /** Where the desk acts on it (a hash route) and the label key (`r.fd.act.<key>`). */
  action?: { key: string; route: string };
  /**
   * I11: where the limits come from: learned from `users` people of the site who already come by
   * PT (or bike), or the tool's defaults when fewer than 30 do.
   */
  basis?: { from: 'learned' | 'default'; users: number; mode: 'pt' | 'bike' };
  /** R1: the figures were measured by the routing engines (data/demo/routing.json), or estimated (geometry, one recorded trip). */
  source?: 'measured' | 'estimated';
}

export interface InsightsView {
  /** When these figures were computed (app clock, with offset): the API shows the last ones at once and computes again after a change (`?refresh=1` waits for new ones). */
  computedAt?: string;
  siteId: SiteId;
  /** Insights review (14 Dec): ranked findings of the year, the page's main list. */
  findings?: Finding[];
  /** Share of staff within 30, 45, 60 min by mode (Prism). */
  within: Record<'pt' | 'bike' | 'car', { m30: number; m45: number; m60: number }>;
  ptCarRatioByDepartment: { department: string; ratio: number; people: number }[];
  /** Homes per hectare by segment, cells under the privacy threshold left out. */
  cells: {
    e: number;
    n: number;
    lat: number;
    lon: number;
    people: number;
    bySegment: Record<Segment, number>;
    permits: number;
    /** People of the cell each finder picks, so the map can show where a finder's people live. Optional: added for A9. */
    byFinder?: Partial<Record<FinderId, number>>;
    /** People of the cell in each finding (insights review, 14 Dec). */
    byFinding?: Partial<Record<FindingId, number>>;
    /** Side of the square in metres: 100 (hectare), or 1000 or 5000 when small cells were merged. */
    sizeM?: number;
  }[];
  finders: FinderResult[];
  carpool: CarpoolCorridor[];
  shuttles: ShuttleCandidate[];
  /** True until the insights compute (W7) is in: carpool and shuttles are then empty. */
  provisional: boolean;
}

export interface SaveFinderBody {
  as: 'tierRule' | 'eligibilityRule' | 'campaignList';
  name?: Localized;
}

export interface SaveFinderResult {
  rule?: SavedRule;
  campaign?: { id: string; name: Localized; employeeIds: EmployeeId[] };
}

// ---------------------------------------------------------------------------------------------
// A10 modal split and CO2
// ---------------------------------------------------------------------------------------------

export interface SplitPart {
  label: string;
  /** Share in % of the people counted. */
  pct: number;
  count: number;
}

export interface ModalSplitView {
  /** When these figures were computed (app clock, with offset): the API shows the last ones at once and computes again after a change (`?refresh=1` waits for new ones). */
  computedAt?: string;
  siteId: SiteId | 'all';
  department: string | 'all';
  /** Every department of the company, whatever the filter: the screen's department choice (the viewer role may not read the staff list). */
  departments?: string[];
  allocated: SplitPart[];
  modelled: SplitPart[];
  declared: SplitPart[];
  observed?: { carSharePct: number; basis: string };
  /**
   * G2: observed from grants, per working day: permit not released or day booking = carAlone,
   * carpool permit or passenger grant = carpool, PT subsidy = pt, bike subsidy = bike, else
   * `unknown`. People, each split by their share of days (labels: MainMode or `unknown`).
   */
  observedSplit?: SplitPart[];
  observedDays?: ObservedSplitInfo;
  /** "212 people could take PT in under 1.3x their car time but declare driving". */
  gap: { count: number; employeeIds: EmployeeId[]; sentence: Localized };
  survey: { responded: number; staff: number; bySite: { siteId: SiteId; responded: number; staff: number }[] };
  willingness: { lever: string; yes: number; maybe: number; realistic: number }[];
  trend: { year: number; carSharePct: number }[];
  /** Declared split per person-day extrapolated to all staff in the filter (people who did not answer take the shares of similar people who did). */
  declaredExtrapolated?: SplitPart[];
  /** Where each person's figure comes from, in % of the people counted. */
  coverage?: { surveyedPct: number; benefitPct?: number; extrapolatedPct: number; modelledPct: number };
  provisional: boolean;
}

/** One row of the Scope 3 category 7 table (W7 computes, the API writes XLSX and CSV). */
export interface Scope3Row {
  siteId: SiteId;
  mode: CommuteMode | 'carpool' | 'telework';
  personKm: number;
  days: number;
  tCo2e: number;
  method: 'distance-based';
  /** Share of person-days by source; `benefitPct`: the mode of a benefit held (permit, carpool permit, PT or bike subsidy), for people without a survey answer or whose benefit started after it. */
  coverage: { surveyedPct: number; benefitPct?: number; modelledPct: number; extrapolatedPct: number };
  factor: { key: string; gPerPkm: number; version: string };
}

// ---------------------------------------------------------------------------------------------
// Employee front (E1 to E6)
// ---------------------------------------------------------------------------------------------

/** R4 (T-05): the day at another site that a release is paired with. */
export interface AwayDay {
  carParkId: string;
  /** The holder's own car park, released that day. */
  homeCarParkId: string;
  state: 'requested' | 'waitlisted' | 'granted';
  /** When the round deciding it runs (requested). */
  decidedAt?: IsoDateTime;
  bookingId?: string;
  requestId?: string;
  space?: string;
}

/** What the person holds on a day: decides which trip E1 shows. */
export type DayHolding =
  | { kind: 'space'; carParkId: string; space?: string; grantId: string }
  /** `byDesk`: the desk released the day for the person (U5), so Home says so. */
  /**
   * R4 (T-05): `away` = the release is paired with a day asked at another site's car park: the space
   * is released while that day is decided (`requested`), and comes back if it is not granted.
   */
  | { kind: 'released'; grantId: string; releaseId: string; byDesk?: boolean; away?: AwayDay }
  | { kind: 'booking'; carParkId: string; space?: string; bookingId: string; byDesk?: boolean }
  /** U5: the permit is suspended that day (a leave): no space, no fee, back on `until` + 1. */
  | { kind: 'suspended'; grantId: string; from: IsoDate; until: IsoDate; reason?: string }
  | { kind: 'ptSubsidy'; grantId: string }
  /** Asked, waiting for the daily round (T4): decided at `decidedAt`. */
  | { kind: 'requested'; carParkId: string; bookingId?: string; requestId?: string; decidedAt: IsoDateTime }
  /** On the waitlist for the day, at `position` (1 first). */
  | { kind: 'waitlisted'; carParkId: string; bookingId?: string; requestId?: string; position: number | null }
  | { kind: 'none' };

/** Fetched-at and source of a saved answer (T9); `null` answers mean not available. */
export type Fresh<T> = T & { fetchedAt?: IsoDateTime; source?: 'saved' | 'live' };

export interface ModeChip {
  mode: 'car' | 'pt' | 'parkRide' | 'ebike' | 'bike';
  /** That day's price for the person ("CHF 8 occasional day", "included in pass"). */
  priceChf: Chf | null;
  minutes: number | null;
  available: boolean;
}

export interface HomeDay {
  date: IsoDate;
  holding: DayHolding;
  /** The Paths answer for the trip matching the holding; fetchedAt/source say how old it is (T9). */
  trip: Fresh<TripsAnswer> | null;
  chips: ModeChip[];
  actions: ('release' | 'undoRelease' | 'book' | 'cancelBooking')[];
  /** R4 (E-07): the person's visitors that day (granted visitor spaces), with the arrival time given. */
  visitors?: { name: string; carParkId: string; arrival?: ClockTime; arrivedAt?: IsoDateTime }[];
}

export interface HomeView {
  employee: { id: EmployeeId; firstName: string; siteId: SiteId; employment?: Employee['employment'] };
  arriveBy: ClockTime;
  days: HomeDay[];
  /** X0 (T18): desk messages not read yet, across the person's requests. */
  unreadMessages?: number;
  /** X0 (T18): requests waiting on the person (a document, an answer to an offered space). */
  waitingOnMe?: string[];
  /** D0 (P5): desk news on top of Home (unread first), same as GET /api/me/notifications. */
  news?: Notification[];
  /** F0 (F6): pool vehicle bookings of today and tomorrow, shown like today's parking. */
  fleetToday?: FleetBookingView[];
  /** F0 (F7): done trips with a refund left to claim. */
  tripsToClaim?: number;
  /** B1 (QW4): the person's yearly request still open: when its round runs and its results come, or their waitlist place. */
  yearlyAsk?: YearlyAsk;
  /** B1 (QW4): a new joiner without a space yet: where to park on their first days. */
  firstDays?: FirstDays;
}

/** B1 (QW4): a yearly round's dates as a person sees them on a request (results = the campaign's results day). */
export interface RoundDatesView {
  id: string;
  name: Localized;
  status: Round['status'];
  opensAt: IsoDateTime;
  closesAt: IsoDateTime;
  runsAt: IsoDateTime;
  resultsOn: IsoDate;
}

/** B1 (QW4): the Today card of an open yearly request. */
export interface YearlyAsk {
  requestId: string;
  offer: { id: string; name: Localized };
  /**
   * round: waits for its round (`round` says when); noRound: no round of the site takes it yet;
   * late: sent after the round closed, end of the waitlist once it runs; waitlisted: on the
   * waitlist at `position` (a late request after the run is at its end).
   */
  state: 'round' | 'noRound' | 'late' | 'waitlisted' | 'resultsLate' | 'notDecided' | 'proofWait';
  round?: RoundDatesView;
  position?: number;
  /** R6 (N-15) notDecided: the year of the permit not decided yet, and the space kept meanwhile. */
  year?: string;
  carried?: { carParkName: string };
}

/** B1 (QW4): the first-days card of a new joiner. */
export interface FirstDays {
  /** First working day of the contract. */
  from: IsoDate;
  /** The day offer to book (occasional), its price a day, and whether it is first come. */
  dayOffer?: { id: string; name: Localized; priceChf: number | null; firstCome: boolean };
  /** Their yearly request, if any (its round decides the permit). */
  yearlyRequestId?: string;
}

export interface OfferEffect {
  offerId: string;
  /** "With the PT subsidy your pass costs CHF 540 instead of 1,080." */
  sentence: Localized;
  yearlyChfBefore: Chf;
  yearlyChfAfter: Chf;
}

export interface CommuteView {
  /** K3: names so the carpool profile can show how colleagues will see the person ("Sofia M."). */
  employee: { id: EmployeeId; home: Employee['home']; siteId: SiteId; firstName?: string; lastName?: string };
  record: CommuteRecord | null;
  /** Pareto's comparison; fetchedAt/source say how old it is (T9). */
  pareto: Fresh<CompareResult> | null;
  /** The mode they use now (from grants or survey). */
  current: CommuteMode | 'carpool' | null;
  effects: OfferEffect[];
}

export type OfferStatusForMe = 'held' | 'eligible' | 'notEligible' | 'requested';

export interface MyOffer {
  offer: Offer;
  status: OfferStatusForMe;
  /** Why not eligible, one sentence per failing rule. */
  reasons: Localized[];
  /**
   * Y7: each condition of the offer for this person, met or not, with their own value ("Only
   * without a parking permit · you have one"). Empty for an offer open to everyone.
   */
  checks?: RuleCheck[];
  /**
   * What asking for it gives up in the same exclusivity group. A grant ends the day before the
   * start date the employee picks (`endsOn` = that rule at the earliest start).
   */
  givesUp: { offerId: string; sentence: Localized; grantId?: string; offerName?: Localized; endsOn?: IsoDate }[];
  /** The request window is closed now; asking still works and means `whenClosed` (T4). */
  /**
   * The request window. A yearly offer reads it from its site's round (`yearlyRoundNow`): `runsOn`
   * is the run date and `period` the permit period a request goes to.
   */
  window?: { open: boolean; opensOn?: IsoDate; closesOn?: IsoDate; runsOn?: IsoDate; period?: { from: IsoDate; to: IsoDate }; whenClosed?: 'waitlistEnd' | 'nextRound' | 'refused' };
  /** R5 (N-05): a held one-off subsidy (a bike every 3 years): the first day it can be asked again. */
  nextFrom?: IsoDate;
  /**
   * A yearly permit held until this day while the round for the next period (`window.period`) is
   * open: the status is that of the next period (eligible, requested), so it can be asked for.
   */
  heldUntil?: IsoDate;
  /** The survey must be answered first (T12). */
  surveyRequired?: boolean;
  /** X0: the quota that applies this month (the offer's or its group's) and what happens over it. */
  quota?: QuotaStatus;
  /** Earliest start date the employee can pick, for a switch. */
  earliestStart?: IsoDate;
  /**
   * B6 (Y8): a PT subsidy's yearly amount for this person (share of their pass, up to the cap), so
   * the form can say what a start date pays, prorated by day (`yearlyAmountFor`).
   */
  yearlyChf?: Chf;
  /** B3 (Y1): a day offer's days already granted from today (a visitor's name with each visitor day); asking more stays open. */
  heldDays?: HeldDay[];
  /** "yearly round closes 31 Oct". */
  dates?: Localized;
  priceLine?: Localized;
}

/** A proof sent with a request or an appeal (T11): a name, or a stored file with what it says. */
export interface ProofInput {
  kind: DocumentKind;
  fileName: string;
  /** From POST /api/files. */
  fileId?: string;
  amountChf?: Chf;
  documentDate?: IsoDate;
  item?: ProofItem;
  coversPeriod?: { from: IsoDate; to: IsoDate };
}

/** X0: a quota as one employee sees it for a month. `perMonth` includes a granted increase. */
export interface QuotaStatus {
  month: IsoMonth;
  perMonth: number | null;
  used: number;
  /**
   * U10 (person page): of `used`, the days granted (what the payroll charges for the month) and
   * the days asked and still waiting for a round or the desk. `charged + waiting` = `used`.
   */
  charged?: number;
  waiting?: number;
  groupId?: QuotaGroupId;
  overQuota: 'strict' | 'deskApproval';
  /** A granted increase running this month. */
  increase?: { perMonth: number; until: IsoDate; requestId: string };
}

export interface CreateRequestBody {
  offerId: string;
  /** For a switch, `period.from` is the start date picked; what it gives up ends the day before. */
  period?: { from: IsoDate; to: IsoDate };
  dates?: IsoDate[];
  part?: DayPart;
  slotId?: SlotTypeId;
  carParkId?: string;
  declared?: DeclaredFields;
  proofs?: ProofInput[];
  carpoolPartnerIds?: EmployeeId[];
  plate?: string;
  /** The "I understand" tick for what the request gives up. */
  acknowledgedGivesUp?: boolean;
  /** K0: needs (reduced mobility, motorbike) and wishes (EV charging, car parks in order). */
  needs?: RequestNeeds;
  wishes?: RequestWishes;
  /** B6 (Y3): extend this temporary grant; `period.from` is forced to the day after it ends. */
  extendsGrantId?: GrantId;
  /** JM task 2: a work day (`workDay` offer): a reason or a trip, and the cost centre. */
  work?: WorkDayDetails;
  /** JM task 2: a taxi (`taxi` offer); booking, cost and done are the desk's. */
  taxi?: Omit<TaxiDetails, 'booking' | 'costChf' | 'doneAt'>;
  /** JM task 2: a new company place (`placeRequest` offer); `placeId` is the desk's. */
  placeAsk?: Omit<PlaceAsk, 'placeId'>;
  /** JM task 2: a generic request (`genericRequest` offer); `costChf` is the desk's. */
  generic?: Omit<GenericDetails, 'costChf'>;
}

/** POST /api/me/quota-increase (X0): ask for a higher monthly quota for a period; the desk decides (inbox reason `quota`). */
export interface QuotaIncreaseBody {
  /** The offer whose quota, or the shared group; one of the two. */
  offerId?: string;
  groupId?: QuotaGroupId;
  askedPerMonth: number;
  period: { from: IsoDate; to: IsoDate };
  reason: string;
}

/** POST /api/files: a file as base64 in JSON (T11). Max 5 MB; PDF, JPG, PNG. */
export interface FileUploadBody {
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  dataBase64: string;
  /** P2: a desk user uploads a file for this person (a logged e-mail's attachment); employees leave it out. */
  employeeId?: EmployeeId;
}

/**
 * PUT /api/requests/:id/proofs/:proofId (T11): what the desk read on the document, typed beside
 * the preview. A field sent as null is cleared; a field left out is kept.
 */
export interface ProofFactsBody {
  amountChf?: Chf | null;
  documentDate?: IsoDate | null;
  item?: ProofItem | null;
  coversPeriod?: { from: IsoDate; to: IsoDate } | null;
}

export interface StoredFile {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Served to the owner and the desk only. Download route added by T11 outside the JSON contract. */
  fileUrl: string;
  uploadedAt: IsoDateTime;
}

/**
 * A carpool invitation, as the invited partner sees it (T3). Privacy: the requester's name, car
 * park and period only.
 */
export interface CarpoolInvitation {
  requestId: string;
  from: { employeeId: EmployeeId; name: string };
  offer: { id: string; name: Localized };
  carParkId?: string;
  period?: { from: IsoDate; to: IsoDate };
  status: 'pending' | 'confirmed' | 'declined' | 'withdrawn';
  /** Where the request itself stands (T3): `granted` once every partner confirmed, `refused` when the crew fell apart. */
  requestStatus?: RequestStatus;
  /** The partner's share of the crew's price, split evenly. */
  priceShareChf?: Chf;
  /**
   * What confirming gives up: the last day before riding (`endsOn`). M2: the partner's own permit
   * goes on leave from the next day while they ride (`onLeave`) and comes back if they stop; an
   * offer the company bars to passengers ends.
   */
  givesUp: { grantId: string; offerId: string; offerName: Localized; endsOn: IsoDate; onLeave?: boolean }[];
  invitedAt: IsoDateTime;
}

export interface CalendarDay {
  date: IsoDate;
  /** For booking: spaces left, or waitlist, or closed (weekend, holiday). */
  book: {
    /** R1 (T-21): `outside` = a day outside the person's contract (before the first day, after the last). */
    state: 'free' | 'waitlist' | 'closed' | 'past' | 'outside';
    /** Spaces left for the full day. */
    left: number;
    /** T6: spaces left per slot the person can book (`CalendarView.slots`). */
    leftBySlot?: Record<SlotTypeId, number>;
    /**
     * B1 (Y14): today only. True when a daily round decided the day (it ran yesterday). Today is
     * `past` once nothing more can be booked (leftovers time gone); a first come offer, or the
     * leftovers of a round, keep it bookable until then.
     */
    roundRan?: boolean;
    /** B3 (QW11, QW2): spaces with a charger, and accessible spaces, a day booking can still get (all day). */
    ev?: number;
    accessible?: number;
    /** R4 (K-03): the person's carpool driver does not drive that day: as a passenger they come first for a day space. */
    carpoolFirst?: boolean;
  };
  /**
   * For a permit holder: their space that day. `requested`: asked, decided by the daily round at
   * `decidedAt`; `waitlisted`: on the day's waitlist at `position` (T4); `suspended`: the permit is
   * suspended that day (a leave, U2): no space, no fee.
   */
  mine: {
    state: 'mySpace' | 'released' | 'booked' | 'requested' | 'waitlisted' | 'suspended' | 'none';
    releaseId?: string;
    bookingId?: string;
    decidedAt?: IsoDateTime;
    position?: number;
    /** The request asked for the day, when no booking holds it yet (T4). */
    requestId?: string;
    /** B3 (Y6): the slot released, booked or asked when it is not the full day ("am", "pm"), and its weight (half day 0.5). */
    slotId?: SlotTypeId;
    weight?: number;
    /** B3 (QW2): the day is at another site's car park (released here for it, or booked there). */
    awayAt?: string;
    /** B3 (QW11): the booked day has a charger. */
    charger?: boolean;
  };
}

export interface CalendarView {
  month: IsoMonth;
  carParkId: string;
  days: CalendarDay[];
  quota: { perMonth: number | null; used: number };
  /** Credit per released day, and whether it needs a rebooking. */
  releaseCredit: { chf: Chf; onlyWhenRebooked: boolean };
  /** X0: the full quota status (strict or desk approval, shared group, granted increase). */
  quotaStatus?: QuotaStatus;
  /** T6: the slots this person can book at the car park, in the order to show them (their own shift first), with the price. */
  slots?: BookableSlot[];
  /** T6: the company's release rules: `partial` lets a holder release one slot of a day (`releaseSlots`). */
  release?: { partial: boolean; splitOnRebook: boolean; releaseSlots: BookableSlot[] };
  /** B3 (Y1): the calendar of the car (default) or the motorbike day ticket (`vehicle=motorbike`). */
  vehicle?: 'car' | 'motorbike';
  /**
   * B3 (QW2): the car park is at another site than the person's permit. A day they hold their own
   * space can be asked here: granted, it releases their space that day (the usual credit).
   */
  otherSite?: { permitCarParkId: string };
  /** B3 (QW11): the person drives an EV or plug-in hybrid (the Charger chip); accessible: reduced mobility counts for them. */
  needs?: { ev: boolean; accessible: boolean };
}

/** A slot as the Book screen shows it (T6). */
export interface BookableSlot {
  id: SlotTypeId;
  label: Localized;
  from: string;
  to: string;
  /** What it counts against the quota and the release credit (full day 1). */
  weight: number;
  /** Price of a day in this slot with the occasional offer; absent when free or not sold. */
  chf?: Chf;
  /** Made from a site shift. */
  shiftId?: string;
}

export interface BookBody {
  carParkId: string;
  dates: IsoDate[];
  /** @deprecated T6: send `slotId`; `part` is read as the full, morning or afternoon slot. */
  part?: DayPart;
  /** The slot booked (T6); absent = the full day. */
  slotId?: SlotTypeId;
  visitor?: string;
  /** A visitor's car plate (or another car than the employee's own). */
  plate?: string;
  /** B8 (Y12): a visitor's expected arrival, "HH:MM" (optional). */
  arrival?: string;
  /** B3 (QW11): a space with a charger if one is free (else a normal space, and the answer says so). */
  wishes?: { ev?: boolean };
}

export interface ReleaseBody {
  dates: IsoDate[];
  /** @deprecated T6: send `slotId`. */
  part?: DayPart;
  /** The slot released (T6); absent = the full day. One slot only when `CompanyConfig.release.partial`. */
  slotId?: SlotTypeId;
}

export interface MyRequest {
  request: ParkingRequest;
  offer: { id: string; name: Localized };
  /** "tier 5, rank 2 on the waitlist". */
  rank?: Localized;
  /** After a refusal: occasional days, PT subsidy, carpool. */
  nextBest: { offerId: string; sentence: Localized }[];
  /** X0 (T18): desk messages not read yet, and who answers next. */
  unread?: number;
  waitingOn?: 'desk' | 'employee' | null;
  /** U5: a day request, day by day: granted, refused (by the desk, over the quota), waiting, on the waitlist or cancelled. */
  days?: { date: IsoDate; state: 'granted' | 'refused' | 'waiting' | 'waitlisted' | 'cancelled' }[];
  /** U5: the visitor a visitor booking is for. */
  visitor?: string;
  /** R4 (E-07): the visitor's arrival time, when given. */
  visitorArrival?: ClockTime;
  /** U5: made by the desk for the person (a call, an e-mail), not by them. */
  byDesk?: boolean;
  /** Run 5 H-04: with `byDesk`, the desk user was HR (the person reads "Made for you by HR"). */
  byHr?: boolean;
  /**
   * Y7: the score parts in words, same order as `request.placement.score.parts` ("PT takes 2.4
   * times as long as the car: 20.8 of 50 points").
   */
  scoreWords?: Localized[];
  /** B1 (QW4): the yearly round deciding it: when it runs and when results come. */
  roundDates?: RoundDatesView;
  /** Q4 (process flows): the desk ended or moved the permit and the person can still appeal it. */
  grantAppeal?: GrantAppeal;
}

/** Q4: a desk change to a permit (end, move) that its holder can appeal, until `until`. */
export interface GrantAppeal {
  grantId: string;
  action: 'end' | 'move';
  at: IsoDateTime;
  until: IsoDate;
}

export interface AppealBody {
  text: string;
  proofs?: ProofInput[];
  /**
   * 11 Dec: "My address on record is wrong": the address the person says is theirs. It becomes a
   * correction waiting for the desk (origin `appeal`), checked before the appeal is decided.
   */
  address?: { address: string; postcode?: string; town: string; note?: string };
}

/** POST /api/desk/people/:id/address/ask-hr: which address HR holds for this person. */
export interface HrAskBody {
  text?: string;
}

/** POST /api/desk/address-asks/:id/answer: HR's answer to a question about an address. */
export interface HrAnswerBody {
  text: string;
}

/** POST /api/me/address: the employee asks to change their home address (T8). */
export interface AddressChangeBody {
  address: string;
  postcode: string;
  town: string;
  effectiveOn: IsoDate;
}

export type { SurveyView, WeekCheckView } from '../survey/view.js';
export type { SurveyProgress, SurveyResults } from '../survey/results.js';
export type { WeekPrefill } from '../survey/answer.js';

/** PUT /api/me/survey: the yearly survey's answer (views may be left out). */
export type SurveyBody = Omit<SurveyAnswer, 'employeeId' | 'submittedAt' | 'year' | 'satisfaction' | 'willingness' | 'weekAt' | 'via'> & { satisfaction?: 1 | 2 | 3 | 4 | 5 | null; willingness?: SurveyAnswer['willingness'] };
/** PUT /api/me/week-check: the usual week (and the car, winter). */
export type WeekCheckBody = Pick<SurveyAnswer, 'week' | 'car' | 'winter'>;

/** GET /api/surveys: every campaign, a draft for the next one, the bank, the offers that need the week check. */
export interface SurveysView {
  campaigns: SurveyCampaignView[];
  /** The campaign the desk would make for this year (or next, once this year's exists). */
  draft: SurveyCampaign;
  bank: (Omit<SurveyQuestion, 'id' | 'bankId'> & { bankId: string })[];
  measures: SurveyMeasure[];
  /** Offers people ask for, and whether each needs the week check first. */
  offers: { offerId: string; name: Localized; type: OfferType; requiresSurvey: boolean }[];
  /** CompanyConfig.surveyRequired: every offer needs the week check. */
  allOffers: boolean;
}

export interface SurveyCampaignView {
  campaign: SurveyCampaign;
  state: 'draft' | 'scheduled' | 'open' | 'closed';
  progress: SurveyProgress;
  /** The next reminder and how many people it would go to (names never shown). */
  nextReminder: { on: IsoDate; people: number } | null;
}

export type SurveyCampaignBody = Partial<Pick<SurveyCampaign, 'siteIds' | 'opensOn' | 'closesOn' | 'reminders' | 'reward' | 'questions' | 'measures' | 'targetPct'>>;

// ---------------------------------------------------------------------------------------------
// Company configuration (X0; C1 fills, T16 edits)
// ---------------------------------------------------------------------------------------------

/** GET /api/company/config. `derived` = built from the older settings and tool defaults (until C1). */
export interface CompanyConfigView {
  config: CompanyConfig;
  source: 'company' | 'derived';
}

// ---------------------------------------------------------------------------------------------
// Carpool (K0; K2 fills the API, K3 the employee app, K4 the desk)
// ---------------------------------------------------------------------------------------------

/** PUT /api/me/vehicles (K3): the whole list; a vehicle whose plate and kind stay keeps the desk's check. */
export interface VehiclesBody {
  vehicles: Pick<Vehicle, 'plate' | 'kind' | 'seats' | 'from' | 'until'>[];
}

/** PUT /api/me/carpool/profile. `optedIn: false` removes the person from every match at once. */
export type CarpoolProfileBody = Omit<CarpoolProfile, 'updatedAt'>;

/**
 * One colleague who fits, as an employee sees them (privacy: first name and initial, area,
 * never the address or the employee id). `matchId` is opaque and only good for an invite.
 */
export interface CarpoolMatch {
  matchId: string;
  /** "Léo B." */
  displayName: string;
  /** Commune or corridor name ("Echallens", "Gros-de-Vaud corridor"). */
  area: string;
  /** Their role towards me: a driver whose route passes me, or a passenger on my way. */
  role: Exclude<CarpoolRole, 'either'>;
  /** Detour the driver makes for the pick-up. */
  detourMin: number;
  detourPct: number;
  /** Gap between both arrival and both departure windows, minutes (0 = overlap). */
  arriveGapMin: number;
  departGapMin: number;
  fit: 'good' | 'ok';
  daysInCommon: Weekday[];
  /**
   * Already invited by me, in my crew, a driver I asked for a ride (waiting for their answer), or
   * (B4) a colleague who asked me for a ride (I answer on my crew card).
   */
  state?: 'invited' | 'inCrew' | 'asked' | 'asksYou';
}

/** POST /api/me/carpool/crew/invite: a match, or a colleague's work email (only works if they opted in). */
export interface CrewInviteBody {
  matchId?: string;
  email?: string;
  /** R1 (K-04), "Ask to ride": the first day riding (tomorrow at the earliest); the own permit ends the day before. */
  from?: IsoDate;
}

/** R1 (K-02): POST /api/me/requests/:id/confirm-carpool: the first day riding (tomorrow at the earliest). */
export interface CarpoolConfirmBody {
  from?: IsoDate;
}

/**
 * GET /api/me/carpool/crew: the crew I drive or ride in. Names appear once both sides accepted
 * contact (a confirmed passenger and the driver); an invited colleague shows as `displayName`.
 */
export interface MyCrew {
  crew: Pick<CarpoolCrew, 'id' | 'status' | 'seats' | 'graceUntil' | 'plate' | 'permitRequestId' | 'grantId'>;
  me: 'driver' | 'passenger';
  driver: { name: string };
  passengers: { displayName: string; name?: string; state: CrewPassenger['state']; joinedOn?: IsoDate; /** R1: the first day a rider asked for. */ startOn?: IsoDate; /** The driver's view of an invitation not answered yet: sent, and last reminded (at most once every REMIND_EVERY_H hours). */ invitedAt?: IsoDateTime; remindedAt?: IsoDateTime; isMe?: boolean }[];
  /** What the driver pays a month (carpool rate, or standard after the grace period). Passengers pay nothing. */
  driverPriceChf?: Chf;
  /** For a passenger: occasional days a month and rides home left this year. */
  passengerPerks?: { occasionalDaysPerMonth: number };
  /** Seats left for invites (seats - confirmed - invited). */
  seatsLeft: number;
  /** B4 (QW7): days from today the driver does not drive (their space released that day). */
  daysOff?: IsoDate[];
  /** R1 (K-06): a passenger who left with a last day still to come rides until this day. */
  leavesOn?: IsoDate;
  /** R1 (K-04): a passenger whose first day is still to come. */
  startsOn?: IsoDate;
}

/** B4: POST /api/me/carpool/ask/withdraw: a passenger takes back an ask to ride (the match it was made from). */
export interface CrewAskWithdrawBody {
  matchId: string;
}

/** POST /api/me/carpool/crew/answer: the driver answers a colleague who asked to ride (`passengerDisplayName` from MyCrew). */
export interface CrewAnswerBody {
  passengerDisplayName: string;
  answer: 'accepted' | 'declined';
}

/** POST /api/me/carpool/crew/leave: a passenger leaves, or the driver removes a passenger (`passengerDisplayName` from MyCrew). */
export interface CrewLeaveBody {
  /** The driver names who to remove; a passenger sends nothing. */
  passengerDisplayName?: string;
  /** Last day in the crew; absent = today. */
  lastDay?: IsoDate;
}

/** GET /api/desk/carpool/crews: every crew with names (the desk sees everything). */
export interface DeskCrewRow {
  crew: CarpoolCrew;
  driver: { id: EmployeeId; name: string };
  passengers: { id: EmployeeId; name: string; state: CrewPassenger['state'] }[];
  /** Passengers outside the exclusion zone who would otherwise need a space. */
  spacesFreed: number;
}

/** POST /api/desk/carpool/nudge: ask the people of an insights corridor to opt in. Nobody's name is shown to the others. */
export interface CarpoolNudgeBody {
  siteId: SiteId;
  corridorId: string;
  /** Message text; absent = the default invitation. */
  text?: Localized;
}

export interface CarpoolNudgeResult {
  sent: number;
  /** Already opted in, not messaged again. */
  alreadyIn: number;
}

// ---------------------------------------------------------------------------------------------
// Messages on a request (X0; T18 fills)
// ---------------------------------------------------------------------------------------------

/** POST /api/requests/:id/messages: the desk or the request's owner writes. */
export interface MessageBody {
  kind: RequestMessage['kind'];
  body: string;
  attachments?: ProofInput[];
  /** For `askDocument` (desk only). */
  document?: DocumentKind;
  /** For `offerSpace` (desk only). */
  proposal?: RequestMessage['proposal'];
}

/** POST /api/requests/:id/messages/:mid/answer: the employee accepts or declines an offered space. */
export interface MessageAnswerBody {
  answer: 'accepted' | 'declined';
}

/** GET /api/requests/:id/messages: the thread, oldest first, and who answers next. */
export interface MessageThread {
  requestId: string;
  messages: RequestMessage[];
  waitingOn: 'desk' | 'employee' | null;
  /** Unread for the caller. */
  unread: number;
}

// ---------------------------------------------------------------------------------------------
// Company onboarding (T16)
// ---------------------------------------------------------------------------------------------

/** PUT /api/company: who the company is. Its rules are in `CompanyConfig` (PUT /api/company/config). */
export interface CompanyProfileBody {
  name: string;
  legalEntities: string[];
  /** 1 = January. */
  fiscalYearStartMonth: number;
  languages: Lang[];
}

/** POST /api/sites, PUT /api/sites/:id. `id` on POST: a slug, unused; absent = made from the name. */
export type SiteInput = Omit<Site, 'id'> & { id?: SiteId };

/** POST /api/demo/blank: start onboarding from an empty company (demo only; POST /api/demo/reset goes back). */
export interface BlankCompanyBody {
  name: string;
  /** A slug; absent = made from the name. */
  id?: string;
  /** B2 (Y15): the language the new company starts with (the desk's); absent = French. */
  lang?: Lang;
}

/** POST /api/rounds: the yearly round of a site, its tiers copied from a saved policy. */
export interface CreateRoundBody {
  kind: 'yearly';
  siteId: SiteId;
  /** The tier policy (GET /api/round-policies) the round starts from; absent = the offer's `roundPolicyId`. */
  policyId?: string;
  /** The permit offer it decides; absent = the active yearly permit of the site. */
  offerId?: OfferId;
  name?: Localized;
  /** The year granted; absent (with the dates) = the site's next period (`nextYearlyPeriod`, GET /api/sites/:id/next-round). */
  covers?: { from: IsoDate; to: IsoDate };
  opensAt?: IsoDateTime;
  closesAt?: IsoDateTime;
  runsAt?: IsoDateTime;
  /** Spaces handed out; absent = the yearly pools of the site's car parks. */
  capacity?: number;
  /** Car parks of the round; absent = every car park of the site with a yearly pool. */
  carParkIds?: CarParkId[];
  /** A slug, unused; absent = made from the site and year. */
  id?: string;
}

/**
 * The yearly round a site would get next (10 Dec): after its last yearly round, or the next period
 * from today; dates from the offer's calendar moved to that year (`nextYearlyPeriod`).
 */
export interface NextRoundView {
  siteId: SiteId;
  offerId: OfferId;
  policyId?: string;
  name: Localized;
  /** "2028", "2027/28". */
  label: string;
  covers: { from: IsoDate; to: IsoDate };
  opensAt: IsoDateTime;
  closesAt: IsoDateTime;
  runsAt: IsoDateTime;
  /** The usual window was past: it opens today for three weeks. */
  late: boolean;
  /** The round it follows. */
  after?: string;
  capacity: number;
}

/** One onboarding step, in the order the wizard asks (T16). */
export type OnboardingStepId = 'company' | 'sites' | 'rules' | 'carParks' | 'slots' | 'offers' | 'tiers' | 'hr' | 'travel' | 'users' | 'employees';

/**
 * Something to fix or check before going live. `key` is a desk i18n key (`d.onb.p.<key>`) with
 * its `params`; `text` the English sentence. `level` "fix" blocks going live; "check" does not.
 */
export interface OnboardingProblem {
  key: string;
  params?: Record<string, string | number>;
  text: string;
  level: 'fix' | 'check';
}

export interface OnboardingStep {
  id: OnboardingStepId;
  /** done: nothing to fix; todo: nothing entered yet; fix: something blocks; check: worth a look. */
  state: 'done' | 'todo' | 'fix' | 'check';
  /** What the step holds ("sites: 2", "offers: 9"), for the step list. */
  counts: Record<string, number>;
  problems: OnboardingProblem[];
}

/** GET /api/onboarding: every step's state and the review page. */
export interface OnboardingView {
  companyName: string;
  steps: OnboardingStep[];
  /** No step has a "fix" problem. */
  ready: boolean;
}

// ---------------------------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------------------------

export interface ApiError {
  error: string;
  message: string;
}

export type { AddressChangeRequest, Booking, HomeAddress, Release, Tier };

/**
 * B3 (Y1): a day of a day offer granted from today. sim-world-1: a visitor day carries its booking (to
 * cancel it or give the plate later), the plate and the arrival time.
 */
export interface HeldDay {
  date: IsoDate;
  visitor?: string;
  bookingId?: string;
  plate?: string;
  arrival?: ClockTime;
  /** Reception ticked the visitor in (Cyprien 14 Dec). */
  arrivedAt?: IsoDateTime;
}

/** PUT /api/me/bookings/:id/visitor (sim-world-1): the plate (empty = none yet) and arrival of a visitor day. */
export interface VisitorDayBody {
  plate?: string;
  arrival?: ClockTime | '';
}
