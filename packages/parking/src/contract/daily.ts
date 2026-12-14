/**
 * Daily-task screens (D0, 9 Dec 2026): request and response types for the mockups M1-M10 of the
 * screen review (reviews/daily-tasks/screens.html), tasks P1-P9. Domain types are in ../types.ts
 * under "Daily-task screens". Every route here starts in `PENDING_ROUTES` (routes.ts): its GET
 * answers the empty view below (`pendingAnswer`), its writes 501 naming the task. The task writes
 * the real handler in its own routes file and deletes its entries from `PENDING_ROUTES`,
 * `apps/parking-api/src/routes/stubs.ts` and `PENDING_GETS` below.
 */
import type { CommuteMode } from '../fixtures.js';
import type {
  Chf,
  ClockTime,
  Closure,
  ClosureFix,
  Contact,
  ContactChannel,
  DeskRole,
  DeskUser,
  DeskThreadMessage,
  EmailPreference,
  Employee,
  EmployeeId,
  GeocodeQuality,
  Grant,
  GrantActionKind,
  GrantChange,
  GrantCondition,
  Incident,
  IsoDate,
  IsoDateTime,
  IsoMonth,
  Lang,
  LedgerKind,
  LifeEventKind,
  Localized,
  Notification,
  OutboxEmail,
  ParkingRequest,
  PayrollMonth,
  PoolId,
  RequestEvent,
  RequestStatus,
  RoundCampaign,
  CampaignOutcome,
  Segment,
  SiteId,
  SpaceFeature,
  TextRef,
  Vehicle,
  VehicleKind,
} from '../types.js';
import type { BookBody, CreateRequestBody, GateRow, HomeView, MyOffer, MyRequest, ProofInput, QuotaStatus, ReleaseBody } from './dto.js';
import type { RouteKey } from './routes.js';
import { FLEET_PENDING_GET_NEEDS, FLEET_PENDING_GETS } from './fleet.js';
import { AUDIT_PENDING_GETS } from './audit.js';

type Named = { id: string; name: Localized };
type Who = { id: EmployeeId; name: string; department: string; siteId: SiteId };

// ---------------------------------------------------------------------------------------------
// P1: desk search (M1) and person page (M2)
// ---------------------------------------------------------------------------------------------

/** GET /api/desk/search: what matched. `line` is the result line the operator reads out. */
export interface PersonHit {
  employeeId: EmployeeId;
  name: string;
  department: string;
  siteId: SiteId;
  email: string;
  plates: string[];
  matched: 'name' | 'email' | 'id' | 'plate';
  /** "No permit · 4th on the 2026 waitlist · appeal due 11 Dec" (keys `search.line.*`). */
  line: TextRef;
}

export interface RequestHit {
  requestId: string;
  employeeId: EmployeeId;
  name: string;
  offer: Named;
  status: RequestStatus;
  dueOn?: IsoDate;
  line: TextRef;
}

/** A space ("105", "-1/14") and who parks there on `date` (permit, booking or visitor), from the gate list. */
export interface SpaceHit {
  carParkId: string;
  space: string;
  date: IsoDate;
  holder: { employeeId: EmployeeId; name: string; why: GateRow['why'] } | null;
}

/** A pool vehicle found by plate or name (R5 N-12). */
export interface VehicleHit {
  vehicleId: string;
  name: string;
  plate?: string;
  siteId: string;
  status: 'active' | 'retired';
}

export interface SearchResult {
  q: string;
  people: PersonHit[];
  requests: RequestHit[];
  spaces: SpaceHit[];
  /** Pool vehicles by plate or name; absent when the fleet is not searched. */
  vehicles?: VehicleHit[];
}

/** What the desk can do for the person from M2's "Do for …" menu, when it applies now. */
export type PersonAction = 'newRequest' | 'book' | 'release' | 'visitor' | 'grant' | 'changeVehicle' | 'changeAddress' | 'message' | 'logContact' | 'suspend' | 'end';

/** One thing the person holds, with its line and what the desk can change on it (P3 actions). */
export interface PersonHolding {
  grant: Grant;
  offer: Named;
  line: TextRef;
  quota?: QuotaStatus;
  actions: GrantActionKind[];
  /** U2: the dates each action accepts (first and last day), for the date fields before Check; `suspendTo` is the suspension's last day. */
  dates?: Partial<Record<GrantActionKind | 'suspendTo', { min: IsoDate; max?: IsoDate }>>;
}

/** One thing the person asked for and waits for, with place and next date. */
export interface PersonWaiting {
  request: ParkingRequest;
  offer: Named;
  line: TextRef;
  /** Waitlist place, 1 first. */
  place?: number;
  dueOn?: IsoDate;
  /** When something next happens to it (round run, results). */
  nextAt?: IsoDateTime;
  waitingOn?: 'desk' | 'employee' | null;
}

/** The last call, e-mail or message, so two operators do not answer the same person twice. */
export interface LastContact {
  at: IsoDateTime;
  channel: ContactChannel | 'message' | 'thread';
  direction: 'in' | 'out';
  /** Desk user id, or the employee id. */
  by: string;
  excerpt?: string;
  /** Messages from the person the desk has not read. */
  unread?: number;
}

/** GET /api/desk/people/:id (M2). The desk sees everything about the person. */
/** The person page's Commute card: Prism/Paths times, Pareto's yearly comparison, PT zones, P+Rail. */
export interface PersonCommute {
  quality: GeocodeQuality;
  segment: Segment | null;
  ptMin: number | null;
  carMin: number | null;
  ptCarRatio: number | null;
  firstPtArrival?: ClockTime;
  /** The way home after the end of the day (Cyprien 14 Dec): first PT trip; null = none that evening; absent = not recorded. */
  ptHome?: { departure: ClockTime; minutes: number; changes: number } | null;
  /** Pareto's yearly comparison, one line per mode it found (car, PT, P+Rail, e-bike, bike, walk). Absent: not computed. */
  yearly?: { mode: CommuteMode; minutes: number; yearlyChf: Chf; co2KgPerYear: number }[];
  /** Fare zones of the PT pass: Pareto's own, else the home's hectare in Prism's layer, else the pass price. */
  zones?: { count: number; network?: string; passChf?: Chf; from: 'pareto' | 'hectare' | 'passPrice' };
  /** P+Rail options (station, drive, door to door, yearly cost), fastest first. */
  parkRails?: { station: string; driveMin: number; minutes: number; yearlyChf?: Chf; zones?: number }[];
}

export interface PersonView {
  employee: Employee;
  site: { id: SiteId; name: string };
  /** The one-line answer to "where do I stand?" (keys `person.answer.*`), same words as E1 and E5. */
  answer: TextRef;
  holds: PersonHolding[];
  /**
   * U2: grants that start later (a temporary grant from next week, next year's permit or subsidy),
   * first to start first, with the same actions as `holds`.
   */
  coming?: PersonHolding[];
  waits: PersonWaiting[];
  commute: PersonCommute | null;
  vehicles: Vehicle[];
  /** This year, employee side: paid (fees) and received (subsidies, credits). */
  year: { year: number; paidChf: Chf; receivedChf: Chf; occasionalDays: number };
  /** P1: the occasional-days quota this month, when the person has one (M2 "Dec: 3 of 8 used"). */
  quota?: QuotaStatus;
  lastContact?: LastContact;
  /** Unread from the person, across requests and the desk thread. */
  unread: number;
  actions: PersonAction[];
  /** Fleet manager (Cyprien 10 Dec): `basic` = name, department, site and contact only (`personViewFor`). */
  scope?: 'basic';
}

export type PersonHistoryKind = 'contact' | 'message' | 'thread' | 'decision' | 'request' | 'payment' | 'grant' | 'incident' | 'notification' | 'address';

/** One line of M2's history: calls, e-mails, messages, decisions, payroll lines on one timeline. */
export interface PersonHistoryItem {
  at: IsoDateTime;
  kind: PersonHistoryKind;
  text: TextRef;
  /** Desk user id, employee id or "system". */
  by?: string;
  requestId?: string;
  grantId?: string;
  contactId?: string;
  month?: IsoMonth;
  /** P1: the offer of the request or grant the line is about. */
  offer?: Named;
  /** P1: the request history event itself, so the desk words it like A2's history (`historyText`). */
  event?: RequestEvent;
  /** P1: a line already written in every language (a notification title). */
  sentence?: Localized;
}

/** GET /api/desk/people/:id/history, newest first; `before` pages back. */
export interface PersonHistory {
  employeeId: EmployeeId;
  items: PersonHistoryItem[];
  /** Pass as `before` for the next page; absent = no more. */
  next?: IsoDateTime;
}

/** GET /api/desk/people/:id/app ("See her app"): E1 to E5 as the person sees them, read only. */
export interface EmployeeAppView {
  employeeId: EmployeeId;
  home: HomeView | null;
  offers: MyOffer[];
  requests: MyRequest[];
  grants: Grant[];
}

// ---------------------------------------------------------------------------------------------
// P2: contacts (M3) and acting on behalf
// ---------------------------------------------------------------------------------------------

/** POST /api/desk/contacts. */
export interface ContactBody {
  employeeId: EmployeeId;
  channel: ContactChannel;
  /** Default `in`. */
  direction?: 'in' | 'out';
  /** When it happened; default now. */
  at?: IsoDateTime;
  summary: string;
  files?: ProofInput[];
  /** Opens a "call back" for that day. */
  followUpOn?: IsoDate;
}

/** PUT /api/desk/contacts/:id: edit the summary, move or close the follow-up. */
export interface ContactUpdateBody {
  summary?: string;
  /** null clears it. */
  followUpOn?: IsoDate | null;
  /** Closes the follow-up, with a note. */
  done?: boolean;
  note?: string;
}

/** POST /api/desk/people/:id/requests: the E3 form filled by the desk. Skips the person's quota. */
export interface OnBehalfRequestBody extends CreateRequestBody {
  contactId?: string;
}

/** POST /api/desk/people/:id/bookings: book days or a visitor for the person. */
export interface OnBehalfBookBody extends BookBody {
  contactId?: string;
}

/** POST /api/desk/people/:id/releases. */
export interface OnBehalfReleaseBody extends ReleaseBody {
  contactId?: string;
}

/** GET /api/desk/people/:id/check: the facts before promising anything on the phone (M3 "Checks first"). */
export interface OnBehalfCheck {
  employeeId: EmployeeId;
  offerId: string;
  eligible: boolean;
  /** Rule reasons when not eligible, exclusivity with what they hold, quota (keys `check.*`). */
  lines: TextRef[];
  /** Fewest free spaces over the dates, with the feature asked (accessible, EV). */
  free: { carParkId: string; feature?: SpaceFeature; from: IsoDate; to: IsoDate; minFree: number; capacity: number } | null;
  quota?: QuotaStatus;
}

// ---------------------------------------------------------------------------------------------
// P3: grant terms (M4) and grant actions
// ---------------------------------------------------------------------------------------------

/** `DecideBody.terms` for `grant` (and `upholdAppeal` when it grants): where, until when, on what condition. */
export interface GrantTerms {
  carParkId?: string;
  poolId?: PoolId;
  /** A pinned space; absent = K1's assignment rules. */
  space?: string;
  from?: IsoDate;
  to?: IsoDate;
  reviewOn?: IsoDate;
  condition?: Pick<GrantCondition, 'document' | 'text' | 'by' | 'ifMissing' | 'endOn'>;
  /** Subsidy and budget grants: the amount per the offer's subsidy unit; absent = the offer's rule. */
  subsidyChf?: Chf;
}

/** `DecideResult.preview` when `DecideBody.preview` is true: nothing saved, what the person would read. */
export interface GrantPreview {
  requestId: string;
  sentence: Localized;
  carParkId?: string;
  space?: string;
  priceChf?: Chf;
  subsidyChf?: Chf;
  /** "PT subsidy unchanged", "fee prorated" (keys `grant.effect.*`). */
  effects: TextRef[];
}

/** POST /api/grants/:id/actions. Each takes effect from a date; `dryRun` says what would change. */
export type GrantActionBody = (
  | { action: 'changeVehicle'; plate: string; kind?: VehicleKind; from: IsoDate }
  | { action: 'move'; carParkId: string; poolId?: PoolId; space?: string; from: IsoDate }
  | { action: 'suspend'; from: IsoDate; to: IsoDate; reason: string }
  | { action: 'resume'; from: IsoDate }
  | { action: 'end'; lastDay: IsoDate; reason: string }
  | { action: 'review'; reviewOn: IsoDate | null }
  | { action: 'conditionMet' }
  | { action: 'terms'; to?: IsoDate; reviewOn?: IsoDate | null; condition?: GrantTerms['condition'] | null }
) & { dryRun?: boolean; contactId?: string };

export interface GrantActionResult {
  grant: Grant;
  dryRun: boolean;
  change?: GrantChange;
  /** Payroll, gate list, waitlist: "fee prorated 15 of 31 days", "next on the waitlist offered" (keys `grant.effect.*`). */
  effects: TextRef[];
  /** What the person reads (home card, e-mail). */
  sentence: Localized;
}

/** GET /api/grants/:id. */
export interface GrantDetail {
  grant: Grant;
  offer: Named;
  employee: Who;
  actions: GrantActionKind[];
  /** U2: the dates each action accepts, as on `PersonHolding.dates`. */
  dates?: Partial<Record<GrantActionKind | 'suspendTo', { min: IsoDate; max?: IsoDate }>>;
}

// ---------------------------------------------------------------------------------------------
// P4: inbox additions (M5)
// ---------------------------------------------------------------------------------------------

/** M5's four tiles. */
export interface InboxTiles {
  needsYou: { total: number; dueToday: number };
  waitingOnEmployees: { total: number; overDays: number; days: number };
  /** U10: the parts add up to `total` (follow-up calls are a part too). */
  dueThisWeek: { total: number; conditions: number; reviews: number; ends: number; followUps: number };
  followUps: { total: number };
  /** Unread from employees, requests and desk threads together (the "Messages" chip). */
  messages: number;
}

/** A request whose next move is the employee's, oldest first. */
export interface WaitingItem {
  requestId: string;
  employee: Who;
  offer: Named;
  since: IsoDateTime;
  days: number;
  /** What they have to do (keys `inbox.waiting.*`). */
  what: TextRef;
  /** When the offer's `acceptWithinDays` withdraws it. */
  withdrawOn?: IsoDate;
  remindedAt?: IsoDateTime;
}

/** Conditions, reviews and grant ends coming due (M4 terms), and follow-ups of calls. */
export interface DueItem {
  kind: 'condition' | 'review' | 'grantEnds' | 'suspensionEnds' | 'followUp';
  on: IsoDate;
  employee: Who;
  grantId?: string;
  requestId?: string;
  contactId?: string;
  text: TextRef;
}

/** P9 desk threads waiting on the desk, shown in the inbox by P4. */
export interface ThreadSummary {
  employee: Who;
  lastAt: IsoDateTime;
  unread: number;
  excerpt: string;
  topic?: DeskThreadMessage['topic'];
}

/** POST /api/desk/remind: "remind all" on items waiting on employees. */
export interface RemindBody {
  requestIds: string[];
}

export interface RemindResult {
  reminded: string[];
  skipped: { requestId: string; why: TextRef }[];
}

// ---------------------------------------------------------------------------------------------
// P5: notifications (M10) and round campaigns (M6)
// ---------------------------------------------------------------------------------------------

/** GET /api/me/notifications: newest first; read ones fold away on Home. */
export interface NotificationList {
  items: Notification[];
  unread: number;
}

/** POST /api/me/notifications/read: the ids, or all when absent. */
export interface NotificationReadBody {
  ids?: string[];
}

/** GET/PUT /api/me/settings. */
export interface MySettings {
  email: EmailPreference;
  language: Lang;
}

/** People of the round's site with no request for it: last year's holders and waitlisted. */
export interface NotAskedSummary {
  total: number;
  holdersEnding: number;
  waitlisted: number;
  people: { employeeId: EmployeeId; name: string; why: 'holder' | 'waitlisted' }[];
}

/** The result message of one outcome, filled for a sample person in one language. */
export interface CampaignPreview {
  outcome: CampaignOutcome;
  lang: Lang;
  subject: string;
  body: string;
  /** How many people the published result gives this outcome. */
  people: number;
}

/** GET /api/rounds/:id/campaign (M6). */
export interface CampaignView {
  roundId: string;
  campaign: RoundCampaign;
  notAsked: NotAskedSummary;
  previews: CampaignPreview[];
}

/** POST /api/rounds/:id/campaign/remind: these people, or everyone who has not asked. */
export interface CampaignRemindBody {
  employeeIds?: EmployeeId[];
}

export interface CampaignRemindResult {
  reminded: number;
  notificationIds: string[];
}

// ---------------------------------------------------------------------------------------------
// P6: closures (M7)
// ---------------------------------------------------------------------------------------------

/** POST /api/closures/impact, POST /api/closures, PUT /api/closures/:id. */
export interface ClosureBody {
  carParkId: string;
  poolIds?: PoolId[];
  spaces: number;
  features?: Closure['features'];
  namedSpaces?: string[];
  from: IsoDate;
  to: IsoDate | null;
  reason: Localized;
  /** The desk's edited proposals; absent = the proposed ones. */
  fixes?: ClosureFix[];
  /** Apply now and tell the people hit; else saved as a draft. */
  apply?: boolean;
}

/** One person hit by a closure. */
export interface ClosureHit {
  employeeId: EmployeeId;
  name: string;
  kind: 'permit' | 'booking' | 'visitor';
  grantId?: string;
  bookingId?: string;
  dates: IsoDate[];
  space?: string;
  features?: SpaceFeature[];
  /**
   * U6: a permit the stored (not yet published) yearly round would grant: counted in who is hit,
   * with no fix (it does not exist yet; publishing, then saving the closure again, fixes it).
   */
  projected?: boolean;
}

/** What a closure does: capacity per day against the usual peak, who is hit, proposed fixes. */
export interface ClosureImpact {
  carParkId: string;
  days: { date: IsoDate; capacity: number; closed: number; usualPeak: number }[];
  hit: ClosureHit[];
  /** One per hit, following K1 rules (EV to EV), else the company's compensation. */
  proposed: ClosureFix[];
  /** `projected`: U6, permits of the stored yearly round not published yet (`ClosureHit.projected`). */
  counts: { permits: number; bookings: number; moved: number; compensated: number; projected?: number };
  /** Cyprien 14 Dec: days the fixes still leave over capacity, and by how many cars; applying is refused until empty. */
  overLeft?: { date: IsoDate; over: number }[];
}

// ---------------------------------------------------------------------------------------------
// P7: payroll month close (M8) and statements (M10)
// ---------------------------------------------------------------------------------------------

/** One person's changed amount for a wage type, with why in words. Employee side: + paid to them, − deducted. */
export interface PayrollChange {
  employeeId: EmployeeId;
  name: string;
  costCentre: string;
  kind: LedgerKind;
  wageCode?: string;
  previousChf: Chf;
  chf: Chf;
  why: TextRef;
  correctionOf?: IsoMonth;
}

/** GET /api/payroll/:month (M8). */
export interface PayrollMonthView {
  month: PayrollMonth;
  totals: { deductionsChf: Chf; allowancesChf: Chf; previousDeductionsChf: Chf; previousAllowancesChf: Chf; people: number; peopleWithChange: number };
  changes: PayrollChange[];
  corrections: PayrollChange[];
  /** J3: business travel refunds of the month per person (left out of `changes`: they change every month). */
  travel?: PayrollTravelRow[];
}

/** One person's business travel refunds in a payroll month (paid to them: chf > 0). */
export interface PayrollTravelRow {
  employeeId: EmployeeId;
  name: string;
  costCentre: string;
  wageCode?: string;
  claims: number;
  chf: Chf;
}

/** GET /api/payroll/year/:year: per-person yearly totals for the salary certificate. */
export interface PayrollYearRow {
  employeeId: EmployeeId;
  name: string;
  costCentre: string;
  feesChf: Chf;
  subsidiesChf: Chf;
  byKind: Partial<Record<LedgerKind, Chf>>;
}

/** One line of a statement, employee side: + received, − paid. */
export interface StatementLine {
  kind: LedgerKind;
  text: Localized;
  chf: Chf;
  correctionOf?: IsoMonth;
}

export interface StatementMonth {
  month: IsoMonth;
  status: PayrollMonth['status'];
  payOn: IsoDate;
  lines: StatementLine[];
  netChf: Chf;
}

/** GET /api/me/statement, GET /api/desk/people/:id/statement: "What I pay and receive" (M10). */
export interface Statement {
  employeeId: EmployeeId;
  year: number;
  months: StatementMonth[];
  totals: { receivedChf: Chf; paidChf: Chf; netChf: Chf };
}

// ---------------------------------------------------------------------------------------------
// P8: roles and reception (M9)
// ---------------------------------------------------------------------------------------------

/** Desk areas a role sees; the shell's nav follows it. */
/** `dashboard` (10 Dec): the landing with the site strip and the to-do list, for the roles that have work to do. */
export type DeskArea = 'dashboard' | 'inbox' | 'people' | 'rounds' | 'occupancy' | 'offers' | 'setup' | 'employees' | 'finance' | 'payroll' | 'insights' | 'reception' | 'onboarding' | 'config' | 'users' | 'fleet' | 'travel' | 'audit' | 'survey';

/** Tool rule (P8 enforces it in the API): what each desk role sees and changes. */
export const ROLE_ACCESS: Record<DeskRole, { see: DeskArea[]; write: DeskArea[] }> = {
  mobilityManager: {
    see: ['dashboard', 'inbox', 'people', 'rounds', 'occupancy', 'offers', 'setup', 'employees', 'finance', 'payroll', 'insights', 'reception', 'onboarding', 'config', 'users', 'fleet', 'travel', 'survey'],
    // Dashboard Q3 (Cyprien 10 Dec): HR alone decides claims and trips outside the policy; the desk reads them.
    write: ['inbox', 'people', 'rounds', 'offers', 'setup', 'employees', 'insights', 'reception', 'onboarding', 'config', 'users', 'fleet', 'survey'],
  },
  // F0: finance reads trips and claims and the fleet report. F10 (Q1): HR also decides claims and
  // trips outside the policy (refunds are paid with the salary).
  // B5 (Q2, Cyprien 10 Dec): HR writes staff records: upload, joiners, last day, contract %, long
  // leave (grant suspend and resume only) and asks on an employee's behalf (`HR_PERSON_WRITES` in
  // reception.ts). Grants, rounds, offers and request decisions stay with the mobility manager.
  // Survey Q4: HR and the viewer read survey results (views as totals; the viewer without names).
  hr: { see: ['dashboard', 'people', 'occupancy', 'employees', 'finance', 'payroll', 'travel', 'survey'], write: ['payroll', 'travel', 'employees'] },
  finance: { see: ['occupancy', 'finance', 'payroll', 'insights', 'travel', 'fleet'], write: [] },
  reception: { see: ['reception'], write: ['reception'] },
  // Q4: CSR and management read the reports (Insights, Modal split, Fleet report, Finance totals)
  // and nothing else: `VIEWER_ROUTES` in reception.ts, with every employee id taken out.
  viewer: { see: ['insights', 'finance', 'survey'], write: [] },
  // Dashboard Q4 (Cyprien 10 Dec): the pool vehicles' manager; changes the fleet only. Later the same
  // day: no trips and claims, and of people only name, department, site and contact (`peopleScope`).
  fleetManager: { see: ['dashboard', 'fleet', 'people'], write: ['fleet'] },
  // A0 (audit Q7, Cyprien 10 Dec): the company's DPO or security officer. Reads the full audit log
  // and the people it is about; decides nothing. Writing `audit` only closes alerts.
  auditor: { see: ['audit', 'people'], write: ['audit'] },
};

/** One person (or visitor) a reception lookup found: the minimum (M9). Never commute, address, payroll or history. */
export interface PlateHit {
  name: string;
  department: string;
  internalPhone?: string;
  /**
   * Why the car may park today; `releasedToday` (B5, Q3) = a permit holder who released today's
   * space; `none` = no right today.
   */
  why: GateRow['why'] | 'none' | 'releasedToday';
  allowedToday: boolean;
  carParkId?: string;
  space?: string;
  /** A visitor: the host's name. */
  hostName?: string;
  /** B5 (name search): the plate the person parks with today, when known. */
  plate?: string;
  /**
   * B5 (Q3): today's release of a permit holder. Not rebooked: "Let in" takes the day back (the
   * release credit is cancelled). Rebooked: "Let in" adds them on a free day space, if one is free.
   */
  released?: { id: string; rebooked: boolean };
  /** B5 (Q3): free day spaces in that car park now (a rebooked release). */
  freeDaySpaces?: number;
  /** B5 (Y4): the plate searched is theirs from a later day (a vehicle change): that day. */
  plateFrom?: IsoDate;
}

/** GET /api/reception/plate: a plate, or (B5) a name within reception's car parks. */
export interface PlateLookup {
  plate: string;
  date: IsoDate;
  /** The plate's owner; for a name search, the only match. */
  found: PlateHit | null;
  /** B5 (Y4): the text was searched as a name: every match (at most 8), in reception's car parks. */
  byName?: boolean;
  matches?: PlateHit[];
  /** R3 (R-05): how many matched in all, when more than the 8 shown ("8 of 11 shown: type more"). */
  total?: number;
}

/** POST /api/reception/let-in (B5, Q3): let in a permit holder who released today. */
export interface LetInBody {
  carParkId: string;
  /** `PlateHit.released.id`. */
  releaseId: string;
}

/** What "Let in" did: took the released day back, or put them on a free day space. */
export interface LetInResult {
  outcome: 'tookBack' | 'daySpace';
  name: string;
  plate: string | null;
  carParkId: string;
  space?: string;
}

/** POST /api/me/incidents (B5, QW1): "Someone is in my space" or "The area is full". */
export interface MeIncidentBody {
  kind: 'spaceTaken' | 'full';
  carParkId: string;
  /** The car in my space (spaceTaken). */
  plate?: string;
  /** The space I found taken (defaults to my permit's space). */
  space?: string;
  text?: string;
}

/** The nearest free day space today, as offered after a report. */
export interface NearestSpace {
  carParkId: string;
  /** Free day spaces there now. */
  free: number;
  /** In the same car park as the report. */
  sameCarPark: boolean;
}

export interface MeIncidentResult {
  incident: Incident;
  /** Today's nearest free day space, or null when none is free at the site. */
  nearest: NearestSpace | null;
  /** B5 review: no space is offered because the reporter has no permit or booked day at this site today. */
  noRightToday?: true;
}

/** POST /api/me/incidents/:id/take: park on the space offered, today, at no charge. */
export interface TakeSpaceResult {
  incident: Incident;
  carParkId: string;
  space?: string;
  bookingId: string;
}

/** PUT /api/employees/:id/record (B5, Q2): what HR changes on a staff record one person at a time. */
export interface StaffRecordBody {
  /** 10 to 100. */
  contractPct?: number;
  /** A joiner's first working day; null clears it. */
  firstDay?: IsoDate | null;
}

export interface StaffRecord {
  employeeId: EmployeeId;
  contractPct: number;
  employment?: { from?: IsoDate; to?: IsoDate };
}

/** GET /api/reception/today: today's gate list for one car park, read only. */
export interface ReceptionRow {
  plate: string | null;
  name: string;
  why: GateRow['why'];
  space?: string;
  /** A visitor: host's name and the slot's hours. */
  hostName?: string;
  from?: ClockTime;
  to?: ClockTime;
  /** `why: 'added'`: the day access reception added, and who added it. */
  accessId?: string;
  addedBy?: string;
  /** A visitor: the booking reception ticks in, and when they arrived (Cyprien 14 Dec). */
  bookingId?: string;
  arrivedAt?: IsoDateTime;
}

/** POST /api/reception/visitors/:id/arrived: `undo` takes back a tick made by mistake. */
export interface VisitorArrivalBody {
  undo?: boolean;
}

/** What reception sees after a tick: no employee id. */
export interface VisitorArrival {
  bookingId: string;
  visitor: string;
  arrivedAt?: IsoDateTime;
}

export interface ReceptionList {
  carParkId: string;
  date: IsoDate;
  rows: ReceptionRow[];
  counts: { all: number; visitors: number; bookings: number; added?: number };
}

/** POST /api/reception/access: a plate allowed in today (Cyprien 10 Dec). */
export interface DayAccessBody {
  carParkId: string;
  plate: string;
  name: string;
  /** The employee it is for, or the visitor's host. */
  employeeId?: string;
  note?: string;
}

/** POST /api/reception/incidents. */
export interface IncidentBody {
  carParkId: string;
  plate: string;
  kind: Exclude<Incident['kind'], 'full'>;
  text: string;
}

/** POST /api/desk/incidents/:id/close (sim-world-1): what was done about it, kept on the incident. */
export interface CloseIncidentBody {
  reason: string;
}

// ---------------------------------------------------------------------------------------------
// P9: life events and the desk thread (M10)
// ---------------------------------------------------------------------------------------------

/** GET /api/me/life-events: "Something changed?" and where each entry leads. */
export interface LifeEventOption {
  kind: LifeEventKind;
  available: boolean;
  /** Why not (no grant to suspend…). */
  why?: TextRef;
  /** Screen the entry opens: address change (T8), vehicles (K3), an offer (temporary need), suspension, carpool (K2). */
  goesTo: 'address' | 'vehicles' | 'offer' | 'suspension' | 'carpool';
  /** For `offer`: the company's offers for it (e.g. temporary medical parking); for `suspension`: grants that can be suspended. */
  offerIds?: string[];
  grantIds?: string[];
}

/** POST /api/me/suspensions: a long leave on a held grant; the desk decides (inbox `manualProcess`). */
export interface SuspensionBody {
  grantId: string;
  from: IsoDate;
  to: IsoDate;
  reason: string;
}

/** The person's general thread with the desk (both sides). */
export interface DeskThread {
  employeeId: EmployeeId;
  messages: DeskThreadMessage[];
  waitingOn: 'desk' | 'employee' | null;
  /** Unread for the caller. */
  unread: number;
  /** Working days the desk answers in (company config). */
  answerWithinDays?: number;
}

/** POST /api/me/desk-thread, POST /api/desk/people/:id/thread. */
export interface DeskThreadBody {
  body: string;
  topic?: DeskThreadMessage['topic'];
  attachments?: ProofInput[];
}

/** POST /api/desk/people/:id/address (P9): T8's change, made by the desk and approved at once. */
export interface DeskAddressBody {
  address: string;
  postcode: string;
  town: string;
  effectiveOn: IsoDate;
  /** The point picked in the search; else the geocoder's. */
  location?: { lat: number; lon: number };
  contactId?: string;
}

// ---------------------------------------------------------------------------------------------
// Empty answers of pending GETs (API stubs and fixture API alike)
// ---------------------------------------------------------------------------------------------

/** What a pending GET needs to build its empty answer. */
export interface PendingCtx {
  params: Record<string, string>;
  query: URLSearchParams;
  today: IsoDate;
  /** The employee of `:id` (people routes) or the caller (/api/me routes). */
  employee?: Employee;
  siteName?: string;
  grant?: Grant;
  deskUsers?: DeskUser[];
}

const empty = (key: string): TextRef => ({ key, fallback: 'Not built yet' });
const whoOf = (e: Employee): Who => ({ id: e.id, name: `${e.firstName} ${e.lastName}`, department: e.department, siteId: e.siteId });

/**
 * The empty answer of every pending GET of D0. Both the API (stubs.ts) and the fixture API use it,
 * so the screens can be built against the final shapes before the handlers land.
 */
export const PENDING_GETS: Partial<Record<RouteKey, (c: PendingCtx) => unknown>> = {
  // Every D0 GET has its handler now (P1-P9). A later task adds its pending GETs here.
  // F0: fleet and business trips (contract/fleet.ts). A null answer is a 404 (no trip, booking or vehicle yet).
  ...FLEET_PENDING_GETS,
  // A0: the audit log (contract/audit.ts) until A2/A4/A5.
  ...AUDIT_PENDING_GETS,
};

export type PendingGetKey = RouteKey;

/** How a pending GET finds what it needs: the employee of `:id`, the caller, a grant; desk or employee only. */
export const PENDING_GET_NEEDS: Partial<Record<PendingGetKey, { who: 'desk' | 'employee' | 'any'; employee?: 'param' | 'caller'; grant?: true }>> = {
  ...FLEET_PENDING_GET_NEEDS,
};

