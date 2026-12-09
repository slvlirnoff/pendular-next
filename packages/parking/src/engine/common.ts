/**
 * Lookups the processes share: offers, pools, prices, periods, request bookkeeping.
 */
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
  RequestStatus,
  SpacePool,
} from '../types.js';
import type { ProcessContext, RuleSubject } from './context.js';
import { addDays, at, dateOf, isWeekend, lastOfMonth, monthOf } from './dates.js';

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
  const s = ctx.subject(request.employeeId);
  return { ...s, request };
}

/** The period a grant covers when the request does not say. */
export function defaultPeriod(offer: Offer, today: IsoDate): { from: IsoDate; to: IsoDate } {
  switch (offer.calendar.period) {
    case 'calendarYear':
    case 'anniversary':
      return { from: today, to: `${today.slice(0, 4)}-12-31` };
    case 'month':
      return { from: today, to: lastOfMonth(monthOf(today)) };
    case 'oneOff':
      return { from: today, to: addDays(today, 365 * (offer.subsidy?.everyYears ?? 1) - 1) };
    default:
      return { from: today, to: today };
  }
}

/** When the daily round for a date runs: the working day before, at the round time. */
export function dailyRoundAt(date: IsoDate, roundAt: string, offset: string): string {
  let d = addDays(date, -1);
  while (isWeekend(d)) d = addDays(d, -1);
  return at(d, roundAt, offset);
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
