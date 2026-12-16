/**
 * What a request card says now (T4, R3), without React. One model per card, in the order the
 * card shows it: the state (kept visible during an appeal: "On the waitlist, position 119" and
 * "Appeal sent, answer by …"), where the appeal stands, the desk's reason once ("The desk wrote:
 * …", only when the desk typed one), what happens next, the documents in the state of the
 * decision that used them, and the actions the offer allows. Words are translator keys;
 * sentences the API wrote come as `Localized`.
 */
import { appealStillOpen, type MyRequest } from '@pareto/parking/contract';
import { appealOf, proofTimingOf, routeOf, type Grant, type Localized, type Offer, type ParkingRequest, type RequestStatus } from '@pareto/parking';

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
  /** received: still being checked; ok: checked; notOk: not valid (note = why); read: read for an answer, no verdict (rejected appeal); notNeeded: decided without it. */
  state: 'received' | 'ok' | 'notOk' | 'read' | 'notNeeded';
  note?: string;
}

export interface RequestStatusView {
  /** The status the chip shows: during an appeal, the decision appealed against. */
  status: RequestStatus;
  /** B4 (Y2): the chip's own words when the status alone misleads (a carpool permit waiting for a passenger, not the desk). */
  chip?: 'waitingPassenger';
  main: Said;
  /** The desk's reason, in its own words. */
  reason?: string;
  appeal?: Line;
  proofs: ProofState[];
  next?: Line;
  /** A line about the offer's own period (bike subsidy: first in the period or not). */
  period?: Line;
  canAppeal: boolean;
  /** No appeal for this offer (quota, carpool, days): where to ask again. */
  askAgain?: 'book' | 'offer';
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
  /** My grants (bike subsidy: was there one in the period). */
  grants?: Grant[];
}

/** An appeal sent and not answered yet. */
const appealOpen = (q: ParkingRequest) => !!q.appeal && !q.appeal.outcome && q.inbox.includes('appeal');

/** The state behind an open appeal: the decision appealed against (refused or waitlisted). */
function underlying(q: ParkingRequest): RequestStatus {
  if (!appealOpen(q)) return q.status;
  const o = q.decision?.outcome;
  if (o === 'refused' || o === 'waitlisted' || o === 'granted') return o;
  if (q.placement) return q.placement.granted ? 'granted' : 'waitlisted';
  return q.status;
}

/** Bike subsidy: first in its period ("once every 3 years"), or when the next one is possible. */
function periodLine(q: ParkingRequest, c: StatusContext): Line | undefined {
  const every = c.offer?.type === 'bikeSubsidy' ? c.offer.subsidy?.everyYears : undefined;
  if (!every || q.status === 'cancelled') return undefined;
  const asked = q.createdAt.slice(0, 10);
  const since = `${Number(asked.slice(0, 4)) - every}${asked.slice(4)}`;
  const before = (c.grants ?? []).filter((g) => g.offerId === q.offerId && g.requestId !== q.id && g.from <= asked && g.from > since).sort((a, b) => b.from.localeCompare(a.from))[0];
  if (!before) return { key: 'm.rq.bikeFirst', params: { years: every } };
  return { key: 'm.rq.bikeAgain', params: { years: every }, dates: [before.from, `${Number(before.from.slice(0, 4)) + every}${before.from.slice(4)}`] };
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

  const status = underlying(q);
  // Still deciding: an open request, an open appeal, or a check of something granted (spot check).
  const deciding = q.status === 'submitted' || q.status === 'needsCheck' || q.inbox.length > 0;
  // "Not needed any more" only where proofs come before the grant, or the desk decided: a receipt
  // checked after an instant grant (PT pass) can still be spot-checked (R3 review).
  const settled = !deciding && (!c.offer || proofTimingOf(c.offer) === 'before' || (!!q.decision && q.decision.by !== 'system'));
  const proofs: ProofState[] = q.proofs.map((p) => {
    const state: ProofState['state'] = p.ok === true ? 'ok' : p.ok === false ? 'notOk' : p.checkedAt ? 'read' : settled ? 'notNeeded' : 'received';
    // The desk's reason is shown once, on the card: not again on the document it refused.
    const note = p.checkNote && p.checkNote.trim() !== reason ? p.checkNote : undefined;
    return { id: p.id, kind: p.kind, fileName: p.fileName, uploadedAt: p.uploadedAt, state, ...(note ? { note } : {}) };
  });
  const checking = proofs.some((p) => p.state === 'received');
  // A rank on the waitlist says where the person stands now, also after an appeal.
  const waitRank = q.placement && !q.placement.granted ? ranked : null;

  switch (status) {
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
        const route = c.offer ? routeOf(c.offer, q) : checking ? 'deskChecksFirst' : q.inbox.includes('carpoolPartner') ? 'partners' : 'deskReview';
        if (route === 'partners') main = { key: 'm.rq.waitPartners' };
        else if (route === 'deskChecksFirst' || checking) main = due ? { key: 'm.rq.proofsChecking', dates: [due] } : { key: 'm.rq.proofsCheckingNoDate' };
        else main = due ? { key: 'm.rq.deskChecks', dates: [due] } : { key: 'm.rq.deskChecksNoDate' };
        // R4 (E-15): the line above already says the desk checks the documents (and by when): said once.
      }
      break;
    case 'submitted':
      if (daily) main = { key: 'm.rq.askedDay', params: { time: c.offer?.calendar.runsAt ?? '15:00' }, dates: [dayBefore(days[0]!)] };
      // B1 (QW4): the request's own round says when it runs and when results come (not the offer's template dates).
      // R6 (N-14, N-15): past the results day, or the period started, the dates are not repeated.
      else if (r.roundDates && r.roundDates.status !== 'published' && q.period && c.today >= q.period.from) main = { key: 'm.r6.notDecided', params: { year: q.period.from.slice(0, 4) } };
      else if (r.roundDates && r.roundDates.status !== 'published' && c.today > r.roundDates.resultsOn) main = { key: 'm.r6.resultsLate' };
      else if (r.roundDates && r.roundDates.status !== 'published') main = isLate(q) || Date.parse(q.createdAt) > Date.parse(r.roundDates.closesAt) ? { key: 'm.b1.lateRound', dates: [r.roundDates.resultsOn] } : r.roundDates.resultsOn === r.roundDates.runsAt.slice(0, 10)
            ? { key: r.roundDates.runsAt.slice(0, 10) < c.today ? 'm.r4.ranRoundSameDay' : 'm.b1.waitRoundSameDay', dates: [r.roundDates.runsAt] }
            : // R4 (T-04): a round whose day is past reads in the past tense.
              { key: r.roundDates.runsAt.slice(0, 10) < c.today ? 'm.r4.ranRound' : 'm.b1.waitRound', dates: [r.roundDates.runsAt, r.roundDates.resultsOn] };
      else if (q.awaitsRound) main = { key: 'm.b1.awaitsRound' };
      else if (c.offer?.calendar.runsOn && c.offer.calendar.runsOn >= c.today) main = { key: 'm.rq.waitRound', dates: [c.offer.calendar.runsOn] };
      else main = { key: 'm.req.waiting.submitted' };
      break;
    case 'waitlisted':
      if (daily) {
        main = { key: 'm.rq.waitlistDay', dates: [days[0]!] };
      } else {
        main = waitRank ?? decided ?? ranked ?? { key: 'm.req.waiting.waitlisted' };
        next = { key: isLate(q) ? 'm.rq.nextLate' : 'm.rq.nextWaitlist' };
      }
      break;
    case 'granted':
      if (daily) {
        // U5: only the days actually granted (a refused over-quota day is not "granted").
        const got = r.days ? r.days.filter((d) => d.state === 'granted').map((d) => d.date) : days;
        main = { key: got.length === 1 ? 'm.rq.grantedDay' : 'm.rq.grantedDays', params: { n: got.length }, dates: got };
      } else main = decided ?? ranked ?? { key: 'm.req.waiting.granted' };
      if (q.switchFrom) next = { key: 'm.rq.switchEnds', dates: [q.switchFrom.endsOn, q.period?.from ?? ''] };
      break;
    default:
      main = decided ?? ranked ?? { key: `m.req.waiting.${q.status}` };
  }

  // T8: after an approved move the rules no longer pass; the desk checks, nothing changes until it decides.
  if (q.inbox.includes('addressChange')) next = { key: 'm.rq.afterMove' };

  // Where the appeal stands, under the state it is about.
  let appeal: Line | undefined;
  if (q.appeal) {
    const answered = q.appeal.decidedAt ?? (q.decision && q.decision.at > q.appeal.at ? q.decision.at : undefined);
    if (appealOpen(q)) {
      // Unless the state itself is the appeal (no decision behind it), it goes under the state.
      if (!('key' in main && main.key.startsWith('m.rq.appealPending'))) appeal = due ? { key: 'm.rq.appealPending', dates: [q.appeal.at, due] } : { key: 'm.rq.appealPendingNoDate', dates: [q.appeal.at] };
    } else if (q.appeal.outcome === 'upheld') {
      // "Granted on appeal…" already says it when the answer is the decision.
      if (!(q.decision && answered && q.decision.at >= answered)) appeal = { key: 'm.rq.appealUpheld', dates: [q.appeal.at, answered ?? q.appeal.at] };
    } else if (q.appeal.outcome === 'rejected') appeal = { key: 'm.rq.appealRejected', dates: [q.appeal.at, answered ?? q.appeal.at] };
    else if (answered && q.status !== 'needsCheck') appeal = { key: 'm.rq.appealAnswered', dates: [q.appeal.at, answered] };
  }

  const published = !!q.decision || !!q.placement;
  const appealable = !!c.offer && appealOf(c.offer).allowed;
  // C2: an offer may close appeals some days after the decision (`appeal.withinDays`).
  const appealTimeOpen = !c.offer || appealStillOpen(c.offer, q, c.today);
  const canAppeal = !!r.grantAppeal || ((q.status === 'refused' || q.status === 'waitlisted') && !q.appeal && !daily && !isLate(q) && published && appealable && appealTimeOpen);
  const askAgain = q.status === 'refused' && !appealable ? (daily || c.offer?.type === 'occasional' ? 'book' : 'offer') : undefined;
  const cancel = OPEN.has(q.status) ? 'request' : q.status === 'granted' && daily && days.some((d) => d >= c.today) ? 'booking' : undefined;
  const period = periodLine(q, c);
  const chip = status === 'needsCheck' && q.inbox.length > 0 && q.inbox.every((x) => x === 'carpoolPartner') ? ('waitingPassenger' as const) : undefined;
  return { status, ...(chip ? { chip } : {}), main, ...(reason ? { reason } : {}), ...(appeal ? { appeal } : {}), proofs, ...(next ? { next } : {}), ...(period ? { period } : {}), canAppeal, ...(askAgain ? { askAgain } : {}), ...(cancel ? { cancel } : {}) };
}

/** "2026-12-10" inside a sentence the API wrote becomes a date in the page's language. */
export function plainDates(text: string, fmt: (date: string) => string): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2})(?:T[\d:.+Z-]+)?\b/g, (_, d: string) => fmt(d));
}
