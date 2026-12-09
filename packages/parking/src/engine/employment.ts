/**
 * Leavers and mid-year joiners (T13). Pure functions on plain data, shared by the parking API, the
 * fixture API (mock mode) and the demo generator.
 *
 * `Employee.employment` holds the dates: `from` = first working day of a joiner, `to` = last
 * working day of a leaver (inclusive). Absent = employed for the whole demo period.
 *
 * What leaving does (`leaverEffects`), idempotent so it can run again after a publish or an upload:
 * - grants (permits, subsidies, budgets) end on the last day; a grant that had not started never runs.
 *   The ledger prorates by the days a grant runs in a month, so subsidies and fees follow by themselves;
 * - bookings after the last day are cancelled;
 * - open requests are closed with a sentence, or shortened to the last day when part of them is before it;
 * - each permit space and each booked day freed after the last day is handed on (`freed`): the API
 *   promotes the first person waiting (`promoteWaitlist`, the same rule as a returned permit or a
 *   cancelled day, R1), with a start date the day after the last day.
 * - carpool (K2): a passenger who leaves leaves their crew (`leaveCrew`: their grant ends, a driver
 *   left alone gets the grace period); a driver who leaves ends the crew's ride, so each passenger's
 *   grant ends on the same day and the crew records `endedOn` (`settleCrew` closes it then).
 * Nothing here names the leaver to anyone else: the promoted person reads "a space came free".
 */
import { fmtDate } from '../format.js';
import type { Booking, CarpoolCrew, CompanyConfig, DayPart, Employee, Grant, IsoDate, IsoDateTime, Localized, ParkingRequest, RequestEvent } from '../types.js';
import { leaveCrew } from './carpool.js';
import { isPermit } from './common.js';
import { addDays } from './dates.js';
import { each, type Full } from './text.js';

/** The person's employment dates, empty when none are known. */
export function employmentOf(e: Pick<Employee, 'employment'>): { from?: IsoDate; to?: IsoDate } {
  return e.employment ?? {};
}

/** Employed on a day: on or after the first day, on or before the last day. */
export function employedOn(e: Pick<Employee, 'employment'>, d: IsoDate): boolean {
  const { from, to } = employmentOf(e);
  return (!from || d >= from) && (!to || d <= to);
}

/** A joiner who has not started on `today`. */
export const startsLater = (e: Pick<Employee, 'employment'>, today: IsoDate): boolean => !!e.employment?.from && e.employment.from > today;

/** Has a last day on or after `today` (still here, leaving). */
export const leavesLater = (e: Pick<Employee, 'employment'>, today: IsoDate): boolean => !!e.employment?.to && e.employment.to >= today;

/**
 * A period cut to the employment dates: a joiner's permit starts on their first day, a leaver's
 * request ends on their last. Null when nothing of it is within them.
 */
export function clampToEmployment(period: { from: IsoDate; to: IsoDate }, e: Pick<Employee, 'employment'>): { from: IsoDate; to: IsoDate } | null {
  const { from, to } = employmentOf(e);
  const out = { from: from && from > period.from ? from : period.from, to: to && to < period.to ? to : period.to };
  return out.from <= out.to ? out : null;
}

const LANGS = ['fr', 'en', 'de', 'it'] as const;
const day = (d: IsoDate) => each((l) => fmtDate(d, l, { weekday: 'short', year: true }));

/** "Closed: your last working day is Fri 18 Dec 2026." */
export function leaverClosedSentence(lastDay: IsoDate): Full {
  const d = day(lastDay);
  return {
    fr: `Clôturée : votre dernier jour de travail est le ${d.fr}.`,
    en: `Closed: your last working day is ${d.en}.`,
    de: `Abgeschlossen: Ihr letzter Arbeitstag ist ${d.de}.`,
    it: `Chiusa: il suo ultimo giorno di lavoro è ${d.it}.`,
  };
}

/** "Ends on Fri 18 Dec 2026, your last working day." */
export function leaverEndsSentence(lastDay: IsoDate): Full {
  const d = day(lastDay);
  return {
    fr: `Se termine le ${d.fr}, votre dernier jour de travail.`,
    en: `Ends on ${d.en}, your last working day.`,
    de: `Endet am ${d.de}, Ihrem letzten Arbeitstag.`,
    it: `Termina il ${d.it}, il suo ultimo giorno di lavoro.`,
  };
}

/** For the person promoted: no name, only when the space is theirs. */
export function promotedFromSentence(from: IsoDate): Full {
  const d = day(from);
  return {
    fr: `Une place se libère : elle est à vous dès le ${d.fr}.`,
    en: `A space comes free: it is yours from ${d.en}.`,
    de: `Ein Platz wird frei: Er gehört Ihnen ab ${d.de}.`,
    it: `Si libera un posto: è suo dal ${d.it}.`,
  };
}

/** A joiner asks before their first day: their offers start then. */
export function startsOnSentence(from: IsoDate): Full {
  const d = day(from);
  return {
    fr: `Dès votre premier jour, le ${d.fr}.`,
    en: `From your first day, ${d.en}.`,
    de: `Ab Ihrem ersten Arbeitstag, ${d.de}.`,
    it: `Dal suo primo giorno, ${d.it}.`,
  };
}

/** A space or a day handed on because its holder leaves. */
export interface Freed {
  carParkId: string;
  poolId?: string;
  /** A permit space: free from this day to the end of the grant. */
  from?: IsoDate;
  /** A booked day. */
  date?: IsoDate;
  part?: DayPart;
  /** The booked day's slot (T6). */
  slotId?: string;
}

export interface LeaverEffects {
  employeeId: string;
  lastDay: IsoDate;
  /** Grants that now end on the last day (or never run). */
  grants: Grant[];
  /** Requests closed (cancelled) or shortened to the last day. */
  requests: ParkingRequest[];
  closed: string[];
  shortened: string[];
  /** Bookings after the last day, now cancelled. */
  bookings: Booking[];
  /** What goes to the people waiting, in this order. */
  freed: Freed[];
  /** Carpool crews the leaver was in, as they are after (K2). */
  crews: CarpoolCrew[];
}

const LIVE: ParkingRequest['status'][] = ['draft', 'submitted', 'needsCheck', 'waitlisted'];

/**
 * What leaving on `employment.to` changes, from the state as it is now. Empty lists when the
 * person has no last day or it is already applied. `today` decides which freed days still matter
 * (a day or a space in the past is not handed on).
 */
export function leaverEffects(
  e: Pick<Employee, 'id' | 'employment'>,
  state: { grants: Grant[]; requests: ParkingRequest[]; bookings: Booking[]; crews?: CarpoolCrew[] },
  now: IsoDateTime,
  today: IsoDate,
  by = 'system',
  carpool?: CompanyConfig['carpool'],
): LeaverEffects {
  const lastDay = e.employment?.to;
  const out: LeaverEffects = { employeeId: e.id, lastDay: lastDay ?? '', grants: [], requests: [], closed: [], shortened: [], bookings: [], freed: [], crews: [] };
  if (!lastDay) return out;
  const after = addDays(lastDay, 1);
  const ends = leaverEndsSentence(lastDay);
  const closedWhy = leaverClosedSentence(lastDay);
  const note = (kind: RequestEvent['kind'], sentence: Localized, status?: ParkingRequest['status']): RequestEvent => ({ at: now, by, kind, ...(status ? { status } : {}), text: sentence.en ?? sentence.fr, sentence });

  // Grants: only the person's own (a crew member's view of a driver's permit is the driver's).
  const endedRequests = new Set<string>();
  for (const g of state.grants) {
    if (g.employeeId !== e.id) continue;
    const end = g.endedOn ?? g.to;
    if (end <= lastDay) continue;
    const endedOn = g.from > lastDay ? addDays(g.from, -1) : lastDay;
    if (g.endedOn !== undefined && g.endedOn <= endedOn) continue;
    out.grants.push({ ...g, endedOn });
    endedRequests.add(g.requestId);
    // A space held after the last day goes to the people waiting, from the day after (never in the past).
    // A carpool passenger's grant holds no space of its own (K2): nothing to hand on.
    if (isPermit(g) && g.crewRole !== 'passenger' && g.carParkId && end >= today) {
      const from = [after, g.from, today].sort().at(-1)!;
      if (from <= end) out.freed.push({ carParkId: g.carParkId, ...(g.poolId ? { poolId: g.poolId } : {}), from });
    }
  }

  // Carpool crews (K2). A passenger leaves the crew; the driver leaving ends every passenger's ride.
  const changed = new Map(out.grants.map((g) => [g.id, g]));
  const put = (g: Grant) => {
    changed.set(g.id, g);
    if (!out.grants.some((x) => x.id === g.id)) out.grants.push(g);
    else out.grants = out.grants.map((x) => (x.id === g.id ? g : x));
  };
  for (const crew of state.crews ?? []) {
    if (crew.status === 'ended') continue;
    const mine = crew.passengers.find((p) => p.employeeId === e.id && (p.state === 'confirmed' || p.state === 'invited'));
    if (mine && carpool) {
      const res = leaveCrew(crew, e.id, 'left', lastDay, state.grants.map((g) => changed.get(g.id) ?? g), carpool, now);
      if (res.crew !== crew) out.crews.push(res.crew);
      for (const g of res.grants) put(g);
    } else if (crew.driverId === e.id && !(crew.endedOn && crew.endedOn <= lastDay)) {
      const driver = crew.grantId ? state.grants.find((g) => g.id === crew.grantId) : undefined;
      if (driver && (driver.endedOn ?? driver.to) <= lastDay) continue;
      for (const p of crew.passengers) {
        const g = p.grantId ? state.grants.find((x) => x.id === p.grantId) : undefined;
        if (g && (g.endedOn ?? g.to) > lastDay) put({ ...g, endedOn: g.from > lastDay ? addDays(g.from, -1) : lastDay });
      }
      out.crews.push({ ...crew, endedOn: lastDay });
    }
  }

  // Bookings after the last day; a granted day still to come is offered to the waitlist (R1's rule).
  for (const b of state.bookings) {
    if (b.employeeId !== e.id || b.date <= lastDay || b.status === 'cancelled' || b.status === 'noShow') continue;
    out.bookings.push({ ...b, status: 'cancelled' });
    if (b.status === 'granted' && b.date >= today) out.freed.push({ carParkId: b.carParkId, date: b.date, ...(b.part ? { part: b.part } : {}), ...(b.slotId ? { slotId: b.slotId } : {}) });
  }

  // Requests: closed when nothing of them is before the last day, else shortened to it.
  for (const r of state.requests) {
    if (r.employeeId !== e.id) continue;
    if (LIVE.includes(r.status)) {
      if (r.dates?.length) {
        const keep = r.dates.filter((d) => d <= lastDay);
        if (keep.length === r.dates.length) continue;
        if (keep.length) {
          out.requests.push({ ...r, dates: keep, history: [...r.history, note('note', ends)] });
          out.shortened.push(r.id);
          continue;
        }
      } else if (r.period) {
        if (r.period.to <= lastDay) continue;
        if (r.period.from <= lastDay) {
          out.requests.push({ ...r, period: { ...r.period, to: lastDay }, history: [...r.history, note('note', ends)] });
          out.shortened.push(r.id);
          continue;
        }
      } else continue;
      out.requests.push({
        ...r,
        status: 'cancelled',
        inbox: [],
        waitingOn: null,
        decision: { at: now, by: 'system', outcome: 'refused', sentence: closedWhy },
        history: [...r.history, note('cancelled', closedWhy, 'cancelled')],
      });
      out.closed.push(r.id);
      continue;
    }
    // A granted request whose grant now ends early says so in its history (once).
    if (r.status === 'granted' && endedRequests.has(r.id) && !r.history.some((h) => h.kind === 'note' && h.sentence?.en === ends.en)) {
      out.requests.push({ ...r, ...(r.period && r.period.to > lastDay ? { period: { ...r.period, to: lastDay < r.period.from ? r.period.from : lastDay } } : {}), history: [...r.history, note('note', ends)] });
    }
  }
  return out;
}

/** Nothing left to change. */
export const isSettled = (x: LeaverEffects): boolean => !x.grants.length && !x.requests.length && !x.bookings.length && !x.crews.length;

/** Keeps the language list in one place for the tests. */
export const EMPLOYMENT_LANGS = LANGS;
