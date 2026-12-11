/**
 * A4: finding audit lines for the desk's audit screens (A20 audit log, person Audit tab, History
 * tabs). Pure: the memory store, the fixture API and the tests filter with `auditMatches`; the
 * Postgres store runs the same filters in SQL.
 *
 * Lines come newest first across streams, ordered by server time then stream then number, and
 * are paged by a cursor (`before`), never by offset (the log grows while one reads it).
 */
import type { DeskRole, EmployeeId } from '../types.js';
import {
  AUDIT_RETENTION,
  type AuditCategory,
  type AuditChainStatus,
  type AuditEvent,
  type AuditEventView,
  type AuditHistory,
  type AuditPage,
  type AuditPersonView,
  type AuditSeal,
  type AuditStream,
  type AuditSubjectKind,
  type AuditExport,
  type AuditExportBody,
} from './audit.js';
import { ROLE_ACCESS, type DeskArea } from './daily.js';
import { peopleScope } from './reception.js';

export const AUDIT_STREAM_LIST: AuditStream[] = ['changes', 'access', 'security'];
export const AUDIT_CATEGORY_LIST: AuditCategory[] = ['decision', 'money', 'change', 'config', 'access', 'export', 'auth', 'security', 'system'];

export interface AuditQuery {
  streams?: AuditStream[];
  /** Days, yyyy-mm-dd, inclusive (server time, UTC). */
  from?: string;
  to?: string;
  /** Who acted: a desk user id, an employee id or a system id. */
  actor?: string;
  /** Everything about this person: subject, done for them, their app viewed, or done by them. */
  person?: EmployeeId;
  /** An item; without kind, any item with this id (R2: the log's item filter). */
  subject?: { kind?: AuditSubjectKind; id: string };
  category?: AuditCategory;
  /** Only lines that touched sensitive data. */
  sensitive?: boolean;
  /** A cursor from `auditCursor`: lines older than it. */
  before?: string;
  limit: number;
}

export const AUDIT_PAGE_DEFAULT = 100;
export const AUDIT_PAGE_MAX = 500;

const isDay = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** GET /api/audit's query, checked: unknown values are dropped, the limit kept within bounds. */
export function auditQueryOf(q: Record<string, string | undefined>): AuditQuery {
  const out: AuditQuery = { limit: Math.min(AUDIT_PAGE_MAX, Math.max(1, Number(q.limit) || AUDIT_PAGE_DEFAULT)) };
  const streams = (q.stream ?? '').split(',').filter((s): s is AuditStream => AUDIT_STREAM_LIST.includes(s as AuditStream));
  if (streams.length) out.streams = streams;
  if (isDay(q.from)) out.from = q.from;
  if (isDay(q.to)) out.to = q.to;
  if (q.actor) out.actor = q.actor;
  if (q.person) out.person = q.person;
  if (q.id?.trim()) out.subject = { ...(q.kind ? { kind: q.kind as AuditSubjectKind } : {}), id: q.id.trim() };
  if (q.category && AUDIT_CATEGORY_LIST.includes(q.category as AuditCategory)) out.category = q.category as AuditCategory;
  if (q.sensitive === '1') out.sensitive = true;
  if (q.before && parseCursor(q.before)) out.before = q.before;
  return out;
}

/** "<at>~<stream>~<seq>" */
export function auditCursor(l: Pick<AuditEvent, 'at' | 'stream' | 'seq'>): string {
  return `${l.at}~${l.stream}~${l.seq}`;
}

export function parseCursor(c: string): { at: string; stream: AuditStream; seq: number } | null {
  const [at, stream, seq] = c.split('~');
  if (!at || !AUDIT_STREAM_LIST.includes(stream as AuditStream) || !Number.isInteger(Number(seq))) return null;
  return { at, stream: stream as AuditStream, seq: Number(seq) };
}

/** Newest first: server time, then stream, then line number (all descending). */
export function newestFirst(a: Pick<AuditEvent, 'at' | 'stream' | 'seq'>, b: Pick<AuditEvent, 'at' | 'stream' | 'seq'>): number {
  const ta = new Date(a.at).getTime();
  const tb = new Date(b.at).getTime();
  if (ta !== tb) return tb - ta;
  if (a.stream !== b.stream) return a.stream < b.stream ? 1 : -1;
  return b.seq - a.seq;
}

export function aboutPerson(l: AuditEvent, person: EmployeeId): boolean {
  return l.subjects.some((s) => s.employeeId === person) || l.onBehalfOf === person || l.viewAs === person || (l.actor.kind === 'employee' && l.actor.id === person);
}

export function auditMatches(l: AuditEvent, q: Omit<AuditQuery, 'limit'>): boolean {
  if (q.streams && !q.streams.includes(l.stream)) return false;
  if (q.from && l.at < `${q.from}T00:00:00`) return false;
  if (q.to && l.at > `${q.to}T23:59:59.999Z`) return false;
  if (q.actor && l.actor.id !== q.actor) return false;
  if (q.person && !aboutPerson(l, q.person)) return false;
  if (q.subject && !l.subjects.some((s) => (!q.subject!.kind || s.kind === q.subject!.kind) && s.id.toUpperCase() === q.subject!.id.toUpperCase())) return false;
  if (q.category && l.category !== q.category) return false;
  if (q.sensitive && !l.sensitive?.length) return false;
  if (q.before) {
    const c = parseCursor(q.before);
    if (c && newestFirst(l, c) <= 0) return false;
  }
  return true;
}

/** The lines of a query, newest first, one more than the limit when there are more (for `next`). */
export function auditFind(lines: readonly AuditEvent[], q: AuditQuery): AuditEvent[] {
  return lines.filter((l) => auditMatches(l, q)).sort(newestFirst).slice(0, q.limit + 1);
}

/** Names now (desk users, employees); an unknown id keeps no name. */
export interface AuditNames {
  desk(id: string): string | undefined;
  person(id: EmployeeId): string | undefined;
}

export function auditView(l: AuditEvent, names: AuditNames): AuditEventView {
  const v: AuditEventView = { ...l };
  const actorName = l.actor.kind === 'desk' ? names.desk(l.actor.id) : l.actor.kind === 'employee' ? names.person(l.actor.id) : undefined;
  if (actorName) v.actorName = actorName;
  const people = new Set<string>();
  for (const s of l.subjects) if (s.employeeId) people.add(s.employeeId);
  if (l.onBehalfOf) people.add(l.onBehalfOf);
  if (l.viewAs) people.add(l.viewAs);
  if (l.actor.kind === 'employee') people.add(l.actor.id);
  const map: Record<string, string> = {};
  for (const p of people) {
    const n = names.person(p);
    if (n) map[p] = n;
  }
  if (Object.keys(map).length) v.names = map;
  return v;
}

export function auditPageOf(found: AuditEvent[], q: AuditQuery, names: AuditNames, chain: AuditChainStatus): AuditPage {
  const more = found.length > q.limit;
  const events = found.slice(0, q.limit).map((l) => auditView(l, names));
  return { events, ...(more ? { next: auditCursor(events.at(-1)!) } : {}), chain };
}

/** The person Audit tab: changes and refusals about them, and every read of their data. */
export function auditPersonOf(employeeId: EmployeeId, name: string, found: AuditEvent[], names: AuditNames, readsKeptMonths = AUDIT_RETENTION.access): AuditPersonView {
  const sorted = [...found].sort(newestFirst);
  return {
    employeeId,
    name,
    changes: sorted.filter((l) => l.stream !== 'access').map((l) => auditView(l, names)),
    reads: sorted.filter((l) => l.stream === 'access').map((l) => auditView(l, names)),
    readsKeptMonths,
  };
}

/** An item's History tab: its changes, without session or address. */
export function auditHistoryOf(kind: AuditSubjectKind, id: string, found: AuditEvent[], names: AuditNames): AuditHistory {
  return {
    kind,
    id,
    events: [...found]
      .filter((l) => l.stream === 'changes')
      .sort(newestFirst)
      .map((l) => {
        const { ctx: _ctx, ...rest } = auditView(l, names);
        return rest;
      }),
  };
}

/**
 * Who may open an item's History tab (A4 checks the item, Q7): a role sees the history of the
 * kinds its areas show. The auditor sees all of it.
 */
export const HISTORY_KIND_AREAS: Partial<Record<AuditSubjectKind, DeskArea[]>> = {
  request: ['inbox', 'people'],
  grant: ['people', 'inbox'],
  round: ['rounds'],
  offer: ['offers'],
  person: ['people'],
  booking: ['people', 'inbox', 'reception'],
  release: ['people', 'inbox'],
  crew: ['employees', 'people'],
  closure: ['setup', 'occupancy'],
  carPark: ['setup'],
  site: ['setup', 'config'],
  company: ['config'],
  config: ['config'],
  policy: ['config', 'travel'],
  deskUser: ['users'],
  payrollMonth: ['payroll'],
  contact: ['people'],
  note: ['people', 'inbox'],
  incident: ['reception', 'people'],
  claim: ['travel'],
  trip: ['travel'],
  fleetBooking: ['fleet'],
  vehicle: ['fleet'],
};

export function canSeeHistory(role: DeskRole, kind: AuditSubjectKind): boolean {
  const all = ROLE_ACCESS[role]?.see ?? [];
  if (all.includes('audit')) return true;
  // A role with the person card only (fleet manager) reads no parking file's history through it.
  const see = peopleScope(role) === 'basic' ? all.filter((a) => a !== 'people') : all;
  const areas = HISTORY_KIND_AREAS[kind];
  return !!areas && areas.some((a) => see.includes(a));
}

/** POST /api/audit/export: the body checked; null + a sentence when it is not usable. */
export function auditExportProblem(b: Partial<AuditExportBody> | null | undefined): string | null {
  if (!b || !isDay(b.from) || !isDay(b.to)) return 'from and to are days (yyyy-mm-dd)';
  if (b.from > b.to) return 'from is after to';
  if (!b.reason || b.reason.trim().length < 3) return 'reason';
  return null;
}

/** The export file: lines in chain order per stream, the line before each start, the seals of the period. */
export function auditExportOf(company: string, body: AuditExportBody, lines: AuditEvent[], before: { stream: AuditStream; seq: number; hash: string }[], seals: AuditSeal[]): AuditExport {
  const order = [...lines].sort((a, b) => (a.stream === b.stream ? a.seq - b.seq : AUDIT_STREAM_LIST.indexOf(a.stream) - AUDIT_STREAM_LIST.indexOf(b.stream)));
  return { fileName: `audit-${company}-${body.from}-${body.to}.${body.format && ['csv', 'xlsx'].includes(body.format) ? body.format : 'jsonl'}`, lines: order, seals: seals.filter((s) => s.day >= body.from && s.day <= body.to), from: before };
}

/**
 * R2 (run 5 A-10): an item's history reads with the items it came from or led to. A request
 * with its grants, a grant with its request, so the submission, the decision and the later
 * changes of the grant sit in one list.
 */
export function historySubjects(
  kind: AuditSubjectKind,
  id: string,
  look: { requestOfGrant(id: string): string | undefined; grantsOfRequest(id: string): string[] },
): { kind: AuditSubjectKind; id: string }[] {
  const out: { kind: AuditSubjectKind; id: string }[] = [{ kind, id }];
  if (kind === 'grant') {
    const r = look.requestOfGrant(id);
    if (r) out.push({ kind: 'request', id: r });
  }
  if (kind === 'request') for (const g of look.grantsOfRequest(id)) out.push({ kind: 'grant', id: g });
  return out;
}

/** Lines found for several items, each once. */
export function mergeLines(lists: AuditEvent[][]): AuditEvent[] {
  const seen = new Map<string, AuditEvent>();
  for (const l of lists.flat()) seen.set(`${l.stream}:${l.seq}`, l);
  return [...seen.values()];
}
