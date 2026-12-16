/**
 * ST1 (storage review, Cyprien 15 Dec 2026): the waiting list of a day closes before the day starts.
 * People who are not granted come another way; a space offered at noon is no use to them, all the
 * more if it then counts against their quota.
 *
 * A waitlisted day closes when its slot starts (07:00 for a full day, the afternoon slot at its own
 * start), or earlier when the company sets `waitlistClosesAt` (e.g. 18:00 the day before). After
 * that nothing is offered from it, whatever is released. The daily job (`closeWaitlists`) closes
 * every day past its time on the next clock move, so older data is cleaned by the same code.
 */
import type { Booking, CompanyConfig, IsoDate, IsoDateTime, Localized, ParkingRequest } from '../types.js';
import { localAt } from './common.js';
import { addDays } from './dates.js';
import { slotFor, type SlotConfig, type SlotRef } from './slots.js';

type CloseConfig = Pick<CompanyConfig, 'timezone' | 'waitlistClosesAt'> & Partial<SlotConfig>;

/** When the waiting list of this day and slot closes: the slot's start, or the company's earlier time the day before. */
export function waitlistClosesAt(date: IsoDate, slot: SlotRef, config: CloseConfig): IsoDateTime {
  const start = localAt(date, slotFor(config, slot).from, config);
  const before = config.waitlistClosesAt ? localAt(addDays(date, -1), config.waitlistClosesAt, config) : null;
  return before && Date.parse(before) < Date.parse(start) ? before : start;
}

/** The day's waiting list is closed at `now`. */
export function waitlistClosed(date: IsoDate, slot: SlotRef, now: IsoDateTime, config: CloseConfig): boolean {
  return Date.parse(waitlistClosesAt(date, slot, config)) <= Date.parse(now);
}

/** "No space came free": the sentence a closed day request carries, in every language. */
export const NO_SPACE_CAME_FREE: Localized = {
  fr: 'Aucune place ne s’est libérée pour ce jour. La liste d’attente est close.',
  en: 'No space came free for this day. The waiting list is closed.',
  de: 'Für diesen Tag wurde kein Platz frei. Die Warteliste ist geschlossen.',
  it: 'Per questo giorno non si è liberato alcun posto. La lista d’attesa è chiusa.',
};

export interface ClosedWaitlists {
  /** Requests whose every waitlisted day closed: status `expired`. */
  requests: ParkingRequest[];
  /** Bookings of closed days still waiting (`waitlisted`, or `requested` behind a published round): `cancelled`. */
  bookings: Booking[];
  /** Per request that expired, the days that closed (for the notice). */
  closed: { requestId: string; employeeId: string; dates: IsoDate[] }[];
}

/**
 * Closes the waiting lists that are past their time: day requests still `waitlisted` whose days have
 * all closed become `expired`; their bookings still waiting are cancelled. A request with a day still
 * open keeps waiting for that day (its closed days' bookings are cancelled now).
 */
export function closeWaitlists(requests: readonly ParkingRequest[], bookingsOf: (r: ParkingRequest) => readonly Booking[], now: IsoDateTime, config: CloseConfig): ClosedWaitlists {
  const out: ClosedWaitlists = { requests: [], bookings: [], closed: [] };
  for (const r of requests) {
    if (r.status !== 'waitlisted' || !r.dates?.length) continue;
    const closedDays = r.dates.filter((d) => waitlistClosed(d, r, now, config));
    if (!closedDays.length) continue;
    const granted = new Set(
      bookingsOf(r)
        .filter((b) => b.status === 'granted')
        .map((b) => b.date),
    );
    for (const b of bookingsOf(r)) {
      if ((b.status === 'waitlisted' || b.status === 'requested') && closedDays.includes(b.date)) out.bookings.push({ ...b, status: 'cancelled' });
    }
    // Still waiting for a day that is open, or a day already granted: the request stays as it is.
    const open = r.dates.filter((d) => !closedDays.includes(d) && !granted.has(d));
    if (open.length) continue;
    const lost = closedDays.filter((d) => !granted.has(d));
    out.requests.push({
      ...r,
      status: granted.size ? 'granted' : 'expired',
      inbox: [],
      history: [...r.history, { at: now, by: 'system', kind: 'statusChanged', status: granted.size ? 'granted' : 'expired', text: NO_SPACE_CAME_FREE.en, sentence: NO_SPACE_CAME_FREE, days: lost }],
    });
    if (lost.length) out.closed.push({ requestId: r.id, employeeId: r.employeeId, dates: lost });
  }
  return out;
}
