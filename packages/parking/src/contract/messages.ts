/**
 * Messages on a request (T18): the rules both the parking API and the fixture API (mock mode)
 * follow, so they answer the same. Plain data in, plain data out; the callers store the messages.
 *
 * - The desk writes `text`, `clarify` (a question), `askDocument` (the employee answers by sending
 *   a document) or `offerSpace` (a car park, dates or a period; the employee accepts or declines,
 *   and accepting grants it). The employee writes `text`, with documents attached if they like.
 * - Who answers next (`waitingOn`) follows from the thread: an open desk ask waits on the
 *   employee; an employee message the desk has not answered waits on the desk. A desk message or
 *   decision answers the employee's messages before it (`answeredAt` on them): the demo clock
 *   stands still, so order is never read from the times.
 * - The employee never sees which desk user wrote: `by` reads "desk" on their side (T14).
 */
import type { CarParkId, IsoDateTime, TextRef, Localized, Offer, ParkingRequest, RequestEvent, RequestMessage } from '../types.js';
import { priceAtCarPark } from '../engine/common.js';
import { isDayOffer } from '../sites.js';
import { isTemporaryOffer } from '../engine/temporary.js';
import type { MessageBody, MessageThread } from './dto.js';
import { addDays } from '../engine/dates.js';

export type MessageSide = 'desk' | 'employee';

/** What an employee sees as the author of a desk message. */
export const DESK_AUTHOR = 'desk';

/** Longest message, in characters. */
export const MAX_MESSAGE = 2000;

const KINDS: RequestMessage['kind'][] = ['text', 'askDocument', 'offerSpace', 'clarify'];

/**
 * Why a message cannot be written, or null. `carParks` = the car parks a proposal may name;
 * `elsewhere` = the company's other car parks, refused with their name. R5 review: on a days request
 * (occasional, motorbike, visitor) the desk may offer any company car park, like other-site days and
 * visitor bookings, and the offer says "other site"; a permit stays at the person's site (grant moves
 * and rounds never cross sites).
 */
export function messageProblem(body: unknown, from: MessageSide, carParks: CarParkId[], elsewhere: { id: CarParkId; name: string }[] = []): string | null {
  const b = body as Partial<MessageBody> | undefined;
  if (!b || typeof b !== 'object') return 'A message needs a body';
  if (!b.kind || !KINDS.includes(b.kind)) return `kind is one of ${KINDS.join(', ')}`;
  const text = typeof b.body === 'string' ? b.body.trim() : '';
  if (text.length > MAX_MESSAGE) return `At most ${MAX_MESSAGE} characters`;
  if (from === 'employee' && b.kind !== 'text') return 'An employee writes text (with documents if asked)';
  if ((b.kind === 'text' || b.kind === 'clarify') && !text && !b.attachments?.length) return 'Write something';
  if (b.kind === 'offerSpace') {
    const p = b.proposal;
    if (!p?.carParkId) return 'Offer a space: name the car park';
    if (!carParks.includes(p.carParkId)) {
      const other = elsewhere.find((c) => c.id === p.carParkId);
      return other ? `${other.name} is at another site: a space stays at the person's own site` : `Unknown car park ${p.carParkId}`;
    }
    if (p.dates && (!Array.isArray(p.dates) || p.dates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d)))) return 'dates are YYYY-MM-DD';
    if (p.period && !(p.period.from <= p.period.to)) return 'The period ends before it starts';
  }
  return null;
}

/** Is a desk ask still open: a question not answered, a document not sent, a space not answered. */
export function isOpenAsk(m: RequestMessage): boolean {
  if (m.from !== 'desk') return false;
  if (m.kind === 'offerSpace' || m.kind === 'askDocument' || m.kind === 'clarify') return !m.answer;
  return false;
}

/** Who answers next: an open desk ask waits on the employee, else an unanswered employee message on the desk. */
export function waitingOnOf(messages: RequestMessage[]): MessageSide | null {
  if (messages.some(isOpenAsk)) return 'employee';
  return messages.some((m) => (m.from === 'employee' && !m.answeredAt) || isDeclinedOffer(m)) ? 'desk' : null;
}

/** R5 (N-04): an offered space the person declined, the desk not back to them yet. */
export const isDeclinedOffer = (m: RequestMessage): boolean => m.from === 'desk' && m.kind === 'offerSpace' && (m.answer === 'declined' || m.answer === 'expired') && !m.followedUpAt;

/** The employee's messages (and declined offers) a desk message or decision answers (they get `answeredAt` / `followedUpAt`). */
export function answeredByDesk(messages: RequestMessage[], at: IsoDateTime): RequestMessage[] {
  return messages.flatMap((m): RequestMessage[] => (m.from === 'employee' && !m.answeredAt ? [{ ...m, answeredAt: at }] : isDeclinedOffer(m) ? [{ ...m, followedUpAt: at }] : []));
}

/** Messages from the other side the viewer has not read. */
export function unreadFor(messages: RequestMessage[], viewer: MessageSide): number {
  return messages.filter((m) => m.from !== viewer && !m.readAt).length;
}

const byTime = (ms: RequestMessage[]) => [...ms].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));

/** One message as the viewer sees it: the employee does not see the desk user's id. */
export function messageFor(m: RequestMessage, viewer: MessageSide): RequestMessage {
  return viewer === 'employee' && m.from === 'desk' ? { ...m, by: DESK_AUTHOR } : m;
}

/** The thread of a request for a viewer, oldest first. */
export function threadFor(r: ParkingRequest, messages: RequestMessage[], viewer: MessageSide): MessageThread {
  const own = byTime(messages.filter((m) => m.requestId === r.id));
  return { requestId: r.id, messages: own.map((m) => messageFor(m, viewer)), waitingOn: waitingOnOfRequest(r, own), unread: unreadFor(own, viewer) };
}

/**
 * Sim run 5 (T-007): the desk saved the address a request was waiting on (the person gave it by
 * e-mail or phone). The desk's open questions on that request are answered by it, so the request
 * no longer reads "waiting for their reply". Document asks and offered spaces stay open.
 */
export function answeredByAddress(messages: RequestMessage[], at: IsoDateTime): RequestMessage[] {
  return messages.filter((m) => m.from === 'desk' && m.kind === 'clarify' && !m.answer).map((m) => ({ ...m, answer: 'accepted' as const, answeredAt: at }));
}

/** `waitingOnOf` for a request: nobody waits on a cancelled or expired one. */
export function waitingOnOfRequest(r: ParkingRequest, messages: RequestMessage[]): MessageSide | null {
  return r.status === 'cancelled' || r.status === 'expired' ? null : waitingOnOf(messages);
}

/** Marks the other side's messages read; returns only those that changed. */
export function markRead(messages: RequestMessage[], viewer: MessageSide, at: IsoDateTime): RequestMessage[] {
  return messages.filter((m) => m.from !== viewer && !m.readAt).map((m) => ({ ...m, readAt: at }));
}

/**
 * A new message, and what it answers: an employee message answers the open questions, and with
 * documents the open document asks (they read "accepted"); a desk message answers the employee's
 * messages before it. Returns the new message and the messages it changed.
 */
export function writeMessage(
  r: ParkingRequest,
  thread: RequestMessage[],
  body: MessageBody,
  from: MessageSide,
  by: string,
  at: IsoDateTime,
  id: string,
  attachments: RequestMessage['attachments'],
): { message: RequestMessage; answered: RequestMessage[] } {
  const message: RequestMessage = {
    id,
    requestId: r.id,
    from,
    by,
    at,
    kind: body.kind,
    body: (body.body ?? '').trim(),
    ...(attachments?.length ? { attachments } : {}),
    ...(body.kind === 'askDocument' ? { document: body.document ?? 'other' } : {}),
    ...(body.kind === 'offerSpace' && body.proposal ? { proposal: cleanProposal(body.proposal) } : {}),
  };
  const answered =
    from === 'desk'
      ? answeredByDesk(thread, at)
      : thread.filter((m) => m.from === 'desk' && !m.answer && (m.kind === 'clarify' || (m.kind === 'askDocument' && attachments?.length))).map((m) => ({ ...m, answer: 'accepted' as const, answeredAt: at }));
  return { message, answered };
}

/**
 * R5 review: the body with its offered space marked `otherSite` (the site's name) when the car park is
 * not at the person's site; any `otherSite` the caller sent is dropped.
 */
export function withOtherSite<B extends { kind?: RequestMessage['kind']; proposal?: RequestMessage['proposal'] }>(
  body: B,
  personSiteId: string | undefined,
  carParks: { id: CarParkId; siteId: string }[],
  siteName: (id: string) => string | undefined,
): B {
  if (body.kind !== 'offerSpace' || !body.proposal) return body;
  const { otherSite: _drop, ...p } = body.proposal;
  const at = carParks.find((c) => c.id === p.carParkId)?.siteId;
  return { ...body, proposal: personSiteId && at && at !== personSiteId ? { ...p, otherSite: siteName(at) ?? at } : p };
}

/**
 * M2 (Cyprien, 11 Dec: "ok I have a spot in Renens, would that help already?"): the requests on
 * which the desk may offer a car park of another site. Day requests (R5), and temporary (medical)
 * and yearly permit requests not granted yet. A granted permit moves within its site only.
 */
export function otherSiteOfferable(offer: Pick<Offer, 'type' | 'calendar' | 'maxStayDays'>, r: Pick<ParkingRequest, 'status'>): boolean {
  if (isDayOffer(offer)) return true;
  return (offer.type === 'yearlyPermit' || isTemporaryOffer(offer)) && r.status !== 'granted';
}

/**
 * M2: an offered space on a permit request carries the price at that car park (`priceAtCarPark`),
 * shown in the message. Day requests carry none; any price the caller sent is dropped.
 */
export function withOfferPrice<B extends { kind?: RequestMessage['kind']; proposal?: RequestMessage['proposal'] }>(body: B, offer: Offer, offers: Offer[]): B {
  if (body.kind !== 'offerSpace' || !body.proposal) return body;
  const { price: _drop, ...p } = body.proposal;
  if (isDayOffer(offer) || !offer.price) return { ...body, proposal: p };
  const chf = priceAtCarPark(offer, offers, p.carParkId);
  return { ...body, proposal: chf === undefined ? p : { ...p, price: { chf, unit: offer.price.unit } } };
}

function cleanProposal(p: NonNullable<RequestMessage['proposal']>): NonNullable<RequestMessage['proposal']> {
  return {
    carParkId: p.carParkId,
    ...(p.spaceId?.trim() ? { spaceId: p.spaceId.trim() } : {}),
    ...(p.dates?.length ? { dates: [...new Set(p.dates)].sort() } : {}),
    ...(p.period ? { period: { from: p.period.from, to: p.period.to } } : {}),
    ...(p.otherSite ? { otherSite: p.otherSite } : {}),
    ...(p.price ? { price: { chf: p.price.chf, unit: p.price.unit } } : {}),
  };
}

/** Why an offered space cannot be answered, or null. */
export function answerProblem(r: ParkingRequest, m: RequestMessage | undefined, answer: unknown, holdsSpace = false): string | null {
  if (!m || m.requestId !== r.id) return 'noMessage';
  if (m.kind !== 'offerSpace' || m.from !== 'desk') return 'notAnOffer';
  if (answer !== 'accepted' && answer !== 'declined') return 'badAnswer';
  if (m.answer) return 'alreadyAnswered';
  if (r.status === 'cancelled' || r.status === 'expired') return 'requestClosed';
  // P3: on a request already granted, an offered car park (no days) moves the space the person holds
  // (the grant's move action, from the period's start or today); days on a held request are refused.
  if (answer === 'accepted' && r.status === 'granted' && (!holdsSpace || m.proposal?.dates?.length)) return 'alreadyGranted';
  return null;
}

/** How a days request (occasional, motorbike, visitor) reads an offered period: as its working days. */
export interface ProposalDays {
  /** The request's offer is a day offer: its grant is a set of days, never a period. */
  dayOffer: boolean;
  /** The person's working days (company calendar and their own weekdays). */
  isWorkingDay: (d: string) => boolean;
  today: string;
}

/** R5 (N-04): the days an offered period gives on a days request: its working days from today. */
export function daysOfProposal(p: NonNullable<RequestMessage['proposal']>, days: ProposalDays): string[] {
  if (p.dates?.length) return p.dates.filter((d) => d >= days.today);
  if (!p.period) return [];
  const out: string[] = [];
  for (let d = p.period.from > days.today ? p.period.from : days.today; d <= p.period.to; d = addDays(d, 1)) if (days.isWorkingDay(d)) out.push(d);
  return out;
}

/**
 * The request as granted from an accepted offer: the proposed car park, and its days or period when
 * it names them. R5 (N-04): a days request takes an offered period as its working days (a period on
 * a day offer granted nothing: "Granted for 0 days").
 */
export function requestOfProposal(r: ParkingRequest, p: NonNullable<RequestMessage['proposal']>, days?: ProposalDays): ParkingRequest {
  if (days?.dayOffer) {
    const dates = p.dates?.length || p.period ? daysOfProposal(p, days) : r.dates;
    const { period: _p, ...rest } = r;
    return { ...rest, carParkId: p.carParkId, ...(dates?.length ? { dates } : {}) };
  }
  return { ...r, carParkId: p.carParkId, ...(p.dates?.length ? { dates: p.dates } : {}), ...(p.period ? { period: p.period } : {}) };
}

/** P3: the grant move an accepted offer on a granted request makes: from the period's start, today at the earliest. */
export function moveOfProposal(p: NonNullable<RequestMessage['proposal']>, today: string): { action: 'move'; carParkId: CarParkId; space?: string; from: string } {
  const from = p.period?.from && p.period.from > today ? p.period.from : today;
  return { action: 'move', carParkId: p.carParkId, ...(p.spaceId ? { space: p.spaceId } : {}), from };
}

/** The decision sentence of a space the employee accepted. */
export const acceptedSentence = (carPark: string): Localized => ({
  en: `Attributed: you accepted the space the mobility desk offered at ${carPark}.`,
  fr: `Accordé : vous avez accepté la place proposée par le bureau de la mobilité à ${carPark}.`,
  de: `Bewilligt: Sie haben den vom Mobilitätsbüro angebotenen Platz in ${carPark} angenommen.`,
  it: `Concesso: ha accettato il posto offerto dall’ufficio mobilità a ${carPark}.`,
});

const KIND_EN: Record<RequestMessage['kind'], string> = { text: 'Message', clarify: 'Question', askDocument: 'Asked for a document', offerSpace: 'Offered a space' };

/** The history line of a message (the request's history records each one). */
export function messageEvent(m: RequestMessage): RequestEvent {
  const files = m.attachments?.length ? ` (${m.attachments.map((a) => a.fileName).join(', ')})` : '';
  return { at: m.at, by: m.by, kind: 'note', text: `${m.from === 'desk' ? KIND_EN[m.kind] : 'Employee wrote'}${m.body ? `: ${m.body}` : ''}${files}` };
}

/** The history line of an answer to an offered space. */
export function answerEvent(m: RequestMessage, by: string, at: IsoDateTime): RequestEvent {
  return { at, by, kind: 'note', text: m.answer === 'accepted' ? 'Accepted the space offered' : 'Declined the space offered' };
}

/** Unread and who answers next, per request id, for lists (inbox rows, my requests, home). */
export function messageSummary(messages: RequestMessage[], requests: ParkingRequest[], viewer: MessageSide): Map<string, { unread: number; waitingOn: MessageSide | null }> {
  const byReq = new Map<string, RequestMessage[]>();
  for (const m of messages) {
    const l = byReq.get(m.requestId);
    if (l) l.push(m);
    else byReq.set(m.requestId, [m]);
  }
  const out = new Map<string, { unread: number; waitingOn: MessageSide | null }>();
  for (const r of requests) {
    const ms = byReq.get(r.id);
    if (!ms) continue;
    out.set(r.id, { unread: unreadFor(ms, viewer), waitingOn: waitingOnOfRequest(r, ms) });
  }
  return out;
}

/** R5 (N-04): the inbox row's "why" when the person declined the space offered. */
export const declinedWhy = (name: string, expired = false): TextRef =>
  expired ? { key: 'inbox.why.expiredOffer', params: { name }, fallback: `Space offered not answered in time: get back to ${name}` } : { key: 'inbox.why.declinedOffer', params: { name }, fallback: `Declined the space offered: get back to ${name}` };

/** Whether the declined offer of a thread was withdrawn for no answer (process flows Q2). */
export const offerExpired = (thread: RequestMessage[]): boolean => thread.some((m) => isDeclinedOffer(m) && m.answer === 'expired');

/**
 * Process flows Q2 (Cyprien 11 Dec): a space the desk offered and the person did not answer within
 * `acceptWithinDays` days is withdrawn: the message reads "not answered" and the request goes back to
 * the desk. Round results and waitlist promotions are not offers: they never expire.
 */
export function offersToExpire(messages: RequestMessage[], acceptWithinDays: number, today: string): RequestMessage[] {
  return messages.filter((m) => m.from === 'desk' && m.kind === 'offerSpace' && !m.answer && addDays(m.at.slice(0, 10), acceptWithinDays) < today);
}

/** The history line of an offer withdrawn for no answer. */
export const expiredEvent = (m: RequestMessage, at: IsoDateTime, days: number): RequestEvent => ({ at, by: 'system', kind: 'note', text: `Space offered on ${m.at.slice(0, 10)} not answered within ${days} days: withdrawn` });

/** The last message of the employee, for the inbox row's "why" of a request that is only there for a message. */
export function lastEmployeeText(messages: RequestMessage[]): string {
  return [...byTime(messages)].reverse().find((m) => m.from === 'employee')?.body ?? '';
}
