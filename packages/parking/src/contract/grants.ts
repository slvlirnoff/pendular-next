/**
 * Grants list and grant page (Cyprien 10 Dec 2026, review G1-G4): who has what, filtered by state,
 * kind, site and car park; one page per grant with its terms, payments, releases, origin, changes
 * and renewal. Pure builders shared by the API and mock mode, over the person page's source.
 * Day, visitor and quota grants are hidden unless asked for (G4): Occupancy and the person's days have them.
 */
import { subsidyPayOf, type SubsidyPay } from '../engine/subsidyPay.js';
import type { CarpoolCrew, Employee, Grant, GrantState, IsoDate, Localized, ParkingRequest } from '../types.js';
import { grantActionsOf, grantDateRanges, plateOn, renewalsOf } from '../engine/grantActions.js';
import { grantStateOn, isPeriodGrant } from '../engine/grantModel.js';
import { addDays } from '../engine/dates.js';
import type { GrantDetail } from './daily.js';
import type { PersonSource } from './person.js';
import { pageOf, parseSort, sortRows, type ListSort, type SortValue } from './listQuery.js';

type Named = { id: string; name: Localized };

/** List filters: running (and suspended), review or condition due, starting later, ended, everything. */
export const GRANT_LIST_STATES = ['active', 'due', 'starting', 'ended', 'all'] as const;
export type GrantListState = (typeof GRANT_LIST_STATES)[number];
/** Kinds as the desk asks: parking permits (carpool included), subsidies and budgets, carpool only, day grants. */
export const GRANT_LIST_KINDS = ['all', 'permits', 'subsidies', 'carpool', 'days'] as const;
export type GrantListKind = (typeof GRANT_LIST_KINDS)[number];

export interface GrantListQuery {
  state?: GrantListState;
  kind?: GrantListKind;
  offerId?: string;
  siteId?: string;
  carParkId?: string;
  /** Name, plate, grant or request id. */
  q?: string;
  /** R5 (N-01): grants running at some point in this year. */
  year?: number;
  limit?: number;
  /** R5 (N-01): rows to skip (paging past the first `limit`). */
  offset?: number;
  /** Tables review (15 Dec): one column key (GRANT_SORT_KEYS); default name, then start. */
  sort?: ListSort;
  /** Export: every matching row, no page. */
  all?: boolean;
}

/** The columns the attributions list sorts by. */
export const GRANT_SORT_KEYS = ['id', 'person', 'grant', 'carPark', 'plate', 'from', 'to', 'state', 'price'] as const;

export interface GrantRow {
  id: string;
  employee: { id: string; name: string; siteId: string };
  offer: Named;
  kind: Grant['kind'];
  crewRole?: Grant['crewRole'];
  carParkId?: string;
  carPark?: string;
  /** The plate on the gate list today. */
  plate?: string;
  from: IsoDate;
  to: IsoDate;
  endedOn?: IsoDate;
  endReason?: Grant['endReason'];
  state: GrantState;
  /** The desk's review date, or a document still due. */
  reviewOn?: IsoDate;
  conditionBy?: IsoDate;
  priceChf?: number;
  priceUnit?: string;
  subsidyChf?: number;
  /** The offer's subsidy unit (year, month, day, purchase). */
  subsidyPer?: string;
  requestId: string;
  hasNote?: boolean;
}

export interface GrantList {
  rows: GrantRow[];
  /** Matches before `limit`. */
  total: number;
  /** Rows per state with the other filters applied. */
  counts: Record<GrantListState, number>;
  /** For the filters: offers that have grants, car parks. */
  offers: Named[];
  carParks: { id: string; name: string; siteId: string }[];
  /** R5 (N-01): the years the year filter offers, newest first. */
  years: number[];
  /** Rows skipped before the first one shown. */
  offset: number;
  /** Tables review (15 Dec): the page shown and its size (`offset` / `pageSize` + 1). */
  page?: number;
  pageSize?: number;
}

/** One month of money on a grant: what the person pays (fee) and receives (subsidy, release and closure credits). */
export interface GrantPayment {
  month: string;
  feeChf: number;
  creditChf: number;
  subsidyChf: number;
}

/** GET /api/grants/:id, the grant page: GrantDetail plus what the page shows. */
export interface GrantPage extends GrantDetail {
  state: GrantState;
  carPark?: string;
  plate?: string;
  priceUnit?: string;
  subsidyPer?: string;
  /** B6 (Y8, QW5): a yearly or monthly subsidy: what it pays for the days held (prorated by day) and its first payslip. */
  pay?: SubsidyPay;
  /** The request it came from, and its round. */
  request?: { id: string; status: ParkingRequest['status']; decidedAt?: string; by?: string; roundId?: string; roundName?: Localized; madeByDesk?: boolean };
  payments: GrantPayment[];
  releases: { count: number; rebooked: number; last?: IsoDate };
  /** The grant it carries on from (a move, a renewal), and the one carrying it on. */
  previous?: { id: string; from: IsoDate; to: IsoDate };
  next?: { id: string; from: IsoDate; to: IsoDate };
  /** A carpool permit: the crew. */
  crew?: { id: string; status: CarpoolCrew['status']; driver: { id: string; name: string }; passengers: { id: string; name: string; state: string }[] };
}

export interface GrantSource extends PersonSource {
  crews?: CarpoolCrew[];
  /** Notes written on grants (ids), for the list's marker. */
  notedGrants?: Set<string>;
}

const nameOf = (e: Employee | undefined, id: string) => (e ? `${e.firstName} ${e.lastName}` : id);
const PERMITS = new Set<Grant['kind']>(['permit', 'carpoolPermit']);

/** The state the list files a grant under (the "due" filter cuts across active). */
function listState(g: Grant, today: IsoDate): Exclude<GrantListState, 'due' | 'all'> {
  const s = grantStateOn(g, today);
  return s === 'starting' ? 'starting' : s === 'ended' ? 'ended' : 'active';
}

/** A review in the next 14 days, or a document still due, on a grant that still runs. */
function isDue(g: Grant, today: IsoDate): boolean {
  if (grantStateOn(g, today) === 'ended') return false;
  const soon = addDays(today, 14);
  return (!!g.reviewOn && g.reviewOn <= soon) || (!!g.condition && !g.condition.metAt);
}

function kindMatches(g: Grant, kind: GrantListKind): boolean {
  if (kind === 'days') return !isPeriodGrant(g);
  if (!isPeriodGrant(g)) return false;
  if (kind === 'permits') return PERMITS.has(g.kind);
  if (kind === 'subsidies') return g.kind === 'subsidy' || g.kind === 'budget';
  if (kind === 'carpool') return g.kind === 'carpoolPermit';
  return true;
}

/**
 * The plate the gate list shows: the grant's own, else the request's, else the person's first vehicle.
 * A visitor grant shows none: the visitor's car is on each booking, never the host's own plate.
 */
function plateOf(src: PersonSource, g: Grant, e: Employee | undefined, req: ParkingRequest | undefined): string | undefined {
  if (!PERMITS.has(g.kind) && g.kind !== 'days') return undefined;
  return plateOn(g, src.today) ?? req?.plate ?? e?.vehicles?.[0]?.plate ?? e?.declared.plates?.[0];
}

/** A grant's value in a sortable column (tables review, 15 Dec). */
function grantSortValue(
  src: GrantSource,
  g: Grant,
  key: string,
  m: { empById: Map<string, Employee>; reqById: Map<string, ParkingRequest>; cpById: Map<string, { name: string }>; today: IsoDate },
): SortValue {
  switch (key) {
    case 'id': return g.id;
    case 'person': return nameOf(m.empById.get(g.employeeId), g.employeeId);
    case 'grant': { const n = src.offerOf(g)?.name; return n ? (n.fr ?? n.en ?? g.offerId) : g.offerId; }
    case 'carPark': return g.carParkId ? (m.cpById.get(g.carParkId)?.name ?? g.carParkId) : null;
    case 'plate': return plateOf(src, g, m.empById.get(g.employeeId), m.reqById.get(g.requestId)) ?? null;
    case 'from': return g.from;
    case 'to': return g.endedOn ?? g.to;
    case 'state': return grantStateOn(g, m.today);
    case 'price': return g.subsidyChf !== undefined ? -g.subsidyChf : g.priceChf !== undefined ? priceToday(g, m.today) : null;
    default: return null;
  }
}

/** GET /api/grants. */
export function grantList(src: GrantSource, query: GrantListQuery = {}): GrantList {
  const today = src.today;
  const state = query.state ?? 'active';
  const kind = query.kind ?? 'all';
  const empById = new Map(src.employees.map((e) => [e.id, e]));
  const reqById = new Map(src.requests.map((r) => [r.id, r]));
  const cpById = new Map(src.carParks.map((c) => [c.id, c]));
  const siteOfCp = new Map((src.carParks as { id: string; siteId?: string }[]).map((c) => [c.id, c.siteId]));
  const q = query.q?.trim().toLowerCase();
  const plateKey = (s: string) => s.replace(/[\s-]/g, '').toLowerCase();

  // Every filter but the state, so the chips count what the other filters leave.
  const base = src.grants.filter((g) => {
    if (!kindMatches(g, kind)) return false;
    if (query.offerId && g.offerId !== query.offerId) return false;
    if (query.carParkId && g.carParkId !== query.carParkId) return false;
    if (query.year && (Number(g.from.slice(0, 4)) > query.year || Number((g.endedOn ?? g.to).slice(0, 4)) < query.year)) return false;
    const e = empById.get(g.employeeId);
    if (query.siteId && (g.carParkId ? siteOfCp.get(g.carParkId) : e?.siteId) !== query.siteId) return false;
    if (q) {
      const plate = plateOf(src, g, e, reqById.get(g.requestId));
      const hay = [g.id, g.requestId, nameOf(e, g.employeeId), e?.id ?? ''].join(' ').toLowerCase();
      if (!hay.includes(q) && !(plate && plateKey(plate).includes(plateKey(q)))) return false;
    }
    return true;
  });
  const inState = (g: Grant, s: GrantListState) => (s === 'all' ? true : s === 'due' ? isDue(g, today) : listState(g, today) === s);
  const counts = Object.fromEntries(GRANT_LIST_STATES.map((s) => [s, base.filter((g) => inState(g, s)).length])) as Record<GrantListState, number>;
  const matching = base
    .filter((g) => inState(g, state))
    .sort((a, b) => {
      const ea = nameOf(empById.get(a.employeeId), a.employeeId);
      const eb = nameOf(empById.get(b.employeeId), b.employeeId);
      return ea.localeCompare(eb) || a.from.localeCompare(b.from) || a.id.localeCompare(b.id);
    });
  const sorted = sortRows(matching, query.sort, (g, key) => grantSortValue(src, g, key, { empById, reqById, cpById, today }));
  const limit = query.all ? Math.max(1, sorted.length) : Math.max(1, Math.min(query.limit ?? 300, 2000));
  const offset = query.all ? 0 : Math.max(0, Math.min(query.offset ?? 0, Math.max(0, sorted.length - 1)));
  const rows = sorted.slice(offset, offset + limit).map((g): GrantRow => {
    const e = empById.get(g.employeeId);
    const offer = src.offerOf(g);
    const plate = plateOf(src, g, e, reqById.get(g.requestId));
    return {
      id: g.id,
      employee: { id: g.employeeId, name: nameOf(e, g.employeeId), siteId: e?.siteId ?? '' },
      offer: { id: g.offerId, name: offer?.name ?? { fr: g.offerId, en: g.offerId } },
      kind: g.kind,
      ...(g.crewRole ? { crewRole: g.crewRole } : {}),
      ...(g.carParkId ? { carParkId: g.carParkId, carPark: cpById.get(g.carParkId)?.name ?? g.carParkId } : {}),
      ...(plate ? { plate } : {}),
      from: g.from,
      to: g.to,
      ...(g.endedOn ? { endedOn: g.endedOn } : {}),
      ...(g.endReason ? { endReason: g.endReason } : {}),
      state: grantStateOn(g, today),
      ...(g.reviewOn ? { reviewOn: g.reviewOn } : {}),
      ...(g.condition && !g.condition.metAt ? { conditionBy: g.condition.by } : {}),
      ...(g.priceChf !== undefined ? { priceChf: priceToday(g, today) } : {}),
      ...(offer?.price ? { priceUnit: offer.price.unit } : {}),
      ...(g.subsidyChf !== undefined ? { subsidyChf: g.subsidyChf } : {}),
      ...(g.subsidyChf !== undefined && offer?.subsidy ? { subsidyPer: offer.subsidy.per } : {}),
      requestId: g.requestId,
      ...(src.notedGrants?.has(g.id) ? { hasNote: true } : {}),
    };
  });
  const offerIds = [...new Set(src.grants.filter(isPeriodGrant).map((g) => g.offerId))];
  const years = new Set<number>();
  for (const g of src.grants) {
    const a = Number(g.from.slice(0, 4));
    const b = Math.max(a, Number((g.endedOn ?? g.to).slice(0, 4)));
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
    carParks: (src.carParks as { id: string; name: string; siteId?: string }[]).map((c) => ({ id: c.id, name: c.name, siteId: c.siteId ?? '' })),
  };
}

/** The price on a day (U8: a price change for holders from a date). */
function priceToday(g: Grant, today: IsoDate): number | undefined {
  const past = [...(g.priceChanges ?? [])].filter((c) => c.from <= today).sort((a, b) => a.from.localeCompare(b.from)).pop();
  return past?.priceChf ?? g.priceChf;
}

/** GET /api/grants/:id. */
export function grantPage(src: GrantSource, g: Grant): GrantPage {
  const today = src.today;
  const e = src.employees.find((x) => x.id === g.employeeId);
  const offer = src.offerOf(g);
  const req = src.requests.find((r) => r.id === g.requestId);
  const round = req?.roundId ? src.rounds.find((r) => r.id === req.roundId) : undefined;
  const plate = plateOf(src, g, e, req);
  const releases = src.releases.filter((r) => r.grantId === g.id && !r.undoneAt);

  // Money of this grant this year, month by month: its own lines, and the credits of its releases.
  const year = today.slice(0, 4);
  const releaseIds = new Set(releases.map((r) => r.id));
  const payments: GrantPayment[] = [];
  const last = g.endedOn ?? g.to;
  if (isPeriodGrant(g)) {
    for (let m = 1; m <= 12; m++) {
      const month = `${year}-${String(m).padStart(2, '0')}`;
      if (month > today.slice(0, 7) || `${month}-31` < g.from || `${month}-01` > last) continue;
      const lines = src.ledger(month).filter((l) => l.employeeId === g.employeeId && l.ref && (l.ref === g.id || releaseIds.has(l.ref)));
      if (!lines.length) continue;
      const sum = (f: (k: string) => boolean) => Math.round(lines.filter((l) => f(l.kind)).reduce((a, l) => a + Math.abs(l.chf), 0) * 100) / 100;
      payments.push({ month, feeChf: sum((k) => k === 'permitFee'), creditChf: sum((k) => k === 'releaseCredit' || k === 'closureCredit'), subsidyChf: sum((k) => k === 'ptSubsidy' || k === 'bikeSubsidy' || k === 'mobilityBudget') });
    }
    payments.reverse();
  }

  // The grant before (a move's earlier segment, last year's) and after (the renewal or the next segment).
  // Perf: a renewal is always the same person's, so only their grants are searched (the same
  // answer, in the same order; was every grant times every grant).
  const mine = src.grants.filter((x) => x.employeeId === g.employeeId);
  const before = src.grants.find((x) => x.replacedBy === g.id) ?? mine.find((x) => x.id !== g.id && renewalsOf(x, mine)[0]?.id === g.id);
  const after = (g.replacedBy ? src.grants.find((x) => x.id === g.replacedBy) : undefined) ?? renewalsOf(g, mine)[0];
  const crew = g.crewId ? src.crews?.find((c) => c.id === g.crewId) : undefined;
  const empName = (id: string) => nameOf(src.employees.find((x) => x.id === id), id);
  const decided = req?.history.filter((h) => h.kind === 'decided' || (h.kind === 'statusChanged' && h.status === 'granted')).pop();

  return {
    grant: g,
    offer: { id: g.offerId, name: offer?.name ?? { fr: g.offerId, en: g.offerId } },
    employee: { id: g.employeeId, name: nameOf(e, g.employeeId), department: e?.department ?? '', siteId: e?.siteId ?? '' },
    actions: grantActionsOf(g, today),
    dates: grantDateRanges(g, today, src.grants),
    state: grantStateOn(g, today),
    ...(g.carParkId ? { carPark: src.carParks.find((c) => c.id === g.carParkId)?.name ?? g.carParkId } : {}),
    ...(plate ? { plate } : {}),
    ...(offer?.price ? { priceUnit: offer.price.unit } : {}),
    ...(g.subsidyChf !== undefined && offer?.subsidy ? { subsidyPer: offer.subsidy.per } : {}),
    ...((() => {
      const pay = subsidyPayOf(g, offer, today);
      return pay ? { pay } : {};
    })()),
    ...(req
      ? {
          request: {
            id: req.id,
            status: req.status,
            ...(req.decision?.at ? { decidedAt: req.decision.at } : decided ? { decidedAt: decided.at } : {}),
            ...(req.decision?.by ? { by: req.decision.by } : {}),
            ...(round ? { roundId: round.id, roundName: round.name } : {}),
            ...(req.madeBy || g.madeBy ? { madeByDesk: true } : {}),
          },
        }
      : {}),
    payments,
    releases: { count: releases.length, rebooked: releases.filter((r) => r.rebookedBy).length, ...(releases.length ? { last: releases.map((r) => r.date).sort().pop()! } : {}) },
    ...(before ? { previous: { id: before.id, from: before.from, to: before.endedOn ?? before.to } } : {}),
    ...(after ? { next: { id: after.id, from: after.from, to: after.endedOn ?? after.to } } : {}),
    ...(crew
      ? {
          crew: {
            id: crew.id,
            status: crew.status,
            driver: { id: crew.driverId, name: empName(crew.driverId) },
            passengers: crew.passengers.map((p) => ({ id: p.employeeId, name: empName(p.employeeId), state: p.state })),
          },
        }
      : {}),
  };
}

/** The query string of GET /api/grants, read leniently (unknown values fall back to the defaults). */
export function grantListQuery(q: URLSearchParams): GrantListQuery {
  const state = q.get('state') as GrantListState | null;
  const kind = q.get('kind') as GrantListKind | null;
  const limit = Number(q.get('limit'));
  const offset = Number(q.get('offset'));
  const year = Number(q.get('year'));
  const sort = parseSort(q.get('sort'), GRANT_SORT_KEYS);
  // Tables review: page/pageSize (the list contract); limit/offset still read.
  const paged = q.get('page') || q.get('pageSize') ? pageOf(q) : undefined;
  return {
    ...(offset > 0 ? { offset } : {}),
    ...(year >= 2000 && year < 2100 ? { year } : {}),
    ...(state && (GRANT_LIST_STATES as readonly string[]).includes(state) ? { state } : {}),
    ...(kind && (GRANT_LIST_KINDS as readonly string[]).includes(kind) ? { kind } : {}),
    ...(q.get('offerId') ? { offerId: q.get('offerId')! } : {}),
    ...(q.get('siteId') ? { siteId: q.get('siteId')! } : {}),
    ...(q.get('carParkId') ? { carParkId: q.get('carParkId')! } : {}),
    ...(q.get('q') ? { q: q.get('q')! } : {}),
    ...(limit > 0 ? { limit } : {}),
    ...(sort ? { sort } : {}),
    ...(q.get('all') === '1' ? { all: true } : {}),
    ...(paged ? { limit: paged.pageSize, offset: paged.offset } : {}),
  };
}
