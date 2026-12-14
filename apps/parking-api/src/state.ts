/**
 * The parking API's working state: every collection in memory, indexed, with the writes of the
 * current request tracked so a store (memory or Postgres) can persist them.
 *
 * Plain data only and no Node API, so the same state runs in the browser for mock mode.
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
}

type Maps = { [K in CollectionName]: Map<string, Collections[K]> };

/** A deep copy of a stored document (plain JSON data). */
const cloneDoc = <T>(x: T): T => (x === undefined ? x : structuredClone(x));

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
    }
  }

  all<K extends CollectionName>(coll: K): Collections[K][] {
    return [...this.maps[coll].values()];
  }

  get<K extends CollectionName>(coll: K, id: string): Collections[K] | undefined {
    return this.maps[coll].get(id);
  }

  count(coll: CollectionName): number {
    return this.maps[coll].size;
  }

  /** Inserts or replaces; call it again after changing a document in place. */
  put<K extends CollectionName>(coll: K, doc: Collections[K]): Collections[K] {
    const id = docId(coll, doc);
    this.mark(coll, id, false);
    this.maps[coll].set(id, doc);
    this.reindex(coll, id, doc);
    this.bump(coll);
    return doc;
  }

  remove(coll: CollectionName, id: string): void {
    this.mark(coll, id, true);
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
      if (d.before === undefined) this.maps[d.coll].delete(d.id);
      else (this.maps[d.coll] as Map<string, unknown>).set(d.id, d.before);
      this.dropIndexes(d.coll);
      this.bump(d.coll);
    }
    if (this.metaBefore) this.metaVersion++;
    if (this.metaBefore) this.meta = JSON.parse(this.metaBefore) as Meta;
    this.dirty.clear();
    this.metaDirty = false;
    this.metaBefore = null;
    this.version++;
  }

  touchMeta(): void {
    this.metaDirty = true;
    this.metaVersion++;
    this.version++;
  }

  /** Documents grouped by a key, cached until the collection changes. */
  by<K extends CollectionName>(coll: K, name: string, key: (d: Collections[K]) => string | readonly string[] | undefined): Map<string, Collections[K][]> {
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
    return idx;
  }

  private dropIndexes(coll: CollectionName) {
    for (const k of [...this.indexes.keys()]) if (k.startsWith(`${coll}:`)) (this.indexes.delete(k), this.indexMeta.delete(k));
  }

  /** The next id with a prefix, e.g. "R-W0001". */
  nextId(prefix: string): string {
    // A seeded document may already use the id (CL-0001 is the seed's draft closure): skip those,
    // so a new document never overwrites one.
    const taken = (id: string) => Object.values(this.maps as Record<string, Map<string, unknown>>).some((m) => m.has(id));
    let n = this.meta.counters[prefix] ?? 0;
    let id: string;
    do id = `${prefix}${String(++n).padStart(4, '0')}`;
    while (taken(id));
    this.meta.counters[prefix] = n;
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
    const out: ChangeSet = { meta: this.metaDirty ? this.meta : null, put, remove };
    return out;
  }

  /** Forgets the writes once the store has them. */
  commit(): void {
    // Meta is often changed in place: a write that changed it moves the meta version (perf F caches).
    if (this.metaBefore !== null && JSON.stringify(this.meta) !== this.metaBefore) {
      this.metaVersion++;
      this.version++;
    }
    this.dirty.clear();
    this.metaDirty = false;
    this.metaBefore = null;
  }

  hasChanges(): boolean {
    return this.metaDirty || this.dirty.size > 0;
  }

  snapshot(): Snapshot {
    const collections = {} as Snapshot['collections'];
    for (const c of COLLECTIONS) (collections as Record<string, unknown[]>)[c] = this.all(c);
    return { meta: this.meta, collections };
  }
}
