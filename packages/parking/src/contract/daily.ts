/**
 * Daily-task screens (D0, 9 Dec 2026): request and response types for the mockups M1-M10 of the
 * screen review (reviews/daily-tasks/screens.html), tasks P1-P9. Domain types are in ../types.ts
 * under "Daily-task screens". Every route here starts in `PENDING_ROUTES` (routes.ts): its GET
 * answers the empty view below (`pendingAnswer`), its writes 501 naming the task. The task writes
 * the real handler in its own routes file and deletes its entries from `PENDING_ROUTES`,
 * `apps/parking-api/src/routes/stubs.ts` and `PENDING_GETS` below.
 */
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

export interface SearchResult {
  q: string;
  people: PersonHit[];
  requests: RequestHit[];
  spaces: SpaceHit[];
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
export interface PersonView {
  employee: Employee;
  site: { id: SiteId; name: string };
  /** The one-line answer to "where do I stand?" (keys `person.answer.*`), same words as E1 and E5. */
  answer: TextRef;
  holds: PersonHolding[];
  waits: PersonWaiting[];
  commute: { quality: GeocodeQuality; segment: Segment | null; ptMin: number | null; carMin: number | null; ptCarRatio: number | null; firstPtArrival?: ClockTime } | null;
  vehicles: Vehicle[];
  /** This year, employee side: paid (fees) and received (subsidies, credits). */
  year: { year: number; paidChf: Chf; receivedChf: Chf; occasionalDays: number };
  lastContact?: LastContact;
  /** Unread from the person, across requests and the desk thread. */
  unread: number;
  actions: PersonAction[];
}

export type PersonHistoryKind = 'contact' | 'message' | 'thread' | 'decision' | 'request' | 'payment' | 'grant' | 'incident' | 'notification';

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
}

// ---------------------------------------------------------------------------------------------
// P4: inbox additions (M5)
// ---------------------------------------------------------------------------------------------

/** M5's four tiles. */
export interface InboxTiles {
  needsYou: { total: number; dueToday: number };
  waitingOnEmployees: { total: number; overDays: number; days: number };
  dueThisWeek: { total: number; conditions: number; reviews: number; ends: number };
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
}

/** What a closure does: capacity per day against the usual peak, who is hit, proposed fixes. */
export interface ClosureImpact {
  carParkId: string;
  days: { date: IsoDate; capacity: number; closed: number; usualPeak: number }[];
  hit: ClosureHit[];
  /** One per hit, following K1 rules (EV to EV), else the company's compensation. */
  proposed: ClosureFix[];
  counts: { permits: number; bookings: number; moved: number; compensated: number };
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
export type DeskArea = 'inbox' | 'people' | 'rounds' | 'occupancy' | 'offers' | 'setup' | 'employees' | 'finance' | 'payroll' | 'insights' | 'reception' | 'onboarding' | 'config' | 'users';

/** Tool rule (P8 enforces it in the API): what each desk role sees and changes. */
export const ROLE_ACCESS: Record<DeskRole, { see: DeskArea[]; write: DeskArea[] }> = {
  mobilityManager: {
    see: ['inbox', 'people', 'rounds', 'occupancy', 'offers', 'setup', 'employees', 'finance', 'payroll', 'insights', 'reception', 'onboarding', 'config', 'users'],
    write: ['inbox', 'people', 'rounds', 'offers', 'setup', 'employees', 'insights', 'reception', 'onboarding', 'config', 'users'],
  },
  hr: { see: ['people', 'occupancy', 'employees', 'finance', 'payroll'], write: ['payroll'] },
  finance: { see: ['occupancy', 'finance', 'payroll', 'insights'], write: [] },
  reception: { see: ['reception'], write: ['reception'] },
};

/** GET /api/reception/plate: the minimum (M9). Never commute, address, payroll or history. */
export interface PlateLookup {
  plate: string;
  date: IsoDate;
  found: {
    name: string;
    department: string;
    internalPhone?: string;
    why: GateRow['why'] | 'none';
    allowedToday: boolean;
    carParkId?: string;
    space?: string;
    /** A visitor: the host's name. */
    hostName?: string;
  } | null;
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
}

export interface ReceptionList {
  carParkId: string;
  date: IsoDate;
  rows: ReceptionRow[];
  counts: { all: number; visitors: number; bookings: number };
}

/** POST /api/reception/incidents. */
export interface IncidentBody {
  carParkId: string;
  plate: string;
  kind: Incident['kind'];
  text: string;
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
export const PENDING_GETS = {
  'GET /api/desk/search': (c: PendingCtx): SearchResult => ({ q: c.query.get('q') ?? '', people: [], requests: [], spaces: [] }),
  'GET /api/desk/people/:id': (c: PendingCtx): PersonView => ({
    employee: c.employee!,
    site: { id: c.employee!.siteId, name: c.siteName ?? c.employee!.siteId },
    answer: empty('person.answer.pending'),
    holds: [],
    waits: [],
    commute: null,
    vehicles: c.employee!.vehicles ?? [],
    year: { year: Number(c.today.slice(0, 4)), paidChf: 0, receivedChf: 0, occasionalDays: 0 },
    unread: 0,
    actions: [],
  }),
  'GET /api/desk/people/:id/history': (c: PendingCtx): PersonHistory => ({ employeeId: c.employee!.id, items: [] }),
  'GET /api/desk/people/:id/app': (c: PendingCtx): EmployeeAppView => ({ employeeId: c.employee!.id, home: null, offers: [], requests: [], grants: [] }),
  'GET /api/desk/people/:id/check': (c: PendingCtx): OnBehalfCheck => ({ employeeId: c.employee!.id, offerId: c.query.get('offerId') ?? '', eligible: false, lines: [empty('check.pending')], free: null }),
  'GET /api/desk/people/:id/statement': (c: PendingCtx): Statement => ({ employeeId: c.employee!.id, year: Number(c.query.get('year') ?? c.today.slice(0, 4)), months: [], totals: { receivedChf: 0, paidChf: 0, netChf: 0 } }),
  'GET /api/desk/people/:id/thread': (c: PendingCtx): DeskThread => ({ employeeId: c.employee!.id, messages: [], waitingOn: null, unread: 0 }),
  'GET /api/desk/contacts': (): Contact[] => [],
  'GET /api/grants/:id': (c: PendingCtx): GrantDetail => {
    const g = c.grant!;
    const e = c.employee!;
    return { grant: g, offer: { id: g.offerId, name: { fr: g.offerId, en: g.offerId } }, employee: whoOf(e), actions: [] };
  },
  'GET /api/me/notifications': (): NotificationList => ({ items: [], unread: 0 }),
  'GET /api/me/settings': (c: PendingCtx): MySettings => ({ email: c.employee!.notify?.email ?? 'each', language: c.employee!.language }),
  'GET /api/desk/outbox': (): OutboxEmail[] => [],
  'GET /api/rounds/:id/campaign': (c: PendingCtx): CampaignView => ({ roundId: c.params.id!, campaign: { dates: [] }, notAsked: { total: 0, holdersEnding: 0, waitlisted: 0, people: [] }, previews: [] }),
  'GET /api/closures': (): Closure[] => [],
  'GET /api/payroll/:month': (c: PendingCtx): PayrollMonthView => ({
    month: { month: c.params.month!, status: 'open', cutOffOn: `${c.params.month}-18`, payOn: `${c.params.month}-25` },
    totals: { deductionsChf: 0, allowancesChf: 0, previousDeductionsChf: 0, previousAllowancesChf: 0, people: 0, peopleWithChange: 0 },
    changes: [],
    corrections: [],
  }),
  'GET /api/payroll/year/:year': (): PayrollYearRow[] => [],
  'GET /api/me/statement': (c: PendingCtx): Statement => ({ employeeId: c.employee!.id, year: Number(c.query.get('year') ?? c.today.slice(0, 4)), months: [], totals: { receivedChf: 0, paidChf: 0, netChf: 0 } }),
  'GET /api/desk-users': (c: PendingCtx): DeskUser[] => c.deskUsers ?? [],
  'GET /api/reception/plate': (c: PendingCtx): PlateLookup => ({ plate: c.query.get('plate') ?? '', date: c.query.get('date') ?? c.today, found: null }),
  'GET /api/reception/today': (c: PendingCtx): ReceptionList => ({ carParkId: c.query.get('carParkId') ?? '', date: c.query.get('date') ?? c.today, rows: [], counts: { all: 0, visitors: 0, bookings: 0 } }),
  'GET /api/reception/incidents': (): Incident[] => [],
  'GET /api/me/life-events': (): LifeEventOption[] => [],
  'GET /api/me/desk-thread': (c: PendingCtx): DeskThread => ({ employeeId: c.employee!.id, messages: [], waitingOn: null, unread: 0 }),
} as const;

export type PendingGetKey = keyof typeof PENDING_GETS;

/** How a pending GET finds what it needs: the employee of `:id`, the caller, a grant; desk or employee only. */
export const PENDING_GET_NEEDS: Record<PendingGetKey, { who: 'desk' | 'employee'; employee?: 'param' | 'caller'; grant?: true }> = {
  'GET /api/desk/search': { who: 'desk' },
  'GET /api/desk/people/:id': { who: 'desk', employee: 'param' },
  'GET /api/desk/people/:id/history': { who: 'desk', employee: 'param' },
  'GET /api/desk/people/:id/app': { who: 'desk', employee: 'param' },
  'GET /api/desk/people/:id/check': { who: 'desk', employee: 'param' },
  'GET /api/desk/people/:id/statement': { who: 'desk', employee: 'param' },
  'GET /api/desk/people/:id/thread': { who: 'desk', employee: 'param' },
  'GET /api/desk/contacts': { who: 'desk' },
  'GET /api/grants/:id': { who: 'desk', grant: true },
  'GET /api/me/notifications': { who: 'employee', employee: 'caller' },
  'GET /api/me/settings': { who: 'employee', employee: 'caller' },
  'GET /api/desk/outbox': { who: 'desk' },
  'GET /api/rounds/:id/campaign': { who: 'desk' },
  'GET /api/closures': { who: 'desk' },
  'GET /api/payroll/:month': { who: 'desk' },
  'GET /api/payroll/year/:year': { who: 'desk' },
  'GET /api/me/statement': { who: 'employee', employee: 'caller' },
  'GET /api/desk-users': { who: 'desk' },
  'GET /api/reception/plate': { who: 'desk' },
  'GET /api/reception/today': { who: 'desk' },
  'GET /api/reception/incidents': { who: 'desk' },
  'GET /api/me/life-events': { who: 'employee', employee: 'caller' },
  'GET /api/me/desk-thread': { who: 'employee', employee: 'caller' },
};

