/**
 * The parking API's working state: every collection in memory, indexed, with the writes of the
 * current request tracked so a store (memory or Postgres) can persist them.
 *
 * Plain data only and no Node API.
 *
 * ST10b (storage review, 15 Dec 2026): with a SQL store the collections that grow (`EXTERNAL`) are not
 * loaded at start. The state holds what requests asked for, read from the store's repositories
 * (`DocSource`, async): a read of something not loaded throws `Miss`, the API loads it and runs the
 * request again (app.ts `withData`), and `evict()` drops the loaded documents between requests. So the
 * routes and the engine keep their plain synchronous code while the data stays in Postgres.
 */
import type { PersonaId } from '@pareto/parking/types';
import type { CompareResult } from '@pareto/engine/types';
import type { TripsAnswer } from '@pareto/paths/types';
import type { CommuteRecord, RoutingFile } from '@pareto/parking/fixtures';
import type { AuditEvent, DocChange, UploadColumn } from '@pareto/parking/contract';
import type {
  BusinessTrip,
  DamageReport,
  ExpenseClaim,
  FleetBooking,
  FleetVehicle,
  Place,
  VehicleBlock,
  Closure,
  Contact,
  DayAccess,
  DeskNote,
  DeskThreadMessage,
  Incident,
  Notification,
  OutboxEmail,
  PayrollMonth,
  AddressChangeRequest,
  AddressAsk,
  Booking,
  CarpoolCrew,
  CarPark,
  Company,
  DeskUser,
  Employee,
  EmployeeId,
  ExclusivityGroup,
  Grant,
  IsoDate,
  IsoDateTime,
  Localized,
  Offer,
  OfferVersion,
  ParkingRequest,
  Release,
  Round,
  RoundPolicy,
  RoundResult,
  SavedRule,
  Site,
  RequestMessage,
  SpacePool,
  SurveyAnswer,
  SurveyCampaign,
} from '@pareto/parking/types';

/** A Paths answer fetched live for a person and a date (T9), kept so the next view has it. */
export interface SavedTrip {
  /** "<employeeId>@<date>" */
  id: string;
  employeeId: EmployeeId;
  siteId: string;
  date: IsoDate;
  answer: TripsAnswer;
  fetchedAt: IsoDateTime;
  /** The home it was asked from: a moved home makes it stale, whoever moved it. */
  from?: { lat: number; lon: number };
}

/** Pareto's comparison fetched live for a person (T9). */
export interface SavedPareto {
  /** The employee id. */
  id: string;
  employeeId: EmployeeId;
  siteId: string;
  result: CompareResult;
  fetchedAt: IsoDateTime;
  /** The home it was asked from: a moved home makes it stale, whoever moved it. */
  from?: { lat: number; lon: number };
}

export interface Campaign {
  id: string;
  name: Localized;
  employeeIds: EmployeeId[];
  createdAt: IsoDateTime;
  finderId?: string;
}

/** The result a round had before its last run or simulation, for "compare with previous". */
export interface RoundHistory {
  id: string;
  previous: RoundResult | null;
}

/** An uploaded proof file (T11): who owns it and what it is; the bytes are in the FileBlobs. */
export interface FileRecord {
  id: string;
  employeeId: EmployeeId;
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  sizeBytes: number;
  uploadedAt: IsoDateTime;
}

/** Every collection and the type of its documents. */
export interface Collections {
  employees: Employee;
  commutes: CommuteRecord;
  carParks: CarPark;
  pools: SpacePool;
  offers: Offer;
  /** T7: every version of an offer that has more than one (`<offerId>@<version>`). */
  offerVersions: OfferVersion;
  exclusivityGroups: ExclusivityGroup;
  roundPolicies: RoundPolicy;
  savedRules: SavedRule;
  requests: ParkingRequest;
  grants: Grant;
  rounds: Round;
  bookings: Booking;
  releases: Release;
  survey: SurveyAnswer;
  campaigns: Campaign;
  roundHistory: RoundHistory;
  savedTrips: SavedTrip;
  savedPareto: SavedPareto;
  files: FileRecord;
  /** Carpool crews (K2). */
  crews: CarpoolCrew;
  /** Address changes asked by employees (T8). */
  addressChanges: AddressChangeRequest;
  /** AG3: asks to confirm a home on the map. */
  addressAsks: AddressAsk;
  /** Messages on requests (T18). */
  messages: RequestMessage;
  /** D0: empty until their task fills them. Logged calls and e-mails (P2). */
  contacts: Contact;
  /** D0 (P5): news per employee, and the e-mails the tool would send. */
  notifications: Notification;
  outbox: OutboxEmail;
  /** D0 (P6): car park closures with dates. */
  closures: Closure;
  /** D0 (P7): payroll months, keyed by month ("2026-12"). */
  payrollMonths: PayrollMonth;
  /** D0 (P8): incidents logged by reception or the desk. */
  incidents: Incident;
  /** D0 (P9): general desk threads, one message per document. */
  deskThread: DeskThreadMessage;
  /** Desk note (Cyprien 10 Dec): internal notes on a person, request or grant; no /api/me route reads it. */
  deskNotes: DeskNote;
  /** F0: fleet and business trips (seeded from data/demo/fleet.json; F5-F7 write them). */
  fleetVehicles: FleetVehicle;
  places: Place;
  vehicleBlocks: VehicleBlock;
  fleetBookings: FleetBooking;
  damageReports: DamageReport;
  businessTrips: BusinessTrip;
  expenseClaims: ExpenseClaim;
}

export type CollectionName = keyof Collections;

export const COLLECTIONS: CollectionName[] = [
  'employees',
  'commutes',
  'carParks',
  'pools',
  'offers',
  'offerVersions',
  'exclusivityGroups',
  'roundPolicies',
  'savedRules',
  'requests',
  'grants',
  'rounds',
  'bookings',
  'releases',
  'survey',
  'campaigns',
  'roundHistory',
  'savedTrips',
  'savedPareto',
  'files',
  'crews',
  'addressChanges',
  'addressAsks',
  'messages',
  'contacts',
  'notifications',
  'outbox',
  'closures',
  'payrollMonths',
  'incidents',
  'deskThread',
  'deskNotes',
  'fleetVehicles',
  'places',
  'vehicleBlocks',
  'fleetBookings',
  'damageReports',
  'businessTrips',
  'expenseClaims',
];

/** ST10b: the collections a SQL store keeps out of memory (they grow with staff and years). */
export const EXTERNAL: readonly CollectionName[] = ['employees', 'bookings', 'requests', 'grants', 'rounds', 'notifications'];

/**
 * ST10b: the slices a repository can read without the whole collection: the name of a `Db.by` index
 * and the SQL value that matches its key function (same name, same meaning). Other indexes need the
 * whole collection.
 */
/**
 * ST10b: the requests the desk's to-do list reads (reasons, waiting on the desk or on the employee, a
 * round still to run): key 'd'. Same test in JS (deskKey) and SQL.
 */
const DESK_SQL = "case when coalesce(doc->'inbox', '[]'::jsonb) <> '[]'::jsonb or status in ('submitted', 'needsCheck') or doc->>'waitingOn' = 'employee' then 'd' end";
export const deskKey = (r: { inbox?: unknown[]; status: string; waitingOn?: string | null }): 'd' | undefined => (r.inbox?.length || r.status === 'submitted' || r.status === 'needsCheck' || r.waitingOn === 'employee' ? 'd' : undefined);
export const DESK_SLICE_SQL = DESK_SQL;
/** ST10b: requests with a cost of their own (a taxi, another request type), key 'c'; the ledger reads them. */
const COST_SQL = "case when coalesce(jsonb_typeof(doc->'taxi'), 'null') <> 'null' or coalesce(jsonb_typeof(doc->'generic'), 'null') <> 'null' then 'c' end";
export const COST_SLICE_SQL = COST_SQL;
/** ST10b: work days (requests of the day offer with `work`), key 'w': the business list shows them. */
const WORK_SQL = "case when coalesce(jsonb_typeof(doc->'work'), 'null') <> 'null' then 'w' end";
export const WORK_SLICE_SQL = WORK_SQL;
export const workKey = (r: { work?: unknown }): 'w' | undefined => (r.work != null ? 'w' : undefined);
export const costKey = (r: { taxi?: unknown; generic?: unknown }): 'c' | undefined => (r.taxi != null || r.generic != null ? 'c' : undefined);
/** ST10b: a daily round's day (key = covers.from), so the rounds of one day load without the others. */
const DAILY_DAY_SQL = "case when kind = 'daily' then doc->'covers'->>'from' end";
export const DAILY_DAY_SLICE_SQL = DAILY_DAY_SQL;
export const dailyDayKey = (r: { kind: string; covers: { from: string } }): string | undefined => (r.kind === 'daily' ? r.covers.from : undefined);

export const SLICES: Partial<Record<CollectionName, Record<string, string>>> = {
  employees: { site: 'site_id' },
  bookings: { employee: 'employee_id', date: 'date', request: 'request_id', round: 'round_id' },
  requests: { employee: 'employee_id', round: 'round_id', status: 'status', offer: 'offer_id', desk: DESK_SQL, costs: COST_SQL, work: WORK_SQL, idTail: "ltrim(regexp_replace(regexp_replace(lower(id), '[\\s.\\-/_()]+', '', 'g'), '^r', ''), '0')" },
  grants: { employee: 'employee_id', employeeId: 'employee_id', request: 'request_id', period: "case when kind not in ('days', 'visitor', 'quota') then 'p' end" },
  rounds: { kind: 'kind', status: 'status', day: DAILY_DAY_SQL },
  notifications: { employeeId: 'employee_id', kind: "doc->>'kind'", unmailed: "case when coalesce(doc->>'emailedAt', '') = '' then 'u' end" },
};

/** What a request needs that is not loaded: a whole collection, some ids, or one slice (index name + key). */
/** ST10c: `pluck` = one field of some documents (`of` = their ids), without the documents. */
export type Need = { coll: 'requests'; light: { from: string; to: string } } | { coll: CollectionName; pluck: string; of: string[] } | { coll: CollectionName; agg: AggName } | { coll: CollectionName; all: true } | { coll: CollectionName; ids: string[] } | { coll: CollectionName; slice: string; keys: string[] } | { coll: RangeColl; range: { from: string; to: string } };

/**
 * ST10b: values computed over a whole collection that a SQL store answers with one query (store/postgres.ts
 * AGG_SQL), kept until the collection changes. `js` is the same computation on the documents.
 */
export const AGGS = {
  /** Years a period grant runs in (the grants list's year filter). */
  grantYears: {
    coll: 'grants',
    js: (grants: { from: string; to: string; endedOn?: string }[]) => {
      const years = new Set<number>();
      for (const g of grants) {
        const a = Number(g.from.slice(0, 4));
        const b = Math.max(a, Number((g.endedOn ?? g.to).slice(0, 4)));
        for (let y = a; y <= b && y - a < 10; y++) years.add(y);
      }
      return [...years].sort((a, b) => b - a);
    },
  },
  /** Years a request covers (the requests list's year filter), as requestList computes them. */
  requestYears: {
    coll: 'requests',
    js: (requests: { period?: { from: string; to: string }; suspension?: { from: string; to: string }; quotaIncrease?: { period: { from: string; to: string } }; dates?: string[]; createdAt: string }[]) => {
      const years = new Set<number>();
      for (const r of requests) {
        const days = r.dates?.length ? [...r.dates].sort() : undefined;
        const a = Number((r.period?.from ?? r.suspension?.from ?? r.quotaIncrease?.period.from ?? days?.[0] ?? r.createdAt).slice(0, 4));
        const b = Number((r.period?.to ?? r.suspension?.to ?? r.quotaIncrease?.period.to ?? days?.[days.length - 1] ?? r.createdAt).slice(0, 4));
        for (let y = a; y <= b && y - a < 10; y++) years.add(y);
      }
      return [...years].sort((x, y) => y - x);
    },
  },
  /** Offers of the period grants, in first-seen order. */
  grantOffers: { coll: 'grants', js: (grants: { kind: string; offerId: string }[]) => [...new Set(grants.filter((g) => !['days', 'visitor', 'quota'].includes(g.kind)).map((g) => g.offerId))] },
  /** Requests per offer version ("offer@2" → count; the offers screen's version table). */
  requestVersions: {
    coll: 'requests',
    js: (requests: { offerId: string; offerVersion?: number }[]) => {
      const out: Record<string, number> = {};
      for (const r of requests) {
        const k = `${r.offerId}@${r.offerVersion ?? 1}`;
        out[k] = (out[k] ?? 0) + 1;
      }
      return out;
    },
  },
  /**
   * The rounds list's lines (GET /api/rounds), without the rankings: requests counted per round (not
   * cancelled or expired), those published rounds never ranked, attributed and still waiting counts.
   */
  roundSummaries: {
    coll: 'rounds',
    deps: ['requests'],
    js: (rounds: RoundDoc[], other: (c: CollectionName) => unknown[]) => {
      const asked = new Map<string, string[]>();
      for (const q of other('requests') as { id: string; roundId?: string; status: string }[]) if (q.roundId && q.status !== 'cancelled' && q.status !== 'expired') asked.set(q.roundId, [...(asked.get(q.roundId) ?? []), q.id]);
      return [...rounds]
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((r): RoundLine => {
          const mine = asked.get(r.id) ?? [];
          const res = r.result && typeof r.result === 'object' ? r.result : undefined;
          const ranked = res && r.status === 'published' ? new Set([...res.tiers.flatMap((t) => t.placements), ...res.waitlist, ...(res.late ?? [])].map((p) => p.requestId)) : undefined;
          return {
            id: r.id,
            kind: r.kind,
            name: r.name,
            siteId: r.siteId ?? null,
            carParkId: r.carParkIds[0] ?? null,
            status: r.status,
            runsAt: r.runsAt,
            covers: r.covers,
            capacity: r.capacity,
            policyId: r.policy.id,
            requests: mine.length,
            afterPublish: ranked ? mine.filter((id) => !ranked.has(id)).length : 0,
            granted: res ? res.tiers.reduce((a, t) => a + t.granted, 0) : null,
            waitlisted: res ? res.waitlist.filter((p) => !p.granted).length : null,
          };
        });
    },
  },
} as const satisfies Record<string, { coll: CollectionName; deps?: readonly CollectionName[]; js: (docs: never[], other: (c: CollectionName) => unknown[]) => unknown }>;

/** What roundSummaries reads of a round. */
interface RoundDoc {
  id: string;
  kind: string;
  name: unknown;
  siteId?: string;
  carParkIds: string[];
  status: string;
  runsAt: string;
  covers: { from: string; to: string };
  capacity: number;
  policy: { id: string };
  result?: { tiers: { granted: number; placements: { requestId: string }[] }[]; waitlist: { requestId: string; granted?: boolean }[]; late?: { requestId: string }[] } | null;
}
/** One line of roundSummaries. */
export interface RoundLine {
  id: string;
  kind: string;
  name: unknown;
  siteId: string | null;
  carParkId: string | null;
  status: string;
  runsAt: string;
  covers: { from: string; to: string };
  capacity: number;
  policyId: string;
  requests: number;
  afterPublish: number;
  granted: number | null;
  waitlisted: number | null;
}
export type AggName = keyof typeof AGGS;

/** ST10b: collections read by a range of days (bookings on the days, grants running over them). */
export type RangeColl = 'bookings' | 'grants' | 'requests';
/** The JS test of a range (the SQL in store/postgres.ts sqlSource and store/backing.ts says the same). */
export const IN_RANGE: Record<RangeColl, (d: never, from: string, to: string) => boolean> = {
  bookings: (b: { date: string }, from, to) => b.date >= from && b.date <= to,
  grants: (g: { from: string; to: string; endedOn?: string }, from, to) => g.from <= to && (g.endedOn ?? g.to) >= from,
  // ST10c: a request's days (its period, else its first and last date; generated columns first_day, last_day).
  requests: (r: { period?: { from: string; to: string }; dates?: string[] }, from, to) => {
    const a = r.period?.from ?? r.dates?.[0];
    const b = r.period?.to ?? r.dates?.[r.dates.length - 1];
    return !!a && !!b && a <= to && b >= from;
  },
};

/**
 * ST10c (kept values, Cyprien 15 Dec): the months a document of a big collection is about. A write bumps
 * the generation of each month its document touched before and after, so a value kept per month (ledger
 * lines, parking use, counts) is computed again only for the months a write changed. `tail` = from that
 * month on, without end (a grant with no near end).
 */
export type MonthsOf = { months: string[]; tail?: string };
const monthsBetween = (from: string, to: string): MonthsOf => {
  const a = from.slice(0, 7);
  const b = to.slice(0, 7);
  if (b < a) return { months: [a] };
  const out: string[] = [];
  let [y, m] = [Number(a.slice(0, 4)), Number(a.slice(5, 7))];
  for (let n = 0; n < 60; n++) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k > b) return { months: out };
    out.push(k);
    if (++m > 12) (m = 1), y++;
  }
  return { months: [], tail: a };
};
const uniq = (xs: (string | undefined | null)[]): string[] => [...new Set(xs.filter((x): x is string => typeof x === 'string' && x.length >= 7).map((x) => x.slice(0, 7)))];
export const MONTHS_OF: Partial<Record<CollectionName, (d: never) => MonthsOf>> = {
  bookings: (b: { date: string }) => ({ months: uniq([b.date]) }),
  releases: (r: { date: string }) => ({ months: uniq([r.date]) }),
  grants: (g: { from: string; to?: string; endedOn?: string }) => {
    const end = g.endedOn ?? g.to;
    return end ? monthsBetween(g.from, end) : { months: [], tail: g.from.slice(0, 7) };
  },
  requests: (r: { dates?: string[]; period?: { from: string; to: string }; taxi?: { doneAt?: string }; decision?: { at?: string } }) => {
    const p = r.period ? monthsBetween(r.period.from, r.period.to) : { months: [] as string[] };
    return { months: uniq([...(r.dates ?? []), ...p.months, r.taxi?.doneAt, r.decision?.at]), ...(p.tail ? { tail: p.tail } : {}) };
  },
  expenseClaims: (c: { date?: string; payrollMonth?: string }) => ({ months: uniq([c.date, c.payrollMonth]) }),
};

/**
 * ST10c: what the reports count with of a request (parking use: refused and waiting days; insights:
 * day counts, days allowed over the quota): a few fields and the history steps that name days. The
 * SQL in store/postgres.ts LIGHT_SQL builds the same object.
 */
export interface LightRequest {
  id: string;
  employeeId: string;
  offerId: string;
  status: ParkingRequest['status'];
  carParkId?: string;
  dates?: string[];
  period?: { from: string; to: string };
  history: ParkingRequest['history'];
}
export const LIGHT_ACTIONS = ['refuseDays', 'allowOverQuota'] as const;
export function lightRequest(r: ParkingRequest): LightRequest {
  return {
    id: r.id,
    employeeId: r.employeeId,
    offerId: r.offerId,
    status: r.status,
    ...(r.carParkId != null ? { carParkId: r.carParkId } : {}),
    ...(r.dates != null ? { dates: r.dates } : {}),
    ...(r.period != null ? { period: { from: r.period.from, to: r.period.to } } : {}),
    history: r.history.filter((h) => (LIGHT_ACTIONS as readonly string[]).includes(h.action as string)),
  };
}

/** ST10b: thrown by a read of something not loaded; the API loads `need` and runs the request again. */
export class Miss extends Error {
  constructor(readonly need: Need) {
    super(`not loaded: ${need.coll} ${'light' in need ? `light ${need.light.from}..${need.light.to}` : 'pluck' in need ? `${need.pluck} of ${need.of.length}` : 'agg' in need ? `agg ${need.agg}` : 'all' in need ? 'all' : 'ids' in need ? need.ids.join(',') : 'range' in need ? `${need.range.from}..${need.range.to}` : `${need.slice}=${need.keys.join(',')}`}`);
    this.name = 'Miss';
  }
}

/** PARKING_FAULT_TRACE=1: where the loads come from (bench). */
export const TRACE: Map<string, number> | null = globalThis.process?.env?.PARKING_FAULT_TRACE === '1' ? new Map() : null;

/** Puts a Miss back on its way from code that catches every error (it is not a failure). */
export function passMiss(err: unknown): void {
  if (err instanceof Miss) throw err;
}

/** ST10b: the size in bytes (JSON) of a document a source loaded, for the cache budget. */
export const DOC_BYTES = new WeakMap<object, number>();

/** ST10b: the repositories behind the external collections (SQL, or a memory copy in tests). */
export interface DocSource {
  /** Test store only: the same reads without waiting, for test code that reads the state outside a request. */
  sync?: { light(from: string, to: string): unknown[]; pluck(coll: CollectionName, field: string, ids: string[]): unknown[]; keep(changes: ChangeSet): void; all(coll: CollectionName): unknown[]; ids(coll: CollectionName, ids: string[]): unknown[]; slice(coll: CollectionName, slice: string, keys: string[]): unknown[]; range(coll: RangeColl, from: string, to: string): unknown[]; aggregate(coll: CollectionName, name: AggName): unknown[] };
  all(coll: CollectionName): Promise<unknown[]>;
  ids(coll: CollectionName, ids: string[]): Promise<unknown[]>;
  slice(coll: CollectionName, slice: string, keys: string[]): Promise<unknown[]>;
  range(coll: RangeColl, from: string, to: string): Promise<unknown[]>;
  /** One value (AGGS), as a one-element list. */
  aggregate(coll: CollectionName, name: AggName): Promise<unknown[]>;
  /** ST10c: light copies (LIGHT_REQUEST) of the requests whose days run over from..to. */
  light(from: string, to: string): Promise<unknown[]>;
  /** ST10c: one field of these documents, as `{ id, v }` (v absent = no value). */
  pluck(coll: CollectionName, field: string, ids: string[]): Promise<unknown[]>;
}

/** Read access to one index while only some of its keys are loaded: `get` and `has` per key, nothing else. */
class SliceView<T> {
  constructor(
    private readonly db: Db,
    private readonly coll: CollectionName,
    private readonly name: string,
    private readonly idx: Map<string, T[]>,
  ) {}
  get(key: string): T[] | undefined {
    this.db.needSlice(this.coll, this.name, key);
    return this.idx.get(key);
  }
  has(key: string): boolean {
    this.db.needSlice(this.coll, this.name, key);
    return this.idx.has(key);
  }
}
for (const m of ['keys', 'values', 'entries', 'forEach', Symbol.iterator] as const) {
  Object.defineProperty(SliceView.prototype, m, {
    value(this: { db: Db; coll: CollectionName }) {
      this.db.needAll(this.coll);
      throw new Error('unreachable');
    },
  });
}
Object.defineProperty(SliceView.prototype, 'size', {
  get(this: { db: Db; coll: CollectionName }) {
    this.db.needAll(this.coll);
    return 0;
  },
});

interface Loaded {
  full: boolean;
  ids: Set<string>;
  slices: Set<string>;
  ranges: { from: string; to: string }[];
}

/** The key of a document in its collection. */
export function docId<K extends CollectionName>(coll: K, doc: Collections[K]): string {
  if (coll === 'commutes') {
    const r = doc as CommuteRecord;
    return `${r.employeeId}@${r.siteId}`;
  }
  if (coll === 'survey') {
    const a = doc as SurveyAnswer;
    return `${a.employeeId}@${a.year}`;
  }
  if (coll === 'payrollMonths') return (doc as PayrollMonth).month;
  return (doc as { id: string }).id;
}

/** The employee a document belongs to, for the indexed column in Postgres. */
export function docEmployee(doc: unknown): string | null {
  const x = doc as { employeeId?: unknown };
  return typeof x.employeeId === 'string' ? x.employeeId : null;
}

/** Singletons: who the company is, the clock, counters. */
export interface Meta {
  company: Company;
  sites: Site[];
  deskUsers: DeskUser[];
  demoToday: IsoDate;
  /** The demo's now, local time with offset. */
  now: IsoDateTime;
  /** Next number per id prefix. */
  counters: Record<string, number>;
  /** The CSV column mapping saved by the last upload. */
  uploadMapping: Record<string, UploadColumn>;
  /** Public holidays (no booking, no round), local dates. */
  holidays: IsoDate[];
  /** Plates reception added to a day's access (Cyprien 10 Dec); kept in meta, so no migration. */
  dayAccess?: DayAccess[];
  /** Survey work package (14 Dec 2026): the yearly commute survey campaigns; kept in meta, so no migration. */
  surveys?: SurveyCampaign[];
  /** The day the survey job last ran (it runs once a day). */
  surveyTickOn?: IsoDate;
  /** Employee data still to look up after an upload (addresses, commutes, trips): dataJobs.ts. */
  dataQueue?: { addresses: string[]; commutes: string[]; trips: string[] };
  /** R7: PT at other starts fetched by the trips job on a live API (a real company), by person. */
  ptAt?: RoutingFile['ptAt'];
  seed: { generator: string; at: IsoDateTime };
  /**
   * Demo companies (workspaces, 14 Dec 2026): the people of this company's demo stories, for its card on
   * the sign-in page. Absent = the fixtures' personas when this is the fixtures' company (Demo SA).
   */
  cast?: Partial<Record<PersonaId, string>>;
}

export interface Snapshot {
  meta: Meta;
  collections: { [K in CollectionName]: Collections[K][] };
}

export interface ChangeSet {
  meta: Meta | null;
  /** A1: audit lines of this write, chained; the store saves them in the same transaction. */
  audit?: AuditEvent[];
  put: { coll: CollectionName; id: string; doc: unknown }[];
  remove: { coll: CollectionName; id: string }[];
  /** ST10c: what the values kept in the store (Store.kept) lose with this write, per collection. */
  kept?: KeptDrop[];
}

/** ST10c: a write's months per collection (`from` = from that month on; `all` = every month). */
export interface KeptDrop {
  coll: CollectionName;
  months: string[];
  from?: string;
  all?: boolean;
}

/** ST10c: a value kept per month in the store (Service.monthMemo with `persist`). */
export interface KeptRow {
  name: string;
  month: string;
  arg: string;
  /** The months whose writes drop it, and the collections it read. */
  months: string[];
  deps: CollectionName[];
  /** The company's settings it was computed under (Service.settingsKey). */
  stamp: string;
  value: unknown;
}

type Maps = { [K in CollectionName]: Map<string, Collections[K]> };

/** A deep copy of a stored document (plain JSON data). */
const cloneDoc = <T>(x: T): T => (x === undefined ? x : structuredClone(x));

/** Db.fetchStart: what the state was when a fetch began. */
export interface FetchStamp {
  removals: number;
  commits: number;
  agg?: string;
}

export class Db {
  meta: Meta;
  private maps: Maps;
  private dirty = new Map<string, { coll: CollectionName; id: string; removed: boolean; before: unknown }>();
  private metaDirty = false;
  private metaBefore: string | null = null;
  private indexes = new Map<string, Map<string, unknown[]>>();
  /** Per index: its key function and the keys each document sits under (kept up to date on put and remove). */
  private indexMeta = new Map<string, { coll: CollectionName; key: (d: never) => string | readonly string[] | undefined; keysOf: Map<string, string[]> }>();
  /** Goes up on every write: lets callers cache what they compute from the state. */
  version = 0;
  /** Perf F (10 Dec): goes up on each write to one collection, so a cache drops only when what it read changed. */
  private versions = new Map<CollectionName, number>();
  /** Goes up when meta (company, sites, configuration, clock) changes. */
  metaVersion = 0;
  /** ST10c: per collection of MONTHS_OF, the months each document in memory is about (as last loaded or written). */
  private seen = new Map<CollectionName, Map<string, MonthsOf>>();
  /** ST10c: writes per collection and month; `tails` = writes from a month on (no end). */
  private monthGens = new Map<string, number>();
  /** ST10c: ids given by nextId since the last commit (new documents: no months before). */
  private created = new Set<string>();
  /** ST10c: writes of a document whose months before were unknown (all months moved). */
  blindWrites = 0;
  private tails = new Map<CollectionName, Map<string, number>>();

  /** ST10c: what changes when a write touches this month of these collections (see Service.monthMemo). */
  monthKey(colls: readonly CollectionName[], month: string): string {
    return colls
      .map((c) => {
        let t = 0;
        for (const [from, n] of this.tails.get(c) ?? []) if (from <= month) t += n;
        return `${this.monthGens.get(`${c}|${month}`) ?? 0}.${t}`;
      })
      .join('|');
  }

  /** ST10c: the versions of these collections, without meta. */
  collVersions(colls: readonly CollectionName[]): string {
    return colls.map((c) => this.versions.get(c) ?? 0).join('|');
  }

  /** ST10c: what this write drops of the values kept in the store, per collection. */
  private drops = new Map<CollectionName, { months: Set<string>; from?: string; all?: boolean }>();
  private dropOf(coll: CollectionName) {
    return this.drops.get(coll) ?? this.drops.set(coll, { months: new Set() }).get(coll)!;
  }

  private seeDoc(coll: CollectionName, id: string, doc: unknown): void {
    const f = MONTHS_OF[coll];
    if (!f) return;
    let m = this.seen.get(coll);
    if (!m) this.seen.set(coll, (m = new Map()));
    if (doc === undefined) m.delete(id);
    else m.set(id, (f as (d: unknown) => MonthsOf)(doc));
  }

  /** ST10c: a document is written: the months it was about and is about now move on. */
  private touchMonths(coll: CollectionName, id: string, doc: unknown): void {
    const f = MONTHS_OF[coll];
    if (!f) {
      this.dropOf(coll).all = true;
      return;
    }
    const was = this.seen.get(coll)?.get(id);
    const now = doc === undefined ? undefined : (f as (d: unknown) => MonthsOf)(doc);
    for (const x of [was, now]) {
      if (!x) continue;
      for (const mo of x.months) this.monthGens.set(`${coll}|${mo}`, (this.monthGens.get(`${coll}|${mo}`) ?? 0) + 1);
      const drop = this.dropOf(coll);
      for (const mo of x.months) drop.months.add(mo);
      if (x.tail && (!drop.from || x.tail < drop.from)) drop.from = x.tail;
      if (x.tail) {
        let t = this.tails.get(coll);
        if (!t) this.tails.set(coll, (t = new Map()));
        t.set(x.tail, (t.get(x.tail) ?? 0) + 1);
      }
    }
    // A document not seen here and not new (an id from nextId): its old months are unknown (it was
    // dropped from memory since it was read), so every month moves.
    if (!was && !this.created.has(id) && this.ext.has(coll)) {
      let t = this.tails.get(coll);
      if (!t) this.tails.set(coll, (t = new Map()));
      t.set('0000-00', (t.get('0000-00') ?? 0) + 1);
      this.blindWrites++;
      this.dropOf(coll).all = true;
    }
    this.seeDoc(coll, id, doc);
  }

  /** ST10b: per external collection, what is loaded (absent = the collection is all in memory). */
  private ext = new Map<CollectionName, Loaded>();
  /** ST10b: where the external collections come from. */
  source: DocSource | null = null;
  /** ST10b: requests running (Service.withData): a read of something not loaded throws Miss; outside one a sync source loads it. */
  inRequest = 0;

  private miss(need: Need): void {
    const sync = this.source?.sync;
    if (sync && !this.inRequest) {
      this.load(need, 'light' in need ? sync.light(need.light.from, need.light.to) : 'pluck' in need ? sync.pluck(need.coll, need.pluck, need.of) : 'agg' in need ? sync.aggregate(need.coll, need.agg) : 'all' in need ? sync.all(need.coll) : 'ids' in need ? sync.ids(need.coll, need.ids) : 'range' in need ? sync.range(need.coll, need.range.from, need.range.to) : sync.slice(need.coll, need.slice, need.keys));
      return;
    }
    if (TRACE) {
      const at = new Error().stack!.split('\n').slice(2).find((l) => !l.includes('/state.ts'))?.trim() ?? '?';
      const k = `${'light' in need ? 'light' : 'pluck' in need ? 'pluck' : 'agg' in need ? 'agg' : 'all' in need ? 'all' : 'ids' in need ? 'ids' : 'range' in need ? 'range' : 'slice:' + need.slice} ${need.coll} ${at.replace(/^at /, '').replace(/\(.*\/src\//, '(')}`;
      TRACE.set(k, (TRACE.get(k) ?? 0) + 1);
    }
    throw new Miss(need);
  }

  /**
   * ST10b: these collections live in `source`. `loaded` = the snapshot holds them whole (a seed, a
   * reset): they stay until the next evict(); else they start empty.
   */
  attach(source: DocSource, colls: readonly CollectionName[], loaded: boolean): void {
    this.source = source;
    for (const c of colls) {
      this.ext.set(c, { full: loaded, ids: new Set(), slices: new Set(), ranges: [] });
      // A whole snapshot's documents count about 1 KB each until evicted.
      if (loaded) this.bytes.set(c, this.maps[c].size * 1000);
    }
  }

  isExternal(coll: CollectionName): boolean {
    return this.ext.has(coll);
  }

  /** Throws Miss unless the whole collection is loaded. */
  needAll(coll: CollectionName): void {
    const e = this.ext.get(coll);
    if (!e) return;
    this.used.set(coll, ++this.tick);
    if (!e.full) this.miss({ coll, all: true });
  }

  /** ST10b: when each external collection was last read whole (evict the oldest first). */
  private used = new Map<CollectionName, number>();
  private tick = 0;

  needSlice(coll: CollectionName, name: string, key: string): void {
    const e = this.ext.get(coll);
    if (e && !e.full && !e.slices.has(`${name}\u0000${key}`)) this.miss({ coll, slice: name, keys: [key] });
  }

  /** Adds what the source gave for a need. Documents written and not yet committed win over the source's. */
  /**
   * Review of PR 231: a load is stamped when its fetch starts. A write committed while it was on its way
   * may have removed documents it brings (they stay out) or changed what an aggregate or light copy says
   * (kept under the stamp of the start, so the next read asks again).
   */
  fetchStart(need: Need): FetchStamp {
    this.fetching++;
    return { removals: this.removalSeq, commits: this.commits, ...('agg' in need ? { agg: this.aggKey(need.agg) } : {}) };
  }

  /** The fetch of `fetchStart` is over (loaded or failed). */
  fetchEnd(): void {
    if (--this.fetching <= 0) {
      this.fetching = 0;
      this.removedAt.clear();
    }
  }

  private fetching = 0;
  private removalSeq = 0;
  /** Documents removed by a commit while a fetch was on its way, with the removal's number. */
  private removedAt = new Map<string, number>();

  load(need: Need, docs: unknown[], since?: FetchStamp): void {
    const e = this.ext.get(need.coll);
    if (!e) return;
    if ('agg' in need) {
      this.aggs.set(need.agg, { v: since?.agg ?? this.aggKey(need.agg), value: docs[0] });
      return;
    }
    if ('light' in need) {
      this.lights.set(`${need.light.from}..${need.light.to}`, { v: since?.commits ?? this.commits, rows: docs as LightRequest[] });
      if (this.lights.size > 6) this.lights.delete(this.lights.keys().next().value!);
      return;
    }
    if ('pluck' in need) {
      const m = this.plucks(need.coll, need.pluck);
      const got = new Map((docs as { id: string; v?: unknown }[]).map((d) => [d.id, d.v]));
      // Documents in memory (written since) win; an id the store does not have reads as no value.
      for (const id of need.of) if (!this.maps[need.coll].has(id) && !(since && (this.removedAt.get(`${need.coll}\u0000${id}`) ?? -1) > since.removals)) m.set(id, got.get(id));
      return;
    }
    const map = this.maps[need.coll] as Map<string, unknown>;
    let bytes = this.bytes.get(need.coll) ?? 0;
    for (const d of docs) {
      const id = docId(need.coll, d as never);
      if (map.has(id) || this.dirty.has(`${need.coll}\u0000${id}`)) continue;
      if (since && (this.removedAt.get(`${need.coll}\u0000${id}`) ?? -1) > since.removals) continue;
      bytes += DOC_BYTES.get(d as object) ?? 1000;
      map.set(id, d);
      this.reindex(need.coll, id, d);
      this.seeDoc(need.coll, id, d);
    }
    this.bytes.set(need.coll, bytes);
    if ('all' in need) e.full = true;
    else if ('ids' in need) for (const id of need.ids) e.ids.add(id);
    else if ('range' in need) e.ranges.push(need.range);
    else for (const k of need.keys) e.slices.add(`${need.slice}\u0000${k}`);
  }

  /** Bytes (JSON) loaded per external collection since its last eviction. */
  private bytes = new Map<CollectionName, number>();

  /** Approximate bytes (JSON) of the external documents now in memory. */
  loadedBytes(): number {
    let n = 0;
    for (const c of this.ext.keys()) n += this.bytes.get(c) ?? 0;
    return n;
  }

  /** Documents of the external collections now in memory. */
  loadedCount(): number {
    let n = 0;
    for (const c of this.ext.keys()) n += this.maps[c].size;
    return n;
  }

  /** Documents loaded per external collection. */
  loadedBy(): Map<CollectionName, number> {
    return new Map([...this.ext.keys()].map((c) => [c, this.maps[c].size]));
  }

  /**
   * Drops the loaded documents of the external collections (between requests: nothing pending); with a
   * budget (bytes of JSON), the collections read whole longest ago go first until what stays is under it.
   */
  evict(budget = 0, only?: readonly CollectionName[]): boolean {
    if (this.dirty.size || this.metaBefore !== null) return false;
    let left = this.loadedBytes();
    // ST10c: the largest first (a small table read whole, like the staff, stays), then least recently read whole.
    const order = [...this.ext.keys()].sort((a, b) => (this.bytes.get(b) ?? 0) - (this.bytes.get(a) ?? 0) || (this.used.get(a) ?? 0) - (this.used.get(b) ?? 0));
    for (const c of order) {
      if (budget > 0 && left <= budget) break;
      if (only && !only.includes(c)) continue;
      const e = this.ext.get(c)!;
      left -= this.bytes.get(c) ?? 0;
      this.bytes.delete(c);
      this.maps[c].clear();
      this.seen.delete(c);
      this.dropIndexes(c);
      e.full = false;
      e.ids.clear();
      e.slices.clear();
      e.ranges = [];
    }
    return true;
  }

  /** A key that changes whenever one of these collections (or meta) changes: "m3|grants:12|bookings:40". */
  versionKey(colls: readonly CollectionName[]): string {
    return `m${this.metaVersion}|${colls.map((c) => `${c}:${this.versions.get(c) ?? 0}`).join('|')}`;
  }

  private bump(coll: CollectionName): void {
    this.versions.set(coll, (this.versions.get(coll) ?? 0) + 1);
    this.version++;
  }

  constructor(snapshot: Snapshot) {
    this.meta = snapshot.meta;
    this.maps = {} as Maps;
    for (const c of COLLECTIONS) {
      const m = new Map<string, unknown>();
      for (const d of snapshot.collections[c] ?? []) m.set(docId(c, d as never), d);
      (this.maps as Record<string, Map<string, unknown>>)[c] = m;
      const f = MONTHS_OF[c] as ((d: unknown) => MonthsOf) | undefined;
      if (f) this.seen.set(c, new Map([...m].map(([id, d]) => [id, f(d)])));
    }
  }

  all<K extends CollectionName>(coll: K): Collections[K][] {
    this.needAll(coll);
    return [...this.maps[coll].values()];
  }

  get<K extends CollectionName>(coll: K, id: string): Collections[K] | undefined {
    const doc = this.maps[coll].get(id);
    if (doc === undefined) {
      const e = this.ext.get(coll);
      if (e && !e.full && !e.ids.has(id)) {
        this.miss({ coll, ids: [id] });
        return this.maps[coll].get(id);
      }
    }
    return doc;
  }

  private aggs = new Map<AggName, { v: string; value: unknown }>();

  private aggColls(name: AggName): CollectionName[] {
    const a = AGGS[name] as { coll: CollectionName; deps?: readonly CollectionName[] };
    return [a.coll, ...(a.deps ?? [])];
  }

  private aggKey(name: AggName): string {
    return this.aggColls(name).map((c) => this.versions.get(c) ?? 0).join('|');
  }

  /** A value over a whole collection (AGGS): computed here when it is loaded, else asked of the store once per change. */
  aggregate<N extends AggName>(name: N): ReturnType<(typeof AGGS)[N]['js']> {
    const a = AGGS[name];
    const coll = a.coll as CollectionName;
    const out = this.aggColls(name).some((c) => {
      const e = this.ext.get(c);
      return e && !e.full;
    });
    if (!out) return (a.js as (d: unknown[], other: (c: CollectionName) => unknown[]) => never)([...this.maps[coll].values()], (c) => [...this.maps[c].values()]);
    const kept = this.aggs.get(name);
    if (kept && kept.v === this.aggKey(name)) return kept.value as never;
    this.miss({ coll, agg: name });
    return this.aggs.get(name)!.value as never;
  }

  /** ST10b: several keys of a sliceable index in one load (e.g. the requests of eight people). */
  sliceMany<K extends CollectionName>(coll: K, name: string, key: (d: Collections[K]) => string | readonly string[] | undefined, keys: readonly string[]): Collections[K][] {
    const e = this.ext.get(coll);
    if (e && !e.full && SLICES[coll]?.[name]) {
      const missing = [...new Set(keys)].filter((k) => !e.slices.has(`${name}\u0000${k}`));
      if (missing.length) this.miss({ coll, slice: name, keys: missing });
    }
    const idx = this.by(coll, name, key);
    return keys.flatMap((k) => idx.get(k) ?? []);
  }

  private lights = new Map<string, { v: number; rows: LightRequest[] }>();

  /**
   * ST10c: light copies of the requests whose days run over from..to (the fields the reports count
   * with, LIGHT_REQUEST): one narrow load, not the documents. Read again after any write to requests.
   */
  lightRequests(from: string, to: string): LightRequest[] {
    const e = this.ext.get('requests');
    const inRange = IN_RANGE.requests as (d: unknown, a: string, b: string) => boolean;
    if (!e || e.full) return [...this.maps.requests.values()].filter((r) => inRange(r, from, to)).map(lightRequest);
    const k = `${from}..${to}`;
    const kept = this.lights.get(k);
    if (!kept || kept.v !== this.commits) this.miss({ coll: 'requests', light: { from, to } });
    const rows = this.lights.get(k)!.rows;
    if (!this.dirty.size) return rows;
    // Inside a write: the store's copies with this write's requests over them.
    const out = new Map(rows.map((r) => [r.id, r]));
    for (const d of this.dirty.values()) {
      if (d.coll !== 'requests') continue;
      const r = this.maps.requests.get(d.id);
      if (r && inRange(r, from, to)) out.set(d.id, lightRequest(r));
      else out.delete(d.id);
    }
    return [...out.values()];
  }

  /** ST10c: per collection and field, the values read without their documents (kept right on every write). */
  private plucked = new Map<string, Map<string, unknown>>();
  private plucks(coll: CollectionName, field: string): Map<string, unknown> {
    const k = `${coll}\u0000${field}`;
    return this.plucked.get(k) ?? this.plucked.set(k, new Map()).get(k)!;
  }

  /**
   * ST10c: one field of some documents (e.g. the offer version of the requests behind a month's
   * bookings), in one load of that field only: a document in memory answers itself.
   */
  pluck<K extends CollectionName>(coll: K, field: keyof Collections[K] & string, ids: readonly string[]): Map<string, unknown> {
    const m = this.plucks(coll, field);
    const e = this.ext.get(coll);
    const out = new Map<string, unknown>();
    const missing: string[] = [];
    for (const id of new Set(ids)) {
      const d = this.maps[coll].get(id) as Record<string, unknown> | undefined;
      if (d) out.set(id, d[field]);
      else if (m.has(id)) out.set(id, m.get(id));
      else if (e && !e.full && !e.ids.has(id)) missing.push(id);
    }
    if (missing.length) {
      this.miss({ coll, pluck: field, of: missing });
      for (const id of missing) out.set(id, m.get(id));
    }
    return out;
  }

  private repluck(coll: CollectionName, id: string, doc: unknown): void {
    for (const [k, m] of this.plucked) {
      const [c, field] = k.split('\u0000') as [string, string];
      if (c === coll && m.has(id)) m.set(id, doc === undefined ? undefined : (doc as Record<string, unknown>)[field]);
    }
  }

  /** Several documents at once (ST10b: one load for those not loaded). Missing ids are left out. */
  getMany<K extends CollectionName>(coll: K, ids: readonly string[]): Collections[K][] {
    const e = this.ext.get(coll);
    if (e && !e.full) {
      const missing = [...new Set(ids)].filter((id) => !this.maps[coll].has(id) && !e.ids.has(id));
      if (missing.length) {
        this.miss({ coll, ids: missing });
      }
    }
    return ids.map((id) => this.maps[coll].get(id)).filter((d): d is Collections[K] => d !== undefined);
  }

  /** Bookings on the days from..to, or grants running over them (ST10b: one range load). */
  range<K extends RangeColl>(coll: K, from: string, to: string): Collections[K][] {
    const e = this.ext.get(coll);
    if (e && !e.full && !e.ranges.some((r) => r.from <= from && r.to >= to)) this.miss({ coll, range: { from, to } });
    const f = IN_RANGE[coll] as (d: Collections[K], a: string, b: string) => boolean;
    return [...this.maps[coll].values()].filter((d) => f(d, from, to));
  }

  count(coll: CollectionName): number {
    this.needAll(coll);
    return this.maps[coll].size;
  }

  /** Inserts or replaces; call it again after changing a document in place. */
  put<K extends CollectionName>(coll: K, doc: Collections[K]): Collections[K] {
    const id = docId(coll, doc);
    this.mark(coll, id, false);
    this.touchMonths(coll, id, doc);
    this.repluck(coll, id, doc);
    this.maps[coll].set(id, doc);
    this.reindex(coll, id, doc);
    this.bump(coll);
    return doc;
  }

  remove(coll: CollectionName, id: string): void {
    this.mark(coll, id, true);
    this.touchMonths(coll, id, undefined);
    this.repluck(coll, id, undefined);
    this.maps[coll].delete(id);
    this.reindex(coll, id, undefined);
    this.bump(coll);
  }

  /**
   * Perf (world year run, 13 Dec): a write moves the one document in the collection's indexes
   * instead of dropping them (rebuilding an index of 30,000 requests after each write made a
   * simulated day slow down from 1 s to 6 s over the year).
   */
  private reindex(coll: CollectionName, id: string, doc: unknown): void {
    for (const [k, m] of this.indexMeta) {
      if (m.coll !== coll) continue;
      const idx = this.indexes.get(k)!;
      const was = m.keysOf.get(id) ?? [];
      const v = doc === undefined ? undefined : m.key(doc as never);
      const now = v === undefined ? [] : typeof v === 'string' ? [v] : [...v];
      // Copy on write: a list handed out before this write stays as it was (a caller may be looping
      // over it while it writes, as it could when each write dropped the index).
      for (const key of was) {
        const list = idx.get(key);
        if (!list) continue;
        const at = list.findIndex((x) => docId(coll, x as never) === id);
        if (at < 0) continue;
        // Same key: the document keeps its place in the list (the order a rebuild gives).
        if (now.includes(key)) idx.set(key, list.map((x, i) => (i === at ? doc : x)));
        else {
          const rest = list.filter((_, i) => i !== at);
          if (rest.length) idx.set(key, rest);
          else idx.delete(key);
        }
      }
      for (const key of now) {
        if (was.includes(key)) continue;
        const list = idx.get(key);
        idx.set(key, list ? [...list, doc] : [doc]);
      }
      if (now.length) m.keysOf.set(id, now);
      else m.keysOf.delete(id);
    }
  }

  /** Ids written (put or removed) in a collection since the last commit. */
  changedIds(coll: CollectionName): string[] {
    return [...this.dirty.values()].filter((d) => d.coll === coll).map((d) => d.id);
  }

  /** Notes a write, keeping the value from before the first write since the last commit. */
  private mark(coll: CollectionName, id: string, removed: boolean) {
    const key = `${coll}\u0000${id}`;
    const was = this.dirty.get(key);
    // A1: a copy, so a document changed in place and put again still shows what it was (audit diffs, rollback).
    this.dirty.set(key, { coll, id, removed, before: was ? was.before : cloneDoc(this.maps[coll].get(id)) });
  }

  /** Call before a write request: lets rollback() restore meta too (it is changed in place). */
  begin(): void {
    this.metaBefore = JSON.stringify(this.meta);
  }

  /** Undoes every write since the last commit() (a request that failed half way). */
  rollback(): void {
    for (const d of this.dirty.values()) {
      this.touchMonths(d.coll, d.id, d.before);
      this.repluck(d.coll, d.id, d.before);
      if (d.before === undefined) this.maps[d.coll].delete(d.id);
      else (this.maps[d.coll] as Map<string, unknown>).set(d.id, d.before);
      this.dropIndexes(d.coll);
      this.bump(d.coll);
    }
    if (this.metaBefore) this.metaVersion++;
    if (this.metaBefore) this.meta = JSON.parse(this.metaBefore) as Meta;
    this.dirty.clear();
    this.created.clear();
    this.drops.clear();
    this.metaDirty = false;
    this.metaBefore = null;
    this.taken = false;
    this.version++;
  }

  touchMeta(): void {
    this.metaDirty = true;
    this.metaVersion++;
    this.version++;
  }

  /** Documents grouped by a key, cached until the collection changes. */
  by<K extends CollectionName>(coll: K, name: string, key: (d: Collections[K]) => string | readonly string[] | undefined): Map<string, Collections[K][]> {
    const e = this.ext.get(coll);
    // ST10b: an index the repository can slice works per key; any other needs the whole collection.
    if (e && !e.full && !SLICES[coll]?.[name]) this.needAll(coll);
    const k = `${coll}:${name}`;
    let idx = this.indexes.get(k) as Map<string, Collections[K][]> | undefined;
    if (!idx) {
      idx = new Map();
      const keysOf = new Map<string, string[]>();
      for (const [id, d] of this.maps[coll]) {
        const v = key(d);
        if (v === undefined) continue;
        const keys = typeof v === 'string' ? [v] : [...v];
        if (keys.length) keysOf.set(id, keys);
        for (const one of keys) {
          const list = idx.get(one);
          if (list) list.push(d);
          else idx.set(one, [d]);
        }
      }
      this.indexes.set(k, idx as Map<string, unknown[]>);
      this.indexMeta.set(k, { coll, key: key as (d: never) => string | readonly string[] | undefined, keysOf });
    }
    if (e && !e.full) return new SliceView(this, coll, name, idx) as unknown as Map<string, Collections[K][]>;
    return idx;
  }

  private dropIndexes(coll: CollectionName) {
    for (const k of [...this.indexes.keys()]) if (k.startsWith(`${coll}:`)) (this.indexes.delete(k), this.indexMeta.delete(k));
  }

  /** The next id with a prefix, e.g. "R-W0001". */
  nextId(prefix: string): string {
    // A seeded document may already use the id (CL-0001 is the seed's draft closure): skip those,
    // so a new document never overwrites one.
    // (ST10b: of the external collections only what is loaded; their ids come from the counters.)
    const taken = (id: string) => Object.values(this.maps as Record<string, Map<string, unknown>>).some((m) => m.has(id));
    let n = this.meta.counters[prefix] ?? 0;
    let id: string;
    do id = `${prefix}${String(++n).padStart(4, '0')}`;
    while (taken(id));
    this.meta.counters[prefix] = n;
    this.created.add(id);
    this.metaDirty = true;
    return id;
  }

  /** P5: documents of one collection written since the last commit, with their value before it (undefined = new). */
  changesOf<K extends CollectionName>(coll: K): { before: Collections[K] | undefined; after: Collections[K] }[] {
    const out: { before: Collections[K] | undefined; after: Collections[K] }[] = [];
    for (const d of this.dirty.values()) {
      if (d.coll !== coll || d.removed) continue;
      const after = this.maps[coll].get(d.id);
      if (after) out.push({ before: d.before as Collections[K] | undefined, after });
    }
    return out;
  }

  /**
   * A1: every document written since the last commit, before (the first value since the commit)
   * and after (a copy of the value now; absent = removed). Copies, so a later step of the same
   * write cannot change what an earlier audit snapshot saw.
   */
  auditChanges(): DocChange[] {
    const out: DocChange[] = [];
    for (const d of this.dirty.values()) {
      const after = d.removed ? undefined : cloneDoc(this.maps[d.coll].get(d.id));
      out.push({ coll: d.coll, id: d.id, ...(d.before !== undefined ? { before: d.before } : {}), ...(after !== undefined ? { after } : {}) });
    }
    return out;
  }

  /** A1: the meta as it was when the write began (`begin()`), for the audit's settings diff. */
  metaAtBegin(): Record<string, unknown> | undefined {
    return this.metaBefore ? (JSON.parse(this.metaBefore) as Record<string, unknown>) : undefined;
  }

  /** The writes since the last commit (call commit() once the store has them). */
  pendingChanges(): ChangeSet {
    const put: ChangeSet['put'] = [];
    const remove: ChangeSet['remove'] = [];
    for (const d of this.dirty.values()) {
      if (d.removed) remove.push({ coll: d.coll, id: d.id });
      else put.push({ coll: d.coll, id: d.id, doc: this.maps[d.coll].get(d.id) });
    }
    const kept: KeptDrop[] = [...this.drops].map(([coll, d]) => ({ coll, months: [...d.months], ...(d.from ? { from: d.from } : {}), ...(d.all ? { all: true } : {}) }));
    const out: ChangeSet = { meta: this.metaDirty ? this.meta : null, put, remove, ...(kept.length ? { kept } : {}) };
    this.taken = true;
    return out;
  }

  /** pendingChanges() was called since the last commit (the store got the writes). */
  private taken = false;

  /** ST10c: writes committed (the light copies read from the store are those of one count). */
  private commits = 0;

  /** Forgets the writes once the store has them. */
  commit(): void {
    if (this.dirty.size) this.commits++;
    // ST10b test store: writes a test made on the state directly reach the store's copy too.
    if (!this.taken && this.dirty.size && this.source?.sync) this.source.sync.keep(this.pendingChanges());
    this.taken = false;
    // Meta is often changed in place: a write that changed it moves the meta version (perf F caches).
    if (this.metaBefore !== null && JSON.stringify(this.meta) !== this.metaBefore) {
      this.metaVersion++;
      this.version++;
    }
    // A fetch on its way must not bring back what this write removed.
    if (this.fetching) for (const d of this.dirty.values()) if (d.removed) this.removedAt.set(`${d.coll}\u0000${d.id}`, ++this.removalSeq);
    this.dirty.clear();
    this.created.clear();
    this.drops.clear();
    this.metaDirty = false;
    this.metaBefore = null;
  }

  hasChanges(): boolean {
    return this.metaDirty || this.dirty.size > 0;
  }

  /** Everything, external collections included (throws Miss for one not loaded: see `Service.loadAll`). */
  snapshot(): Snapshot {
    const collections = {} as Snapshot['collections'];
    for (const c of COLLECTIONS) (collections as Record<string, unknown[]>)[c] = this.all(c);
    return { meta: this.meta, collections };
  }
}
