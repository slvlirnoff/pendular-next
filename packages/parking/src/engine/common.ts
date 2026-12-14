/**
 * Lookups the processes share: offers, pools, prices, periods, request bookkeeping.
 */
import { offerAt } from '../offerVersions.js';
import type {
  CarParkId,
  CarpoolCrew,
  EmployeeId,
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
import type { DailyTimes } from '../policies.js';
import { exclusivityConflicts, passes } from './rules.js';
import { companySlots, releaseRulesOf, slotFields, slotFor, spanOf, weightOf, type SlotRef } from './slots.js';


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
    case 'motorbike':
      return 'motorbike';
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

/**
 * M2: the price of a permit at a car park the desk offered. The offer's own price there, else (a car
 * park at another site, not in the offer) the price of an active offer of the same type that has it.
 */
export function priceAtCarPark(offer: Offer, offers: Offer[], carParkId: CarParkId | undefined): number | undefined {
  if (!carParkId || offer.carParkIds.includes(carParkId)) return priceFor(offer, carParkId);
  const there = offers.find((o) => o.active && o.type === offer.type && o.carParkIds.includes(carParkId));
  return there ? priceFor(there, carParkId) : priceFor(offer, carParkId);
}

/**
 * B4 (QW7): the crew a person rides in whose driver does not drive on every one of these dates
 * (their space released): a day space then puts the passenger first in line (carpool tier).
 */
export function crewDriverAway(crews: CarpoolCrew[], employeeId: EmployeeId, dates: IsoDate[]): CarpoolCrew | undefined {
  if (!dates.length) return undefined;
  return crews.find(
    (c) =>
      c.status !== 'ended' &&
      c.passengers.some((p) => p.employeeId === employeeId && p.state === 'confirmed' && dates.every((d) => (!p.joinedOn || p.joinedOn <= d) && (!p.leftOn || d <= p.leftOn))) &&
      dates.every((d) => (c.daysOff ?? []).includes(d)),
  );
}

/**
 * B4 (QW7): a passenger's day request on days their driver does not drive counts with the crew, so
 * a carpool tier (`carpoolConfirmed`) puts them first in line for a day space.
 */
function dayCrew(ctx: ProcessContext, request: ParkingRequest): CarpoolCrew | undefined {
  return request.dates?.length && ctx.crews ? crewDriverAway(ctx.crews, request.employeeId, request.dates) : undefined;
}

/** The subject with the request attached, so its declared fields and partners count. */
export function subjectWith(ctx: ProcessContext, request: ParkingRequest): RuleSubject {
  const s = withReducedMobilitySource(ctx, ctx.subject(request.employeeId));
  // A disability card the desk checked on this request counts, unless the desk ruled on the
  // field directly.
  const card = request.proofs.find((p) => p.kind === 'disabilityCard' && p.checkedAt);
  if (card && s.checked.reducedMobility === undefined) {
    const crew = request.crewId ? ctx.crews?.find((c) => c.id === request.crewId) : dayCrew(ctx, request);
    return { ...s, request, checked: { ...s.checked, reducedMobility: card.ok === true }, ...(crew ? { crew } : {}) };
  }
  const crew = request.crewId ? ctx.crews?.find((c) => c.id === request.crewId) : dayCrew(ctx, request);
  return { ...s, request, ...(crew ? { crew } : {}) };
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
export function dailyRoundAt(date: IsoDate, config: Pick<CompanyConfig, 'dailyRoundAt' | 'timezone' | 'workdays' | 'holidayCalendar'>, time: string = config.dailyRoundAt): string {
  const d = workCalendar(config).previous(date);
  return at(d, time, tzOffset(d, time, config.timezone));
}

/** A car park's daily round times (its site's daily policy, else the company values). */
export function dailyTimesAt(ctx: Pick<ProcessContext, 'config' | 'dailyTimes'>, carParkId: string | undefined): DailyTimes {
  return ctx.dailyTimes?.(carParkId) ?? { runsAt: ctx.config.dailyRoundAt, leftoversUntil: ctx.config.leftoversUntil };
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

/** A grant still running on a date (a days or visitor grant: one of its days). */
export function activeOn(g: Grant, d: IsoDate): boolean {
  return g.from <= d && d <= (g.endedOn ?? g.to) && (!g.dates || g.dates.includes(d));
}

/** A grant that holds a space: a permit, or a carpool driver's permit (a passenger's grant holds none). */
export function isPermit(g: Grant): boolean {
  return (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.crewRole !== 'passenger';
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
 * Reuse a released space for a booking (T6): the release comes back with the slot that was
 * rebooked, and new releases for what is still free of it (the company slots that fit in the
 * rest, largest first), so the credit matches what was reused and the rest stays bookable. A
 * booking of the release's own slot takes it whole. `releaseFits` says when a booking may use it.
 */
export function consumeRelease(rel: Release, x: SlotRef, bookingId: string, config: CompanyConfig | undefined): Release[] {
  const { rebookedBy: _r, ...free } = rel;
  const relSlot = slotFor(config, rel);
  const used = slotFor(config, x);
  if (used.id === relSlot.id || !releaseRulesOf(config).splitOnRebook) return [{ ...free, rebookedBy: bookingId }];
  const [ra, rb] = spanOf(relSlot);
  const [ua, ub] = spanOf(used);
  const taken: Release = { ...free, ...slotFields(config, used.id), rebookedBy: bookingId };
  // What is left of the released slot, as company slots (largest first, no overlap).
  const picked: [number, number][] = [[ua, ub]];
  const rest: Release[] = [];
  const cands = companySlots(config)
    .filter((s) => !s.shiftId)
    .map((s) => ({ s, sp: spanOf(s) }))
    .filter(({ sp }) => sp[0] >= ra && sp[1] <= rb)
    .sort((a, b) => b.sp[1] - b.sp[0] - (a.sp[1] - a.sp[0]) || a.sp[0] - b.sp[0]);
  for (const { s, sp } of cands) {
    if (picked.some(([a, b]) => sp[0] < b && a < sp[1])) continue;
    picked.push(sp);
    rest.push({ ...free, id: `${rel.id}-${s.id}`, ...slotFields(config, s.id) });
  }
  return [taken, ...rest];
}

/**
 * A free release a booking of slot `x` can use: the booking's slot lies inside the released slot;
 * when the company does not split released days (`release.splitOnRebook` off), only the same slot.
 */
export function releaseFits(rel: Release, x: SlotRef, config: CompanyConfig | undefined): boolean {
  if (rel.undoneAt || rel.rebookedBy) return false;
  const r = slotFor(config, rel);
  const b = slotFor(config, x);
  if (r.id === b.id) return true;
  if (!releaseRulesOf(config).splitOnRebook) return false;
  const [ra, rb] = spanOf(r);
  const [ba, bb] = spanOf(b);
  return ra <= ba && bb <= rb;
}

/** Monthly occasional quota for a person: the first quota rule they match (PT subsidy holders, carpool passengers...), else the offer's. */
export function quotaFor(offer: Offer, ctx: ProcessContext, employeeId: string, carParkId?: string): number | undefined {
  if (offer.type !== 'occasional') return undefined;
  // Cyprien 14 Dec: the daily policy's quota-exempt tier (and the tiers above it) have no quota.
  if (ctx.quotaExempt?.(employeeId, carParkId ?? offer.carParkIds[0])) return undefined;
  const hit = offer.quota?.byCondition?.find((x) => passes(x.when, ctx.subject(employeeId)));
  return hit ? hit.perMonth : offer.quota?.perMonth;
}

/**
 * Days of the person's own occasional parking in a month (each booking counts its slot's weight:
 * a half day 0.5, T6), not visitor days they host, not cancelled ones.
 */
export function quotaUsed(ctx: ProcessContext, employeeId: string, month: string, extra: Booking[] = []): number {
  const visitorPools = new Set(ctx.pools.filter((p) => p.category === 'visitor').map((p) => p.id));
  return [...ctx.bookings, ...extra]
    .filter((b) => b.employeeId === employeeId && monthOf(b.date) === month && (b.status === 'granted' || b.status === 'noShow'))
    .filter((b) => !b.visitor && !(b.poolId && visitorPools.has(b.poolId)))
    .reduce((a, b) => a + weightOf(ctx.config, b), 0);
}

/** Whether a booking of slot `x` on `date` stays within the person's quota. */
export function withinQuota(offer: Offer, ctx: ProcessContext, employeeId: string, date: IsoDate, x: (SlotRef & { carParkId?: string }) | undefined, extra: Booking[] = [], carParkId?: string): boolean {
  const q = quotaFor(offer, ctx, employeeId, carParkId ?? x?.carParkId);
  if (q === undefined) return true;
  return quotaUsed(ctx, employeeId, monthOf(date), extra) + weightOf(ctx.config, x ?? {}) <= q;
}

/**
 * The grants a person gives up by taking `offer` from `from`: "one of" group conflicts end the
 * day before (a grant not started yet ends before it starts, so it never runs). "Not in the same
 * month" conflicts end nothing: `sameMonthConflicts` refuses the request instead.
 */
export function giveUp(employeeId: string, offer: Offer, from: IsoDate, to: IsoDate, ctx: ProcessContext): Grant[] {
  const groups = (ctx.groups ?? []).filter((g) => g.rule === 'oneOf');
  if (!groups.length) return [];
  // M2: a carpool passenger's grant is never given up here (their permit goes on leave instead).
  const mine = ctx.grants.filter((g) => g.employeeId === employeeId && g.crewRole !== 'passenger' && (g.endedOn ?? g.to) >= from);
  const end = addDays(from, -1);
  return exclusivityConflicts(offer, groups, mine, [], { from, to }, ctx.offers)
    .filter((c) => c.grantId)
    .map((c) => ({ ...mine.find((g) => g.id === c.grantId)!, endedOn: end, endReason: 'switched' as const }));
}

/** "Not in the same month" conflicts with what the person holds, with their sentences. */
export function sameMonthConflicts(employeeId: string, offer: Offer, from: IsoDate, to: IsoDate, ctx: ProcessContext): Localized[] {
  const groups = (ctx.groups ?? []).filter((g) => g.rule === 'notSameMonth');
  if (!groups.length) return [];
  const mine = ctx.grants.filter((g) => g.employeeId === employeeId);
  return exclusivityConflicts(offer, groups, mine, [], { from, to }, ctx.offers).map((c) => c.sentence);
}
