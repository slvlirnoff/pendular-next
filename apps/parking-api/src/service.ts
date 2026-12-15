/**
 * The parking API's core: the state, who is calling, and the operations several routes share
 * (applying a process result, daily rounds, running and publishing rounds, the demo clock).
 * No HTTP here and no Node API.
 */
import type { AuditLog } from './audit.js';
import type { DataJobs } from './dataJobs.js';
import { companyConfigOf, quotaExemptOf, withPlaceSlots, dailyOfferOf, dailyPolicyOf, dailyTimesOf, type DailyTimes, dueVersion, withHolderPrice, offerAt, personQuotaOf, quotaRuleOf, workCalendar, type WorkCalendar, type ProcessContext, type ProcessResult, type QuotaRule, type RuleSubject, type LeaverEffects } from '@pareto/parking';
import type { Fixtures } from '@pareto/parking/fixtures';
import type {
  Booking,
  Release,
  RoundPolicy,
  DeskUser,
  Employee,
  EmployeeId,
  Grant,
  IsoDate,
  LatLon,
  LedgerLine,
  Offer,
  ParkingRequest,
  Placement,
  RequestStatus,
  Round,
  RoundResult,
  RuleField,
} from '@pareto/parking/types';
import { DEMO_USER_HEADER, moveBy, canWrite, routeAccess, type DeskArea, type RouteKey, increaseFor, withIncrease, prepublishCheck, homeDoubtOf, roundEntrants, roundWithPromoted, type PrepublishCheck, type PublishBody, type QuotaStatus } from '@pareto/parking/contract';
import { Db, Miss, costKey, dailyDayKey, deskKey, type CollectionName, type Collections, type Need, type Snapshot } from './state.js';
import { buildSeed } from './seed.js';
import { readFileSync } from 'node:fs';
import { codeVersion } from './codeVersion.js';
import { gunzipSync } from 'node:zlib';
import { setFormatToday, setNoUsablePtRatio } from '@pareto/parking/format';
import type { Store } from './store/store.js';
import type { KeptRow } from './state.js';
import type { FileBlobs } from './files/blobs.js';
import type { CommuteSource, Geocoder } from './sources.js';
import type { EstimateInput, PlaceSuggestion } from '@pareto/parking/contract';
import type { BusinessTripFile } from '@pareto/parking/fixtures';
import { activeOn, engine, occasionalFree } from './domain/engine.js';
import { isPeriodGrant, poolPurposeOf, holdsCars, roundCarParkIds, grantStateOn, carrySuspensions, startsOnLeave, freezeSeededMonths, grantsAsOf, lastDayHeld, settleRequest, slotsOverlap, weightOf, type PayrollInputs } from '@pareto/parking';
import { closuresOf } from './domain/closureStore.js';
import { L, addDays, at, clone, dayName, firstOfMonth, isWorkingDay, lastOfMonth, localDate, monthOf, ms, nextWorkingDay, previousWorkingDay, setTimeZone } from './util.js';
import { settleConditions } from './routes/grants.js';
import { ensureYearlyRounds } from './domain/yearlyRounds.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string): never => {
  throw new HttpError(404, 'notFound', `${what} not found`);
};
export const badRequest = (message: string): never => {
  throw new HttpError(400, 'badRequest', message);
};
export const conflict = (code: string, message: string): never => {
  throw new HttpError(409, code, message);
};

/** Perf F: what the ledger reads (with meta: configuration, clock). */
export const LEDGER_DEPS: readonly CollectionName[] = ['grants', 'bookings', 'releases', 'offers', 'offerVersions', 'closures', 'expenseClaims', 'employees', 'pools', 'requests', 'carParks'];

/** ST10c: what the ledger of one month reads, by month (MONTHS_OF) and whole. */
export const LEDGER_MONTHLY: readonly CollectionName[] = ['grants', 'bookings', 'releases', 'requests', 'expenseClaims'];
export const LEDGER_WHOLE: readonly CollectionName[] = ['offers', 'offerVersions', 'closures', 'employees', 'pools', 'carParks'];

/** Cyprien 15 Dec: the key of a report kept for every desk user (Service.stale): route, path, sorted query without `refresh`. */
export function staleKey(route: string, path: string, query: URLSearchParams): string {
  // "all" sites or departments is no filter (the reports read it so): one answer for both forms.
  const q = [...query].filter(([k, v]) => k !== 'refresh' && v !== '' && !((k === 'siteId' || k === 'department') && v === 'all')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${route}|${path}?${new URLSearchParams(q).toString()}`;
}

export type Who = { kind: 'desk'; user: DeskUser } | { kind: 'employee'; employee: Employee } | { kind: 'anonymous' };

/** Seeded state per fixtures object (see Service.seeded). */
/** W4: saved start states by path, as text (each reset parses its own copy). */
const STARTS = new Map<string, string>();
const SEEDED = new WeakMap<Fixtures, string>();

const LIVE: RequestStatus[] = ['submitted', 'needsCheck', 'waitlisted'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A YYYY-MM-DD query parameter, or the fallback; 400 when it is not a real date. */
export function dateParam(query: URLSearchParams, name: string, fallback: string): string {
  const v = query.get(name) ?? fallback;
  if (!DATE_RE.test(v) || Number.isNaN(Date.parse(`${v}T12:00:00Z`)) || new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) !== v) badRequest(`${name} is a date, YYYY-MM-DD`);
  return v;
}
/** A year query parameter, or the fallback; 400 when it is not a year. */
export function yearParam(query: URLSearchParams, fallback: number): number {
  const v = query.get('year');
  if (v === null) return fallback;
  if (!/^\d{4}$/.test(v)) badRequest('year is YYYY');
  return Number(v);
}

export const isLive = (r: ParkingRequest) => LIVE.includes(r.status);
/** A grant holding a space: a permit or a carpool driver's permit (a passenger's grant holds none, K2). */
export const isPermitGrant = (g: Grant) => (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.crewRole !== 'passenger';

/** The car parks that run a daily round: those of the occasional offer with an occasional pool. */
const DAILY_PREFIX = 'round-daily-';

export interface ServiceOptions {
  store: Store;
  geocoder: Geocoder;
  commutes: CommuteSource;
  /** Where proof files keep their bytes (T11): memory, or the disk in server.ts. */
  files: FileBlobs;
  /** F6: trips for work from the live Paths (PARKING_LIVE_API_URL); absent = recordings, else estimates. */
  businessTrips?: (q: EstimateInput) => Promise<BusinessTripFile | null>;
  /** Place search as you type from the live Paths (MOTIS): stops, addresses, places. */
  placeSuggest?: (q: string, near: LatLon | null, lang?: string) => Promise<PlaceSuggestion[]>;
  /**
   * W4 (Cyprien 13 Dec): the demo starts from a saved state (the world's year run, a .json or .json.gz
   * snapshot) instead of the seed built from data/demo; a reset goes back to it. server.ts:
   * PARKING_DEMO_STATE (default data/demo/world/state.json.gz when present; `classic` = the seed).
   */
  startState?: string;
}

/** ST10b: states in which a round was published (see roundsForLock). */
const PUBLISHED_SEEN = new WeakSet<Db>();

/** ST10b: rows past which loading a whole table is logged (PARKING_WARN_ROWS). */
const WHOLE_TABLE_WARN = Number(process.env.PARKING_WARN_ROWS ?? 20_000);

export class Service {
  private _db!: Db;
  /** The working state. ST10b: with a store that keeps collections out of memory, a new state is attached to it (whole until the next evict). */
  get db(): Db {
    return this._db;
  }
  set db(d: Db) {
    this._db = d;
    const st = this.opts.store;
    if (st?.source && st.externals && !d.source) d.attach(st.source, st.externals, true);
  }
  /** ST10b: requests running now (evict only when none is). */
  private inflight = 0;
  /**
   * ST10b: what stays loaded between requests, in bytes of JSON (PARKING_CACHE_MB, default 64; objects in
   * memory take about twice that). Desk screens that still read whole tables find them here when they fit.
   */
  cacheBytes = Number(globalThis.process?.env?.PARKING_CACHE_MB ?? 64) * 1e6;
  /** ST10b: loads per need kind since start (bench, health). */
  readonly faults = { all: 0, ids: 0, slice: 0, ms: 0 };

  /**
   * ST10b: runs `fn` until it finds what it reads loaded: each Miss loads its need from the store's
   * source and runs `fn` again (`undo` first, e.g. a write's rollback). Synchronous code stays as is.
   */
  async withData<T>(fn: () => T | Promise<T>, undo?: () => void): Promise<T> {
    // Test store only: what a test wrote on the state directly (no request) is kept before a request can undo it.
    if (!this.inflight && this.db.source?.sync && this.db.hasChanges()) this.db.commit();
    this.inflight++;
    const db = this.db;
    db.inRequest++;
    const seen = new Map<string, Set<string>>();
    try {
      for (let i = 0; ; i++) {
        try {
          return await fn();
        } catch (err) {
          if (!(err instanceof Miss) || i >= 100) throw err;
          undo?.();
          // A request that reads one collection key by key (a loop over people) gets it whole after a few.
          // Counted per kind of read (ids, one slice): different reads of a collection do not add up.
          const need = err.need;
          const k = `${need.coll}|${'light' in need ? 'light' : 'pluck' in need ? 'pluck' : 'ids' in need ? 'ids' : 'slice' in need ? `slice:${need.slice}` : 'range' in need ? 'range' : 'agg' in need ? `agg:${need.agg}` : 'all'}`;
          // ST10c: distinct reads only (a slice dropped by the budget and read again is not a loop).
          const what = 'light' in need ? `${need.light.from}..${need.light.to}` : 'pluck' in need ? need.of.join(',') : 'ids' in need ? need.ids.join(',') : 'slice' in need ? need.keys.join(',') : 'range' in need ? `${need.range.from}..${need.range.to}` : '';
          const set = seen.get(k) ?? seen.set(k, new Set()).get(k)!;
          set.add(what);
          const n = set.size;
          // Only a loop of small reads escalates; a date range or a batch (getMany, sliceMany) never does.
          const small = 'ids' in need ? need.ids.length <= 3 : 'slice' in need ? need.keys.length <= 3 : false;
          await this.fault(n > 3 && small ? { coll: need.coll, all: true } : need);
        }
      }
    } finally {
      db.inRequest--;
      this.inflight--;
      if (!this.inflight && this.db.source && this.db.loadedBytes() > this.cacheBytes) this.db.evict(this.cacheBytes);
    }
  }

  /** Loads one need from the store's source into the state. */
  async fault(need: Need): Promise<void> {
    const db = this.db;
    const src = db.source;
    if (!src) throw new Error(`no source for ${need.coll}`);
    const t = Date.now();
    const since = db.fetchStart(need);
    let docs: unknown[];
    try {
      docs = 'light' in need ? await src.light(need.light.from, need.light.to) : 'pluck' in need ? await src.pluck(need.coll, need.pluck, need.of) : 'agg' in need ? await src.aggregate(need.coll, need.agg) : 'all' in need ? await src.all(need.coll) : 'ids' in need ? await src.ids(need.coll, need.ids) : 'range' in need ? await src.range(need.coll, need.range.from, need.range.to) : await src.slice(need.coll, need.slice, need.keys);
      this.faults['all' in need || 'agg' in need ? 'all' : 'ids' in need ? 'ids' : 'slice']++;
      this.faults.ms += Date.now() - t;
      // A whole big table read for one request: said in the log, so the route can move to SQL paging.
      if ('all' in need && docs.length >= WHOLE_TABLE_WARN) console.warn(`store: whole ${need.coll} loaded (${docs.length} rows, ${Date.now() - t} ms)${this.route ? ` for ${this.route}` : ''}`);
      db.load(need, docs, since);
    } finally {
      db.fetchEnd();
    }
  }

  /**
   * What the settings lock reads of the rounds: whether one was ever published. ST10b: once one was, the
   * state says so without reading the rounds again (a published round stays published).
   */
  roundsForLock(): { status: string }[] {
    if (this.db.meta.company.settingsLock) return [];
    if (PUBLISHED_SEEN.has(this.db)) return [{ status: 'published' }];
    const published = this.db.by('rounds', 'status', (r) => r.status).get('published') ?? [];
    if (published.length) PUBLISHED_SEEN.add(this.db);
    return published;
  }

  /**
   * ST10b: what the desk's to-do list reads of the requests: those with a reason, waiting on someone or
   * in a round still to run, and those with messages. Memory: every request (the screen filters again).
   */
  requestsForDesk(): ParkingRequest[] {
    if (!this.db.isExternal('requests')) return this.db.all('requests');
    const out = new Map((this.db.by('requests', 'desk', deskKey).get('d') ?? []).map((r) => [r.id, r]));
    for (const r of this.db.getMany('requests', [...new Set(this.db.all('messages').map((m) => m.requestId))])) out.set(r.id, r);
    return [...out.values()];
  }

  /** Daily rounds still open, and the yearly rounds (dashboard; ST10b: two slices). */
  roundsOpenAndYearly(): Round[] {
    const by = this.db.by('rounds', 'kind', (r) => r.kind);
    const open = (this.db.by('rounds', 'status', (r) => r.status).get('open') ?? []).filter((r) => r.kind === 'daily');
    return [...open, ...(by.get('yearly') ?? [])];
  }

  /** Every request of a round (cancelled and expired included; roundRequests leaves those out). */
  roundRequestsAll(roundId: string): ParkingRequest[] {
    return this.db.by('requests', 'round', (r) => r.roundId).get(roundId) ?? [];
  }

  /** One person's news (ST10b: a slice of the store). */
  notificationsOf(emp: string): Collections['notifications'][] {
    return this.db.by('notifications', 'employeeId', (n) => n.employeeId).get(emp) ?? [];
  }

  /** Yearly and monthly rounds (ST10b: two slices, the daily rounds stay in the store). */
  roundsNotDaily(): Round[] {
    const by = this.db.by('rounds', 'kind', (r) => r.kind);
    return [...(by.get('yearly') ?? []), ...(by.get('monthly') ?? [])];
  }

  /** ST10b: the whole state, external collections loaded for it (a reset's copy, the export worker). */
  snapshotAll(): Promise<Snapshot> {
    return this.withData(() => this.db.snapshot());
  }
  /** Background jobs on employee data (set by app.ts). */
  dataJobs?: DataJobs;
  /** The route being answered (log lines only; reads run side by side, so it is the latest one). */
  route?: string;
  /** A1: the audit log (set by app.ts). */
  auditLog?: AuditLog;

  constructor(
    readonly fx: Fixtures,
    readonly opts: ServiceOptions,
    db?: Db,
  ) {
    this.db = db ?? this.seeded();
  }

  /**
   * The seeded state: built once per fixtures object (seed, rounds, frozen payroll take ~0.5 s),
   * then a deep copy each time (a reset, a new app on the same fixtures, every API test).
   */
  private seeded(): Db {
    if (this.opts.startState) {
      const path = this.opts.startState;
      let kept = STARTS.get(path);
      if (!kept) {
        const raw = readFileSync(path);
        kept = (path.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8');
        STARTS.set(path, kept);
      }
      return new Db(JSON.parse(kept) as Snapshot);
    }
    const kept = SEEDED.get(this.fx);
    if (kept) return new Db(JSON.parse(kept) as Snapshot);
    this.db = new Db(buildSeed(this.fx));
    this.ensureDailyRounds();
    ensureYearlyRounds(this);
    this.freezeSeededPayroll();
    SEEDED.set(this.fx, JSON.stringify(this.db.snapshot()));
    return this.db;
  }

  /** Back to the seed; the store is told by the caller (it is async). */
  reset(): void {
    this.db = this.seeded();
    this.db.commit();
  }

  get now() {
    // Formats (engine sentences, PDF, exports) add a date's year against the demo clock, not the
    // real date (R4): every request reads the clock, so they follow it when it moves or resets.
    setFormatToday(this.db.meta.now);
    return this.db.meta.now;
  }
  today(): IsoDate {
    return localDate(this.db.meta.now);
  }
  /**
   * The company configuration (C1): the one source of every company rule. Sets the time zone the
   * date helpers use from it.
   */
  private configMemo?: { db: unknown; company: unknown; cfg: unknown; sites: unknown; key: string; c: ReturnType<typeof withPlaceSlots> };
  get config() {
    // World run (13 Dec): built once per change of the company, its sites, car parks or offers (it was
    // rebuilt on every read, and screens and rounds read it thousands of times a day).
    const m = this.configMemo;
    const meta = this.db.meta;
    const key = this.db.versionKey(['carParks', 'offers']).replace(/^m\d+\|/, '');
    if (m && m.db === this.db && m.company === meta.company && m.cfg === meta.company.config && m.sites === meta.sites && m.key === key) {
      setTimeZone(m.c.timezone);
      setNoUsablePtRatio(m.c.badPt.noUsablePtRatio);
      return m.c;
    }
    // Cyprien 10 Dec: each car park's slots and the release offer's rules, merged in for the engine.
    const c = withPlaceSlots(companyConfigOf(this.db.meta.company), { carParks: this.db.all('carParks'), sites: this.db.meta.sites, offers: this.db.all('offers') });
    setTimeZone(c.timezone);
    setNoUsablePtRatio(c.badPt.noUsablePtRatio);
    this.configMemo = { db: this.db, company: meta.company, cfg: meta.company.config, sites: meta.sites, key, c };
    return c;
  }
  /** Working days of the company (C1): its workdays, its canton's holidays and closing days. */
  get holidays(): WorkCalendar {
    return workCalendar(this.config);
  }
  /** The car park screens and names default to (config.mainCarParkId, else the first car park). */
  get mainCarParkId(): string | undefined {
    return this.config.mainCarParkId ?? this.db.all('carParks')[0]?.id;
  }
  /** The car park a person's day defaults to: the main one when at their site, else their site's first with an occasional pool. */
  carParkFor(siteId: string): string {
    const main = this.mainCarParkId;
    const at = (id: string | undefined) => (id ? this.db.get('carParks', id)?.siteId === siteId : false);
    if (at(main)) return main!;
    const occ = new Set(this.db.all('pools').filter((p) => p.category === 'occasional').map((p) => p.carParkId));
    return this.db.all('carParks').find((cp) => cp.siteId === siteId && occ.has(cp.id))?.id ?? main ?? '';
  }

  // --- who ------------------------------------------------------------------------------------

  who(header: string | undefined | null): Who {
    if (!header) return { kind: 'anonymous' };
    const d = this.db.meta.deskUsers.find((u) => u.id === header);
    if (d) return { kind: 'desk', user: d };
    const e = this.db.get('employees', header);
    if (e) return { kind: 'employee', employee: e };
    throw new HttpError(401, 'unknownUser', `${DEMO_USER_HEADER} names nobody: ${header}`);
  }

  employeeOf(w: Who): Employee {
    if (w.kind !== 'employee') throw new HttpError(401, 'notAnEmployee', `${DEMO_USER_HEADER} must name an employee for /api/me routes`);
    return w.employee;
  }

  /** Desk screens: any desk user, or no header (curl); never an employee. */
  deskRead(w: Who): void {
    if (w.kind === 'employee') throw new HttpError(403, 'deskOnly', 'This is for the mobility desk');
  }

  /**
   * Desk changes: the mobility manager; HR and finance read only. Returns who to write in history.
   * P8: with `area`, the role's write areas decide instead (`ROLE_ACCESS`: HR changes payroll,
   * reception logs incidents).
   */
  deskWrite(w: Who, area?: DeskArea): string {
    if (w.kind === 'anonymous') throw new HttpError(401, 'noUser', `${DEMO_USER_HEADER} must name a desk user to change anything`);
    if (w.kind === 'employee') throw new HttpError(403, 'deskOnly', 'This is for the mobility desk');
    if (area ? !canWrite(w.user, area) : w.user.readOnly) throw new HttpError(403, 'readOnly', `${w.user.name} has read-only access`);
    return w.user.id;
  }

  /** P8: a desk user's role must see the route's area (and change it, for a write). app.ts calls it before every route. */
  roleAllows(w: Who, key: RouteKey): void {
    if (w.kind !== 'desk') return;
    const a = routeAccess(w.user.role, key);
    if (!a.ok) throw new HttpError(403, a.code, a.message);
  }

  /** A desk user, or the employee themself. */
  selfOrDesk(w: Who, employeeId: EmployeeId): void {
    if (w.kind === 'employee' && w.employee.id !== employeeId) throw new HttpError(403, 'notYours', 'Only your own data');
  }

  // --- lookups ---------------------------------------------------------------------------------

  employee(id: string): Employee {
    return this.db.get('employees', id) ?? notFound(`employee ${id}`);
  }
  offer(id: string): Offer {
    return this.db.get('offers', id) ?? notFound(`offer ${id}`);
  }
  /** The offer as it was in the version a request (or grant, booking) was made under (T7). */
  offerOf(x: { offerId: string; offerVersion?: number }): Offer {
    return offerAt(this.offer(x.offerId), this.db.all('offerVersions'), x.offerVersion);
  }
  /** T7: a new grant or booking carries its request's offer version (absent when 1). */
  withVersion<T extends { requestId?: string; offerVersion?: number }>(x: T): T {
    if (x.offerVersion !== undefined || !x.requestId) return x;
    const v = this.db.get('requests', x.requestId)?.offerVersion;
    return v && v !== 1 ? { ...x, offerVersion: v } : x;
  }
  /** Scheduled offer versions whose first day has come take over (T7). Returns the offers changed. */
  promoteOfferVersions(): string[] {
    const today = this.today();
    const records = this.db.all('offerVersions');
    const out: string[] = [];
    for (const o of this.db.all('offers')) {
      const due = dueVersion(o, records, today);
      if (due) {
        this.db.put('offers', due.offer);
        out.push(o.id);
      }
    }
    return out;
  }
  request(id: string): ParkingRequest {
    return this.db.get('requests', id) ?? notFound(`request ${id}`);
  }
  round(id: string): Round {
    return this.db.get('rounds', id) ?? notFound(`round ${id}`);
  }
  nameOf(e: Employee) {
    return `${e.firstName} ${e.lastName}`;
  }
  site(id: string) {
    return this.db.meta.sites.find((s) => s.id === id) ?? notFound(`site ${id}`);
  }
  commuteOf(e: Employee) {
    return this.db.get('commutes', `${e.id}@${e.siteId}`) ?? null;
  }

  /** The employee's grants (a carpool passenger holds a passenger grant of their own, K2). */
  grantsOf(emp: EmployeeId): Grant[] {
    return this.db.by('grants', 'employee', (g) => g.employeeId).get(emp) ?? [];
  }
  activeGrants(emp: EmployeeId, on: IsoDate = this.today()): Grant[] {
    return this.grantsOf(emp).filter((g) => activeOn(g, on));
  }
  requestsOf(emp: EmployeeId): ParkingRequest[] {
    return this.db.by('requests', 'employee', (r) => r.employeeId).get(emp) ?? [];
  }
  bookingsOf(emp: EmployeeId): Booking[] {
    return this.db.by('bookings', 'employee', (b) => b.employeeId).get(emp) ?? [];
  }

  /**
   * What a rule can read about a person (the engine's subjectFor), with a request's declared fields.
   * With `on` (a round's first target day): at the home they will have that day, an approved move
   * dated on or before it counting already (Cyprien, 10 Dec).
   */
  subject(emp: EmployeeId, req?: ParkingRequest, on?: IsoDate): RuleSubject {
    const now = this.employee(emp);
    const move = on ? moveBy(this.db.all('addressChanges'), emp, on) : undefined;
    const employee = move ? { ...now, home: move.approvedHome! } : now;
    const commute = move ? (move.approvedCommute ?? null) : this.commuteOf(employee);
    const s = engine.subjectFor({ employee, commute, grants: this.activeGrants(emp), offers: this.db.all('offers'), config: this.config, requests: this.requestsOf(emp), ...(req ? { request: req } : {}) });
    const crew = req?.crewId ? this.db.get('crews', req.crewId) : undefined;
    return crew ? { ...s, crew } : s;
  }

  /** The engine's context; `on` = the first day a round is for (people read at their home that day). */
  ctx(forRequests?: ParkingRequest[], on?: IsoDate, window?: { from: IsoDate; to: IsoDate }): ProcessContext {
    const byId = new Map((forRequests ?? []).map((r) => [r.employeeId, r]));
    const db = this.db;
    return {
      now: this.now,
      config: this.config,
      offers: this.db.all('offers'),
      offerVersions: this.db.all('offerVersions'),
      requestVersion: (id) => this.db.get('requests', id)?.offerVersion,
      carParks: this.db.all('carParks'),
      pools: this.db.all('pools'),
      // ST10b: read when the engine asks (a window reads only its days from the store).
      get grants() {
        return window ? db.range('grants', window.from, window.to) : db.all('grants');
      },
      get bookings() {
        return window ? db.range('bookings', window.from, window.to) : db.all('bookings');
      },
      // B3 (QW2): a release paired with an undecided day at another site is not handed out yet.
      releases: this.db.all('releases').filter((x) => (!window || (x.date >= window.from && x.date <= window.to)) && (!x.pairedWith || !this.pairUndecided(x))),
      groups: this.db.all('exclusivityGroups'),
      crews: this.db.all('crews'),
      closures: this.db.all('closures'),
      claims: this.db.all('expenseClaims'),
      // JM task 2: read only by the ledger, so only when asked.
      get requestCosts() {
        // ST10b: one slice (requests with a taxi or another cost), not every request.
        return (db.by('requests', 'costs', costKey).get('c') ?? []).filter((r) => !!r.taxi || !!r.generic);
      },
      subject: (emp) => this.subject(emp, byId.get(emp), on),
      dailyTimes: (cp) => this.dailyTimes(cp),
      dailySources: (cp) => {
        const policy = this.dailyPolicy(cp);
        return policy ? engine.dailySourcesOf(policy, this.db.all('pools')) : undefined;
      },
      quotaExempt: (emp, cp) => this.quotaExempt(emp, cp),
    };
  }

  /**
   * Perf (10 Dec): the context for counting spaces between two dates (occupancy, spaces left):
   * only the bookings and releases of those dates and the grants that run over them, with two
   * days either side for slots that cross midnight. The same counts as `ctx()`, without scanning
   * every past year's bookings for each day asked.
   */
  ctxWindow(from: IsoDate, to: IsoDate): ProcessContext {
    const ctx = this.ctx(undefined, undefined, { from: addDays(from, -2), to: addDays(to, 2) });
    // Materialised once: callers read these several times. The other getters stay lazy (ST10c: a spread
    // would read the requests with a cost for every window).
    const ds = Object.getOwnPropertyDescriptors(ctx) as Record<string, PropertyDescriptor>;
    delete ds.grants;
    delete ds.bookings;
    return Object.defineProperties({ bookings: ctx.bookings, grants: ctx.grants }, ds) as ProcessContext;
  }

  /**
   * ST10b: what a round run reads: the period attributions (spaces, subsidies, any year) and the days of
   * the months of its period (day attributions and bookings), not every day of every year. `lean` false = the whole
   * state (memory store; test round-ctx.test.ts checks both give the same result for every round).
   */
  roundCtx(round: Round, requests: ParkingRequest[], on: IsoDate, lean = this.db.isExternal('grants')): ProcessContext {
    const ctx = this.ctx(requests, on);
    if (!lean) return ctx;
    // The engine reads each entrant (home, attributions, requests): their records in one load each.
    const people = [...new Set(requests.map((r) => r.employeeId))];
    this.db.getMany('employees', people);
    this.db.sliceMany('grants', 'employee', (g) => g.employeeId, people);
    this.db.sliceMany('requests', 'employee', (r) => r.employeeId, people);
    // Whole months: a day's run reads each person's days of the month (quota).
    const from = addDays(firstOfMonth(monthOf(round.covers.from)), -2);
    const to = addDays(lastOfMonth(monthOf(round.covers.to)), 2);
    const period = this.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? [];
    const days = this.db.range('grants', from, to).filter((g) => !isPeriodGrant(g));
    // The context's own lazy getters stay lazy; grants and bookings are replaced.
    const ds = Object.getOwnPropertyDescriptors(ctx) as Record<string, PropertyDescriptor>;
    delete ds.grants;
    delete ds.bookings;
    return Object.defineProperties({ grants: [...period, ...days], bookings: this.db.range('bookings', from, to) }, ds) as ProcessContext;
  }

  /** Ledger lines of a month, cached until the state changes. */
  ledger(month: string, dropAfter = false): LedgerLine[] {
    // Perf F: kept until one of the collections the ledger reads changes (a desk note does not drop it).
    let computed = false;
    // ST10c: kept per month: a write recomputes only the months it touched.
    const out = this.monthMemo('ledger', month, LEDGER_MONTHLY, LEDGER_WHOLE, '', () => {
      computed = true;
      // Perf: the context, staff and bookings and releases by month are built once per state, not
      // once per month (finance and payroll ask for 12 months; each used to copy and scan all history).
      // ST10b: with the big collections in the store, only the month's days are read.
      const base = this.db.isExternal('bookings') ? this.ledgerMonthInputs(month) : this.memo('ledgerBase', LEDGER_DEPS, '', () => this.ledgerInputs());
      const releases = base.releasesByMonth.get(month) ?? [];
      const bookings = [...(base.bookingsByMonth.get(month) ?? [])];
      this.db.getMany('bookings', releases.map((r) => r.rebookedBy).filter((x): x is string => !!x && !bookings.some((b) => b.id === x)));
      // A release's rebooking is looked up by id; the ledger only bills bookings of the month itself.
      const have = new Set(bookings.map((b) => b.id));
      for (const r of releases) {
        const b = r.rebookedBy && !have.has(r.rebookedBy) ? this.db.get('bookings', r.rebookedBy) : undefined;
        if (b) {
          bookings.push(b);
          have.add(b.id);
        }
      }
      return engine.ledgerForMonth(month, { ...base.ctx, bookings, releases }, base.employees);
    }, [], true);
    // ST10b: a year of months read one after the other: the month's days are dropped once its lines
    // are kept (a read only; a later read loads again and the request reruns on the kept lines).
    if (dropAfter && computed) this.dropLoaded();
    return out;
  }

  /** ST10b: in a read, drops what was loaded past the cache budget (a value kept from it stays kept). */
  dropLoaded(only: readonly CollectionName[] = ['bookings', 'grants', 'requests']): void {
    if (this.db.source && !this.db.hasChanges() && this.db.loadedBytes() > this.cacheBytes) this.db.evict(this.cacheBytes, only);
  }

  /**
   * Perf F (10 Dec): a value computed from the state, kept per argument until one of `deps` (or
   * meta: company, sites, configuration, clock) changes. Pure reads only: callers must not change what it returns.
   */
  memo<T>(name: string, deps: readonly CollectionName[], arg: string, fn: () => T): T {
    const key = this.db.versionKey(deps);
    let m = this.memos.get(name);
    if (!m || m.key !== key || m.db !== this.db) this.memos.set(name, (m = { key, db: this.db, values: new Map() }));
    if (m.values.has(arg)) return m.values.get(arg) as T;
    const v = fn();
    // A few arguments per name (months, years, sites): the oldest goes first.
    if (m.values.size >= 32) m.values.delete(m.values.keys().next().value!);
    m.values.set(arg, v);
    return v;
  }

  private memos = new Map<string, { key: string; db: Db; values: Map<string, unknown> }>();

  /**
   * ST10c (kept values, Cyprien 15 Dec): a value about one month, kept until a write touches that month
   * of `monthly` (MONTHS_OF), changes one of `whole`, or changes the company's settings (configuration,
   * sites, holidays; not the clock). A year of months asked again after a write computes only the
   * months the write changed.
   */
  monthMemo<T>(name: string, month: string, monthly: readonly CollectionName[], whole: readonly CollectionName[], arg: string, fn: () => T, alsoMonths: readonly string[] = [], persist = false): T {
    const gens = `${[month, ...alsoMonths].map((m) => this.db.monthKey(monthly, m)).join(';')}#${this.db.collVersions(whole)}`;
    const key = `${gens}#${this.settingsKey()}#${arg}`;
    if (this.monthDb !== this.db) (this.monthMemos.clear(), this.persisted.clear(), (this.monthDb = this.db));
    const k = `${name}\u0000${month}\u0000${arg}`;
    const kept = this.monthMemos.get(k);
    if (kept && kept.key === key) {
      // Least recently used last.
      this.monthMemos.delete(k);
      this.monthMemos.set(k, kept);
      return kept.value as T;
    }
    // ST10c: a value the store kept (a restart): good while nothing it reads was written since this state opened.
    const stored = persist ? this.persisted.get(k) : undefined;
    if (stored && stored.stamp === this.keptStamp() && /^[0.|;#]*$/.test(gens)) {
      this.monthMemos.set(k, { key, value: stored.value });
      return stored.value as T;
    }
    const kept2 = this.opts.store.kept;
    const gen = kept2?.gen();
    const clean = !this.db.hasChanges();
    const value = fn();
    if (persist && kept2 && clean && !this.db.hasChanges() && gen !== undefined) {
      const row: KeptRow = { name, month, arg, months: [month, ...alsoMonths], deps: [...monthly, ...whole], stamp: this.keptStamp(), value };
      kept2.save(row, gen).catch((e: unknown) => console.warn(`kept ${name} ${month}: ${(e as Error).message}`));
    }
    this.monthMemos.delete(k);
    this.monthMemos.set(k, { key, value });
    if (this.monthMemos.size > 2000) this.monthMemos.delete(this.monthMemos.keys().next().value!);
    return value;
  }

  private monthMemos = new Map<string, { key: string; value: unknown }>();
  /** ST10c: the values the store kept (Store.kept), as the state opened; dropped with the state (a reset). */
  private persisted = new Map<string, KeptRow>();

  /** ST10c: reads the store's kept values once the state is open (openApp). */
  async loadKept(): Promise<void> {
    const rows = (await this.opts.store.kept?.load()) ?? [];
    this.monthDb = this.db;
    this.persisted = new Map(rows.map((r) => [`${r.name}\u0000${r.month}\u0000${r.arg}`, r]));
  }
  private monthDb: Db | null = null;
  private settings: { v: number; db: Db; key: string } | null = null;

  /** ST10c: what a value kept in the store was computed under: the settings and the code (a deploy drops them). */
  keptStamp(): string {
    return `${this.settingsKey()}@${codeVersion()}`;
  }

  /** ST10c: changes with the company's settings, sites and holidays (not with the clock or counters). */
  settingsKey(): string {
    const s = this.settings;
    if (s && s.db === this.db && s.v === this.db.metaVersion) return s.key;
    const m = this.db.meta;
    const text = JSON.stringify([m.company, m.sites, m.holidays]);
    // A short hash of the text: the key is compared on every read.
    let h1 = 0x811c9dc5;
    let h2 = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = (Math.imul(h2, 31) + c) | 0;
    }
    const key = `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}${text.length}`;
    this.settings = { v: this.db.metaVersion, db: this.db, key };
    return key;
  }

  /**
   * Cyprien 15 Dec: the last answer of a report whose figures barely move, shown at once with its time
   * (`computedAt`, the app's clock); once what it reads changed, computed again in the background (one at
   * a time) for the next call. `refresh` waits for a new answer. `now` runs in the caller's read, `later`
   * in a read of its own.
   */
  async stale(key: string, deps: readonly CollectionName[], refresh: boolean, now: () => unknown, later: () => Promise<unknown>): Promise<unknown> {
    if (this.staleDb !== this.db) (this.staleCache.clear(), (this.staleDb = this.db));
    const e = this.staleCache.get(key);
    const at = (x: { value: unknown; at: string }) => (x.value && typeof x.value === 'object' && !Array.isArray(x.value) && !(x.value instanceof Uint8Array) ? { ...(x.value as object), computedAt: x.at } : x.value);
    if (e && !refresh) {
      if (e.v !== this.db.versionKey(deps) && !e.running) {
        e.running = true;
        const db = this.db;
        setTimeout(() => {
          const v = this.db.versionKey(deps);
          const stamp = this.now;
          void later()
            .then((value) => {
              if (this.db === db) this.staleCache.set(key, { v, at: stamp, value });
            })
            .catch((err: unknown) => console.warn(`background ${key}: ${(err as Error).message}`))
            .finally(() => (e.running = false));
        }, 0);
      }
      return at(e);
    }
    const v = this.db.versionKey(deps);
    const stamp = this.now;
    const value = await now();
    const x = { v, at: stamp, value };
    this.staleCache.set(key, x);
    if (this.staleCache.size > 200) this.staleCache.delete(this.staleCache.keys().next().value!);
    return at(x);
  }

  private staleCache = new Map<string, { v: string; at: string; value: unknown; running?: boolean }>();
  private staleDb: Db | null = null;

  /** Drops what `memo` kept under a name (a failed computation is not kept). */
  forget(name: string): void {
    this.memos.delete(name);
  }

  /** ST10b: the ledger inputs of one month (bookings, releases and grants of its days only). */
  private ledgerMonthInputs(month: string) {
    const first = `${month}-01`;
    const ctx = this.ctxWindow(first, lastOfMonth(month));
    // The offer versions the ledger reads from requests, in one load (else one per line, then the whole table).
    // ST10c: their version field only (a month's day requests whole would be tens of MB).
    const versions = this.db.pluck('requests', 'offerVersion', [...new Set([...ctx.grants, ...ctx.bookings].flatMap((x) => (x.offerVersion === undefined && x.requestId ? [x.requestId] : [])))]);
    ctx.requestVersion = (id) => (versions.has(id) ? (versions.get(id) as number | undefined) : this.db.get('requests', id)?.offerVersion);
    const of = <T extends { date: IsoDate }>(xs: T[]) => new Map([[month, xs.filter((x) => x.date.slice(0, 7) === month)]]);
    return { ctx, employees: this.db.all('employees'), bookingsByMonth: of(ctx.bookings), releasesByMonth: of(ctx.releases) };
  }

  private ledgerInputs() {
    const ctx = this.ctx();
    const byMonth = <T extends { date: IsoDate }>(xs: T[]) => {
      const m = new Map<string, T[]>();
      for (const x of xs) {
        const k = x.date.slice(0, 7);
        const l = m.get(k);
        if (l) l.push(x);
        else m.set(k, [x]);
      }
      return m;
    };
    return { ctx, employees: this.db.all('employees'), bookingsByMonth: byMonth(ctx.bookings), releasesByMonth: byMonth(ctx.releases) };
  }

  /** P7: what the payroll functions read (engine/payroll.ts), on the current state. */
  payrollInputs(): PayrollInputs {
    if (this.db.isExternal('grants')) {
      // ST10b: payroll reads the period attributions (fees, subsidies) and the ledger lines; day
      // attributions pay nothing themselves and bookings are only billed through the ledger.
      return {
        today: this.today(),
        config: this.config,
        employees: this.db.all('employees'),
        ledger: (m) => this.ledger(m, true),
        months: this.db.all('payrollMonths'),
        grants: this.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? [],
        bookings: [],
        releases: this.db.all('releases'),
        offers: this.db.all('offers'),
      };
    }
    return {
      today: this.today(),
      config: this.config,
      employees: this.db.all('employees'),
      ledger: (m) => this.ledger(m),
      months: this.db.all('payrollMonths'),
      grants: this.db.all('grants'),
      bookings: this.db.all('bookings'),
      releases: this.db.all('releases'),
      offers: this.db.all('offers'),
    };
  }

  /**
   * ST10b: what a statement reads for one person: their grants, bookings and releases (the bookings
   * that rebooked their released days too), their ledger lines only. Same lines as payrollInputs()
   * filtered to them (test payroll-person.test.ts).
   */
  payrollInputsFor(emp: EmployeeId): PayrollInputs {
    const e = this.employee(emp);
    this.requestsOf(emp); // their requests in one load (the ledger reads their offer versions)
    const grants = this.grantsOf(emp);
    const own = this.bookingsOf(emp);
    const releases = this.db.all('releases').filter((r) => r.employeeId === emp);
    const ownIds = new Set(own.map((b) => b.id));
    const rebooked = this.db.getMany('bookings', releases.map((r) => r.rebookedBy).filter((x): x is string => !!x && !ownIds.has(x)));
    // The context without its lazy grants/bookings getters (spreading it would read every grant and booking).
    const base = Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(this.ctx())).filter(([k]) => k !== 'grants' && k !== 'bookings' && k !== 'releases').map(([k, d]) => [k, d.value])) as Omit<ReturnType<Service['ctx']>, 'grants' | 'bookings' | 'releases'>;
    const lines = new Map<string, LedgerLine[]>();
    const ledger = (month: string) => {
      let l = lines.get(month);
      if (!l) {
        const inMonth = <T extends { date: IsoDate }>(xs: T[]) => xs.filter((x) => x.date.slice(0, 7) === month);
        const rel = inMonth(releases);
        const bks = inMonth(own);
        const have = new Set(bks.map((b) => b.id));
        for (const r of rel) {
          const b = r.rebookedBy && !have.has(r.rebookedBy) ? rebooked.find((x) => x.id === r.rebookedBy) : undefined;
          if (b) (bks.push(b), have.add(b.id));
        }
        l = engine.ledgerForMonth(month, { ...base, grants, bookings: bks, releases: rel }, [e]).filter((x) => x.employeeId === emp);
        lines.set(month, l);
      }
      return l;
    };
    return { today: this.today(), config: this.config, employees: [e], ledger, months: this.db.all('payrollMonths'), grants, bookings: [...own, ...rebooked], releases, offers: this.db.all('offers') };
  }

  /** P7: seeded closed months get their lines, each frozen from the ledger as it stood when it closed. */
  private freezeSeededPayroll(): void {
    const months = this.db.all('payrollMonths');
    if (!months.some((m) => m.status === 'closed' && !m.lines)) return;
    const employees = this.db.all('employees');
    const ledgerAt = (month: string, at: string) => engine.ledgerForMonth(month, { ...this.ctx(), grants: grantsAsOf(this.db.all('grants'), at) }, employees);
    for (const m of freezeSeededMonths(this.payrollInputs(), ledgerAt)) this.db.put('payrollMonths', m);
  }

  // --- grant model ---------------------------------------------------------------------------------

  /**
   * Grant model: the requests (and requests of bookings and grants) written since the last commit get
   * their day / visitor / quota grant and `grantIds`. Runs before each write is saved.
   */
  settleGrants(): void {
    const ids = new Set(this.db.changedIds('requests'));
    for (const id of this.db.changedIds('bookings')) {
      const b = this.db.get('bookings', id);
      if (b?.requestId) ids.add(b.requestId);
    }
    for (const id of this.db.changedIds('grants')) {
      const g = this.db.get('grants', id);
      if (g?.requestId) ids.add(g.requestId);
    }
    for (const id of ids) {
      const r = this.db.get('requests', id);
      if (!r) continue;
      const s = settleRequest({
        request: r,
        offer: this.db.get('offers', r.offerId),
        grants: this.grantsOf(r.employeeId).filter((g) => g.requestId === id),
        bookings: this.bookingsOf(r.employeeId).filter((b) => b.requestId === id),
        now: this.now,
      });
      for (const g of s.grants) this.db.put('grants', g);
      for (const b of s.bookings) this.db.put('bookings', b);
      if (s.request) this.db.put('requests', s.request);
    }
  }

  // --- applying results --------------------------------------------------------------------------

  /** Stores a process result: the request, new grants (ending what they replace), bookings. */
  apply(res: ProcessResult, by = 'system', opts: { keepOtherRequests?: boolean } = {}): ParkingRequest {
    const r = res.request;
    this.db.put('requests', r);
    for (const g of res.grants) {
      const offer = this.db.get('offers', g.offerId);
      // A carpool passenger's grant: what it ends is in `res.ended` (their permit, and the PT subsidy only where the company says so).
      if (offer && g.crewRole !== 'passenger') {
        const groups = this.db.all('exclusivityGroups').filter((x) => x.rule === 'oneOf');
        // Grants clash over the new grant's period; a live request in the group is replaced whatever period it asks for
        // (taking the PT subsidy now withdraws next year's permit request).
        const conflicts = [g.employeeId].flatMap((emp) => {
          const live = this.requestsOf(emp).filter((x) => x.id !== r.id && isLive(x));
          return [
            // M2: a passenger grant is never ended here (a permit granted while riding starts on leave instead).
            ...engine.exclusivityConflicts(offer, groups, this.grantsOf(emp).filter((x) => x.id !== g.id && x.crewRole !== 'passenger' && (x.endedOn ?? x.to) >= g.from), [], { from: g.from, to: g.to }),
            ...engine.exclusivityConflicts(offer, groups, [], live, { from: g.from, to: live.reduce((m, x) => (x.period?.to && x.period.to > m ? x.period.to : m), g.to) }),
          ];
        });
        for (const c of conflicts) {
          const old = c.grantId ? this.db.get('grants', c.grantId) : undefined;
          // The old grant runs until the day before the new one starts (never, if it had not started).
          if (old && !old.endedOn) this.db.put('grants', { ...old, endedOn: addDays(g.from, -1), endReason: 'switched', endedAt: this.now });
          const other = c.requestId ? this.db.get('requests', c.requestId) : undefined;
          // Publishing a round never cancels anything else (a pending carpool, a subsidy request): the desk sees both.
          if (other && isLive(other) && !opts.keepOtherRequests) this.db.put('requests', { ...other, status: 'cancelled', inbox: [], history: [...other.history, { at: this.now, by, kind: 'cancelled', status: 'cancelled', text: `Replaced by ${r.id}`, say: { key: 'replacedBy', params: { id: r.id } } }] });
        }
      }
      // U8 (Q1): a price rise already applied to holders reaches a permit granted later too.
      // B5 (Y5): a long leave that ran past the person's last grant suspends this one too.
      // M2: a permit granted to someone riding in a crew starts on leave for the days they ride.
      this.db.put('grants', startsOnLeave(carrySuspensions(withHolderPrice(this.withVersion(g), this.db.all('offerVersions')), this.db.all('grants')), this.db.all('crews'), this.now));
    }
    for (const g of res.ended ?? []) this.db.put('grants', g);
    for (const c of res.crews ?? []) this.db.put('crews', c);
    for (const rel of res.releases ?? []) this.db.put('releases', rel);
    for (const b of res.bookings) this.saveBooking(b);
    // B3 (QW2): a day at another site decided without a space gives the holder's own space back.
    if (r.pairRelease) this.settlePairs(r.id);
    return r;
  }

  /** Gives back what a request holds from today: permits end, future days are cancelled, waitlists move up. */
  takeBack(r: ParkingRequest, opts: { byDesk?: boolean } = {}): void {
    const today = this.today();
    for (const g of this.grantsOf(r.employeeId).filter((x) => x.requestId === r.id && !x.endedOn && x.to >= today)) {
      // Given back from today: the last day held is yesterday (never, for a grant not started yet).
      // Withdrawn by the desk, a subsidy or a budget ends today, never before it started (R2, A9-04);
      // a space is handed to the waitlist today, so it still ends yesterday.
      const endedOn = opts.byDesk && !isPermitGrant(g) ? lastDayHeld(g, today) : addDays(g.from > today ? g.from : today, -1);
      this.db.put('grants', { ...g, endedOn, endReason: opts.byDesk ? 'withdrawn' : 'returned', endedAt: this.now });
      if (isPermitGrant(g) && g.carParkId) this.promote({ carParkId: g.carParkId, ...(g.poolId ? { poolId: g.poolId } : {}) });
    }
    for (const b of this.bookingsOf(r.employeeId).filter((x) => x.requestId === r.id && x.date >= today && x.status !== 'cancelled')) {
      this.db.put('bookings', { ...b, status: 'cancelled' });
      this.undoPairRelease(b);
      if (b.status === 'granted') this.promote({ carParkId: b.carParkId, date: b.date, part: b.part, ...(b.slotId ? { slotId: b.slotId } : {}) });
    }
  }

  /** A booking: replaces the pending one of the same request and day, marks a reused release. */
  saveBooking(b: Booking): Booking {
    let booking = b;
    if (b.requestId) {
      const pending = this.bookingsOf(b.employeeId).find((x) => x.id !== b.id && x.requestId === b.requestId && x.date === b.date && (x.status === 'requested' || x.status === 'waitlisted'));
      if (pending) {
        booking = { ...b, id: pending.id };
        if (pending.id !== b.id) this.db.remove('bookings', b.id);
      }
    }
    booking = this.withVersion(booking);
    this.db.put('bookings', booking);
    if (booking.releaseId && booking.status === 'granted') {
      const rel = this.db.get('releases', booking.releaseId);
      if (rel) this.db.put('releases', { ...rel, rebookedBy: booking.id });
    }
    if (booking.status === 'granted') this.pairRelease(booking);
    return booking;
  }

  /**
   * B3 (QW2, Cyprien 10 Dec): a permit holder's day at another site releases their own space that
   * day in the same step as the ask (the usual release, credit included), so the home round can give
   * it to someone else. The two are a pair: while the other-site day is undecided the release is not
   * handed out (`pairUndecided`, left out of `ctx()`); a day not granted takes the release back
   * (`settlePairs`), so the holder keeps their space.
   */
  pairAsked(r: ParkingRequest): void {
    if (!r.pairRelease) return;
    for (const d of r.dates ?? []) {
      const b = this.bookingsOf(r.employeeId).find((x) => x.requestId === r.id && x.date === d && x.status !== 'cancelled');
      this.pairRelease(b ?? { employeeId: r.employeeId, date: d, part: r.part ?? 'full', ...(r.slotId ? { slotId: r.slotId } : {}), requestId: r.id, status: 'requested' } as Booking);
    }
    this.settlePairs(r.id);
  }

  private pairRelease(b: Booking): void {
    const r = b.requestId ? this.db.get('requests', b.requestId) : undefined;
    const g = r?.pairRelease ? this.db.get('grants', r.pairRelease.grantId) : undefined;
    if (!r || !g?.carParkId || !activeOn(g, b.date)) return;
    const fields = { part: b.part, ...(b.slotId ? { slotId: b.slotId } : {}) };
    const have = this.db.all('releases').find((x) => x.grantId === g.id && x.date === b.date && !x.undoneAt && slotsOverlap(this.config, x, fields));
    if (!have) this.db.put('releases', { id: this.db.nextId('L-W'), grantId: g.id, employeeId: b.employeeId, carParkId: g.carParkId, date: b.date, ...fields, createdAt: this.now, pairedWith: r.id } satisfies Release);
    // Granted after the home round ran: the space goes to whoever waits for that day.
    if (b.status === 'granted' && (!have || have.pairedWith === r.id) && this.dailyRoundRan(b.date, g.carParkId)) this.promote({ carParkId: g.carParkId, date: b.date, ...fields });
  }

  /** B3 (QW2): a pair release whose other-site day is not decided yet: the space stays the holder's for now. */
  pairUndecided(rel: Release): boolean {
    if (!rel.pairedWith || rel.undoneAt) return false;
    const r = this.db.get('requests', rel.pairedWith);
    if (!r) return false;
    return !this.bookingsOf(r.employeeId).some((b) => b.requestId === r.id && b.date === rel.date && b.status === 'granted');
  }

  /**
   * B3 (QW2): pair releases whose other-site day ended without a space (refused, waitlisted,
   * cancelled) go back to the holder, unless the space was already rebooked.
   */
  settlePairs(requestId?: string): void {
    const rels = requestId ? (this.db.by('releases', 'pairedWith', (x) => x.pairedWith).get(requestId) ?? []) : this.db.all('releases').filter((x) => x.pairedWith);
    for (const rel of rels) {
      if (rel.undoneAt || rel.rebookedBy) continue;
      const r = this.db.get('requests', rel.pairedWith!);
      const days = r ? this.bookingsOf(r.employeeId).filter((b) => b.requestId === r.id && b.date === rel.date) : [];
      if (days.some((b) => b.status === 'granted')) continue;
      const waiting = !!r && (r.status === 'submitted' || r.status === 'needsCheck' || r.status === 'draft') && days.every((b) => b.status === 'requested');
      if (!waiting) this.db.put('releases', { ...rel, undoneAt: this.now });
    }
  }

  /** B3 (QW2): the other-site day is cancelled: its release goes back while nobody rebooked the space (else it stays given). */
  undoPairRelease(b: Booking): void {
    if (!b.requestId) return;
    for (const rel of this.db.all('releases').filter((x) => x.pairedWith === b.requestId && x.date === b.date && !x.undoneAt && !x.rebookedBy)) this.db.put('releases', { ...rel, undoneAt: this.now });
  }

  /** A space came free on a day or for a period: the first person waiting gets it. */
  promote(freed: { carParkId: string; poolId?: string; date?: IsoDate; part?: Booking['part']; from?: IsoDate; slotId?: string }): void {
    const requests = this.db.all('requests').filter((r) => r.status === 'waitlisted');
    // The person is read at the home they will have on the freed day (an approved move dated by then counts).
    const res = engine.promoteWaitlist(freed, requests, this.ctx(requests, freed.date ?? freed.from));
    if (!res) return;
    if (!this.db.get('requests', res.request.id)) return void res.bookings.forEach((b) => this.saveBooking(b));
    this.apply(res);
    // A4-08: the daily round's waitlist shows where the freed day went.
    const round = res.request.roundId ? this.db.get('rounds', res.request.roundId) : undefined;
    if (round && freed.date) this.db.put('rounds', roundWithPromoted(round, res.request.id, freed.date));
  }

  // --- leavers (T13) -----------------------------------------------------------------------------

  /**
   * Applies a leaver's last day (`employment.to`): grants end, later bookings are cancelled, open
   * requests close or shorten, and each space or day freed goes to the first person waiting.
   * Idempotent: runs after a leave date is set, after an upload, and after a round is published
   * (a permit granted past the last day ends at once and its space moves on).
   */
  settleLeaver(employeeId: EmployeeId, by = 'system'): LeaverEffects {
    const e = this.employee(employeeId);
    const fx = engine.leaverEffects(e, this.leaverState(e.id), this.now, this.today(), by, this.config.carpool);
    for (const g of fx.grants) this.db.put('grants', g);
    for (const c of fx.crews) this.db.put('crews', c);
    for (const b of fx.bookings) this.db.put('bookings', b);
    for (const r of fx.requests) this.db.put('requests', r);
    // Spaces first (a permit from the day after), then days, as R1 hands on a cancelled day.
    for (const f of fx.freed) this.promote(f);
    return fx;
  }

  /** What a leaver's last day reads: their own data, and every grant (a driver's passengers hold theirs). */
  leaverState(employeeId: EmployeeId) {
    return { grants: this.db.all('grants'), requests: this.requestsOf(employeeId), bookings: this.bookingsOf(employeeId), crews: this.db.all('crews') };
  }

  /** Every leaver whose last day is set: after a publish or an upload. */
  settleLeavers(by = 'system'): LeaverEffects[] {
    return this.db
      .all('employees')
      .filter((e) => e.employment?.to)
      .map((e) => this.settleLeaver(e.id, by))
      .filter((x) => x.grants.length || x.requests.length || x.bookings.length || x.crews.length);
  }

  // --- daily rounds ------------------------------------------------------------------------------

  /** 10 Dec: the daily policy of a car park (its site's, else the occasional offer's). */
  dailyPolicy(carParkId?: string): RoundPolicy | undefined {
    return dailyPolicyOf({ offers: this.db.all('offers'), policies: this.db.all('roundPolicies'), carParks: this.db.all('carParks') }, carParkId);
  }

  /** 10 Dec: when a car park's daily round runs, and until when its leftover days are first come. */
  dailyTimes(carParkId?: string): DailyTimes {
    return dailyTimesOf(this.dailyPolicy(carParkId), this.config);
  }

  /** When the daily round of a day at a car park runs (the working day before, at its policy's time). */
  dailyRunAt(date: IsoDate, carParkId?: string): string {
    return at(previousWorkingDay(date, this.holidays), this.dailyTimes(carParkId).runsAt);
  }

  /**
   * Cyprien 14 Dec: the person passes the daily policy's quota-exempt tier or a tier above it, for
   * a car park (default: the first daily car park of their site). Their day requests have no quota.
   */
  quotaExempt(emp: EmployeeId, carParkId?: string): boolean {
    const e = this.db.get('employees', emp);
    const cp = carParkId ?? this.dailyCarParks().find((id) => this.db.get('carParks', id)?.siteId === e?.siteId) ?? this.dailyCarParks()[0];
    const policy = this.dailyPolicy(cp);
    if (!policy?.quotaExemptUpToTierId) return false;
    const subject = this.subject(emp);
    return quotaExemptOf(policy, (c) => engine.evaluate(c, subject).pass);
  }

  dailyCarParks(): string[] {
    const occ = dailyOfferOf(this.db.all('offers'));
    // T16: a company being onboarded may have the offer before its tier policy.
    if (!occ) return [];
    const pools = this.db.all('pools');
    return occ.carParkIds.filter((cp) => pools.some((p) => p.carParkId === cp && p.category === 'occasional') && this.db.get('carParks', cp)?.kind === 'owned' && !!this.dailyPolicy(cp));
  }

  dailyRoundId(date: IsoDate, carParkId: string) {
    return carParkId === this.mainCarParkId ? `${DAILY_PREFIX}${date}` : `${DAILY_PREFIX}${date}-${carParkId}`;
  }

  /** The daily round of a day and car park, made when first needed. */
  dailyRound(date: IsoDate, carParkId: string): Round {
    const id = this.dailyRoundId(date, carParkId);
    const have = this.db.get('rounds', id);
    if (have) return have;
    const occ = dailyOfferOf(this.db.all('offers')) ?? this.db.all('offers').find((o) => o.type === 'occasional')!;
    const base = this.dailyPolicy(carParkId)!;
    // Tiers draw from pool purposes on the round's car park (K1): no pool ids to rewrite per car park.
    // Each day and car park draws its own lottery, from a seed stored on the round.
    const policy = { ...clone(base), lotterySeed: engine.seedForRound(id, base.lotterySeed) };
    const runDay = previousWorkingDay(date, this.holidays);
    const runsAt = at(runDay, this.dailyTimes(carParkId).runsAt);
    const cp = this.db.get('carParks', carParkId);
    const round: Round = {
      id,
      kind: 'daily',
      offerId: occ.id,
      name: L(`Daily round, ${dayName(date).en}${carParkId === this.mainCarParkId ? '' : ` (${cp?.name ?? carParkId})`}`, `Tour quotidien, ${dayName(date).fr}${carParkId === this.mainCarParkId ? '' : ` (${cp?.name ?? carParkId})`}`, `Tägliche Runde, ${dayName(date).de ?? dayName(date).fr}${carParkId === this.mainCarParkId ? '' : ` (${cp?.name ?? carParkId})`}`, `Turno giornaliero, ${dayName(date).it ?? dayName(date).fr}${carParkId === this.mainCarParkId ? '' : ` (${cp?.name ?? carParkId})`}`),
      carParkIds: [carParkId],
      // Sites (10 Dec): every round names its site; a daily round is one car park of it.
      ...(cp?.siteId ? { siteId: cp.siteId } : {}),
      opensAt: at(addDays(date, -30), '00:00'),
      closesAt: runsAt,
      runsAt,
      covers: { from: date, to: date },
      status: 'open',
      policy,
      capacity: 0,
      overrides: [],
    };
    round.capacity = occasionalFree(date, [carParkId], this.ctx());
    return this.db.put('rounds', round);
  }

  /** An open daily round for the next working day at every car park that has one. */
  ensureDailyRounds(): void {
    for (const cp of this.dailyCarParks()) {
      let next = nextWorkingDay(this.today(), this.holidays);
      while (ms(this.dailyRunAt(next, cp)) <= ms(this.now)) next = nextWorkingDay(next, this.holidays);
      this.dailyRound(next, cp);
    }
  }

  /** Whether the daily round of a day has run (requests for it are then first come). */
  dailyRoundRan(date: IsoDate, carParkId: string): boolean {
    // ST10b: the day's daily rounds (one slice), not a load per car park.
    const id = this.dailyRoundId(date, carParkId);
    const r = (this.db.by('rounds', 'day', dailyDayKey).get(date) ?? []).find((x) => x.id === id);
    if (r) return r.status === 'published';
    return ms(this.now) >= ms(this.dailyRunAt(date, carParkId));
  }

  /** B3 (QW2): whether a round has a permit holder's day at another site among its requests. */
  holdsPairAsk(round: Round): boolean {
    return this.roundRequests(round).some((r) => !!r.pairRelease);
  }

  roundRequests(round: Round): ParkingRequest[] {
    return (this.db.by('requests', 'round', (r) => r.roundId).get(round.id) ?? []).filter((r) => r.status !== 'cancelled' && r.status !== 'expired');
  }

  /**
   * Runs a round without saving it (T2): on-time requests through the engine, open appeals left
   * out, late requests unranked at the end (`result.late`), and an id naming the outcome so
   * publish applies exactly what the desk saw.
   */
  computeRound(round: Round): RoundResult {
    const { onTime, late } = roundEntrants(round, this.roundRequests(round));
    // People as they will live on the round's first day: a move approved for that day or before counts.
    const on = round.covers.from;
    const ctx = this.roundCtx(round, [...onTime, ...late], on);
    const result = round.kind === 'daily' ? engine.runDailyRound(round.covers.from, round, onTime, ctx) : engine.runTieredRound(round, onTime, ctx);
    const offer = this.db.get('offers', round.offerId);
    const placed = new Set([...result.tiers.flatMap((t) => t.placements.map((p) => p.employeeId)), ...result.waitlist.map((p) => p.employeeId)]);
    const lateOk = late.filter((r) => !placed.has(r.employeeId) && (!offer || engine.evaluate(offer.eligibility, this.subject(r.employeeId, r, on)).pass));
    const unique = [...new Map(lateOk.map((r) => [r.employeeId, r])).values()];
    const late_: Placement[] = unique.map((r, i) => {
      const rank = result.waitlist.length + i + 1;
      return { employeeId: r.employeeId, requestId: r.id, tierId: null, rank, key: r.createdAt, granted: false, note: 'late', sentence: lateSentence(rank) };
    });
    const out: RoundResult = { ...result, ...(round.kind === 'daily' ? {} : { late: late_ }) };
    return { ...out, simulationId: simulationIdOf(round, out) };
  }

  /**
   * The occasional pool spaces a daily round hands out: free at run time, not counting the
   * bookings its own requests are waiting with (they hold no space yet; counting them left the
   * 15:00 run with 0 spaces while the round page showed 22).
   */
  dailyPoolFree(round: Round): number {
    const ids = new Set(this.roundRequests(round).map((r) => r.id));
    const ctx = this.ctx();
    const bookings = ctx.bookings.filter((b) => !((b.status === 'requested' || b.status === 'waitlisted') && (b.roundId === round.id || (b.requestId && ids.has(b.requestId)))));
    return occasionalFree(round.covers.from, round.carParkIds, { ...ctx, bookings });
  }

  /** Runs a round and keeps the result (yearly: simulated until published). */
  runRound(round: Round): Round {
    if (round.status === 'published') conflict('published', 'A published round cannot run again');
    // A daily round hands out the occasional spaces left at run time; the engine adds released days.
    if (round.kind === 'daily') round = { ...round, capacity: this.dailyPoolFree(round) };
    const result = this.computeRound(round);
    // T13: a permit granted past a leaver's last day ends then, and the space goes down the new waitlist.
    this.settleLeavers();
    this.db.put('roundHistory', { id: round.id, previous: round.result ?? null });
    const next: Round = { ...round, result, status: 'simulated' };
    return this.db.put('rounds', next);
  }

  /** The pre-publish check of a round, for its stored result or the one about to be published. */
  prepublish(round: Round, result: RoundResult | undefined = round.result): PrepublishCheck {
    // ST10b: the round's requests and its offer's (requests outside the round), their people in one load.
    const requests = [...new Map([...this.db.sliceMany('requests', 'round', (r) => r.roundId, [round.id]), ...this.db.sliceMany('requests', 'offer', (r) => r.offerId, [round.offerId])].map((r) => [r.id, r])).values()];
    this.db.getMany('employees', [...new Set(requests.map((r) => r.employeeId))]);
    return prepublishCheck(round, requests, (id) => {
      const e = this.db.get('employees', id);
      return e ? this.nameOf(e) : id;
    }, result, this.db.all('crews'), (id) => {
      // R1 (D-07b): homes that may change a tier: doubtful pins, moves and corrections waiting.
      const changes = this.db.all('addressChanges').filter((c) => c.employeeId === id);
      return homeDoubtOf(this.db.get('employees', id)?.home, changes);
    }, this.today());
  }

  /**
   * Publishes a round (T2). With a `simulationId` it re-runs the capacity, tiers and overrides
   * the desk simulated and applies that outcome; if anything changed since, 409 (simulate
   * again). Without one it publishes the stored result (the clock's daily rounds). Open appeals
   * and other requests are never touched; late requests end the waitlist in arrival order.
   */
  publishRound(round: Round, body: PublishBody = {}, by = 'system'): Round {
    if (round.status === 'published') conflict('published', 'The round is already published');
    // R6 (N-13): a desk user publishing signs the results news (the clock's daily rounds: Pendular).
    const signed = by !== 'system' ? { publishedBy: by } : {};
    if (by !== 'system') this.db.put('rounds', { ...round, ...signed });
    let ran: Round;
    if (body.simulationId) {
      const trial: Round = { ...round, ...(body.capacity !== undefined ? { capacity: body.capacity } : {}), ...(body.policy ? { policy: { ...body.policy, id: round.policy.id } } : {}), ...(body.overrides ? { overrides: body.overrides } : {}) };
      const result = this.computeRound(trial);
      if (result.simulationId !== body.simulationId) conflict('simulationChanged', 'Requests or the car park changed since this simulation: simulate again before publishing');
      ran = { ...trial, result };
    } else {
      ran = round.result?.simulationId ? round : round.kind === 'daily' && !round.result ? this.runRound(round) : { ...round, result: this.computeRound(round) };
    }
    const result = ran.result!;
    const { onTime, late } = roundEntrants(ran, this.roundRequests(ran));
    // Late requests: on the late list they are waitlisted at the end; not eligible ones are refused
    // by the engine like any other; a second request of someone the round already decides is closed.
    const placedPeople = new Set([...result.tiers.flatMap((t) => t.placements.map((p) => p.employeeId)), ...result.waitlist.map((p) => p.employeeId)]);
    const lateIds = new Set((result.late ?? []).map((p) => p.requestId));
    const seen = new Set<string>();
    const duplicates: ParkingRequest[] = [];
    const lateIn: ParkingRequest[] = [];
    for (const r of late) {
      if (lateIds.has(r.id)) lateIn.push(r);
      else if (placedPeople.has(r.employeeId) || onTime.some((x) => x.employeeId === r.employeeId) || seen.has(r.employeeId)) duplicates.push(r);
      else lateIn.push(r);
      seen.add(r.employeeId);
    }
    const reqs = [...onTime, ...lateIn];
    const toPublish: Round = { ...ran, result: { ...result, waitlist: [...result.waitlist, ...(result.late ?? [])] } };
    // Refusals re-check eligibility: same home as the result (the round's first day), so the reason matches.
    for (const res of engine.publishRound(toPublish, reqs, this.ctx(reqs, ran.covers.from))) {
      this.apply(res, 'system', { keepOtherRequests: true });
      if (ran.kind === 'daily') this.settleDayBookings(res.request, ran.id);
    }
    for (const r of duplicates) {
      const sentence = DUPLICATE_LATE;
      this.db.put('requests', { ...r, roundId: ran.id, status: 'refused', inbox: [], decision: { at: this.now, by: 'system', outcome: 'refused', sentence }, history: [...r.history, { at: this.now, by: 'system', kind: 'decided', status: 'refused', text: sentence.en, sentence }] });
    }
    // R6 (N-15): last year's permits carried over while this round was a draft end now.
    if (ran.kind !== 'daily') this.endCarryOver(ran);
    // T13: a permit granted past a leaver's last day ends then, and the space goes down the new waitlist.
    this.settleLeavers();
    this.db.put('roundHistory', { id: round.id, previous: round.result ?? null });
    const published = this.db.put('rounds', { ...ran, ...signed, status: 'published', publishedAt: this.now });
    this.fillFreePermits(published);
    return published;
  }

  /**
   * ST1 (Cyprien 15 Dec): waiting lists close before the day starts (slot start, or the company's
   * `waitlistClosesAt` the day before). Waitlisted day requests whose days all closed expire; their
   * bookings still waiting are cancelled. Returns what closed, for the notice (advanceClock).
   */
  closeWaitlists(): ReturnType<typeof engine.closeWaitlists>['closed'] {
    const waiting = this.db.by('requests', 'status', (r) => r.status).get('waitlisted') ?? [];
    const res = engine.closeWaitlists(waiting, (r) => this.bookingsOf(r.employeeId).filter((b) => b.requestId === r.id), this.now, this.config);
    for (const b of res.bookings) this.db.put('bookings', b);
    for (const r of res.requests) this.db.put('requests', r);
    return res.closed;
  }

  /**
   * Cyprien 15 Dec: a day the daily round did not grant leaves "waiting for the round": waitlisted, it
   * waits as `waitlisted` (no quota used); refused, it is cancelled. Before, the booking stayed
   * `requested` and counted against the monthly quota for ever.
   */
  private settleDayBookings(r: ParkingRequest, roundId: string): void {
    if (r.status === 'granted') return;
    const status: Booking['status'] = r.status === 'waitlisted' ? 'waitlisted' : 'cancelled';
    for (const b of this.bookingsOf(r.employeeId)) {
      if (b.requestId === r.id && b.roundId === roundId && b.status === 'requested') this.db.put('bookings', { ...b, status });
    }
  }

  /**
   * Cyprien 13 Dec: a published yearly round with spaces left hands them down its waitlist: on-time
   * requests first, then late ones in arrival order (late requests come after anyone who asked on time,
   * but do not wait while a space stays empty). Runs at publish and when a late request arrives.
   */
  fillFreePermits(round: Round): void {
    if (round.kind === 'daily' || round.status !== 'published') return;
    const day = [round.covers.from, this.today()].sort().at(-1)!;
    if (day > round.covers.to) return;
    const carParkIds = roundCarParkIds(round, { carParks: this.db.all('carParks') });
    const pools = this.db.all('pools').filter((p) => carParkIds.includes(p.carParkId) && poolPurposeOf(p) === 'yearly' && holdsCars(p));
    const waiting = () => this.roundRequests(round).filter((r) => r.status === 'waitlisted').length;
    for (const pool of pools) {
      const held = this.db.all('grants').filter((g) => isPermitGrant(g) && (g.poolId ? g.poolId === pool.id : g.carParkId === pool.carParkId && pools.filter((x) => x.carParkId === pool.carParkId).length === 1) && grantStateOn(g, day) !== 'ended' && g.from <= round.covers.to).length;
      for (let free = pool.spaces - held; free > 0; free--) {
        const before = waiting();
        if (!before) return;
        this.promote({ carParkId: pool.carParkId, poolId: pool.id, from: day });
        if (waiting() === before) break;
      }
    }
  }

  /**
   * R6 (N-15, Cyprien's recommendation in the brief): from the first day of a yearly period whose
   * round is still a draft, a holder of last year's permit of the same offer with a request waiting
   * in that round keeps their space day by day, at last year's fee, until the round is published.
   * The grant runs to the next working day, so Today and Tomorrow show the space.
   */
  carryOverPermits(): void {
    const today = this.today();
    const until = nextWorkingDay(today, this.holidays);
    for (const round of this.db.all('rounds')) {
      if (round.kind === 'daily' || round.status === 'published' || round.covers.from > today || round.covers.to < today) continue;
      const eve = addDays(round.covers.from, -1);
      const waiting = new Set(this.roundRequests(round).filter((r) => r.status === 'submitted' || r.status === 'needsCheck' || r.status === 'waitlisted').map((r) => r.employeeId));
      if (!waiting.size) continue;
      for (const g of this.db.all('grants')) {
        if (g.offerId !== round.offerId || g.kind !== 'permit' || g.endedOn || !waiting.has(g.employeeId)) continue;
        const carried = g.carriedOver?.roundId === round.id;
        if (!carried && g.to !== eve) continue;
        if (g.to >= until) continue;
        this.db.put('grants', { ...g, to: until, carriedOver: g.carriedOver ?? { roundId: round.id, since: g.to } });
      }
    }
  }

  /** R6 (N-15): publishing ends the carried-over permits: the day before the new permit, else at the end of today. */
  private endCarryOver(round: Round): void {
    const today = this.today();
    for (const g of this.db.all('grants')) {
      if (g.carriedOver?.roundId !== round.id) continue;
      const next = this.db.all('grants').find((x) => x.id !== g.id && x.employeeId === g.employeeId && x.offerId === round.offerId && !x.carriedOver && x.from > g.carriedOver!.since);
      const last = next ? addDays(next.from, -1) : today;
      const endedOn = g.endedOn && g.endedOn < last ? g.endedOn : last;
      this.db.put('grants', { ...g, endedOn, endedAt: this.now });
    }
  }

  /** Moves the demo clock and runs what fell due: daily rounds (published at once), yearly rounds (simulated). */
  setClock(now: string): string[] {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/.test(now) || Number.isNaN(ms(now))) badRequest('now must be an ISO date time with offset, e.g. 2026-12-09T15:00:00+01:00');
    const from = this.today();
    const before = ms(this.now);
    const dayBefore = localDate(this.now);
    this.db.meta.now = now;
    this.db.touchMeta();
    const ran: string[] = [];
    // T7: a scheduled offer version takes over on its first day, before that day's rounds run.
    this.promoteOfferVersions();
    // The rounds of every working day the clock passes exist, then the due ones run in order.
    const next = nextWorkingDay(localDate(now), this.holidays);
    for (const cp of this.dailyCarParks()) {
      for (let d = from; d <= next; d = addDays(d, 1)) if (isWorkingDay(d, this.holidays) && ms(this.dailyRunAt(d, cp)) > before) this.dailyRound(d, cp);
    }
    const due = this.db
      .all('rounds')
      .filter((r) => (r.status === 'open' || (r.kind === 'daily' && r.status === 'simulated')) && ms(r.runsAt) <= ms(now))
      // B3 (QW2): at the same time, rounds holding a permit holder's day at another site run first,
      // so the holder's home round knows whether their released space is free to give.
      .sort((a, b) => ms(a.runsAt) - ms(b.runsAt) || Number(this.holdsPairAsk(b)) - Number(this.holdsPairAsk(a)));
    for (const r of due) {
      if (r.kind === 'daily') this.publishRound(r.status === 'simulated' ? r : this.runRound(r));
      else this.runRound(r);
      ran.push(r.id);
    }
    // P3: conditions whose end date came without the document end their grant.
    settleConditions(this);
    // Cyprien 14 Dec: closures coming up are checked again, so no day of them ends over capacity.
    if (localDate(now) !== dayBefore) closuresOf(this).topUp();
    this.ensureDailyRounds();
    // 10 Dec: a site whose yearly round was published or never had one gets its next round.
    ensureYearlyRounds(this);
    // R6 (N-15): the period started on a draft round: last year's holders keep their space meanwhile.
    this.carryOverPermits();
    return ran;
  }

  /**
   * Requests of a person this month for days of an offer (the occasional one by default), and the
   * quota that applies. R1: counted per offer, or per quota group when offers share one.
   */
  quota(emp: EmployeeId, month: string, offerId?: string): { perMonth: number | null; used: number; overQuota: QuotaRule['overQuota']; groupId?: string; increase?: QuotaStatus['increase'] } {
    const offers = this.db.all('offers');
    const occ = offers.find((o) => o.type === 'occasional');
    const offer = (offerId ? offers.find((o) => o.id === offerId) : undefined) ?? occ;
    const config = companyConfigOf(this.db.meta.company);
    // X0: a configured quota group wins over the offer's own quota (quotaRuleOf).
    const rule = offer ? quotaRuleOf(offer, config) : undefined;
    // Cyprien 10 Dec: the offer's quota rules by condition (PT subsidy holders, carpool passengers...) come first.
    const base = offer ? personQuotaOf(offer, config, (c) => engine.evaluate(c, this.subject(emp)).pass) : null;
    // P4: a granted quota increase running this month raises it.
    const increase = rule ? increaseFor(this.requestsOf(emp), emp, rule.countKey, month) : undefined;
    // Cyprien 14 Dec: no quota for the daily policy's exempt tiers.
    const perMonth = this.quotaExempt(emp) ? null : withIncrease(base, increase);
    const group = rule?.countKey;
    const groupOf = new Map(offers.map((o) => [o.id, quotaRuleOf(o, config).countKey]));
    // A booking counts for the offer of its request; a booking without one (seeded days) is an occasional day.
    const inGroup = (b: Booking) => {
      const via = b.requestId ? this.db.get('requests', b.requestId)?.offerId : occ?.id;
      return !group || (via ? groupOf.get(via) === group : false);
    };
    // Granted days and days waiting for a round; days already over the quota wait for the desk and do not count twice.
    // B3 (Y6): each day counts its slot's weight (Company configuration: a half day 0.5).
    // M1: a permit holder's day at another site counts like any day (Cyprien, 11 Dec).
    // A day waiting for a round counts only while that round has not been published (older states kept
    // days the round did not grant as `requested`). JM task 2 (O4): a work day is outside the monthly days.
    const waiting = (b: Booking) => b.status === 'requested' && !!b.roundId && this.db.get('rounds', b.roundId)?.status !== 'published';
    const used = this.bookingsOf(emp).filter((b) => !b.visitor && !b.work && monthOf(b.date) === month && (b.status === 'granted' || waiting(b)) && inGroup(b)).reduce((a, b) => a + weightOf(this.config, b), 0);
    return { perMonth, used, overQuota: rule?.overQuota ?? 'deskApproval', ...(rule?.source === 'group' ? { groupId: rule.countKey } : {}), ...(increase && perMonth !== base ? { increase } : {}) };
  }
}

/** A late request from someone the round already decides on another request. */
const DUPLICATE_LATE = {
  fr: 'Clôturée : vous aviez déjà une demande dans ce tour, c’est elle qui a été décidée.',
  en: 'Closed: you already had a request in this round, and that one was decided.',
  de: 'Abgeschlossen: Sie hatten bereits einen Antrag in dieser Runde, über diesen wurde entschieden.',
  it: 'Chiusa: aveva già una richiesta in questo turno, ed è quella che è stata decisa.',
};

/** "Your request came after the round closed: end of the waitlist, position n." */
function lateSentence(rank: number) {
  return {
    fr: `Votre demande est arrivée après la clôture du tour : elle est en fin de liste d’attente, position ${rank}.`,
    en: `Your request came after the round closed: it is at the end of the waitlist, position ${rank}.`,
    de: `Ihr Antrag kam nach Abschluss der Runde: Er steht am Ende der Warteliste, Position ${rank}.`,
    it: `La sua richiesta è arrivata dopo la chiusura del turno: è in fondo alla lista d’attesa, posizione ${rank}.`,
  };
}

/** Names an outcome: the same inputs give the same id, any change of who gets what changes it. */
export function simulationIdOf(round: Round, result: RoundResult): string {
  const parts = [
    round.id,
    String(round.capacity),
    ...result.tiers.flatMap((t) => t.placements.map((p) => `${t.tierId}:${p.employeeId}:${p.requestId}:${p.granted ? 1 : 0}:${p.poolId ?? ''}:${p.carParkId ?? ''}`)),
    'w',
    ...result.waitlist.map((p) => `${p.employeeId}:${p.rank}`),
    'l',
    ...(result.late ?? []).map((p) => `${p.employeeId}:${p.requestId}`),
  ];
  return `sim-${hash32(parts.join('|')).toString(36)}`;
}

/** FNV-1a, 32 bits. */
function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
