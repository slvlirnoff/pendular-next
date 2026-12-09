/**
 * Lookups the processes share: offers, pools, prices, periods, request bookkeeping.
 */
import { offerAt } from '../offerVersions.js';
import type {
  CarParkId,
  DayPart,
  Decision,
  Grant,
  IsoDate,
  Localized,
  Offer,
  OfferType,
  ParkingRequest,
  PoolCategory,
  RequestEvent,
  Release,
  RequestStatus,
  SpacePool,
} from '../types.js';
import type { Booking } from '../types.js';
import type { ProcessContext, RuleSubject } from './context.js';
import { addDays, addYears, at, dateOf, lastOfMonth, monthOf } from './dates.js';
import { tzOffset, workCalendar } from '../calendar.js';
import type { CompanyConfig } from '../types.js';
import { exclusivityConflicts } from './rules.js';

export type Part = 'am' | 'pm';

/** The half days a day part takes: a full day or a shift takes both. */
export function partsOf(p: DayPart | undefined): Part[] {
  return p === 'am' ? ['am'] : p === 'pm' ? ['pm'] : ['am', 'pm'];
}

export function offerOf(ctx: ProcessContext, offerId: string): Offer {
  const o = ctx.offers.find((x) => x.id === offerId);
  if (!o) throw new Error(`unknown offer ${offerId}`);
  return o;
}

/** The offer as it was in the version a request (or grant, booking) was made under (T7). */
export function offerFor(ctx: Pick<ProcessContext, 'offers' | 'offerVersions'>, x: { offerId: string; offerVersion?: number }): Offer {
  const cur = offerOf(ctx as ProcessContext, x.offerId);
  return offerAt(cur, ctx.offerVersions ?? [], x.offerVersion);
}

/** The pool category an offer hands out by default. */
export function generalCategory(type: OfferType): PoolCategory {
  switch (type) {
    case 'occasional':
      return 'occasional';
    case 'visitor':
      return 'visitor';
    case 'carpool':
      return 'carpool';
    default:
      return 'yearly';
  }
}

/** Pools of a category in some car parks, in the order the car parks are given. */
export function poolsOf(ctx: ProcessContext, carParkIds: CarParkId[], category: PoolCategory): SpacePool[] {
  return carParkIds.flatMap((cp) => ctx.pools.filter((p) => p.carParkId === cp && p.category === category));
}

/** What the employee pays per unit of the offer's price at a car park. */
export function priceFor(offer: Offer, carParkId?: CarParkId): number | undefined {
  if (!offer.price) return undefined;
  const byCp = carParkId ? offer.price.byCarPark?.[carParkId] : undefined;
  return byCp ?? offer.price.chf;
}

/** The subject with the request attached, so its declared fields and partners count. */
export function subjectWith(ctx: ProcessContext, request: ParkingRequest): RuleSubject {
  const s = withReducedMobilitySource(ctx, ctx.subject(request.employeeId));
  // A disability card the desk checked on this request counts, unless the desk ruled on the
  // field directly.
  const card = request.proofs.find((p) => p.kind === 'disabilityCard' && p.checkedAt);
  if (card && s.checked.reducedMobility === undefined) {
    return { ...s, request, checked: { ...s.checked, reducedMobility: card.ok === true } };
  }
  return { ...s, request };
}

/**
 * Reduced mobility from the source the company names (K1, `CompanyConfig.reducedMobility.source`):
 * with `hr`, HR's flag decides and a declaration counts for nothing; with `both`, HR's flag counts
 * as checked and a checked declaration still counts; `declaredProof` (default) leaves the desk's check.
 */
export function withReducedMobilitySource(ctx: Pick<ProcessContext, 'config'>, s: RuleSubject): RuleSubject {
  const source = ctx.config?.reducedMobility.source;
  if (!source || source === 'declaredProof') return s;
  const hr = (s.employee.hr as { reducedMobility?: unknown }).reducedMobility === true;
  if (source === 'both' && !hr) return s;
  return { ...s, checked: { ...s.checked, reducedMobility: hr }, ...(hr ? { onFile: { ...s.onFile, reducedMobility: true } } : {}) };
}

/** The period a grant covers when the request does not say. */
export function defaultPeriod(offer: Offer, today: IsoDate): { from: IsoDate; to: IsoDate } {
  switch (offer.calendar.period) {
    case 'calendarYear':
      return { from: today, to: `${today.slice(0, 4)}-12-31` };
    case 'anniversary':
      return { from: today, to: addDays(addYears(today, 1), -1) };
    case 'month':
      return { from: today, to: lastOfMonth(monthOf(today)) };
    case 'oneOff':
      return { from: today, to: addDays(addYears(today, offer.subsidy?.everyYears ?? 1), -1) };
    default:
      return { from: today, to: today };
  }
}

/** When the daily round for a date runs: the working day before (company calendar), at the round time, local time. */
export function dailyRoundAt(date: IsoDate, config: Pick<CompanyConfig, 'dailyRoundAt' | 'timezone' | 'workdays' | 'holidayCalendar'>): string {
  const d = workCalendar(config).previous(date);
  return at(d, config.dailyRoundAt, tzOffset(d, config.dailyRoundAt, config.timezone));
}

/** A local date and time of the company as an ISO date-time with the zone's offset that day. */
export function localAt(date: IsoDate, time: string, config: Pick<CompanyConfig, 'timezone'>): string {
  return at(date, time, tzOffset(date, time, config.timezone));
}

/** A copy of the request with a status change, a decision and a history line. */
export function decide(
  request: ParkingRequest,
  now: string,
  status: RequestStatus,
  sentence: Localized,
  extra: Partial<ParkingRequest> = {},
  by: Decision['by'] = 'system',
): ParkingRequest {
  const outcome: Decision['outcome'] = status === 'granted' ? 'granted' : status === 'refused' ? 'refused' : status === 'waitlisted' ? 'waitlisted' : 'needsCheck';
  const event: RequestEvent = { at: now, by, kind: status === 'needsCheck' ? 'statusChanged' : 'decided', status, text: sentence.en ?? sentence.fr };
  return {
    ...request,
    ...extra,
    status,
    decision: { at: now, by, outcome, sentence },
    history: [...request.history, event],
  };
}

/** A grant still running on a date. */
export function activeOn(g: Grant, d: IsoDate): boolean {
  return g.from <= d && d <= (g.endedOn ?? g.to);
}

export function isPermit(g: Grant): boolean {
  return g.kind === 'permit' || g.kind === 'carpoolPermit';
}

/** Today at the clock of the context. */
export function today(ctx: ProcessContext): IsoDate {
  return dateOf(ctx.now);
}

/** Round to 5 centimes, the way Swiss amounts are paid. */
export function chf(x: number): number {
  return Math.round(x * 20) / 20;
}

/**
 * Even shares of a crew's price, one per member (requester first, then partners in order),
 * rounded to 5 centimes; the last share takes the rounding so the shares add up to the price.
 */
export function crewShares(crew: string[], price: number): { employeeId: string; priceShareChf: number }[] {
  const one = chf(price / crew.length);
  return crew.map((employeeId, i) => ({ employeeId, priceShareChf: i === crew.length - 1 ? chf(price - one * (crew.length - 1)) : one }));
}

/**
 * Reuse the half days `part` of a released space for a booking: the release comes back with the
 * part that was rebooked, and a new release for the half day still free, if any, so the credit
 * matches what was reused and the other half stays bookable.
 */
export function consumeRelease(rel: Release, part: DayPart, bookingId: string): Release[] {
  const used = partsOf(part);
  const rest = partsOf(rel.part).filter((p) => !used.includes(p));
  const { rebookedBy: _r, ...free } = rel;
  const taken: Release = { ...free, part: rest.length === 0 ? rel.part : used[0]!, rebookedBy: bookingId };
  return rest.length ? [taken, { ...free, id: `${rel.id}-${rest[0]}`, part: rest[0]! }] : [taken];
}

/** A free release whose half days cover `part`. */
export function releaseFits(rel: Release, part: DayPart): boolean {
  return !rel.undoneAt && !rel.rebookedBy && partsOf(part).every((p) => partsOf(rel.part).includes(p));
}

/** Monthly occasional quota for a person: the offer's, lower for PT subsidy or budget holders. */
export function quotaFor(offer: Offer, ctx: ProcessContext, employeeId: string): number | undefined {
  if (offer.type !== 'occasional') return undefined;
  const s = ctx.subject(employeeId);
  const holder = s.holdings
    ? !!(s.holdings.holdsPtSubsidy || s.holdings.holdsBudget)
    : s.grants.some((g) => g.kind === 'budget' || (g.kind === 'subsidy' && ctx.offers.find((o) => o.id === g.offerId)?.type === 'ptSubsidy'));
  const base = offer.quota?.perMonth;
  if (!holder) return base;
  return Math.min(base ?? Number.POSITIVE_INFINITY, ctx.config.occasionalDaysForSubsidyHolders);
}

/**
 * Days of the person's own occasional parking in a month (a half day counts a half), not visitor
 * days they host, not cancelled ones.
 */
export function quotaUsed(ctx: ProcessContext, employeeId: string, month: string, extra: Booking[] = []): number {
  const visitorPools = new Set(ctx.pools.filter((p) => p.category === 'visitor').map((p) => p.id));
  return [...ctx.bookings, ...extra]
    .filter((b) => b.employeeId === employeeId && monthOf(b.date) === month && (b.status === 'granted' || b.status === 'noShow'))
    .filter((b) => !b.visitor && !(b.poolId && visitorPools.has(b.poolId)))
    .reduce((a, b) => a + partsOf(b.part).length / 2, 0);
}

/** Whether a booking of `part` on `date` stays within the person's quota. */
export function withinQuota(offer: Offer, ctx: ProcessContext, employeeId: string, date: IsoDate, part: DayPart | undefined, extra: Booking[] = []): boolean {
  const q = quotaFor(offer, ctx, employeeId);
  if (q === undefined) return true;
  return quotaUsed(ctx, employeeId, monthOf(date), extra) + partsOf(part).length / 2 <= q;
}

/**
 * The grants a person gives up by taking `offer` from `from`: "one of" group conflicts end the
 * day before (a grant not started yet ends before it starts, so it never runs). "Not in the same
 * month" conflicts end nothing: `sameMonthConflicts` refuses the request instead.
 */
export function giveUp(employeeId: string, offer: Offer, from: IsoDate, to: IsoDate, ctx: ProcessContext): Grant[] {
  const groups = (ctx.groups ?? []).filter((g) => g.rule === 'oneOf');
  if (!groups.length) return [];
  const mine = ctx.grants.filter((g) => g.employeeId === employeeId && (g.endedOn ?? g.to) >= from);
  const end = addDays(from, -1);
  return exclusivityConflicts(offer, groups, mine, [], { from, to }, ctx.offers)
    .filter((c) => c.grantId)
    .map((c) => ({ ...mine.find((g) => g.id === c.grantId)!, endedOn: end }));
}

/** "Not in the same month" conflicts with what the person holds, with their sentences. */
export function sameMonthConflicts(employeeId: string, offer: Offer, from: IsoDate, to: IsoDate, ctx: ProcessContext): Localized[] {
  const groups = (ctx.groups ?? []).filter((g) => g.rule === 'notSameMonth');
  if (!groups.length) return [];
  const mine = ctx.grants.filter((g) => g.employeeId === employeeId);
  return exclusivityConflicts(offer, groups, mine, [], { from, to }, ctx.offers).map((c) => c.sentence);
}
