/**
 * Messages on a request (T18): the desk and the request's owner write; the desk asks a question,
 * a document or offers a space; the employee answers, sends documents, accepts or declines.
 * The rules are in `@pareto/parking/contract` (messages.ts), shared with the fixture API.
 */
import { offersToExpire, expiredEvent, withOtherSite, withOfferPrice, otherSiteOfferable, actionRefusal, acceptedSentence, moveOfProposal, answeredByDesk, messageSummary, answerEvent, answerProblem, markRead, messageEvent, messageProblem, requestOfProposal, threadFor, waitingOnOfRequest, writeMessage, type MessageSide, type ProposalDays } from '@pareto/parking/contract';
import { isDayOffer, weekdayOf, workCalendar } from '@pareto/parking';
import type { InboxReason, ParkingRequest, RequestMessage } from '@pareto/parking/types';
import { HttpError, badRequest, conflict, notFound, type Service, type Who } from '../service.js';
import { proofsFrom } from './files.js';
import { decideOne } from './desk.js';
import { runGrantAction } from './grants.js';
import { isPermitGrant } from '../service.js';
import type { Handlers } from './router.js';

const sideOf = (who: Who): MessageSide => (who.kind === 'desk' ? 'desk' : 'employee');

export function threadOf(svc: Service, requestId: string): RequestMessage[] {
  return svc.db.by('messages', 'request', (m) => m.requestId).get(requestId) ?? [];
}

/** Unread and who answers next per request, for one side's lists. */
export function messageCounts(svc: Service, requests: ParkingRequest[], side: MessageSide) {
  return messageSummary(svc.db.all('messages'), requests, side);
}

/** A desk decision answers the employee's messages on the request. */
export function deskDecided(svc: Service, id: string): void {
  for (const m of answeredByDesk(threadOf(svc, id), svc.now)) svc.db.put('messages', m);
  syncWaiting(svc, id);
}

/** Keeps `waitingOn` on the request in step with its thread. */
export function syncWaiting(svc: Service, id: string): ParkingRequest {
  const r = svc.request(id);
  const waitingOn = waitingOnOfRequest(r, threadOf(svc, id));
  if ((r.waitingOn ?? null) === waitingOn) return r;
  return svc.db.put('requests', { ...r, waitingOn });
}

/**
 * Process flows Q2: spaces the desk offered and the person left unanswered past `acceptWithinDays`
 * are withdrawn (the message reads "not answered", the request goes back to the desk). Runs when
 * the demo clock moves.
 */
export function expireOffers(svc: Service): string[] {
  const days = svc.config.acceptWithinDays;
  const out: string[] = [];
  for (const m of offersToExpire(svc.db.all('messages'), days, svc.today())) {
    svc.db.put('messages', { ...m, answer: 'expired', answeredAt: svc.now });
    const r = svc.db.get('requests', m.requestId);
    if (r) svc.db.put('requests', { ...r, history: [...r.history, expiredEvent(m, svc.now, days)] });
    if (r) syncWaiting(svc, r.id);
    out.push(m.id);
  }
  return out;
}

/** Writes a desk message (also used by the desk's "Ask for a document" decision). */
export function postDeskMessage(svc: Service, r: ParkingRequest, by: string, body: Parameters<typeof writeMessage>[2], logHistory = true): RequestMessage {
  const { message, answered } = writeMessage(r, threadOf(svc, r.id), body, 'desk', by, svc.now, svc.db.nextId('M-'), undefined);
  svc.db.put('messages', message);
  for (const m of answered) svc.db.put('messages', m);
  // The desk's "Ask for a document" decision already wrote its own history line.
  if (logHistory) svc.db.put('requests', { ...svc.request(r.id), history: [...svc.request(r.id).history, messageEvent(message)] });
  syncWaiting(svc, r.id);
  return message;
}

/** R5 (N-04): how a days request reads an offered period (the person's working days from today). */
function proposalDays(svc: Service, r: ParkingRequest): ProposalDays {
  const e = svc.employee(r.employeeId);
  const cal = workCalendar(svc.config, e.siteId);
  const own = new Set(e.workPattern?.weekdays ?? []);
  return { dayOffer: isDayOffer(svc.offerOf(r)), today: svc.today(), isWorkingDay: (d) => cal.isWorkingDay(d) && (!own.size || own.has(weekdayOf(d))) };
}

function ownRequest(svc: Service, who: Who, id: string): ParkingRequest {
  const r = svc.request(id);
  svc.selfOrDesk(who, r.employeeId);
  if (who.kind === 'anonymous') throw new HttpError(401, 'whoAreYou', 'Say who you are');
  return r;
}

export const messageRoutes: Handlers = {
  'GET /api/requests/:id/messages': ({ svc, who, params }) => {
    const r = ownRequest(svc, who, params.id);
    if (who.kind === 'desk') svc.deskRead(who);
    return threadFor(r, threadOf(svc, r.id), sideOf(who));
  },

  'POST /api/requests/:id/messages': ({ svc, who, params, body }) => {
    const r = ownRequest(svc, who, params.id);
    const from = sideOf(who);
    const by = from === 'desk' ? svc.deskWrite(who) : svc.employeeOf(who).id;
    // R5 review, M2: on a days request, and on a medical or yearly request not granted yet, any company
    // car park may be offered (it then says "other site"); a granted permit stays at the person's site.
    const site = svc.db.get('employees', r.employeeId)?.siteId;
    const all = svc.db.all('carParks');
    const ok = (c: { siteId: string }) => !site || c.siteId === site || otherSiteOfferable(svc.offerOf(r), r);
    const problem = messageProblem(body, from, all.filter(ok).map((c) => c.id), all.filter((c) => !ok(c)));
    if (problem) badRequest(problem);
    body = withOfferPrice(withOtherSite(body, site, all, (id) => svc.db.meta.sites.find((s) => s.id === id)?.name), svc.offerOf(r), svc.db.all('offers'));
    if (from === 'desk' && body.attachments?.length) badRequest('The desk sends no documents here');
    const attachments = from === 'employee' ? proofsFrom(svc, svc.employee(r.employeeId), body.attachments, (i) => `${r.id}-M${threadOf(svc, r.id).length + 1}-${i + 1}`) : undefined;
    if (from === 'desk') return postDeskMessage(svc, r, by, body);
    const { message, answered } = writeMessage(r, threadOf(svc, r.id), body, from, by, svc.now, svc.db.nextId('M-'), attachments);
    svc.db.put('messages', message);
    for (const m of answered) svc.db.put('messages', m);
    // Documents sent in a reply join the request's proofs and wait for the desk's check.
    const proofs = attachments ?? [];
    const inbox: InboxReason[] = proofs.length && !r.inbox.includes('proofToCheck') && !r.inbox.includes('spotCheck') ? [...r.inbox.filter((x) => x !== 'manualProcess'), 'proofToCheck'] : r.inbox;
    svc.db.put('requests', { ...r, proofs: [...r.proofs, ...proofs], inbox, history: [...r.history, messageEvent(message)] });
    syncWaiting(svc, r.id);
    return message;
  },

  'POST /api/requests/:id/messages/:mid/answer': async ({ svc, who, params, body }) => {
    const r = ownRequest(svc, who, params.id);
    const e = svc.employeeOf(who);
    const m = svc.db.get('messages', params.mid);
    // P3: a granted request holding a space can take an offered car park as a move.
    const held = r.status === 'granted' ? svc.grantsOf(r.employeeId).find((g) => g.requestId === r.id && isPermitGrant(g) && (g.endedOn ?? g.to) >= svc.today()) : undefined;
    const problem = answerProblem(r, m, body?.answer, !!held);
    if (problem === 'noMessage') notFound(`message ${params.mid}`);
    if (problem === 'badAnswer' || problem === 'notAnOffer') badRequest(problem === 'badAnswer' ? 'answer is accepted or declined' : 'Only an offered space is answered');
    if (problem) conflict(problem, { alreadyAnswered: 'This offer is already answered', alreadyGranted: 'The request is already attributed', requestClosed: 'The request is closed' }[problem] ?? problem);
    const answered: RequestMessage = { ...m!, answer: body.answer, answeredAt: svc.now, readAt: m!.readAt ?? svc.now };
    svc.db.put('messages', answered);
    const withLine: ParkingRequest = { ...r, history: [...r.history, answerEvent(answered, e.id, svc.now)] };
    if (body.answer === 'accepted' && held) {
      svc.db.put('requests', withLine);
      const move = moveOfProposal(answered.proposal!, svc.today());
      try {
        runGrantAction(svc, held, move, m!.by, { quiet: true }); // the person accepted it: no news to them
      } catch (e) {
        if (e instanceof HttpError) conflict('cannotMove', e.message);
        throw e;
      }
      deskDecided(svc, r.id);
    } else if (body.answer === 'accepted') {
      // The desk user who offered it grants it, as their own Grant on the proposed car park, days or
      // period (the fixture API does the same through its decide).
      const p = answered.proposal!;
      const offered: ParkingRequest = { ...requestOfProposal(withLine, p, proposalDays(svc, r)), inbox: [] };
      // R5 (N-04): an offer whose days are all past grants nothing: say so, never "granted for 0 days".
      if (offered.dates && !offered.dates.some((d) => d >= svc.today()) && !offered.period) conflict('noDays', 'The days offered are past: ask the desk for new ones');
      const refusal = actionRefusal(offered, 'grant', {}, svc.bookingsOf(r.employeeId));
      if (refusal) conflict('cannotGrant', refusal);
      svc.db.put('requests', offered);
      await decideOne(svc, offered, 'grant', m!.by, { requestIds: [r.id], decision: 'grant' });
      deskDecided(svc, r.id);
      const cpName = svc.db.get('carParks', p.carParkId)?.name ?? p.carParkId;
      const granted = svc.request(r.id);
      svc.db.put('requests', { ...granted, decision: { ...granted.decision!, sentence: acceptedSentence(cpName) } });
      if (p.spaceId) for (const g of svc.db.all('grants').filter((g) => g.requestId === r.id && !g.endedOn)) svc.db.put('grants', { ...g, space: p.spaceId });
      if (p.spaceId) for (const b of svc.bookingsOf(r.employeeId).filter((b) => b.requestId === r.id && b.status === 'granted')) svc.db.put('bookings', { ...b, space: p.spaceId });
    } else {
      svc.db.put('requests', withLine);
    }
    syncWaiting(svc, r.id);
    return svc.db.get('messages', answered.id)!;
  },

  'POST /api/requests/:id/messages/read': ({ svc, who, params }) => {
    const r = ownRequest(svc, who, params.id);
    const side = sideOf(who);
    // HR and finance read without clearing what the mobility desk has to read.
    const canMark = side === 'employee' || (who.kind === 'desk' && !who.user.readOnly);
    if (who.kind === 'desk') svc.deskRead(who);
    if (canMark) for (const m of markRead(threadOf(svc, r.id), side, svc.now)) svc.db.put('messages', m);
    return threadFor(r, threadOf(svc, r.id), side);
  },
};
