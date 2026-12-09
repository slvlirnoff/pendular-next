/**
 * R1: occasional days over the monthly quota. Shared by the parking API, the fixture API
 * (`?mock=1`) and both apps, so a day is decided once and both sides say the same.
 */
import type { Booking, DeskAction, IsoDate, IsoDateTime, Offer, ParkingRequest, Placement, Round } from '../types.js';

/**
 * What happens to days over the quota, set on the offer (the request definition, Cyprien Q1):
 * `strict` refuses them; `deskApproval` sends them to the desk, with no maximum. X0 adds
 * `Offer.quota.overQuota` to the contract; until then it is read loosely, desk approval by default.
 */
export type OverQuotaPolicy = 'strict' | 'deskApproval';
export function overQuotaPolicy(offer: Pick<Offer, 'quota'> | undefined): OverQuotaPolicy {
  const q = offer?.quota as { overQuota?: unknown } | undefined;
  return q?.overQuota === 'strict' ? 'strict' : 'deskApproval';
}

/**
 * The quota group of an offer: offers with the same `quota.groupId` (X0) share one count, others
 * count on their own (quotas may differ per request type: full day, half day, visitor…).
 */
export function quotaGroupOf(offer: Pick<Offer, 'id' | 'quota'>): string {
  const g = (offer.quota as { groupId?: unknown } | undefined)?.groupId;
  return typeof g === 'string' && g ? g : offer.id;
}

/** Days within what is left and days over it, in date order; `left` null = no quota. */
export function splitOverQuota(dates: IsoDate[], left: number | null): { within: IsoDate[]; over: IsoDate[] } {
  const sorted = [...dates].sort();
  if (left === null) return { within: sorted, over: [] };
  const n = Math.max(0, left);
  return { within: sorted.slice(0, n), over: sorted.slice(n) };
}

export type QuotaDayState = 'waiting' | 'allowed' | 'refused' | 'cancelled';

export interface QuotaDayDecision {
  date: IsoDate;
  state: QuotaDayState;
  /** Who decided it (a desk user id) and when; absent while waiting. */
  by?: string;
  at?: IsoDateTime;
  /** The reason given with a refusal. */
  reason?: string;
}

const QUOTA_ACTIONS: DeskAction[] = ['allowOverQuota', 'refuseDays'];
const ISO = /\d{4}-\d{2}-\d{2}/g;

/** The days a quota decision event named: `days` when recorded, else read from "d1, d2: reason". */
function eventDays(e: ParkingRequest['history'][number]): IsoDate[] {
  if (e.days?.length) return e.days;
  return (e.text ?? '').split(': ')[0]!.match(ISO) ?? [];
}
function eventReason(e: ParkingRequest['history'][number]): string | undefined {
  const t = e.text ?? '';
  const i = t.indexOf(': ');
  return i >= 0 ? t.slice(i + 2) : undefined;
}

/**
 * Each asked day of a quota request with its own state: the desk's decision when there is one
 * (allowed, refused), cancelled when the employee withdrew it, otherwise still waiting.
 */
export function quotaDayStates(r: Pick<ParkingRequest, 'id' | 'dates' | 'history'>, bookings: Booking[]): QuotaDayDecision[] {
  const mine = bookings.filter((b) => b.requestId === r.id);
  return (r.dates ?? []).map((date) => {
    const ev = [...r.history].reverse().find((e) => e.kind === 'decided' && e.action && QUOTA_ACTIONS.includes(e.action) && eventDays(e).includes(date));
    const b = mine.find((x) => x.date === date);
    if (ev?.action === 'refuseDays') {
      const reason = eventReason(ev);
      return { date, state: 'refused', by: ev.by, at: ev.at, ...(reason ? { reason } : {}) };
    }
    if (b?.status === 'cancelled') return { date, state: 'cancelled', ...(ev ? { by: ev.by, at: ev.at } : {}) };
    if (ev?.action === 'allowOverQuota') return { date, state: 'allowed', by: ev.by, at: ev.at };
    if (b?.status === 'granted') return { date, state: 'allowed' };
    return { date, state: 'waiting' };
  });
}

/** The days of a quota request the desk can still decide. */
export const waitingQuotaDays = (r: Pick<ParkingRequest, 'id' | 'dates' | 'history'>, bookings: Booking[]): IsoDate[] =>
  quotaDayStates(r, bookings)
    .filter((d) => d.state === 'waiting')
    .map((d) => d.date);

/**
 * Why a quota action cannot take these days: a day already decided is never decided again
 * (A5-02: refusing 14 Dec also refused the allowed 11 Dec). Null when every day still waits.
 */
export function quotaDaysRefusal(r: Pick<ParkingRequest, 'id' | 'dates' | 'history'>, bookings: Booking[], days: IsoDate[] | undefined): string | null {
  const states = quotaDayStates(r, bookings);
  const decided = states.filter((s) => s.state !== 'waiting' && (days?.length ? days.includes(s.date) : false));
  if (decided.length) return `dayDecided: ${decided.map((d) => `${d.date} is already ${d.state}`).join(', ')}`;
  if (!days?.length && !states.some((s) => s.state === 'waiting')) return 'dayDecided: no day of this request is still waiting';
  return null;
}

/**
 * A daily round's waitlist after a freed day went to someone on it (A4-08): their line shows
 * granted, with the day, so the round view says where the space went.
 */
export function roundWithPromoted(round: Round, requestId: string, date: IsoDate): Round {
  if (!round.result) return round;
  const hit = round.result.waitlist.some((p) => p.requestId === requestId);
  if (!hit) return round;
  const waitlist: Placement[] = round.result.waitlist.map((p) =>
    p.requestId === requestId
      ? { ...p, granted: true, note: `freed day ${date}`, sentence: { en: `A space came free on ${date}: granted from the waitlist.`, fr: `Une place s’est libérée le ${date} : accordée depuis la liste d’attente.` } }
      : p,
  );
  return { ...round, result: { ...round.result, waitlist } };
}

/** People still waiting on a round's waitlist (a promoted line no longer waits). */
export const stillWaiting = (waitlist: Placement[]): number => waitlist.filter((p) => !p.granted).length;
