/**
 * The parking API's core: the state, who is calling, and the operations several routes share
 * (applying a process result, daily rounds, running and publishing rounds, the demo clock).
 * No HTTP here and no Node API.
 */
import type { ProcessContext, ProcessResult, RuleSubject } from '@pareto/parking';
import type { Fixtures } from '@pareto/parking/fixtures';
import type {
  Booking,
  DeskUser,
  Employee,
  EmployeeId,
  Grant,
  IsoDate,
  LedgerLine,
  Offer,
  ParkingRequest,
  RequestStatus,
  Round,
  RuleField,
} from '@pareto/parking/types';
import { DEMO_USER_HEADER } from '@pareto/parking/contract';
import { Db } from './state.js';
import { buildSeed } from './seed.js';
import type { Store } from './store/store.js';
import type { CommuteSource, Geocoder } from './sources.js';
import { activeOn, engine, occasionalFree } from './domain/engine.js';
import { L, addDays, at, clone, dayName, isWorkingDay, localDate, monthOf, ms, nextWorkingDay, previousWorkingDay } from './util.js';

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

export type Who = { kind: 'desk'; user: DeskUser } | { kind: 'employee'; employee: Employee } | { kind: 'anonymous' };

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
export const isPermitGrant = (g: Grant) => g.kind === 'permit' || g.kind === 'carpoolPermit';

/** The car parks that run a daily round: those of the occasional offer with an occasional pool. */
const DAILY_PREFIX = 'round-daily-';

export interface ServiceOptions {
  store: Store;
  geocoder: Geocoder;
  commutes: CommuteSource;
}

export class Service {
  db: Db;
  private ledgerCache = new Map<string, LedgerLine[]>();
  private ledgerVersion = -1;

  constructor(
    readonly fx: Fixtures,
    readonly opts: ServiceOptions,
    db?: Db,
  ) {
    this.db = db ?? new Db(buildSeed(fx));
    if (!db) this.ensureDailyRounds();
  }

  /** Back to the seed; the store is told by the caller (it is async). */
  reset(): void {
    this.db = new Db(buildSeed(this.fx));
    this.ensureDailyRounds();
    this.db.commit();
  }

  get now() {
    return this.db.meta.now;
  }
  today(): IsoDate {
    return localDate(this.db.meta.now);
  }
  get settings() {
    return this.db.meta.company.settings;
  }
  get holidays() {
    return this.db.meta.holidays;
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

  /** Desk changes: the mobility manager; HR and finance read only. Returns who to write in history. */
  deskWrite(w: Who): string {
    if (w.kind === 'anonymous') throw new HttpError(401, 'noUser', `${DEMO_USER_HEADER} must name a desk user to change anything`);
    if (w.kind === 'employee') throw new HttpError(403, 'deskOnly', 'This is for the mobility desk');
    if (w.user.readOnly) throw new HttpError(403, 'readOnly', `${w.user.name} has read-only access`);
    return w.user.id;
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

  /** The employee's grants, plus carpool permits of a crew they belong to (W2 writes one grant per crew, on the requester). */
  grantsOf(emp: EmployeeId): Grant[] {
    const own = this.db.by('grants', 'employee', (g) => g.employeeId).get(emp) ?? [];
    const crews = this.db.by('grants', 'crewMember', (g) => g.crew ?? []).get(emp) ?? [];
    return [...own, ...crews.filter((g) => g.employeeId !== emp)];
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

  /** What a rule can read about a person (the engine's subjectFor), with a request's declared fields. */
  subject(emp: EmployeeId, req?: ParkingRequest): RuleSubject {
    const employee = this.employee(emp);
    return engine.subjectFor({ employee, commute: this.commuteOf(employee), grants: this.activeGrants(emp), offers: this.db.all('offers'), requests: this.requestsOf(emp), ...(req ? { request: req } : {}) });
  }

  ctx(forRequests?: ParkingRequest[]): ProcessContext {
    const byId = new Map((forRequests ?? []).map((r) => [r.employeeId, r]));
    return {
      now: this.now,
      settings: this.settings,
      offers: this.db.all('offers'),
      carParks: this.db.all('carParks'),
      pools: this.db.all('pools'),
      grants: this.db.all('grants'),
      bookings: this.db.all('bookings'),
      releases: this.db.all('releases'),
      groups: this.db.all('exclusivityGroups'),
      subject: (emp) => this.subject(emp, byId.get(emp)),
    };
  }

  /** Ledger lines of a month, cached until the state changes. */
  ledger(month: string): LedgerLine[] {
    if (this.ledgerVersion !== this.db.version) {
      this.ledgerCache.clear();
      this.ledgerVersion = this.db.version;
    }
    let lines = this.ledgerCache.get(month);
    if (!lines) {
      lines = engine.ledgerForMonth(month, this.ctx(), this.db.all('employees'));
      this.ledgerCache.set(month, lines);
    }
    return lines;
  }

  // --- applying results --------------------------------------------------------------------------

  /** Stores a process result: the request, new grants (ending what they replace), bookings. */
  apply(res: ProcessResult, by = 'system'): ParkingRequest {
    const r = res.request;
    this.db.put('requests', r);
    for (const g of res.grants) {
      const offer = this.db.get('offers', g.offerId);
      if (offer) {
        const groups = this.db.all('exclusivityGroups').filter((x) => x.rule === 'oneOf');
        // Grants clash over the new grant's period; a live request in the group is replaced whatever period it asks for
        // (taking the PT subsidy now withdraws next year's permit request).
        // A carpool crew shares one space: every partner gives up their own permit or subsidy too.
        const people = [...new Set([g.employeeId, ...(g.crew ?? [])])];
        const conflicts = people.flatMap((emp) => {
          const live = this.requestsOf(emp).filter((x) => x.id !== r.id && isLive(x));
          return [
            ...engine.exclusivityConflicts(offer, groups, this.grantsOf(emp).filter((x) => x.id !== g.id && (x.endedOn ?? x.to) >= g.from), [], { from: g.from, to: g.to }),
            ...engine.exclusivityConflicts(offer, groups, [], live, { from: g.from, to: live.reduce((m, x) => (x.period?.to && x.period.to > m ? x.period.to : m), g.to) }),
          ];
        });
        for (const c of conflicts) {
          const old = c.grantId ? this.db.get('grants', c.grantId) : undefined;
          // The old grant runs until the day before the new one starts (never, if it had not started).
          if (old && !old.endedOn) this.db.put('grants', { ...old, endedOn: addDays(g.from, -1) });
          const other = c.requestId ? this.db.get('requests', c.requestId) : undefined;
          if (other && isLive(other)) this.db.put('requests', { ...other, status: 'cancelled', inbox: [], history: [...other.history, { at: this.now, by, kind: 'cancelled', status: 'cancelled', text: `Replaced by ${r.id}` }] });
        }
      }
      this.db.put('grants', g);
    }
    for (const g of res.ended ?? []) this.db.put('grants', g);
    for (const rel of res.releases ?? []) this.db.put('releases', rel);
    for (const b of res.bookings) this.saveBooking(b);
    return r;
  }

  /** Gives back what a request holds from today: permits end, future days are cancelled, waitlists move up. */
  takeBack(r: ParkingRequest): void {
    const today = this.today();
    for (const g of this.grantsOf(r.employeeId).filter((x) => x.requestId === r.id && !x.endedOn && x.to >= today)) {
      // Given back from today: the last day held is yesterday (never, for a grant not started yet).
      this.db.put('grants', { ...g, endedOn: addDays(g.from > today ? g.from : today, -1) });
      if (isPermitGrant(g) && g.carParkId) this.promote({ carParkId: g.carParkId, ...(g.poolId ? { poolId: g.poolId } : {}) });
    }
    for (const b of this.bookingsOf(r.employeeId).filter((x) => x.requestId === r.id && x.date >= today && x.status !== 'cancelled')) {
      this.db.put('bookings', { ...b, status: 'cancelled' });
      if (b.status === 'granted') this.promote({ carParkId: b.carParkId, date: b.date });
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
    this.db.put('bookings', booking);
    if (booking.releaseId && booking.status === 'granted') {
      const rel = this.db.get('releases', booking.releaseId);
      if (rel) this.db.put('releases', { ...rel, rebookedBy: booking.id });
    }
    return booking;
  }

  /** A space came free on a day or for a period: the first person waiting gets it. */
  promote(freed: { carParkId: string; poolId?: string; date?: IsoDate }): void {
    const requests = this.db.all('requests').filter((r) => r.status === 'waitlisted');
    const res = engine.promoteWaitlist(freed, requests, this.ctx(requests));
    if (!res) return;
    if (!this.db.get('requests', res.request.id)) return void res.bookings.forEach((b) => this.saveBooking(b));
    this.apply(res);
  }

  // --- daily rounds ------------------------------------------------------------------------------

  dailyCarParks(): string[] {
    const occ = this.db.all('offers').find((o) => o.type === 'occasional' && o.process === 'tieredRound');
    const pools = this.db.all('pools');
    return (occ?.carParkIds ?? []).filter((cp) => pools.some((p) => p.carParkId === cp && p.category === 'occasional') && this.db.get('carParks', cp)?.kind === 'owned');
  }

  dailyRoundId(date: IsoDate, carParkId: string) {
    return carParkId === 'lhq-garage' ? `${DAILY_PREFIX}${date}` : `${DAILY_PREFIX}${date}-${carParkId}`;
  }

  /** The daily round of a day and car park, made when first needed. */
  dailyRound(date: IsoDate, carParkId: string): Round {
    const id = this.dailyRoundId(date, carParkId);
    const have = this.db.get('rounds', id);
    if (have) return have;
    const occ = this.db.all('offers').find((o) => o.type === 'occasional')!;
    const base = this.db.get('roundPolicies', occ.roundPolicyId ?? 'policy-daily') ?? this.db.all('roundPolicies').find((p) => p.id.includes('daily'))!;
    const poolIds = new Set(this.db.all('pools').filter((p) => p.carParkId === carParkId).map((p) => p.id));
    const policy = clone(base);
    for (const t of policy.tiers) t.poolIds = t.poolIds.map((p) => p.replace(/^.*-(occasional|reducedMobility|carpool|yearly|visitor|reserve|ev|motorbike)$/, `${carParkId}-$1`)).filter((p) => poolIds.has(p));
    const runDay = previousWorkingDay(date, this.holidays);
    const runsAt = at(runDay, this.settings.dailyRoundAt);
    const cp = this.db.get('carParks', carParkId);
    const round: Round = {
      id,
      kind: 'daily',
      offerId: occ.id,
      name: L(`Daily round, ${dayName(date).en}${carParkId === 'lhq-garage' ? '' : ` (${cp?.name ?? carParkId})`}`, `Tour quotidien, ${dayName(date).fr}${carParkId === 'lhq-garage' ? '' : ` (${cp?.name ?? carParkId})`}`),
      carParkIds: [carParkId],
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
    let next = nextWorkingDay(this.today(), this.holidays);
    while (ms(at(previousWorkingDay(next, this.holidays), this.settings.dailyRoundAt)) <= ms(this.now)) next = nextWorkingDay(next, this.holidays);
    for (const cp of this.dailyCarParks()) this.dailyRound(next, cp);
  }

  /** Whether the daily round of a day has run (requests for it are then first come). */
  dailyRoundRan(date: IsoDate, carParkId: string): boolean {
    const r = this.db.get('rounds', this.dailyRoundId(date, carParkId));
    if (r) return r.status === 'published';
    return ms(this.now) >= ms(at(previousWorkingDay(date, this.holidays), this.settings.dailyRoundAt));
  }

  roundRequests(round: Round): ParkingRequest[] {
    return (this.db.by('requests', 'round', (r) => r.roundId).get(round.id) ?? []).filter((r) => r.status !== 'cancelled' && r.status !== 'expired');
  }

  /** Runs a round and keeps the result (yearly: simulated until published). */
  runRound(round: Round): Round {
    if (round.status === 'published') conflict('published', 'A published round cannot run again');
    const reqs = this.roundRequests(round);
    const ctx = this.ctx(reqs);
    // A daily round hands out the occasional spaces left at run time; the engine adds released days.
    if (round.kind === 'daily') round = { ...round, capacity: occasionalFree(round.covers.from, round.carParkIds, ctx) };
    const result = round.kind === 'daily' ? engine.runDailyRound(round.covers.from, round, reqs, ctx) : engine.runTieredRound(round, reqs, ctx);
    this.db.put('roundHistory', { id: round.id, previous: round.result ?? null });
    const next: Round = { ...round, result, status: 'simulated' };
    return this.db.put('rounds', next);
  }

  publishRound(round: Round): Round {
    if (round.status === 'published') conflict('published', 'The round is already published');
    const ran = round.result ? round : this.runRound(round);
    const reqs = this.roundRequests(ran);
    for (const res of engine.publishRound(ran, reqs, this.ctx(reqs))) this.apply(res);
    return this.db.put('rounds', { ...this.round(ran.id), status: 'published', publishedAt: this.now });
  }

  /** Moves the demo clock and runs what fell due: daily rounds (published at once), yearly rounds (simulated). */
  setClock(now: string): string[] {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/.test(now) || Number.isNaN(ms(now))) badRequest('now must be an ISO date time with offset, e.g. 2026-12-09T15:00:00+01:00');
    const from = this.today();
    const before = ms(this.now);
    this.db.meta.now = now;
    this.db.touchMeta();
    const ran: string[] = [];
    // The rounds of every working day the clock passes exist, then the due ones run in order.
    const next = nextWorkingDay(localDate(now), this.holidays);
    for (const cp of this.dailyCarParks()) {
      for (let d = from; d <= next; d = addDays(d, 1)) if (isWorkingDay(d, this.holidays) && ms(at(previousWorkingDay(d, this.holidays), this.settings.dailyRoundAt)) > before) this.dailyRound(d, cp);
    }
    const due = this.db
      .all('rounds')
      .filter((r) => (r.status === 'open' || (r.kind === 'daily' && r.status === 'simulated')) && ms(r.runsAt) <= ms(now))
      .sort((a, b) => ms(a.runsAt) - ms(b.runsAt));
    for (const r of due) {
      if (r.kind === 'daily') this.publishRound(r.status === 'simulated' ? r : this.runRound(r));
      else this.runRound(r);
      ran.push(r.id);
    }
    this.ensureDailyRounds();
    return ran;
  }

  /** Requests of a person this month for occasional days, and the quota that applies. */
  quota(emp: EmployeeId, month: string): { perMonth: number | null; used: number } {
    const occ = this.db.all('offers').find((o) => o.type === 'occasional');
    const holdsSubsidy = this.activeGrants(emp).some((g) => g.kind === 'budget' || (g.kind === 'subsidy' && g.offerId.startsWith('pt')));
    const perMonth = holdsSubsidy ? this.settings.occasionalDaysForSubsidyHolders : (occ?.quota?.perMonth ?? null);
    // Granted days and days waiting for a round; days already over the quota wait for the desk and do not count twice.
    const used = this.bookingsOf(emp).filter((b) => !b.visitor && monthOf(b.date) === month && (b.status === 'granted' || (b.status === 'requested' && !!b.roundId))).length;
    return { perMonth, used };
  }
}
