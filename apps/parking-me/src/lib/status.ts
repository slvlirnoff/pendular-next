/**
 * What a request card says now (T4), without React: one current sentence that replaces the
 * earlier ones, the desk's own words, where an appeal stands, the proofs sent and what happens
 * next. Words are translator keys; sentences the API wrote come as `Localized`.
 */
import type { MyRequest } from '@pareto/parking/contract';
import { routeOf, type Localized, type Offer, type ParkingRequest } from '@pareto/parking';

export interface Line {
  key: string;
  params?: Record<string, string | number>;
  /** Values that are dates (YYYY-MM-DD or a time stamp): the screen writes them in the page's language, as {d0}, {d1}… */
  dates?: string[];
  /** Values that are texts of the data (offer names), picked in the page's language. */
  names?: Record<string, Localized>;
}

/** A line of the API's own (decision or rank sentence), or one of ours. */
export type Said = { text: Localized } | Line;

export interface ProofState {
  id: string;
  kind: string;
  fileName: string;
  uploadedAt: string;
  state: 'received' | 'ok' | 'notOk';
  note?: string;
}

export interface RequestStatusView {
  main: Said;
  /** The desk's reason, in its own words. */
  reason?: string;
  appeal?: Line;
  proofs: ProofState[];
  next?: Line;
  canAppeal: boolean;
  /** "request": cancel a pending request; "booking": cancel the days of a granted day request. */
  cancel?: 'request' | 'booking';
}

const OPEN = new Set(['submitted', 'needsCheck', 'waitlisted']);

/** The working day before a date (weekends skipped; the demo has no holiday in December). */
export function dayBefore(date: string): string {
  let ms = Date.parse(`${date}T12:00:00Z`) - 86400000;
  while ([0, 6].includes(new Date(ms).getUTCDay())) ms -= 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Made after its round closed: never ranked, at the end of the waitlist, no appeal. */
export const isLate = (q: ParkingRequest): boolean => !!q.late || (q.placement?.tierId === null && q.placement.key === '–');

export interface StatusContext {
  /** The demo's today, YYYY-MM-DD. */
  today: string;
  /** The offer of the request (calendar: run date and time). */
  offer?: Offer;
  /** Name of the offer of another of my requests, by request id ("Replaced by R-…"). */
  offerOfRequest(id: string): Localized | undefined;
}

export function requestStatus(r: MyRequest, c: StatusContext): RequestStatusView {
  const q = r.request;
  const days = q.dates ?? [];
  const daily = days.length > 0;
  const decided = q.decision ? { text: q.decision.sentence } : null;
  const ranked = q.placement ? { text: q.placement.sentence } : null;
  const due = q.dueOn;
  let main: Said;
  let next: Line | undefined;
  let reason = q.decision?.reason?.trim() || undefined;

  const proofs: ProofState[] = q.proofs.map((p) => ({
    id: p.id,
    kind: p.kind,
    fileName: p.fileName,
    uploadedAt: p.uploadedAt,
    state: p.ok === true ? 'ok' : p.ok === false ? 'notOk' : 'received',
    ...(p.checkNote ? { note: p.checkNote } : {}),
  }));
  const checking = proofs.some((p) => p.state === 'received');

  switch (q.status) {
    case 'cancelled': {
      const ev = [...q.history].reverse().find((h) => h.kind === 'cancelled' || h.status === 'cancelled');
      const replaced = ev?.text?.match(/^Replaced by (\S+)/)?.[1];
      const at = (ev?.at ?? q.createdAt).slice(0, 10);
      if (replaced) {
        const name = c.offerOfRequest(replaced);
        main = name ? { key: 'm.rq.replacedBy', dates: [at], names: { offer: name } } : { key: 'm.rq.replaced', dates: [at] };
      } else if (ev && ev.by !== q.employeeId && ev.by !== 'system') {
        main = { key: 'm.rq.withdrawnByDesk', dates: [at] };
        reason = reason ?? (ev.text?.trim() || undefined);
      } else main = { key: 'm.rq.cancelledByYou', dates: [at] };
      break;
    }
    case 'needsCheck':
      if (q.appeal && !q.appeal.outcome) main = due ? { key: 'm.rq.appealPending', dates: [q.appeal.at, due] } : { key: 'm.rq.appealPendingNoDate', dates: [q.appeal.at] };
      else if (q.inbox.includes('quota') && decided) main = decided;
      else {
        // Where it waits, from the same routing as the form and the confirmation (R2).
        const route = c.offer ? routeOf(c.offer, q) : checking ? 'deskChecksFirst' : q.carpool?.partners.some((p) => !p.confirmed) ? 'partners' : 'deskReview';
        if (route === 'partners') main = { key: 'm.rq.waitPartners' };
        else if (route === 'deskChecksFirst' || checking) main = due ? { key: 'm.rq.proofsChecking', dates: [due] } : { key: 'm.rq.proofsCheckingNoDate' };
        else main = due ? { key: 'm.rq.deskChecks', dates: [due] } : { key: 'm.rq.deskChecksNoDate' };
        if (route === 'deskChecksFirst') next = { key: 'm.route.deskChecksFirst' };
      }
      break;
    case 'submitted':
      if (daily) main = { key: 'm.rq.askedDay', params: { time: c.offer?.calendar.runsAt ?? '15:00' }, dates: [dayBefore(days[0]!)] };
      else if (q.carpool?.partners.some((p) => !p.confirmed)) main = { key: 'm.rq.waitPartners' };
      else if (c.offer?.calendar.runsOn && c.offer.calendar.runsOn >= c.today) main = { key: 'm.rq.waitRound', dates: [c.offer.calendar.runsOn] };
      else main = { key: 'm.req.waiting.submitted' };
      break;
    case 'waitlisted':
      if (daily) {
        main = { key: 'm.rq.waitlistDay', dates: [days[0]!] };
      } else {
        main = decided ?? ranked ?? { key: 'm.req.waiting.waitlisted' };
        next = { key: isLate(q) ? 'm.rq.nextLate' : 'm.rq.nextWaitlist' };
      }
      break;
    case 'granted':
      main = daily ? { key: days.length === 1 ? 'm.rq.grantedDay' : 'm.rq.grantedDays', params: { n: days.length }, dates: days } : (decided ?? ranked ?? { key: 'm.req.waiting.granted' });
      if (q.switchFrom) next = { key: 'm.rq.switchEnds', dates: [q.switchFrom.endsOn, q.period?.from ?? ''] };
      break;
    default:
      main = decided ?? ranked ?? { key: `m.req.waiting.${q.status}` };
  }

  // Where the appeal stands once answered (while open, it is the main sentence).
  let appeal: Line | undefined;
  if (q.appeal) {
    const answered = q.appeal.decidedAt ?? (q.decision && q.decision.at > q.appeal.at ? q.decision.at : undefined);
    if (q.appeal.outcome === 'upheld') appeal = { key: 'm.rq.appealUpheld', dates: [q.appeal.at, answered ?? q.appeal.at] };
    else if (q.appeal.outcome === 'rejected') appeal = { key: 'm.rq.appealRejected', dates: [q.appeal.at, answered ?? q.appeal.at] };
    else if (answered && q.status !== 'needsCheck') appeal = { key: 'm.rq.appealAnswered', dates: [q.appeal.at, answered] };
  }

  const published = !!q.decision || !!q.placement;
  const canAppeal = (q.status === 'refused' || q.status === 'waitlisted') && !q.appeal && !daily && !isLate(q) && published;
  const cancel = OPEN.has(q.status) ? 'request' : q.status === 'granted' && daily && days.some((d) => d >= c.today) ? 'booking' : undefined;
  return { main, ...(reason ? { reason } : {}), ...(appeal ? { appeal } : {}), proofs, ...(next ? { next } : {}), canAppeal, ...(cancel ? { cancel } : {}) };
}

/** "2026-12-10" inside a sentence the API wrote becomes a date in the page's language. */
export function plainDates(text: string, fmt: (date: string) => string): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2})(?:T[\d:.+Z-]+)?\b/g, (_, d: string) => fmt(d));
}
