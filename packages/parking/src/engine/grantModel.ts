/**
 * Grant model (Cyprien, 10 Dec 2026): every granted request has a grant, and the request lists it.
 *
 * Permits, carpool permits, subsidies and budgets are made by the processes and rounds (as before).
 * This module adds what was missing:
 * - day bookings (occasional, motorbike) become one 'days' grant per request, a host's visitor days
 *   one 'visitor' grant; each granted day keeps its booking, with `grantId` (the gate list and
 *   occupancy still read days);
 * - a granted quota increase becomes a 'quota' grant for its period;
 * - `request.grantIds` lists every grant whose `requestId` is the request;
 * - `endGrant` stores why a grant ended early (`endReason`).
 *
 * `settleRequest` is pure: the API runs it on the requests and bookings a write changed, the mock
 * after every write, and the seed on everything.
 */
import type { Booking, Grant, GrantEndReason, GrantId, GrantState, IsoDate, IsoDateTime, Offer, ParkingRequest } from '../types.js';
import { addDays } from './dates.js';
import { suspendedOn } from './grantActions.js';

/** Offer types whose granted request is a set of days (bookings), not a period. */
const DAY_TYPES = new Set<Offer['type']>(['occasional', 'motorbike', 'visitor']);

/** Kinds a request makes over its days or for a quota, not a benefit for a period (permit, subsidy, budget, carpool). */
export const DAY_GRANT_KINDS: ReadonlySet<Grant['kind']> = new Set(['days', 'visitor', 'quota']);

/** A benefit held for a period: permit, carpool permit, subsidy, budget (what "held" meant before the grant model). */
export const isPeriodGrant = (g: Pick<Grant, 'kind'>): boolean => !DAY_GRANT_KINDS.has(g.kind);

/** The grant ends after `lastDay` (before its start: it never runs), with why and when. */
export function endGrant(g: Grant, lastDay: IsoDate, reason: GrantEndReason, at?: IsoDateTime): Grant {
  const endedOn = lastDay < g.from ? addDays(g.from, -1) : lastDay;
  return { ...g, endedOn, endReason: reason, ...(at ? { endedAt: at } : {}) };
}

/** starting (not begun), active, suspended (a long leave on that day), ended (past its last day, or never ran). */
export function grantStateOn(g: Pick<Grant, 'from' | 'to' | 'endedOn' | 'suspensions' | 'dates'>, day: IsoDate): GrantState {
  const last = g.endedOn ?? g.to;
  if (last < g.from || day > last || (g.dates && !g.dates.length)) return 'ended';
  if (day < g.from) return 'starting';
  return suspendedOn(g, day) ? 'suspended' : 'active';
}

/** The grant id a request's days, visitor or quota grant gets: one per request. */
export const requestGrantId = (requestId: string): GrantId => `G-${requestId}`;

/** A day of a days grant: granted, or granted and not used. */
const heldDay = (b: Booking) => b.status === 'granted' || b.status === 'noShow';

export interface SettleInput {
  request: ParkingRequest;
  offer?: Offer;
  /** Every grant made from this request (any kind). */
  grants: Grant[];
  /** Every booking of this request. */
  bookings: Booking[];
  now: IsoDateTime;
}

export interface Settled {
  /** The request with its new `grantIds`, when they changed. */
  request?: ParkingRequest;
  /** Grants to store (new or changed). */
  grants: Grant[];
  /** Bookings to store (their `grantId` changed). */
  bookings: Booking[];
}

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined) => (a ?? []).length === (b ?? []).length && (a ?? []).every((x, i) => x === b![i]);

/** Brings a request's day / visitor / quota grant and its `grantIds` in line with its decision and bookings. */
export function settleRequest({ request: r, offer, grants, bookings, now }: SettleInput): Settled {
  const out: Settled = { grants: [], bookings: [] };
  const mine = grants.filter((g) => g.requestId === r.id);
  const own = mine.find((g) => g.kind === 'days' || g.kind === 'visitor' || g.kind === 'quota');
  let made: Grant | undefined;

  if (r.kind === 'quotaIncrease' && r.quotaIncrease) {
    const q = r.quotaIncrease;
    if (r.status === 'granted') {
      const next: Grant = {
        ...(own ?? { id: requestGrantId(r.id), requestId: r.id, employeeId: r.employeeId, kind: 'quota' as const }),
        offerId: q.offerId ?? r.offerId,
        from: q.period.from,
        to: q.period.to,
        quota: { perMonth: q.grantedPerMonth ?? q.askedPerMonth, ...(q.offerId ? { offerId: q.offerId } : {}), ...(q.groupId ? { groupId: q.groupId } : {}) },
        ...(r.madeBy ? { madeBy: r.madeBy } : {}),
      };
      made = next;
    } else if (own && !own.endedOn && r.status === 'cancelled') made = endGrant(own, addDays(own.from, -1), 'returned', now);
  } else if (!r.kind || r.kind === 'offer') {
    const days = offer ? DAY_TYPES.has(offer.type) : !r.period && !!r.dates?.length;
    if (days && !mine.some((g) => g.kind !== 'days' && g.kind !== 'visitor')) {
      const held = bookings.filter((b) => b.requestId === r.id && heldDay(b)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      const dates = [...new Set(held.map((b) => b.date))];
      if (dates.length) {
        const first = held[0]!;
        const kind = offer?.type === 'visitor' || held.some((b) => b.visitor) ? ('visitor' as const) : ('days' as const);
        const { endedOn: _e, endReason: _r, endedAt: _a, ...base } = own ?? ({} as Partial<Grant>);
        const visitor = held.find((b) => b.visitor)?.visitor;
        const to = dates[dates.length - 1]!;
        // Its future days taken back: it keeps why it ended, on its last day held.
        const ended = own?.endReason && own.endedOn && own.endedOn >= to ? { endedOn: to, endReason: own.endReason, ...(own.endedAt ? { endedAt: own.endedAt } : {}) } : {};
        made = {
          ...base,
          id: own?.id ?? requestGrantId(r.id),
          requestId: r.id,
          employeeId: r.employeeId,
          offerId: r.offerId,
          kind,
          carParkId: first.carParkId,
          ...(first.poolId ? { poolId: first.poolId } : {}),
          from: dates[0]!,
          to,
          dates,
          ...(r.offerVersion ? { offerVersion: r.offerVersion } : {}),
          ...(visitor ? { visitor } : {}),
          ...(r.madeBy ? { madeBy: r.madeBy } : {}),
          ...ended,
        };
      } else if (own && !own.endedOn && bookings.some((b) => b.requestId === r.id && b.grantId === own.id)) {
        // Every day it had was cancelled: it never runs.
        made = { ...endGrant(own, addDays(own.from, -1), 'daysCancelled', now), dates: [] };
      }
      const gid = made && made.dates?.length ? made.id : undefined;
      if (gid) for (const b of held) if (b.grantId !== gid) out.bookings.push({ ...b, grantId: gid });
    }
  }

  if (made && (!own || JSON.stringify(own) !== JSON.stringify(made))) out.grants.push(made);
  // B8 (B6 review): a granted extension lists the grant it extends (the same grant runs on).
  const extended = r.extendsGrantId && r.status === 'granted' ? grants.find((g) => g.id === r.extendsGrantId) : undefined;
  // R1 (D-16): the grants given here are often only this request's own, so the extended one is listed by id.
  const extendedId = extended?.id ?? (r.extendsGrantId && r.status === 'granted' ? r.extendsGrantId : undefined);
  const ids = [...new Set([...mine.filter((g) => g.id !== made?.id).map((g) => g.id), ...(made ? [made.id] : []), ...(extendedId ? [extendedId] : [])])].sort(byGrantOrder(extended ? [...mine, extended] : mine, made));
  if (!sameList(r.grantIds, ids)) out.request = { ...r, grantIds: ids };
  return out;
}

/** Oldest first: by start date, then id (a move's segment "-m1" after the grant it continues). */
function byGrantOrder(mine: Grant[], made: Grant | undefined) {
  const from = new Map([...mine, ...(made ? [made] : [])].map((g) => [g.id, g.from]));
  return (a: string, b: string) => {
    const fa = from.get(a) ?? '';
    const fb = from.get(b) ?? '';
    return fa < fb ? -1 : fa > fb ? 1 : a < b ? -1 : a > b ? 1 : 0;
  };
}

/**
 * Settles many requests at once (the seed, the mock): grants and bookings indexed by request.
 * Returns only what changed.
 */
export function settleAll(input: { requests: ParkingRequest[]; offers: Offer[]; grants: Grant[]; bookings: Booking[]; now: IsoDateTime; only?: Set<string> }): Settled & { requests: ParkingRequest[] } {
  const offerById = new Map(input.offers.map((o) => [o.id, o]));
  const grantsBy = group(input.grants, (g) => g.requestId);
  const bookingsBy = group(input.bookings, (b) => b.requestId);
  const out = { requests: [] as ParkingRequest[], grants: [] as Grant[], bookings: [] as Booking[] };
  for (const r of input.requests) {
    if (input.only && !input.only.has(r.id)) continue;
    const s = settleRequest({ request: r, offer: offerById.get(r.offerId), grants: grantsBy.get(r.id) ?? [], bookings: bookingsBy.get(r.id) ?? [], now: input.now });
    if (s.request) out.requests.push(s.request);
    out.grants.push(...s.grants);
    out.bookings.push(...s.bookings);
  }
  return out;
}

function group<T>(xs: T[], key: (x: T) => string | undefined): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    if (!k) continue;
    const l = m.get(k);
    if (l) l.push(x);
    else m.set(k, [x]);
  }
  return m;
}

/**
 * Whether a person already holds an offer for the period they would ask for now (run 3 of the organic
 * simulation): a 2026 permit that ends on 31 December does not hold the 2027 one, so a holder can ask in the
 * open 2027 round. A subsidy given once every few years stays held while any grant of it runs.
 */
export const holdsFor = (
  grants: readonly Pick<Grant, 'offerId' | 'kind' | 'to' | 'endedOn' | 'crewRole'>[],
  offer: { id: string; subsidy?: { everyYears?: number } },
  periodFrom: string,
): boolean =>
  grants.some((g) => g.offerId === offer.id && g.crewRole !== 'passenger' && isPeriodGrant(g) && (offer.subsidy?.everyYears || (g.endedOn ?? g.to) >= periodFrom));
