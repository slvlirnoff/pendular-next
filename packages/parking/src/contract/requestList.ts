/**
 * Requests list and the person page's Requests and Days tabs (Cyprien 10 Dec 2026, Q5-Q6): every
 * request in one table, filtered by state, offer, site, round, who it waits on, made by the desk;
 * day bookings (occasional, motorbike, visitor days) hidden unless asked for, since they read as
 * days (the person's Days tab, Occupancy). Pure builders shared by the API and mock mode.
 */
import type { Employee, IsoDate, Localized, OfferCategory, ParkingRequest } from '../types.js';
import { OFFER_CATEGORIES, categoryOfRequest } from './categories.js';
import type { PersonSource } from './person.js';
import { pageOf, parseSort, sortRows, type ListSort } from './listQuery.js';

type Named = { id: string; name: Localized };

/** Open = not decided yet (submitted, needs a check, waitlisted); desk / employee = who has to answer. */
export const REQUEST_LIST_STATES = ['open', 'desk', 'employee', 'granted', 'refused', 'closed', 'all'] as const;
export type RequestListState = (typeof REQUEST_LIST_STATES)[number];

export interface RequestListQuery {
  state?: RequestListState;
  offerId?: string;
  siteId?: string;
  roundId?: string;
  employeeId?: string;
  /** Only requests the desk made for the person. */
  byDesk?: boolean;
  /** Include day bookings (occasional, motorbike, visitor days). */
  days?: boolean;
  /** Name, request id, plate. */
  q?: string;
  /** JM task 2: requests of one category (commute, business, operations); work days count as business and show without `days`. */
  category?: OfferCategory;
  /** R5 (N-01): requests whose dates (or, without dates, whose creation) fall in this year. */
  year?: number;
  limit?: number;
  /** R5 (N-01): rows to skip (paging past the first `limit`). */
  offset?: number;
  /** Tables review (15 Dec): one column key (REQUEST_SORT_KEYS); default newest first. */
  sort?: ListSort;
  /** Export: every matching row, no page. */
  all?: boolean;
}

/** The columns the requests list sorts by. */
export const REQUEST_SORT_KEYS = ['id', 'person', 'offer', 'dates', 'status', 'createdAt', 'decidedAt', 'place'] as const;

/** The years a request covers: its period or days, else the year it was made. */
export function requestYears(r: ParkingRequest): [number, number] {
  const days = r.dates?.length ? [...r.dates].sort() : undefined;
  const from = r.period?.from ?? r.suspension?.from ?? r.quotaIncrease?.period.from ?? days?.[0] ?? r.createdAt;
  const to = r.period?.to ?? r.suspension?.to ?? r.quotaIncrease?.period.to ?? days?.[days.length - 1] ?? r.createdAt;
  return [Number(from.slice(0, 4)), Number(to.slice(0, 4))];
}

export interface RequestRow {
  id: string;
  employee: { id: string; name: string; siteId: string };
  offer: Named;
  /** JM task 2: commute, business (work days included) or operations. */
  category?: OfferCategory;
  kind: NonNullable<ParkingRequest['kind']>;
  status: ParkingRequest['status'];
  createdAt: string;
  decidedAt?: string;
  /** The period asked for, or the first and last day asked. */
  from?: IsoDate;
  to?: IsoDate;
  dayCount?: number;
  carPark?: string;
  round?: Named;
  waitingOn?: 'desk' | 'employee';
  /** Why it waits for the desk (inbox reasons). */
  reasons: ParkingRequest['inbox'];
  /** Waitlist place, 1 first. */
  place?: number;
  byDesk?: boolean;
  late?: boolean;
  grantIds: string[];
  hasNote?: boolean;
}

export interface RequestList {
  rows: RequestRow[];
  total: number;
  counts: Record<RequestListState, number>;
  offers: Named[];
  rounds: Named[];
  /** R5 (N-01): the years the year filter offers, newest first. */
  years: number[];
  /** Rows skipped before the first one shown. */
  offset: number;
  /** Tables review (15 Dec): the page shown and its size. */
  page?: number;
  pageSize?: number;
}

export interface RequestListSource extends PersonSource {
  notedRequests?: Set<string>;
}

export const DAY_OFFER_TYPES: ReadonlySet<string> = new Set(['occasional', 'motorbike', 'visitor']);
const OPEN = new Set<ParkingRequest['status']>(['submitted', 'needsCheck', 'waitlisted']);
const nameOf = (e: Employee | undefined, id: string) => (e ? `${e.firstName} ${e.lastName}` : id);

/** Who a request waits on: its messages say so, else an inbox reason means the desk. */
export function waitsOn(r: ParkingRequest): 'desk' | 'employee' | undefined {
  if (!OPEN.has(r.status) && !r.appeal) return r.waitingOn ?? undefined;
  if (r.waitingOn) return r.waitingOn;
  return r.inbox.length ? 'desk' : undefined;
}

function inState(r: ParkingRequest, s: RequestListState): boolean {
  switch (s) {
    case 'all': return r.status !== 'draft';
    case 'open': return OPEN.has(r.status);
    case 'desk': return waitsOn(r) === 'desk';
    case 'employee': return waitsOn(r) === 'employee';
    case 'granted': return r.status === 'granted';
    case 'refused': return r.status === 'refused';
    case 'closed': return r.status === 'cancelled' || r.status === 'expired';
  }
}

export const isDayRequest = (src: Pick<PersonSource, 'offerOf'>, r: ParkingRequest): boolean => {
  const t = src.offerOf(r)?.type;
  return !!t && DAY_OFFER_TYPES.has(t);
};

/** GET /api/desk/requests. */
export function requestList(src: RequestListSource, query: RequestListQuery = {}): RequestList {
  const state = query.state ?? 'open';
  const empById = new Map(src.employees.map((e) => [e.id, e]));
  const roundById = new Map(src.rounds.map((r) => [r.id, r]));
  const cpById = new Map(src.carParks.map((c) => [c.id, c.name]));
  const q = query.q?.trim().toLowerCase();
  const plateKey = (s: string) => s.replace(/[\s-]/g, '').toLowerCase();

  const base = src.requests.filter((r) => {
    if (r.status === 'draft') return false;
    if (query.category) {
      const of = src.offerOf(r);
      if (!of || categoryOfRequest(r, of) !== query.category) return false;
    }
    if (!query.days && !(query.category && r.work) && isDayRequest(src, r)) return false;
    if (query.employeeId && r.employeeId !== query.employeeId) return false;
    if (query.offerId && r.offerId !== query.offerId) return false;
    if (query.roundId && r.roundId !== query.roundId) return false;
    if (query.byDesk && !r.madeBy) return false;
    if (query.year) {
      const [a, b] = requestYears(r);
      if (query.year < a || query.year > b) return false;
    }
    const e = empById.get(r.employeeId);
    if (query.siteId && e?.siteId !== query.siteId) return false;
    if (q) {
      const hay = [r.id, nameOf(e, r.employeeId), r.employeeId].join(' ').toLowerCase();
      if (!hay.includes(q) && !(r.plate && plateKey(r.plate).includes(plateKey(q)))) return false;
    }
    return true;
  });
  const counts = Object.fromEntries(REQUEST_LIST_STATES.map((s) => [s, base.filter((r) => inState(r, s)).length])) as Record<RequestListState, number>;
  const matching = base.filter((r) => inState(r, state)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const sorted = sortRows(matching, query.sort, (r, key) => {
    switch (key) {
      case 'id': return r.id;
      case 'person': return nameOf(empById.get(r.employeeId), r.employeeId);
      case 'offer': { const n = src.offerOf(r)?.name; return n ? (n.fr ?? n.en ?? r.offerId) : r.offerId; }
      case 'dates': return r.period?.from ?? r.suspension?.from ?? r.quotaIncrease?.period.from ?? (r.dates?.length ? [...r.dates].sort()[0] : null);
      case 'status': return r.status;
      case 'createdAt': return r.createdAt;
      case 'decidedAt': return r.decision?.at ?? null;
      case 'place': return r.status === 'waitlisted' && r.placement && r.placement.tierId === null ? r.placement.rank : null;
      default: return null;
    }
  });
  const limit = query.all ? Math.max(1, sorted.length) : Math.max(1, Math.min(query.limit ?? 300, 2000));
  const offset = query.all ? 0 : Math.max(0, Math.min(query.offset ?? 0, Math.max(0, sorted.length - 1)));
  const rows = sorted.slice(offset, offset + limit).map((r): RequestRow => {
    const e = empById.get(r.employeeId);
    const offer = src.offerOf(r);
    const round = r.roundId ? roundById.get(r.roundId) : undefined;
    const days = r.dates?.length ? [...r.dates].sort() : undefined;
    const from = r.period?.from ?? r.suspension?.from ?? r.quotaIncrease?.period.from ?? days?.[0];
    const to = r.period?.to ?? r.suspension?.to ?? r.quotaIncrease?.period.to ?? days?.[days.length - 1];
    const waiting = waitsOn(r);
    const place = r.status === 'waitlisted' && r.placement && r.placement.tierId === null ? r.placement.rank : undefined;
    return {
      id: r.id,
      employee: { id: r.employeeId, name: nameOf(e, r.employeeId), siteId: e?.siteId ?? '' },
      offer: { id: r.offerId, name: offer?.name ?? { fr: r.offerId, en: r.offerId } },
      ...(offer ? { category: categoryOfRequest(r, offer) } : {}),
      kind: r.kind ?? 'offer',
      status: r.status,
      createdAt: r.createdAt,
      ...(r.decision?.at && r.decision.outcome !== 'needsCheck' ? { decidedAt: r.decision.at } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(days ? { dayCount: days.length } : {}),
      ...(r.carParkId ? { carPark: cpById.get(r.carParkId) ?? r.carParkId } : {}),
      ...(round ? { round: { id: round.id, name: round.name } } : {}),
      ...(waiting ? { waitingOn: waiting } : {}),
      reasons: r.inbox,
      ...(place ? { place } : {}),
      ...(r.madeBy ? { byDesk: true } : {}),
      ...(r.late ? { late: true } : {}),
      grantIds: r.grantIds ?? [],
      ...(src.notedRequests?.has(r.id) ? { hasNote: true } : {}),
    };
  });
  const offerIds = [...new Set(base.map((r) => r.offerId))];
  const roundIds = [...new Set(base.map((r) => r.roundId).filter((x): x is string => !!x))];
  const years = new Set<number>();
  for (const r of src.requests) {
    const [a, b] = requestYears(r);
    for (let y = a; y <= b && y - a < 10; y++) years.add(y);
  }
  return {
    rows,
    offset,
    page: Math.floor(offset / limit) + 1,
    pageSize: limit,
    years: [...years].sort((a, b) => b - a),
    total: matching.length,
    counts,
    offers: offerIds.map((id) => ({ id, name: src.offerOf({ offerId: id })?.name ?? { fr: id, en: id } })),
    rounds: roundIds
      .map((id) => roundById.get(id))
      .filter((r): r is NonNullable<typeof r> => !!r)
      .map((r) => ({ id: r.id, name: r.name })),
  };
}

// ---------------------------------------------------------------------------------------------
// Person page, Days tab
// ---------------------------------------------------------------------------------------------

export type PersonDayKind = 'asked' | 'booked' | 'waitlisted' | 'cancelled' | 'visitor' | 'released';

export interface PersonDay {
  date: IsoDate;
  kind: PersonDayKind;
  part: string;
  carPark: string;
  requestId?: string;
  grantId?: string;
  /** The visitor's name (a host's booking). */
  visitor?: string;
  /** A released day a colleague booked. */
  rebooked?: boolean;
  byDesk?: boolean;
}

/** GET /api/desk/people/:id/days?month=. */
export interface PersonDays {
  month: string;
  days: PersonDay[];
  /** Parking permits running in the month (every working day is theirs unless released). */
  permits: { grantId: string; carPark: string; from: IsoDate; to: IsoDate }[];
  counts: { asked: number; booked: number; released: number; rebooked: number; visitors: number };
  /** Months with any day, newest first (for the month picker). */
  months: string[];
}

export function personDays(src: PersonSource, employeeId: string, month?: string): PersonDays {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : src.today.slice(0, 7);
  const cp = (id: string) => src.carParks.find((c) => c.id === id)?.name ?? id;
  const bookings = src.bookings.filter((b) => b.employeeId === employeeId);
  const releases = src.releases.filter((r) => r.employeeId === employeeId && !r.undoneAt);
  const months = [...new Set([...bookings.map((b) => b.date.slice(0, 7)), ...releases.map((r) => r.date.slice(0, 7)), src.today.slice(0, 7)])].sort().reverse();
  const days: PersonDay[] = [];
  for (const b of bookings) {
    if (!b.date.startsWith(m)) continue;
    if (b.status === 'noShow') continue;
    // A day asked for and not decided yet (the daily round runs the day before) reads as "asked".
    const kind: PersonDayKind = b.status === 'cancelled' ? 'cancelled' : b.status === 'waitlisted' ? 'waitlisted' : b.status === 'requested' ? 'asked' : b.visitor ? 'visitor' : 'booked';
    days.push({
      date: b.date,
      kind,
      part: b.part,
      carPark: cp(b.carParkId),
      ...(b.requestId ? { requestId: b.requestId } : {}),
      ...(b.grantId ? { grantId: b.grantId } : {}),
      ...(b.visitor ? { visitor: b.visitor } : {}),
      ...(b.madeBy ? { byDesk: true } : {}),
    });
  }
  for (const r of releases) {
    if (!r.date.startsWith(m)) continue;
    days.push({ date: r.date, kind: 'released', part: r.part, carPark: cp(r.carParkId), grantId: r.grantId, ...(r.rebookedBy ? { rebooked: true } : {}), ...(r.madeBy ? { byDesk: true } : {}) });
  }
  days.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  const first = `${m}-01`;
  const last = `${m}-31`;
  const permits = src.grants
    .filter((g) => g.employeeId === employeeId && (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.from <= last && (g.endedOn ?? g.to) >= first)
    .map((g) => ({ grantId: g.id, carPark: g.carParkId ? cp(g.carParkId) : '', from: g.from, to: g.endedOn ?? g.to }));
  return {
    month: m,
    days,
    permits,
    counts: {
      asked: days.filter((d) => d.kind === 'asked').length,
      booked: days.filter((d) => d.kind === 'booked').length,
      released: days.filter((d) => d.kind === 'released').length,
      rebooked: days.filter((d) => d.kind === 'released' && d.rebooked).length,
      visitors: days.filter((d) => d.kind === 'visitor').length,
    },
    months,
  };
}

/** The list's query from a URL. */
export function requestListQuery(q: URLSearchParams): RequestListQuery {
  const state = q.get('state') as RequestListState | null;
  const limit = Number(q.get('limit'));
  const offset = Number(q.get('offset'));
  const year = Number(q.get('year'));
  const yes = (k: string) => q.get(k) === '1' || q.get(k) === 'true';
  const sort = parseSort(q.get('sort'), REQUEST_SORT_KEYS);
  // Tables review: page/pageSize (the list contract); limit/offset still read.
  const paged = q.get('page') || q.get('pageSize') ? pageOf(q) : undefined;
  return {
    ...(state && (REQUEST_LIST_STATES as readonly string[]).includes(state) ? { state } : {}),
    ...(q.get('offerId') ? { offerId: q.get('offerId')! } : {}),
    ...(q.get('siteId') ? { siteId: q.get('siteId')! } : {}),
    ...(q.get('roundId') ? { roundId: q.get('roundId')! } : {}),
    ...(q.get('employeeId') ? { employeeId: q.get('employeeId')! } : {}),
    ...(yes('byDesk') ? { byDesk: true } : {}),
    ...(yes('days') ? { days: true } : {}),
    ...(q.get('q') ? { q: q.get('q')! } : {}),
    ...((OFFER_CATEGORIES as readonly string[]).includes(q.get('category') ?? '') ? { category: q.get('category') as OfferCategory } : {}),
    ...(limit > 0 ? { limit } : {}),
    ...(offset > 0 ? { offset } : {}),
    ...(year >= 2000 && year < 2100 ? { year } : {}),
    ...(sort ? { sort } : {}),
    ...(q.get('all') === '1' ? { all: true } : {}),
    ...(paged ? { limit: paged.pageSize, offset: paged.offset } : {}),
  };
}
