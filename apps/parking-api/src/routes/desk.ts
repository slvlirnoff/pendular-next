/** A1 inbox and decisions, A2 request detail (with Paths trips and Pareto's comparison). */
import { recordPinFix } from '../domain/correction.js';
import { DECIDED, requestRound, comingOf, actionRefusal, inboxSites, askedOf, countGroups, doneText, expectedActions, groupsOf, isPermitOffer, grantRunsOn, placeOf, refusedSentence, reserveFree, freePermitPool, roundWaitlistWithTop, roundWaitlistWithAt, placeOnWaitlist, quotaDayStates, standingText, waitingQuotaDays, statusAfterRejectedAppeal, topOfWaitlist, upholdOutcomeOf, upholdSentence, whatToCheck, whyText, type DecideBody, type DecideResult, type DeskTask, type InboxItem, type QuotaDay } from '@pareto/parking/contract';
import type { Booking, CarpoolCrew, DeskAction, DocumentKind, Employee, Grant, HomeAddress, InboxReason, Localized, ParkingRequest, RequestEvent, TextRef } from '@pareto/parking/types';
import { dailyCapacity, engine } from '../domain/engine.js';
import { type Service, HttpError, badRequest, conflict, isLive, notFound, dateParam } from '../service.js';
import { L, addDays, monthOf } from '../util.js';
import type { Handlers } from './router.js';
import { grantSuspension } from './thread.js';
import { paretoFor, tripsFor } from '../saved.js';
import { carpool, pendingPassengers } from '../domain/carpool.js';
import { moveHome } from '../domain/address.js';
import { notifyEmployee } from '../notify.js';
import { appealOf, deskDaySpace, isPeriodGrant, poolPurposeOf, priceAtCarPark, slotFields, slotIdOf, rankInTier, tierOf, withTieBreak } from '@pareto/parking';
import { deskDecided, messageCounts, postDeskMessage, syncWaiting, threadOf } from './messages.js';
import { deskTypeStep, QUOTA_SENTENCES, correctedReason, declinedWhy, offerExpired, isDeclinedOffer, grantedIncrease, inboxExtras, openIncidents, isQuotaIncrease, lastEmployeeText, reminderOf, remindPlan, type RemindResult } from '@pareto/parking/contract';
import type { GrantTerms } from '@pareto/parking/contract';
import { conditionMessage, grantPreview, grantsWithTerms, requestTermsProblem, requestWithTerms, revertGrantChange, runGrantAction, sentenceOf } from './grants.js';

/** Requests waiting on the employee go below the ones the desk can act on. */
const waitsLast = (r: ParkingRequest) => (r.waitingOn === 'employee' ? 1 : 0);

const DOC: Record<DocumentKind, [string, string]> = {
  disabilityCard: ['disability card', 'carte de handicap'],
  ptReceipt: ['PT pass receipt', 'quittance d’abonnement'],
  bikeInvoice: ['bike invoice', 'facture du vélo'],
  shiftSchedule: ['shift schedule', 'planning des horaires'],
  medicalCertificate: ['medical certificate', 'certificat médical'],
  other: ['document', 'document'],
};

function why(svc: Service, r: ParkingRequest): string {
  const e = svc.employee(r.employeeId);
  switch (r.inbox[0]) {
    case 'appeal': return `Appeal: ${r.appeal?.text.slice(0, 110) ?? ''}`;
    case 'proofToCheck': return r.proofs.length ? `${r.proofs.map((p) => p.fileName).join(', ')} uploaded` : 'Waiting for a document';
    case 'addressChange': return 'The new address no longer meets the offer’s rules';
    case 'addressFailed': return `Address matched only to ${e.home.quality === 'failed' ? 'nothing' : 'the locality'} (${e.home.town || e.home.address})`;
    case 'carpoolPartner': {
      const crew = r.crewId ? svc.db.get('crews', r.crewId) : undefined;
      const ps = (crew?.passengers ?? []).filter((p) => p.state === 'confirmed' || p.state === 'invited');
      return ps.length ? `${ps.filter((p) => p.state === 'confirmed').length} of ${ps.length} invited passengers confirmed` : 'No passenger invited yet';
    }
    case 'quota': return isQuotaIncrease(r) ? `Asks for ${r.quotaIncrease?.askedPerMonth} days a month instead of ${r.quotaIncrease?.currentPerMonth}` : 'Would go over the monthly quota of occasional days';
    case 'spotCheck': return 'Attributed instantly, random check of the receipt';
    case 'tieAtCutOff': return 'Tie at the cut-off of its tier';
    case 'manualProcess': return 'Decided by the desk for this offer';
    default: return 'Needs a decision';
  }
}

/** What the desk grants by hand: the offer's grant, with a free space for a permit (see freePermitPool). */
function deskGrant(svc: Service, r: ParkingRequest): { grants: Grant[]; bookings: Booking[]; ended?: Grant[]; crews?: CarpoolCrew[] } {
  const offer = svc.offerOf(r);
  const today = svc.today();
  if (offer.type === 'carpool') {
    // K2: only a passenger confirms a crew, never the desk. Cyprien 14 Dec: never over capacity, the
    // desk included: with no carpool space free the crew waits (409 full).
    const crew = r.crewId ? svc.db.get('crews', r.crewId) : undefined;
    if (!crew || !engine.aboard(crew).length) throw new HttpError(409, 'noPassenger', 'No passenger has confirmed yet: only a passenger can confirm');
    const res = engine.runCarpool(r, svc.ctx([r]));
    if (res.grants.length) return { grants: res.grants, bookings: [], ...(res.ended ? { ended: res.ended } : {}), ...(res.crews ? { crews: res.crews } : {}) };
    const carParkId = r.carParkId ?? offer.carParkIds[0]!;
    conflict('full', `No free carpool space at ${svc.db.get('carParks', carParkId)?.name ?? carParkId}: put the request on the waitlist`);
  }
  if (r.dates?.length) {
    // First come where there is room. R5 (N-04): a day the engine left for the day's round (or refused)
    // is the desk's to grant too, but only on a free space (Cyprien 13 Dec: never over capacity); a day
    // without one waits on that day's waitlist.
    // Cyprien 14 Dec: a free pool space, else a holder's release (taken, so the round cannot give it again).
    const res = engine.runFirstCome(r, svc.ctx([r]));
    const cp = r.carParkId ?? offer.carParkIds[0]!;
    const fields = slotFields(svc.config, slotIdOf(r));
    const granted = res.bookings.filter((b) => b.status === 'granted');
    const bookings: Booking[] = [...granted];
    const releases = new Map((res.releases ?? []).map((x) => [x.id, x]));
    for (const d of r.dates.filter((d) => d >= today && !granted.some((b) => b.date === d))) {
      const ctx = svc.ctx([r]);
      const merged = [...ctx.releases.filter((x) => !releases.has(x.id)), ...releases.values()];
      const got = deskDaySpace(r, offer, d, { ...ctx, bookings: [...ctx.bookings, ...bookings], releases: merged });
      if (got) for (const x of got.releases) releases.set(x.id, x);
      bookings.push(got?.booking ?? { id: `B-${r.id}-${d}`, employeeId: r.employeeId, carParkId: cp, date: d, ...fields, status: 'waitlisted', requestId: r.id, createdAt: svc.now });
    }
    for (const x of releases.values()) svc.db.put('releases', x);
    return { grants: [], bookings };
  }
  // B6 (Y3): an extension keeps the same grant (and space), running to the new Until.
  if (r.extendsGrantId) {
    const g = svc.db.get('grants', r.extendsGrantId);
    if (g && r.period) {
      // B8 (B6 review): the same space must still be free after the old Until.
      const clash = engine.extensionClash(g, r.period.to, svc.db.all('grants'), svc.db.all('pools'));
      if (clash) conflict('full', `The space is taken from ${clash}: no space left in its pool to extend to ${r.period.to}`);
      return { grants: [engine.extendedGrant(g, r, svc.now, r.decision?.by ?? 'desk')], bookings: [] };
    }
  }
  if (['yearlyPermit', 'monthlyPermit', 'temporaryPermit'].includes(offer.type)) {
    const carParkId = r.carParkId ?? offer.carParkIds[0]!;
    const e = svc.employee(r.employeeId);
    const pools = svc.db.all('pools').filter((p) => p.carParkId === carParkId);
    const rm = r.declared.reducedMobility || e.declared.reducedMobility;
    // An older reduced-mobility pool when the car park still has one; else the yearly pool, on one of its accessible spaces.
    const pool = (rm && pools.find((p) => p.category === 'reducedMobility')) || pools.find((p) => p.category === 'yearly');
    const accessible = !!rm && pool?.category === 'yearly' && (pool.features ?? []).some((f) => f.feature === 'accessible' && f.spaces > 0);
    const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
    const start = period.from > today ? period.from : today;
    // Cyprien 14 Dec: reduced mobility too takes a free space (its pool, else the reserve), never over capacity.
    const poolId = !pool ? undefined : freePermitPool(svc.db.all('pools'), svc.db.all('grants'), pool.id, carParkId, start, period.to);
    if (poolId === null) conflict('full', `No free space at ${svc.db.get('carParks', carParkId)?.name ?? carParkId} from ${start}, the reserve included: put the request on the waitlist`);
    // Cyprien 14 Dec: days already booked on the pool's spare spaces keep them; the permit starts after.
    const chosen = poolId ? svc.db.get('pools', poolId) : undefined;
    const from = chosen ? engine.permitStartIn(chosen, start, period.to, svc.ctx([r])) : start;
    if (from === null) conflict('full', `No free space at ${svc.db.get('carParks', carParkId)?.name ?? carParkId} from ${start}: put the request on the waitlist`);
    // M2: a car park at another site the desk offered takes that car park's price.
    const price = priceAtCarPark(offer, svc.db.all('offers'), carParkId);
    return { grants: [{ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind: 'permit', carParkId, ...(poolId ? { poolId } : {}), ...(accessible ? { features: ['accessible' as const] } : {}), from: from!, to: period.to, ...(price !== undefined ? { priceChf: price } : {}) }], bookings: [] };
  }
  // Subsidies, budget: the instant process with the proofs taken as checked.
  const checked: ParkingRequest = { ...r, proofs: r.proofs.map((p) => ({ ...p, ok: true })) };
  const res = engine.runInstant(checked, svc.ctx([checked]));
  if (res.grants.length) return { grants: res.grants, bookings: res.bookings };
  const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
  const kind: Grant['kind'] = offer.type === 'mobilityBudget' ? 'budget' : 'subsidy';
  return { grants: [{ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind, from: period.from > today ? period.from : today, to: offer.type === 'bikeSubsidy' ? addDays(today, 365 * 3 - 1) : period.to, ...(offer.subsidy?.fixedChf ?? offer.subsidy?.capChf ? { subsidyChf: offer.subsidy?.fixedChf ?? offer.subsidy?.capChf } : {}) }], bookings: [] };
}

const ALL_ACTIONS: DeskAction[] = ['grant', 'refuse', 'waitlist', 'askDocument', 'proofValid', 'proofInvalid', 'receiptOk', 'withdraw', 'upholdAppeal', 'rejectAppeal', 'allowOverQuota', 'refuseDays', 'remindPartner', 'fixAddress', 'keepAfterMove', 'keepResult', 'taxiBooked', 'taxiDone'];

const nameOfId = (svc: Service, id: string) => {
  const x = svc.db.get('employees', id);
  return x ? svc.nameOf(x) : id;
};

/** What was asked, with the amount at stake (receipt, capped subsidy, or permit price). */
function asked(svc: Service, r: ParkingRequest) {
  const offer = svc.offerOf(r);
  const cp = r.carParkId ?? offer.carParkIds[0];
  const price = offer.price ? (cp ? offer.price.byCarPark?.[cp] : undefined) ?? offer.price.chf : undefined;
  const proof = r.proofs.find((p) => p.amountChf !== undefined)?.amountChf;
  const subsidy = offer.subsidy ? (offer.subsidy.fixedChf ?? (proof !== undefined && offer.subsidy.capChf !== undefined ? Math.min(proof, offer.subsidy.capChf) : offer.subsidy.capChf)) : undefined;
  return askedOf(r, offer, (id) => nameOfId(svc, id), proof ?? subsidy ?? price, r.crewId ? svc.db.get('crews', r.crewId) : undefined);
}

function place(svc: Service, r: ParkingRequest) {
  return placeOf(r, r.roundId ? svc.db.get('rounds', r.roundId) : undefined);
}

/** Each day asked: the person's days this month against the quota, and the occasional spaces free that day. */
function quotaDays(svc: Service, r: ParkingRequest): QuotaDay[] {
  const offer = svc.offerOf(r);
  const cps = r.carParkId ? [r.carParkId] : offer.carParkIds;
  const ctx = svc.ctx();
  // R1: each day with its own state; decided days show who and when, only waiting ones can be ticked.
  // R4: free = the employee's Book count (pools plus open releases).
  const states = quotaDayStates(r, svc.bookingsOf(r.employeeId));
  const dates = new Set(states.map((s) => s.date));
  const waiting = new Map<string, number>();
  for (const b of svc.db.all('bookings')) if (b.status === 'waitlisted' && dates.has(b.date) && b.employeeId !== r.employeeId && cps.includes(b.carParkId)) waiting.set(b.date, (waiting.get(b.date) ?? 0) + 1);
  return states.map(({ date, ...d }) => {
    const q = svc.quota(r.employeeId, monthOf(date), r.offerId);
    return { date, used: q.used, limit: q.perMonth ?? 0, free: dailyCapacity(date, cps, ctx, r), waiting: waiting.get(date) ?? 0, ...d };
  });
}

/** The waiting line of a request: its round's waitlist, else the waitlisted requests for the same offer. */
function waitlistLength(svc: Service, r: ParkingRequest): number {
  return svc.db.all('requests').filter((x) => x.status === 'waitlisted' && x.id !== r.id && (r.roundId ? x.roundId === r.roundId : x.offerId === r.offerId)).length;
}

function appealCapacity(svc: Service, r: ParkingRequest) {
  const offer = svc.offerOf(r);
  const carParkId = r.carParkId ?? r.placement?.carParkId ?? offer.carParkIds[0];
  const on = r.period?.from && r.period.from > svc.today() ? r.period.from : svc.today();
  return { reserveFree: reserveFree(svc.db.all('pools'), svc.db.all('grants'), on, carParkId).free, ...(carParkId ? { carParkId } : {}), waitlistLength: waitlistLength(svc, r) };
}

const holdsFrom = (svc: Service, r: ParkingRequest) => svc.grantsOf(r.employeeId).some((g) => g.requestId === r.id && grantRunsOn(g, svc.today())) || svc.bookingsOf(r.employeeId).some((b) => b.requestId === r.id && b.status === 'granted');

const event = (svc: Service, by: string, action: DeskAction, status: ParkingRequest['status'] | undefined, text?: string): RequestEvent => ({ at: svc.now, by, kind: action === 'remindPartner' ? 'reminded' : 'decided', action, ...(status ? { status } : {}), ...(text ? { text } : {}) });

/** The request leaves a reason: still in an open round, it waits for the round; otherwise the desk decides it now. */
function settle(svc: Service, r: ParkingRequest): { request: ParkingRequest; variant: 'round' | 'decide' | 'stays' } {
  if (r.inbox.length) return { request: r, variant: 'stays' };
  if (r.status === 'granted' || r.status === 'refused' || r.status === 'waitlisted') return { request: r, variant: 'stays' };
  const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
  if (round && round.status !== 'published') return { request: { ...r, status: 'submitted' }, variant: 'round' };
  return { request: { ...r, status: 'needsCheck', inbox: ['manualProcess'] }, variant: 'decide' };
}

function grantNow(svc: Service, r: ParkingRequest, by: string, sentence: Localized, action: DeskAction, text?: string, terms?: GrantTerms): void {
  const next: ParkingRequest = { ...r, status: 'granted', inbox: r.inbox.filter((x) => x !== 'manualProcess' && x !== 'tieAtCutOff'), decision: { at: svc.now, by, outcome: 'granted', ...(text ? { reason: text } : {}), sentence }, history: [...r.history, event(svc, by, action, 'granted', text)] };
  let made = holdsFrom(svc, r) ? { grants: [] as Grant[], bookings: [] as Booking[] } : deskGrant(svc, requestWithTerms(next, terms, svc.today()));
  // Days that found no free space wait on their day's waitlist: the decision says so (never "granted" for them).
  const waiting = made.bookings.filter((b) => b.requestId === r.id && b.status === 'waitlisted').map((b) => b.date);
  if (waiting.length) {
    const got = made.bookings.filter((b) => b.requestId === r.id && b.status === 'granted').map((b) => b.date);
    const outcome = got.length ? ('granted' as const) : ('waitlisted' as const);
    next.status = outcome;
    next.decision = { ...next.decision!, outcome, sentence: DECIDED.daysWaiting(got, waiting, []) };
    next.history = [...r.history, event(svc, by, action, outcome, text)];
  }
  // P3: the desk's terms (car park, space, dates, review, condition); the person reads them in one sentence.
  const mine = terms && made.grants.length ? grantsWithTerms(svc, next, made.grants, terms, by) : undefined;
  if (mine) made = { ...made, grants: mine };
  const held = mine?.find((g) => g.employeeId === r.employeeId);
  svc.apply({ request: held ? { ...next, decision: { ...next.decision!, sentence: sentenceOf(svc, next, held) } } : next, ...made }, by);
  if (held) askCondition(svc, held, by);
}

/**
 * R6 (N-15): a request a published yearly round left out because its proof waited. With the proof
 * valid, the person meets a tier: if everyone of that tier was granted, they get a reserve space of
 * their car park, else the top of the waitlist (as an upheld appeal). In a tier that was cut, the
 * desk decides (undefined: the caller leaves it to decide).
 */
function placeAfterProof(svc: Service, r: ParkingRequest, by: string, reason: string | undefined): TextRef | undefined {
  const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
  if (!round || round.kind === 'daily' || round.status !== 'published' || !round.result || holdsFrom(svc, r)) return undefined;
  const ti = engine.tierOf(round, r, svc.ctx([r], round.covers.from));
  if (ti === null) return undefined;
  const tier = round.result.tiers.find((t) => t.tierId === round.policy.tiers[ti]!.id);
  if (tier && tier.placements.some((p) => !p.granted)) return undefined;
  const offer = svc.offerOf(r);
  const cap = appealCapacity(svc, r);
  const today = svc.today();
  const period = r.period ?? round.covers;
  const from = period.from > today ? period.from : today;
  const res = reserveFree(svc.db.all('pools'), svc.db.all('grants'), from, cap.carParkId);
  if (res.poolId && cap.carParkId) {
    const cpName = svc.db.get('carParks', cap.carParkId)?.name ?? cap.carParkId;
    const sentence = DECIDED.proofReserve(cpName);
    const price = offer.price ? offer.price.byCarPark?.[cap.carParkId] ?? offer.price.chf : undefined;
    const next: ParkingRequest = { ...r, status: 'granted', decision: { at: svc.now, by, outcome: 'granted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, event(svc, by, 'proofValid', 'granted', reason)] };
    const grant: Grant = { id: `G-${r.id}-proof`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind: 'permit', carParkId: cap.carParkId, poolId: res.poolId, from, to: period.to, ...(price !== undefined ? { priceChf: price } : {}) };
    svc.apply({ request: next, grants: [grant], bookings: [] }, by);
    return doneText('proofValid', 'reserve', { carPark: cpName }, `Proof valid: a reserve space at ${cpName}`);
  }
  const sentence = DECIDED.proofTop;
  const top = topOfWaitlist(r, svc.db.all('requests'), sentence);
  for (const x of top.shifted) svc.db.put('requests', x);
  svc.db.put('rounds', roundWaitlistWithTop(round, top.request.placement!));
  svc.db.put('requests', { ...top.request, decision: { at: svc.now, by, outcome: 'waitlisted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, event(svc, by, 'proofValid', 'waitlisted', reason)] });
  return doneText('proofValid', 'top', undefined, 'Proof valid: first on the waitlist');
}

/** P3: a condition goes to the person as a T18 "ask for a document" message, linked from the grant. */
function askCondition(svc: Service, g: Grant, by: string): void {
  if (!g.condition) return;
  const m = postDeskMessage(svc, svc.request(g.requestId), by, { kind: 'askDocument', document: g.condition.document, body: conditionMessage(g, svc.employee(g.employeeId).language, svc.today()) });
  const saved = svc.db.get('grants', g.id);
  if (saved?.condition) svc.db.put('grants', { ...saved, condition: { ...saved.condition, messageId: m.id } });
}

function refuseNow(svc: Service, r: ParkingRequest, by: string, reason: string | undefined, action: DeskAction, extra: Partial<ParkingRequest> = {}, sentence: Localized = refusedSentence(r, action, svc.today())): void {
  // A grant taken back says the day it ends (R2, A9-04): today, never the day before.
  // The reason stays apart from the sentence (R3): the card shows it once.
  const next: ParkingRequest = { ...r, ...extra, status: 'refused', inbox: [], decision: { at: svc.now, by, outcome: 'refused', ...(reason ? { reason } : {}), sentence }, history: [...r.history, event(svc, by, action, 'refused', reason)] };
  svc.db.put('requests', next);
  svc.takeBack(next, { byDesk: true });
}

/** Documents the desk read for an answer without judging them (a rejected appeal): checked, no verdict. */
const readBy = (r: ParkingRequest, svc: Service, by: string) => r.proofs.map((p) => (p.checkedAt ? p : { ...p, checkedAt: svc.now, checkedBy: by }));

const checked = (r: ParkingRequest, svc: Service, by: string, ok: boolean, note?: string) => r.proofs.map((p) => (p.checkedAt && p.ok !== undefined ? p : { ...p, checkedAt: svc.now, checkedBy: by, ok, ...(note && !ok ? { checkNote: note } : {}) }));

/** Applies one desk action to one request (already checked by `actionRefusal`); returns the Saved message. */
/**
 * Cyprien 13 Dec: a request of a published yearly round the desk decides (a joiner, someone who moved)
 * goes on that round's waitlist at the place the desk picks: the top, where its ranking puts it among
 * the people waiting, or the end. Not for other requests (undefined: the plain waitlist).
 */
function placeAt(svc: Service, r: ParkingRequest, by: string, reason: string | undefined, at: DecideBody['waitlistAt']): TextRef | undefined {
  const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
  if (!round || round.kind === 'daily' || round.status !== 'published') return undefined;
  const queue = svc.roundRequests(round).filter((x) => x.id !== r.id && x.status === 'waitlisted' && x.placement?.tierId === null).sort((a, b) => a.placement!.rank - b.placement!.rank);
  const last = Math.max(round.result?.waitlist.length ?? 0, ...queue.map((x) => x.placement!.rank));
  let rank = last + 1;
  if (at === 'top') rank = 1;
  if (at === 'ranked' && queue.length) {
    // The ranking of the tier the request would sit in (else the waitlist's own), with the round's tie-break.
    const ctx = svc.ctx([r, ...queue]);
    const ti = tierOf(round, r, ctx);
    const base = ti !== null ? round.policy.tiers[ti]! : { id: 'waitlist', name: { fr: '' }, who: { all: [] }, rankedBy: round.policy.waitlistRankedBy, poolIds: [], ifNotGranted: 'waitlist' as const };
    const tier = withTieBreak(base, round.policy.tieBreak ?? svc.config.tieBreak);
    const order = rankInTier(tier, [r, ...queue].map((x) => ({ request: x, subject: svc.subject(x.employeeId, x) })), round.policy.lotterySeed).map((x) => x.requestId);
    const ahead = order.slice(0, order.indexOf(r.id));
    const firstBehind = queue.find((x) => !ahead.includes(x.id));
    rank = firstBehind ? firstBehind.placement!.rank : last + 1;
  }
  const sentence = L(`Vous êtes sur la liste d’attente : numéro ${rank}.`, `You are on the waitlist: number ${rank}.`, `Sie sind auf der Warteliste: Nummer ${rank}.`, `È in lista d’attesa: numero ${rank}.`);
  const res = placeOnWaitlist({ ...r, inbox: [] }, svc.db.all('requests'), rank, sentence);
  for (const x of res.shifted) svc.db.put('requests', x);
  svc.db.put('requests', { ...res.request, decision: { at: svc.now, by, outcome: 'waitlisted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, event(svc, by, 'waitlist', 'waitlisted', reason)] });
  svc.db.put('rounds', roundWaitlistWithAt(round, res.request.placement!));
  return doneText('waitlist', 'at', { rank }, `On the waitlist: number ${rank}`);
}

export async function decideOne(svc: Service, r: ParkingRequest, action: DeskAction, by: string, body: DecideBody): Promise<TextRef> {
  const reason = body.reason?.trim();
  const offer = svc.offerOf(r);
  const drop = (x: InboxReason) => r.inbox.filter((y) => y !== x);
  // P4: a quota increase gives no grant or booking, only the new quota (checked in actionRefusal).
  if (isQuotaIncrease(r)) {
    if (action === 'grant') {
      // U10: the month the employee books in now (or the increase's first month).
      const p = r.quotaIncrease!.period;
      const month = (svc.today() >= p.from ? svc.today() : p.from).slice(0, 7);
      const next = grantedIncrease(r, by, svc.now, body.grantedPerMonth, reason, { month, used: svc.quota(r.employeeId, month, r.offerId).used });
      svc.db.put('requests', next);
      const n = next.quotaIncrease!.grantedPerMonth ?? next.quotaIncrease!.askedPerMonth;
      return doneText(action, 'quotaIncrease', { n }, `Attributed: ${n} days a month`);
    }
    svc.db.put('requests', { ...r, status: 'refused', inbox: [], decision: { at: svc.now, by, outcome: 'refused', ...(reason ? { reason } : {}), sentence: QUOTA_SENTENCES.refused(r.quotaIncrease!.currentPerMonth) }, history: [...r.history, event(svc, by, action, 'refused', reason)] });
    return doneText(action, undefined, undefined, 'Refused; the employee reads your reason');
  }
  // JM task 2: a new place, a taxi or another request: its own steps (shared with the mock, contract/requestTypes.ts).
  // A new place asked without a point: the geocoder finds it from the address before the desk's step.
  if (offer.type === 'placeRequest' && action === 'grant' && r.placeAsk && !r.placeAsk.location && !body.location) {
    const pc = /\b(\d{4})\b/.exec(r.placeAsk.town)?.[1] ?? '';
    const found = await svc.opts.geocoder.geocode({ address: r.placeAsk.address, postcode: pc, town: r.placeAsk.town.replace(/^\d{4}\s*/, '') }).catch(() => null);
    if (found?.location) body = { ...body, location: found.location };
  }
  const step = deskTypeStep(r, offer, action, body, { now: svc.now, by, newPlaceId: () => svc.db.nextId('PL-W') });
  if (step) {
    if ('bad' in step) return conflict('notAllowed', step.bad);
    if (step.place) svc.db.put('places', step.place);
    svc.db.put('requests', step.request);
    return doneText(action, undefined, undefined, step.done);
  }
  switch (action) {
    case 'askDocument': {
      const d = DOC[body.document ?? 'other'];
      const next: ParkingRequest = { ...r, status: r.status === 'granted' ? 'granted' : 'needsCheck', inbox: r.inbox.includes('proofToCheck') || r.inbox.includes('spotCheck') ? r.inbox : [...r.inbox.filter((x) => x !== 'manualProcess'), 'proofToCheck'], history: [...r.history, { at: svc.now, by, kind: 'note', action, status: 'needsCheck', text: `Asked for: ${d[0]}${reason ? `. ${reason}` : ''}`, say: { key: 'askedFor', params: { document: body.document ?? 'other', reason: reason ?? '' } } }] };
      svc.db.put('requests', next);
      // T18: the ask goes in the request's messages too, so the employee answers it there with the document.
      postDeskMessage(svc, next, by, { kind: 'askDocument', document: body.document ?? 'other', body: reason ?? '' }, false);
      return doneText(action, undefined, { document: body.document ?? 'other' }, `Asked for a ${d[0]}`);
    }
    case 'grant':
      // P9: a long-leave request suspends the grant it names (P3), it grants nothing new.
      if (r.kind === 'suspension') {
        grantSuspension(svc, r, by, reason);
        return doneText(action, 'suspended', undefined, 'Attributed: the attribution is suspended for the leave');
      }
      grantNow(svc, { ...r, proofs: checked(r, svc, by, true), inbox: [] }, by, DECIDED.granted, action, reason, body.terms);
      return doneText(action, undefined, undefined, 'Attributed');
    case 'refuse':
      refuseNow(svc, r, by, reason!, action, { proofs: checked(r, svc, by, false, reason) });
      return doneText(action, undefined, undefined, 'Refused; the employee reads your reason');
    case 'waitlist': {
      const placed = placeAt(svc, r, by, reason, body.waitlistAt);
      if (placed) return placed;
      const next: ParkingRequest = { ...r, status: 'waitlisted', inbox: [], decision: { at: svc.now, by, outcome: 'waitlisted', ...(reason ? { reason } : {}), sentence: DECIDED.waitlisted }, history: [...r.history, event(svc, by, action, 'waitlisted', reason)] };
      svc.db.put('requests', next);
      return doneText(action, undefined, undefined, 'On the waitlist');
    }
    case 'proofValid': {
      // P3: a valid document meets the condition of the grant it was asked for.
      for (const g of svc.grantsOf(r.employeeId).filter((x) => x.requestId === r.id && x.condition && !x.condition.metAt && !x.endedOn)) runGrantAction(svc, g, { action: 'conditionMet' }, by);
      const s = settle(svc, { ...r, proofs: checked(r, svc, by, true), inbox: drop('proofToCheck'), history: [...r.history, event(svc, by, action, undefined, reason)] });
      // Outside a round, a valid proof is what an instant or desk-reviewed offer waited for (a bike invoice): it is granted.
      if (s.variant === 'decide' && !isPermitOffer(offer)) {
        // The desk's reason goes with the decision the person reads (T-006), in one history line.
        grantNow(svc, { ...s.request, history: r.history, inbox: [] }, by, DECIDED.grantedProofOk, action, reason);
        return doneText(action, 'granted', undefined, 'Proof valid: attributed');
      }
      // R6 (N-15): a published round left this request out while its proof waited: it goes in its tier now.
      if (s.variant === 'decide' && isPermitOffer(offer)) {
        const placed = placeAfterProof(svc, { ...s.request, inbox: [] }, by, reason);
        if (placed) return placed;
      }
      svc.db.put('requests', s.request);
      return doneText(action, s.variant, undefined, s.variant === 'round' ? 'Proof valid: it counts in the round' : s.variant === 'decide' ? 'Proof valid: decide the request now' : 'Proof valid');
    }
    case 'proofInvalid': {
      const proofs = checked(r, svc, by, false, reason);
      const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
      if (round && round.status !== 'published') {
        // It stays in the round, ranked without what the document should have proved.
        svc.db.put('requests', { ...r, proofs, status: r.inbox.length > 1 ? 'needsCheck' : 'submitted', inbox: drop('proofToCheck'), history: [...r.history, event(svc, by, action, undefined, reason)] });
        return doneText(action, 'round', undefined, 'Proof not valid: it stays in the round without the declared field');
      }
      refuseNow(svc, r, by, reason!, action, { proofs });
      return doneText(action, 'refused', undefined, 'Proof not valid: refused');
    }
    case 'keepAfterMove': {
      // T8: the desk read the note after the move and keeps the request or permit as it is.
      const left = drop('addressChange');
      svc.db.put('requests', { ...r, inbox: left, history: [...r.history, event(svc, by, action, r.status, reason)] });
      return doneText(action, undefined, undefined, 'Kept as it is after the move');
    }
    case 'taxiBooked':
    case 'taxiDone':
      return conflict('notAllowed', `${action} is for a taxi request`);
    case 'keepResult': {
      // AG4: the published result stays after an address correction.
      svc.db.put('requests', { ...r, inbox: drop('addressCorrected'), history: [...r.history, event(svc, by, action, r.status, reason)] });
      return doneText(action, undefined, undefined, 'Result kept as published');
    }
    case 'receiptOk': {
      const next: ParkingRequest = { ...r, proofs: checked(r, svc, by, true), inbox: drop('spotCheck'), history: [...r.history, event(svc, by, action, r.status, reason)] };
      // The amount stays (a share of the route planner fare, not of the receipt); the person reads the desk's reason.
      const decision = r.decision && reason ? { ...r.decision, at: svc.now, by, reason } : r.decision;
      svc.db.put('requests', { ...next, ...(decision ? { decision } : {}) });
      return doneText(action, undefined, undefined, 'Receipt OK: the subsidy stays');
    }
    case 'withdraw':
      refuseNow(svc, r, by, reason!, action, { proofs: checked(r, svc, by, false, reason) });
      return doneText(action, undefined, undefined, 'Subsidy withdrawn from today');
    case 'upholdAppeal': {
      const appeal = r.appeal ? { ...r.appeal, outcome: 'upheld' as const, decidedAt: svc.now } : undefined;
      // The appeal's documents were read for this answer: they no longer wait (R3).
      const base: ParkingRequest = { ...r, ...(appeal ? { appeal } : {}), proofs: checked(r, svc, by, true), inbox: r.inbox.filter((y) => y !== 'appeal' && y !== 'addressCorrected') };
      if (r.appeal?.grant) {
        // Q4 (process flows): an appeal against the desk ending or moving the permit: the change is reverted.
        const { sentence } = revertGrantChange(svc, r.appeal.grant, by);
        const decision = { at: svc.now, by, outcome: 'granted' as const, ...(reason ? { reason } : {}), sentence };
        svc.db.put('requests', { ...base, status: 'granted', decision, history: [...r.history, event(svc, by, action, 'granted', reason)] });
        return doneText(action, r.appeal.grant.action === 'end' ? 'revertedEnd' : 'revertedMove', undefined, r.appeal.grant.action === 'end' ? 'Appeal upheld: the space runs again' : 'Appeal upheld: the space is back in its car park');
      }
      if (holdsFrom(svc, r)) {
        svc.db.put('requests', { ...base, status: 'granted', history: [...r.history, event(svc, by, action, 'granted', reason)] });
        return doneText(action, 'held', undefined, 'Appeal upheld: the person already holds it');
      }
      // Cyprien 11 Dec: the round has not run yet (a request refused before it, e.g. after a move):
      // upholding puts it back in that round, ranked like everyone else, not a reserve space.
      const openRound = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
      if (openRound && openRound.status !== 'published') {
        const { decision: _refused, ...back } = base;
        const status = back.inbox.length ? 'needsCheck' : 'submitted';
        svc.db.put('requests', { ...back, status, history: [...r.history, event(svc, by, action, status, reason)] });
        return doneText(action, 'round', undefined, 'Appeal upheld: back in the round');
      }
      // What upholding gives follows the offer (C2): grant, subsidy, a reserve space else top of the waitlist, or top of the waitlist.
      const cap = appealCapacity(svc, r);
      const today = svc.today();
      const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
      const from = period.from > today ? period.from : today;
      const res = reserveFree(svc.db.all('pools'), svc.db.all('grants'), from, cap.carParkId);
      const outcome = upholdOutcomeOf(offer, { reserveFree: res.poolId ? res.free : 0, ...(cap.carParkId ? { carParkId: cap.carParkId } : {}) });
      if (outcome === 'grant' || outcome === 'subsidy') {
        grantNow(svc, base, by, upholdSentence(outcome, offer), action, reason, body.terms);
        return doneText(action, outcome === 'subsidy' ? 'subsidy' : 'granted', undefined, outcome === 'subsidy' ? 'Appeal upheld: the subsidy is attributed' : 'Appeal upheld: attributed');
      }
      if (outcome === 'reserve' && res.poolId && cap.carParkId) {
        const cpName = svc.db.get('carParks', cap.carParkId)?.name ?? cap.carParkId;
        const sentence = upholdSentence(outcome, offer, cpName);
        const price = offer.price ? offer.price.byCarPark?.[cap.carParkId] ?? offer.price.chf : undefined;
        const next: ParkingRequest = { ...base, status: 'granted', decision: { at: svc.now, by, outcome: 'granted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, event(svc, by, action, 'granted', reason)] };
        const grant: Grant = { id: `G-${r.id}-appeal`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind: 'permit', carParkId: cap.carParkId, poolId: res.poolId, from, to: period.to, ...(price !== undefined ? { priceChf: price } : {}) };
        const [termed] = grantsWithTerms(svc, next, [grant], body.terms, by);
        svc.apply({ request: body.terms ? { ...next, decision: { ...next.decision!, sentence: sentenceOf(svc, next, termed!) } } : next, grants: [termed!], bookings: [] }, by);
        if (body.terms) askCondition(svc, termed!, by);
        return doneText(action, 'reserve', { carPark: cpName }, `Appeal upheld: a reserve space at ${cpName}`);
      }
      const sentence = upholdSentence('waitlistTop', offer);
      const top = topOfWaitlist(base, svc.db.all('requests'), sentence);
      for (const x of top.shifted) svc.db.put('requests', x);
      const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
      if (round) svc.db.put('rounds', roundWaitlistWithTop(round, top.request.placement!));
      svc.db.put('requests', { ...top.request, decision: { at: svc.now, by, outcome: 'waitlisted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, event(svc, by, action, 'waitlisted', reason)] });
      const variant = appealOf(offer).onUphold === 'reserveSpace' ? 'waitlist' : 'waitlistTop';
      return doneText(action, variant, undefined, variant === 'waitlist' ? 'Appeal upheld: no reserve space free, first on the waitlist' : 'Appeal upheld: first on the waitlist');
    }
    case 'rejectAppeal': {
      const appeal = r.appeal ? { ...r.appeal, outcome: 'rejected' as const, decidedAt: svc.now } : undefined;
      // The decision appealed against stands.
      const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
      const status = statusAfterRejectedAppeal(r, holdsFrom(svc, r), !!round && round.status !== 'published');
      // The sentence of the decision that stands; the desk's answer is the reason, shown once (R3).
      const decision = status === 'submitted' ? r.decision : { at: svc.now, by, outcome: status, reason: reason!, sentence: DECIDED.stands(r) };
      // Its documents were read, not judged valid: they show as "read by the desk" (R3 review).
      svc.db.put('requests', { ...r, ...(appeal ? { appeal } : {}), proofs: readBy(r, svc, by), status, inbox: drop('appeal'), ...(decision ? { decision } : {}), history: [...r.history, event(svc, by, action, status, reason)] });
      return doneText(action, undefined, undefined, 'Appeal rejected: the decision stands');
    }
    case 'allowOverQuota':
    case 'refuseDays': {
      // R1: only days still waiting are decided (checked in actionRefusal); a decided day keeps its decision.
      const days = body.days?.length ? body.days : waitingQuotaDays(r, svc.bookingsOf(r.employeeId));
      const next: ParkingRequest = { ...r, history: [...r.history, { ...event(svc, by, action, undefined, `${days.join(', ')}${reason ? `: ${reason}` : ''}`), days }] };
      if (action === 'refuseDays') {
        for (const b of svc.bookingsOf(r.employeeId).filter((x) => x.requestId === r.id && days.includes(x.date) && x.status !== 'cancelled')) svc.db.put('bookings', { ...b, status: 'cancelled' });
      } else {
        // The quota is lifted for these days; each takes a free space, else waits on the day's waitlist
        // (Cyprien 13 Dec: never over capacity; a space freed later goes to it like to any waitlisted day).
        // Cyprien 14 Dec: a free pool space, else a holder's release (taken, so the round cannot give it again).
        const cp = r.carParkId ?? offer.carParkIds[0]!;
        const fields = slotFields(svc.config, slotIdOf(r));
        for (const date of days) {
          const pending = svc.bookingsOf(r.employeeId).find((b) => b.requestId === r.id && b.date === date && b.status !== 'cancelled');
          const id = pending?.id ?? `B-${r.id}-${date}`;
          const got = deskDaySpace(r, offer, date, svc.ctx(), id);
          for (const x of got?.releases ?? []) svc.db.put('releases', x);
          const before: Booking = pending ?? { id, employeeId: r.employeeId, carParkId: cp, date, ...fields, requestId: r.id, createdAt: svc.now, status: 'requested' };
          const { poolId: _p, releaseId: _r, ...was } = before;
          svc.saveBooking(got ? { ...was, carParkId: got.booking.carParkId, ...(got.booking.poolId ? { poolId: got.booking.poolId } : {}), ...(got.booking.releaseId ? { releaseId: got.booking.releaseId } : {}), status: 'granted' } : { ...was, status: 'waitlisted' });
        }
      }
      const states = quotaDayStates(next, svc.bookingsOf(r.employeeId));
      const open = states.filter((s) => s.state === 'waiting');
      if (open.length) {
        svc.db.put('requests', next);
        return doneText(action, 'partly', { n: days.length, left: open.length }, `${days.length} day(s) decided, ${open.length} left`);
      }
      const allowed = states.filter((s) => s.state === 'allowed').map((s) => s.date);
      const refused = states.filter((s) => s.state === 'refused').map((s) => s.date);
      if (!allowed.length) {
        refuseNow(svc, next, by, reason, action, {}, DECIDED.overQuota);
        return doneText(action, 'refused', { n: days.length }, 'Every day refused');
      }
      // R3: the sentence names the days; the reason stays apart on the card. Allowed days without a free
      // space wait on that day's waitlist (Cyprien 13 Dec).
      const mine = svc.bookingsOf(r.employeeId).filter((b) => b.requestId === r.id);
      const waiting = allowed.filter((d) => mine.some((b) => b.date === d && b.status === 'waitlisted'));
      const got = allowed.filter((d) => !waiting.includes(d));
      const sentence = waiting.length ? DECIDED.daysWaiting(got, waiting, refused) : refused.length ? DECIDED.daysSome(allowed, refused) : DECIDED.days(allowed);
      const outcome = got.length ? 'granted' : 'waitlisted';
      const done: ParkingRequest = { ...next, status: outcome, inbox: drop('quota'), decision: { at: svc.now, by, outcome, ...(reason ? { reason } : {}), sentence } };
      svc.db.put('requests', done);
      return doneText(action, undefined, { n: days.length }, `${days.length} day(s) decided`);
    }
    case 'remindPartner': {
      // T3's rule: one reminder per partner every 24 h, whoever sends it (429 tooSoon otherwise).
      const waiting = pendingPassengers(svc, r);
      carpool(svc).remind(r, by);
      const crew = r.crewId ? svc.db.get('crews', r.crewId) : undefined;
      const names = waiting.filter((p) => crew?.passengers.find((x) => x.employeeId === p.employeeId)?.remindedAt === svc.now).map((p) => nameOfId(svc, p.employeeId)).join(', ');
      return doneText(action, undefined, { names }, `Reminder sent to ${names}`);
    }
    case 'fixAddress': {
      const e = svc.employee(r.employeeId);
      // The address picked in the search goes with the pin, so the house number is kept (B2-03, T8).
      const pin = body.location!;
      const text = body.address?.address?.trim() && body.address.town?.trim() ? { address: body.address.address.trim(), postcode: (body.address.postcode ?? '').trim(), town: body.address.town.trim() } : {};
      // Saved trips forgotten, commute again, every request waiting on the address routed (R2), the others re-checked (T8).
      const { doubts: _d, farFromTownKm: _far, ...was } = e.home;
      const home: HomeAddress = { ...was, ...text, location: { lat: pin.lat, lon: pin.lon }, quality: 'exact', geocoder: 'desk', confirmed: { by: 'desk', at: svc.now, userId: by } };
      const { variant, affects } = await moveHome(svc, e, home, by, { focus: r.id, event: event(svc, by, action, undefined, reason), corrected: true });
      // AG0: kept as a correction record (person page history, the employee's address card).
      recordPinFix(svc, e.id, e.home, home, by, affects);
      const fallback = { round: 'Address fixed: the request waits for its round', decide: 'Address fixed: decide the request now', granted: 'Address fixed: attributed', refused: 'Address fixed: no longer eligible, refused', stays: 'Address fixed' }[variant];
      return doneText(action, variant, undefined, fallback);
    }
  }
}

/** The "why" of a request in the inbox only for a message: what the employee wrote. */
function messageWhy(svc: Service, r: ParkingRequest): TextRef {
  if (threadOf(svc, r.id).some(isDeclinedOffer)) return declinedWhy(svc.employee(r.employeeId).firstName, offerExpired(threadOf(svc, r.id)));
  const excerpt = lastEmployeeText(threadOf(svc, r.id));
  return { key: 'inbox.why.message', params: { excerpt }, fallback: `Message: ${excerpt}` };
}

export const deskRoutes: Handlers = {
  'GET /api/desk/carpool/crews': ({ svc, who, query }) => {
    svc.deskRead(who);
    return carpool(svc).deskCrews(query.get('siteId') ?? undefined);
  },
  'GET /api/desk/inbox': ({ svc, who, query }) => {
    svc.deskRead(who);
    const site = query.get('siteId');
    const today = svc.today();
    // ST10b: only the requests the list reads (reason, waiting, round to run, messages), not every request.
    const all = svc.requestsForDesk();
    const rounds = svc.roundsOpenAndYearly();
    const grants = svc.db.range('grants', today, '9999-12-31');
    // One load each for the rounds, the round requests and the people the screen names (else one per row).
    svc.db.getMany('rounds', [...new Set(all.flatMap((r) => (r.roundId ? [r.roundId] : [])))]);
    svc.db.sliceMany('requests', 'round', (r) => r.roundId, rounds.map((r) => r.id));
    const until = addDays(today, 7);
    const dueSoon = (g: Grant) => (g.reviewOn ?? '9') <= until || (g.condition && !g.condition.metAt && g.condition.by <= until) || g.to <= until || (g.suspensions ?? []).some((x) => x.to <= until);
    svc.db.getMany('employees', [...new Set([...all.map((r) => r.employeeId), ...grants.filter(dueSoon).map((g) => g.employeeId), ...svc.db.all('contacts').map((c) => c.employeeId), ...svc.db.all('deskThread').map((m) => m.employeeId)])]);
    // T18: a request is also here while an employee's message waits for the desk.
    const msgs = messageCounts(svc, all, 'desk');
    const items: InboxItem[] = all
      .filter((r) => (r.inbox.length > 0 && isLive(r)) || (r.inbox.length > 0 && r.status === 'granted') || (msgs.get(r.id)?.waitingOn === 'desk' && r.status !== 'cancelled'))
      .map((r) => ({ r, e: svc.employee(r.employeeId) }))
      .filter(({ e }) => !site || e.siteId === site)
      .sort((a, b) => waitsLast(a.r) - waitsLast(b.r) || (a.r.dueOn ?? '9').localeCompare(b.r.dueOn ?? '9') || a.r.createdAt.localeCompare(b.r.createdAt))
      .map(({ r, e }) => {
        const offer = svc.offerOf(r);
        const m = msgs.get(r.id);
        return {
          requestId: r.id,
          employee: { id: e.id, name: svc.nameOf(e), department: e.department, siteId: e.siteId },
          offer: { id: r.offerId, name: offer.name },
          reasons: r.inbox,
          whyText: r.inbox.length ? whyText(r, why(svc, r), r.crewId ? svc.db.get('crews', r.crewId) : undefined) : messageWhy(svc, r),
          standingText: standingText(r, offer, '', place(svc, r)),
          ...(m ? { unread: m.unread, waitingOn: m.waitingOn } : {}),
          ...(r.dueOn ? { dueOn: r.dueOn } : {}),
          expectedActions: expectedActions(r.inbox, r.kind),
          whatToCheck: whatToCheck(r.inbox, r.kind),
          asked: asked(svc, r),
          groups: groupsOf(r.inbox),
        };
      });
    const mainSite = site ?? svc.db.meta.sites[0]?.id ?? ''; // T16: a company being onboarded may have no site yet
    const carParks = svc.db.all('carParks').filter((c) => c.siteId === mainSite && c.kind === 'owned').map((c) => c.id);
    // Full-day cells only: the half days repeat the same spaces (360 spaces, not 720).
    const todayCtx = svc.ctxWindow(today, today);
    // B1 (Y14): pool-vehicle spaces are not parking for staff: out of the dashboard's occupancy.
    const fleetPools = new Set(svc.db.all('pools').filter((p) => poolPurposeOf(p) === 'fleet').map((p) => p.id));
    const cellsToday = (cp: string) => engine.occupancy(cp, today, today, todayCtx).filter((c) => !fleetPools.has(c.poolId));
    const cells = carParks.flatMap(cellsToday).filter((c) => c.part === 'full');
    const daily = rounds.filter((r) => r.kind === 'daily' && r.status === 'open' && carParks.some((cp) => r.carParkIds.includes(cp))).sort((a, b) => a.runsAt.localeCompare(b.runsAt))[0];
    // One yearly round per site: the latest of the site shown.
    const allParks = svc.db.all('carParks');
    const yearly = rounds.filter((r) => r.kind === 'yearly' && engine.roundSite(r, allParks) === mainSite).sort((a, b) => b.covers.from.localeCompare(a.covers.from))[0];
    const open = all.filter((r) => r.status === 'submitted' || r.status === 'needsCheck');
    // P4 (M5): waiting on employees, due this week, calls to follow up, desk threads, last contact.
    const person = (id: string) => {
      const e = svc.db.get('employees', id);
      return e ? { id: e.id, name: svc.nameOf(e), department: e.department, siteId: e.siteId } : undefined;
    };
    const extras = inboxExtras({ today, now: svc.now, requests: all, messages: svc.db.all('messages'), contacts: svc.db.all('contacts'), grants, deskThread: svc.db.all('deskThread'), items, who: person, offerName: (r) => svc.offerOf(r).name, acceptWithinDays: svc.config.acceptWithinDays, siteId: site });
    for (const i of items) {
      const c = extras.lastContact.get(i.employee.id);
      if (c) i.lastContact = c;
    }
    return {
      today,
      stats: {
        occupancyToday: { siteId: mainSite, used: cells.reduce((a, c) => a + c.granted + c.booked, 0), capacity: cells.reduce((a, c) => a + c.capacity, 0), releasedRebooked: svc.db.all('releases').filter((r) => r.date === today && r.rebookedBy && !r.undoneAt && carParks.includes(r.carParkId)).length },
        // Waiting on the employee (T18): out of the count to act on, as from the due-soon flags.
        openRequests: { total: open.length, needCheck: items.filter((i) => i.waitingOn !== 'employee').length, waitingForRound: open.filter((r) => r.status === 'submitted' && r.roundId && svc.db.get('rounds', r.roundId)?.status !== 'published').length },
        nextRound: daily ? { roundId: daily.id, name: daily.name, runsAt: daily.runsAt, requests: svc.roundRequests(daily).length, spaces: daily.capacity } : null,
        yearly: yearly ? { roundId: yearly.id, name: yearly.name, granted: yearly.result?.tiers.reduce((a, t) => a + t.granted, 0) ?? 0, waitlisted: yearly.result?.waitlist.length ?? 0, appealsOpen: all.filter((r) => r.appeal && r.status === 'needsCheck').length } : null,
      },
      items,
      groups: countGroups(items),
      unreadMessages: [...msgs.values()].reduce((a, x) => a + x.unread, 0),
      tiles: extras.tiles,
      waiting: extras.waiting,
      due: extras.due,
      followUps: extras.followUps,
      threads: extras.threads,
      // B5 (QW1): open incidents (employee reports, reception's) on the to-do list.
      incidents: openIncidents(svc.db.all('incidents'), today)
        .filter((i) => !site || svc.db.get('carParks', i.carParkId)?.siteId === site)
        .map((i) => {
          const pid = i.reportedBy === 'employee' ? i.by : i.employeeId;
          const p = pid ? person(pid) : undefined;
          return { incident: i, ...(p ? { employee: p } : {}), carParkName: svc.db.get('carParks', i.carParkId)?.name ?? i.carParkId };
        }),
      sites: inboxSites({
        sites: svc.db.meta.sites,
        carParks: allParks,
        rounds,
        cellsToday,
        requestsOf: (r) => svc.roundRequests(r).length,
        appealsOf: (r) => all.filter((x) => x.roundId === r.id && x.appeal && x.status === 'needsCheck').length,
        siteIds: site ? [site] : who.kind === 'desk' ? who.user.siteIds : undefined,
        today: svc.today(),
      }),
    };
  },

  // P4: "remind all" on requests waiting on their employee; one reminder a request per 24 h.
  'POST /api/desk/remind': ({ svc, who, body }) => {
    const by = svc.deskWrite(who);
    if (!Array.isArray(body?.requestIds) || !body.requestIds.length) badRequest('requestIds is required');
    const all = new Map(svc.db.all('requests').map((r) => [r.id, r]));
    const out: RemindResult = remindPlan(body.requestIds, all, svc.now);
    for (const id of out.reminded) {
      const r = all.get(id)!;
      const rem = reminderOf(r, by, svc.now, svc.offerOf(r).name);
      svc.db.put('requests', { ...r, history: [...r.history, rem.event] });
      // The person's news card and e-mail (P5).
      notifyEmployee(svc, rem.news);
    }
    return out;
  },

  // Sim run 3: the wording of a decided request's reason, corrected (audit-logged as request.reason.correct).
  'PUT /api/requests/:id/decision/reason': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const res = correctedReason(svc.request(params.id), body, by, svc.now);
    if ('problem' in res) throw new HttpError(res.status, res.status === 400 ? 'badRequest' : 'conflict', res.problem);
    return svc.db.put('requests', res.request);
  },
  'POST /api/desk/decide': async ({ svc, who, body }) => {
    const by = svc.deskWrite(who);
    const out: DecideResult = { updated: [], rejected: [], done: [] };
    if (!Array.isArray(body?.requestIds) || !body.requestIds.length || !ALL_ACTIONS.includes(body?.decision)) return { updated: [], rejected: [{ requestId: '', why: `requestIds and decision (${ALL_ACTIONS.join(', ')}) are required` }], done: [] };
    const action = body.decision;
    const reason = body.reason?.trim();
    for (const id of body.requestIds) {
      const r = svc.db.get('requests', id);
      if (!r) {
        out.rejected.push({ requestId: id, why: 'No such request' });
        continue;
      }
      const refusal = actionRefusal(r, action, body, svc.bookingsOf(r.employeeId));
      if (refusal) {
        out.rejected.push({ requestId: id, why: refusal });
        continue;
      }
      // P3: terms go with a grant (and an upheld appeal that grants); a preview saves nothing.
      const terms = action === 'grant' || action === 'upholdAppeal' ? body.terms : undefined;
      if ((body.terms || body.preview) && !terms && !(body.preview && (action === 'grant' || action === 'upholdAppeal'))) {
        out.rejected.push({ requestId: id, why: 'terms and preview go with grant or upholdAppeal' });
        continue;
      }
      if (r.kind === 'suspension' && (body.terms || body.preview)) {
        out.rejected.push({ requestId: id, why: 'A long leave takes no terms: attribute it to suspend the space' });
        continue;
      }
      const termsWhy = requestTermsProblem(svc, r, terms);
      if (termsWhy) {
        out.rejected.push({ requestId: id, why: termsWhy });
        continue;
      }
      if (body.preview) {
        try {
          const made = holdsFrom(svc, r) ? [] : deskGrant(svc, requestWithTerms(r, terms, svc.today())).grants;
          (out.preview ??= []).push(grantPreview(svc, r, terms, made));
        } catch (e) {
          if (!(e instanceof HttpError)) throw e;
          out.rejected.push({ requestId: id, why: e.message });
        }
        continue;
      }
      let text: TextRef;
      try {
        text = await decideOne(svc, r, action, by, body);
      } catch (e) {
        // A rule of another module (e.g. reminders every 24 h) refuses this one; the others go on.
        if (!(e instanceof HttpError)) throw e;
        out.rejected.push({ requestId: id, why: e.message });
        continue;
      }
      // A decision answers the employee's messages too (T18); reminding partners does not.
      if (action === 'remindPartner') syncWaiting(svc, id);
      else deskDecided(svc, id);
      out.updated.push(svc.request(id));
      out.done!.push({ requestId: id, action, text });
    }
    return out;
  },

  'GET /api/requests/:id': ({ svc, who, params }) => {
    const r = svc.request(params.id);
    svc.selfOrDesk(who, r.employeeId);
    const e = svc.employee(r.employeeId);
    const offer = svc.offerOf(r);
    const task: DeskTask | undefined = r.inbox.length
      ? {
          reasons: r.inbox,
          whyText: whyText(r, why(svc, r), r.crewId ? svc.db.get('crews', r.crewId) : undefined),
          expectedActions: expectedActions(r.inbox, r.kind),
          whatToCheck: whatToCheck(r.inbox, r.kind),
          asked: asked(svc, r),
          ...(r.inbox.includes('quota') && !isQuotaIncrease(r) ? { quotaDays: quotaDays(svc, r) } : {}),
          ...(r.inbox.includes('appeal') ? { appealCapacity: appealCapacity(svc, r) } : {}),
        }
      : undefined;
    const roundOf = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
    return { request: r, employee: e, offer, commute: svc.commuteOf(e), holdings: svc.activeGrants(e.id).filter(isPeriodGrant), coming: comingOf({ grants: svc.grantsOf(e.id) }, e.id, svc.today()), placement: r.placement ?? null, ...(roundOf ? { round: requestRound(roundOf, e.id) } : {}), related: svc.requestsOf(e.id).filter((x) => x.id !== r.id), ...(task ? { task } : {}) };
  },

  // T9: saved, recorded, or fetched live; START/END named after the home and the site.
  'GET /api/employees/:id/trips': async ({ svc, who, params, query, save }) => {
    svc.selfOrDesk(who, params.id);
    const e = svc.db.get('employees', params.id) ?? notFound(`employee ${params.id}`);
    return tripsFor(svc, e, dateParam(query, 'date', svc.today()), save);
  },
  'GET /api/employees/:id/pareto': async ({ svc, who, params, save }) => {
    svc.selfOrDesk(who, params.id);
    const e = svc.db.get('employees', params.id) ?? notFound(`employee ${params.id}`);
    return paretoFor(svc, e, save);
  },
};
