/** A1 inbox and decisions, A2 request detail (with Paths trips and Pareto's comparison). */
import { actionRefusal, askedOf, countGroups, doneText, expectedActions, groupsOf, isPermitOffer, grantRunsOn, placeOf, reserveFree, roundWaitlistWithTop, standingText, statusAfterRejectedAppeal, topOfWaitlist, whatToCheck, whyText, type DecideBody, type DecideResult, type DeskTask, type InboxItem, type QuotaDay } from '@pareto/parking/contract';
import type { Booking, DeskAction, DocumentKind, Employee, Grant, InboxReason, Localized, ParkingRequest, RequestEvent, TextRef } from '@pareto/parking/types';
import { engine, occasionalFree } from '../domain/engine.js';
import { type Service, HttpError, isLive, notFound, dateParam } from '../service.js';
import { L, addDays, monthOf } from '../util.js';
import type { Handlers } from './router.js';
import { forgetSaved } from '../saved.js';
import { paretoFor, tripsFor } from '../saved.js';
import { pendingPartners, remindPartners } from '../domain/carpool.js';

const DOC: Record<DocumentKind, [string, string]> = {
  disabilityCard: ['disability card', 'carte de handicap'],
  ptReceipt: ['PT pass receipt', 'quittance d’abonnement'],
  bikeInvoice: ['bike invoice', 'facture du vélo'],
  shiftSchedule: ['shift schedule', 'planning des horaires'],
  other: ['document', 'document'],
};

function why(svc: Service, r: ParkingRequest): string {
  const e = svc.employee(r.employeeId);
  switch (r.inbox[0]) {
    case 'appeal': return `Appeal: ${r.appeal?.text.slice(0, 110) ?? ''}`;
    case 'proofToCheck': return r.proofs.length ? `${r.proofs.map((p) => p.fileName).join(', ')} uploaded` : 'Waiting for a document';
    case 'addressFailed': return `Address matched only to ${e.home.quality === 'failed' ? 'nothing' : 'the locality'} (${e.home.town || e.home.address})`;
    case 'carpoolPartner': return `${r.carpool?.partners.filter((p) => p.confirmed).length ?? 0} of ${r.carpool?.partners.length ?? 0} partners confirmed`;
    case 'quota': return 'Would go over the monthly quota of occasional days';
    case 'spotCheck': return 'Granted instantly, random check of the receipt';
    case 'tieAtCutOff': return 'Tie at the cut-off of its tier';
    case 'manualProcess': return 'Decided by the desk for this offer';
    default: return 'Needs a decision';
  }
}

/** What the desk grants by hand: the offer's grant, whatever the rules or the pool say. */
function deskGrant(svc: Service, r: ParkingRequest): { grants: Grant[]; bookings: Booking[] } {
  const offer = svc.offer(r.offerId);
  const today = svc.today();
  if (r.dates?.length) {
    // First come where there is room; the desk grants over capacity in the occasional pool otherwise.
    const res = engine.runFirstCome(r, svc.ctx([r]));
    const occasional = (cp: string) => svc.db.all('pools').find((p) => p.carParkId === cp && p.category === (offer.type === 'visitor' ? 'visitor' : 'occasional'))?.id;
    const bookings = res.bookings.map((b) => (b.status === 'granted' ? b : { ...b, status: 'granted' as const, ...(occasional(b.carParkId) ? { poolId: occasional(b.carParkId)! } : {}) }));
    return { grants: [], bookings };
  }
  if (['yearlyPermit', 'monthlyPermit'].includes(offer.type)) {
    const carParkId = r.carParkId ?? offer.carParkIds[0]!;
    const e = svc.employee(r.employeeId);
    const pools = svc.db.all('pools').filter((p) => p.carParkId === carParkId);
    const rm = r.declared.reducedMobility || e.declared.reducedMobility;
    const pool = (rm && pools.find((p) => p.category === 'reducedMobility')) || pools.find((p) => p.category === 'yearly');
    const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
    const price = offer.price ? offer.price.byCarPark?.[carParkId] ?? offer.price.chf : undefined;
    return { grants: [{ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind: 'permit', carParkId, ...(pool ? { poolId: pool.id } : {}), from: period.from > today ? period.from : today, to: period.to, ...(price !== undefined ? { priceChf: price } : {}) }], bookings: [] };
  }
  // Subsidies, budget, carpool: the instant process with the proofs taken as checked. Only the
  // partners confirm a carpool (B2-04): `decide` refuses a grant while one has not answered.
  const checked: ParkingRequest = { ...r, proofs: r.proofs.map((p) => ({ ...p, ok: true })) };
  const res = engine.runInstant(checked, svc.ctx([checked]));
  if (res.grants.length) return { grants: res.grants, bookings: res.bookings };
  const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
  const kind: Grant['kind'] = offer.type === 'mobilityBudget' ? 'budget' : offer.type === 'carpool' ? 'carpoolPermit' : 'subsidy';
  return { grants: [{ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind, from: period.from > today ? period.from : today, to: offer.type === 'bikeSubsidy' ? addDays(today, 365 * 3 - 1) : period.to, ...(offer.subsidy?.fixedChf ?? offer.subsidy?.capChf ? { subsidyChf: offer.subsidy?.fixedChf ?? offer.subsidy?.capChf } : {}) }], bookings: [] };
}

const ALL_ACTIONS: DeskAction[] = ['grant', 'refuse', 'waitlist', 'askDocument', 'proofValid', 'proofInvalid', 'receiptOk', 'withdraw', 'upholdAppeal', 'rejectAppeal', 'allowOverQuota', 'refuseDays', 'remindPartner', 'fixAddress'];

const nameOfId = (svc: Service, id: string) => {
  const x = svc.db.get('employees', id);
  return x ? svc.nameOf(x) : id;
};

/** What was asked, with the amount at stake (receipt, capped subsidy, or permit price). */
function asked(svc: Service, r: ParkingRequest) {
  const offer = svc.offer(r.offerId);
  const cp = r.carParkId ?? offer.carParkIds[0];
  const price = offer.price ? (cp ? offer.price.byCarPark?.[cp] : undefined) ?? offer.price.chf : undefined;
  const proof = r.proofs.find((p) => p.amountChf !== undefined)?.amountChf;
  const subsidy = offer.subsidy ? (offer.subsidy.fixedChf ?? (proof !== undefined && offer.subsidy.capChf !== undefined ? Math.min(proof, offer.subsidy.capChf) : offer.subsidy.capChf)) : undefined;
  return askedOf(r, offer, (id) => nameOfId(svc, id), proof ?? subsidy ?? price);
}

function place(svc: Service, r: ParkingRequest) {
  return placeOf(r, r.roundId ? svc.db.get('rounds', r.roundId) : undefined);
}

/** Each day asked: the person's days this month against the quota, and the occasional spaces free that day. */
function quotaDays(svc: Service, r: ParkingRequest): QuotaDay[] {
  const offer = svc.offer(r.offerId);
  const cps = r.carParkId ? [r.carParkId] : offer.carParkIds;
  const ctx = svc.ctx();
  return (r.dates ?? []).map((date) => {
    const q = svc.quota(r.employeeId, monthOf(date));
    return { date, used: q.used, limit: q.perMonth ?? 0, free: occasionalFree(date, cps, ctx) };
  });
}

/** The waiting line of a request: its round's waitlist, else the waitlisted requests for the same offer. */
function waitlistLength(svc: Service, r: ParkingRequest): number {
  return svc.db.all('requests').filter((x) => x.status === 'waitlisted' && x.id !== r.id && (r.roundId ? x.roundId === r.roundId : x.offerId === r.offerId)).length;
}

function appealCapacity(svc: Service, r: ParkingRequest) {
  const offer = svc.offer(r.offerId);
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

function grantNow(svc: Service, r: ParkingRequest, by: string, sentence: Localized, action: DeskAction, text?: string): void {
  const next: ParkingRequest = { ...r, status: 'granted', inbox: r.inbox.filter((x) => x !== 'manualProcess' && x !== 'tieAtCutOff'), decision: { at: svc.now, by, outcome: 'granted', ...(text ? { reason: text } : {}), sentence }, history: [...r.history, event(svc, by, action, 'granted', text)] };
  const made = holdsFrom(svc, r) ? { grants: [], bookings: [] } : deskGrant(svc, next);
  svc.apply({ request: next, ...made }, by);
}

function refuseNow(svc: Service, r: ParkingRequest, by: string, reason: string, action: DeskAction, extra: Partial<ParkingRequest> = {}): void {
  const next: ParkingRequest = { ...r, ...extra, status: 'refused', inbox: [], decision: { at: svc.now, by, outcome: 'refused', reason, sentence: L(`Not granted: ${reason}`, `Pas accordé : ${reason}`, `Nicht bewilligt: ${reason}`, `Non concesso: ${reason}`) }, history: [...r.history, event(svc, by, action, 'refused', reason)] };
  svc.db.put('requests', next);
  svc.takeBack(next);
}

const checked = (r: ParkingRequest, svc: Service, by: string, ok: boolean, note?: string) => r.proofs.map((p) => (p.checkedAt && p.ok !== undefined ? p : { ...p, checkedAt: svc.now, checkedBy: by, ok, ...(note && !ok ? { checkNote: note } : {}) }));

/** Applies one desk action to one request (already checked by `actionRefusal`); returns the Saved message. */
async function decideOne(svc: Service, r: ParkingRequest, action: DeskAction, by: string, body: DecideBody): Promise<TextRef> {
  const reason = body.reason?.trim();
  const offer = svc.offer(r.offerId);
  const drop = (x: InboxReason) => r.inbox.filter((y) => y !== x);
  switch (action) {
    case 'askDocument': {
      const d = DOC[body.document ?? 'other'];
      svc.db.put('requests', { ...r, status: r.status === 'granted' ? 'granted' : 'needsCheck', inbox: r.inbox.includes('proofToCheck') || r.inbox.includes('spotCheck') ? r.inbox : [...r.inbox.filter((x) => x !== 'manualProcess'), 'proofToCheck'], history: [...r.history, { at: svc.now, by, kind: 'note', action, status: 'needsCheck', text: `Asked for: ${d[0]}${reason ? `. ${reason}` : ''}`, say: { key: 'askedFor', params: { document: body.document ?? 'other', reason: reason ?? '' } } }] });
      return doneText(action, undefined, { document: body.document ?? 'other' }, `Asked for a ${d[0]}`);
    }
    case 'grant':
      grantNow(svc, { ...r, proofs: checked(r, svc, by, true), inbox: [] }, by, reason ? L(`Granted: ${reason}`, `Accordé : ${reason}`, `Bewilligt: ${reason}`, `Concesso: ${reason}`) : L('Granted by the mobility desk.', 'Accordé par le bureau de la mobilité.', 'Vom Mobilitätsbüro bewilligt.', 'Concesso dall’ufficio mobilità.'), action, reason);
      return doneText(action, undefined, undefined, 'Granted');
    case 'refuse':
      refuseNow(svc, r, by, reason!, action, { proofs: checked(r, svc, by, false, reason) });
      return doneText(action, undefined, undefined, 'Refused; the employee reads your reason');
    case 'waitlist': {
      const next: ParkingRequest = { ...r, status: 'waitlisted', inbox: [], decision: { at: svc.now, by, outcome: 'waitlisted', ...(reason ? { reason } : {}), sentence: reason ? L(`On the waitlist: ${reason}`, `En liste d’attente : ${reason}`, `Auf der Warteliste: ${reason}`, `In lista d’attesa: ${reason}`) : L('On the waitlist.', 'En liste d’attente.', 'Auf der Warteliste.', 'In lista d’attesa.') }, history: [...r.history, event(svc, by, action, 'waitlisted', reason)] };
      svc.db.put('requests', next);
      return doneText(action, undefined, undefined, 'On the waitlist');
    }
    case 'proofValid': {
      const s = settle(svc, { ...r, proofs: checked(r, svc, by, true), inbox: drop('proofToCheck'), history: [...r.history, event(svc, by, action, undefined, reason)] });
      // Outside a round, a valid proof is what an instant or desk-reviewed offer waited for (a bike invoice): it is granted.
      if (s.variant === 'decide' && !isPermitOffer(offer)) {
        grantNow(svc, { ...s.request, inbox: [] }, by, L('Granted: your document is checked.', 'Accordé : votre justificatif est vérifié.', 'Bewilligt: Ihr Beleg ist geprüft.', 'Concesso: il suo giustificativo è verificato.'), action);
        return doneText(action, 'granted', undefined, 'Proof valid: granted');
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
    case 'receiptOk':
      svc.db.put('requests', { ...r, proofs: checked(r, svc, by, true), inbox: drop('spotCheck'), history: [...r.history, event(svc, by, action, r.status, reason)] });
      return doneText(action, undefined, undefined, 'Receipt OK: the subsidy stays');
    case 'withdraw':
      refuseNow(svc, r, by, reason!, action, { proofs: checked(r, svc, by, false, reason) });
      return doneText(action, undefined, undefined, 'Subsidy withdrawn from today');
    case 'upholdAppeal': {
      const appeal = r.appeal ? { ...r.appeal, outcome: 'upheld' as const, decidedAt: svc.now } : undefined;
      const base: ParkingRequest = { ...r, ...(appeal ? { appeal } : {}), inbox: drop('appeal') };
      if (holdsFrom(svc, r)) {
        svc.db.put('requests', { ...base, status: 'granted', history: [...r.history, event(svc, by, action, 'granted', reason)] });
        return doneText(action, 'held', undefined, 'Appeal upheld: the person already holds it');
      }
      if (!isPermitOffer(offer)) {
        grantNow(svc, base, by, reason ? L(`Granted on appeal: ${reason}`, `Accordé sur recours : ${reason}`, `Auf Einsprache bewilligt: ${reason}`, `Concesso su ricorso: ${reason}`) : L('Granted on appeal.', 'Accordé sur recours.', 'Auf Einsprache bewilligt.', 'Concesso su ricorso.'), action, reason);
        return doneText(action, 'granted', undefined, 'Appeal upheld: granted');
      }
      // A permit: a reserve space if one is free, else the top of the waitlist (Cyprien, 9 Dec).
      const cap = appealCapacity(svc, r);
      const today = svc.today();
      const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
      const from = period.from > today ? period.from : today;
      const res = reserveFree(svc.db.all('pools'), svc.db.all('grants'), from, cap.carParkId);
      if (res.poolId && cap.carParkId) {
        const cpName = svc.db.get('carParks', cap.carParkId)?.name ?? cap.carParkId;
        const sentence = L(`Granted on appeal: a reserve space at ${cpName}.${reason ? ` ${reason}` : ''}`, `Accordé sur recours : une place de réserve à ${cpName}.${reason ? ` ${reason}` : ''}`, `Auf Einsprache bewilligt: ein Reserveplatz in ${cpName}.${reason ? ` ${reason}` : ''}`, `Concesso su ricorso: un posto di riserva a ${cpName}.${reason ? ` ${reason}` : ''}`);
        const price = offer.price ? offer.price.byCarPark?.[cap.carParkId] ?? offer.price.chf : undefined;
        const next: ParkingRequest = { ...base, status: 'granted', decision: { at: svc.now, by, outcome: 'granted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, event(svc, by, action, 'granted', reason)] };
        const grant: Grant = { id: `G-${r.id}-appeal`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind: 'permit', carParkId: cap.carParkId, poolId: res.poolId, from, to: period.to, ...(price !== undefined ? { priceChf: price } : {}) };
        svc.apply({ request: next, grants: [grant], bookings: [] }, by);
        return doneText(action, 'reserve', { carPark: cpName }, `Appeal upheld: a reserve space at ${cpName}`);
      }
      const sentence = L(`Appeal upheld: no reserve space is free, you are first on the waitlist.${reason ? ` ${reason}` : ''}`, `Recours admis : aucune place de réserve libre, vous êtes premier·ère en liste d’attente.${reason ? ` ${reason}` : ''}`, `Einsprache gutgeheissen: Kein Reserveplatz ist frei, Sie stehen zuoberst auf der Warteliste.${reason ? ` ${reason}` : ''}`, `Ricorso accolto: nessun posto di riserva libero, è il primo in lista d’attesa.${reason ? ` ${reason}` : ''}`);
      const top = topOfWaitlist(base, svc.db.all('requests'), sentence);
      for (const x of top.shifted) svc.db.put('requests', x);
      const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
      if (round) svc.db.put('rounds', roundWaitlistWithTop(round, top.request.placement!));
      svc.db.put('requests', { ...top.request, decision: { at: svc.now, by, outcome: 'waitlisted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, event(svc, by, action, 'waitlisted', reason)] });
      return doneText(action, 'waitlist', undefined, 'Appeal upheld: no reserve space free, first on the waitlist');
    }
    case 'rejectAppeal': {
      const appeal = r.appeal ? { ...r.appeal, outcome: 'rejected' as const, decidedAt: svc.now } : undefined;
      // The decision appealed against stands.
      const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
      const status = statusAfterRejectedAppeal(r, holdsFrom(svc, r), !!round && round.status !== 'published');
      const decision = status === 'submitted' ? r.decision : { at: svc.now, by, outcome: status, reason: reason!, sentence: L(`Appeal not upheld: ${reason}`, `Recours rejeté : ${reason}`, `Einsprache abgelehnt: ${reason}`, `Ricorso respinto: ${reason}`) };
      svc.db.put('requests', { ...r, ...(appeal ? { appeal } : {}), status, inbox: drop('appeal'), ...(decision ? { decision } : {}), history: [...r.history, event(svc, by, action, status, reason)] });
      return doneText(action, undefined, undefined, 'Appeal rejected: the decision stands');
    }
    case 'allowOverQuota':
    case 'refuseDays': {
      const days = body.days?.length ? body.days : (r.dates ?? []);
      let dates = r.dates ?? [];
      let next: ParkingRequest = { ...r, history: [...r.history, event(svc, by, action, undefined, `${days.join(', ')}${reason ? `: ${reason}` : ''}`)] };
      if (action === 'refuseDays') {
        dates = dates.filter((d) => !days.includes(d));
        for (const b of svc.bookingsOf(r.employeeId).filter((x) => x.requestId === r.id && days.includes(x.date) && x.status !== 'cancelled')) svc.db.put('bookings', { ...b, status: 'cancelled' });
        next = { ...next, dates };
      } else {
        // The desk grants these days over the quota, in the occasional pool where there is room, over it otherwise.
        const cp = r.carParkId ?? offer.carParkIds[0]!;
        const pool = svc.db.all('pools').find((p) => p.carParkId === cp && p.category === 'occasional')?.id;
        for (const date of days) {
          const pending = svc.bookingsOf(r.employeeId).find((b) => b.requestId === r.id && b.date === date && b.status !== 'cancelled');
          svc.saveBooking({ ...(pending ?? { id: `B-${r.id}-${date}`, employeeId: r.employeeId, carParkId: cp, date, part: r.part ?? 'full', requestId: r.id, createdAt: svc.now }), status: 'granted', ...(pool ? { poolId: pool } : {}) });
        }
      }
      const granted = new Set(svc.bookingsOf(r.employeeId).filter((b) => b.requestId === r.id && b.status === 'granted').map((b) => b.date));
      const open = dates.filter((d) => !granted.has(d));
      if (open.length) {
        svc.db.put('requests', next);
        return doneText(action, 'partly', { n: days.length, left: open.length }, `${days.length} day(s) decided, ${open.length} left`);
      }
      if (!dates.length) {
        refuseNow(svc, next, by, reason ?? 'over the monthly quota', action);
        return doneText(action, 'refused', { n: days.length }, 'Every day refused');
      }
      const done: ParkingRequest = { ...next, status: 'granted', inbox: drop('quota'), decision: { at: svc.now, by, outcome: 'granted', ...(reason ? { reason } : {}), sentence: L(`Granted: ${dates.join(', ')}.`, `Accordé : ${dates.join(', ')}.`, `Bewilligt: ${dates.join(', ')}.`, `Concesso: ${dates.join(', ')}.`) } };
      svc.db.put('requests', done);
      return doneText(action, undefined, { n: days.length }, `${days.length} day(s) decided`);
    }
    case 'remindPartner': {
      // T3's rule: one reminder per partner every 24 h, whoever sends it (429 tooSoon otherwise).
      const waiting = pendingPartners(r);
      const next = remindPartners(svc, r, by);
      const names = waiting.filter((p) => next.carpool?.partners.find((x) => x.employeeId === p.employeeId)?.remindedAt === svc.now).map((p) => nameOfId(svc, p.employeeId)).join(', ');
      return doneText(action, undefined, { names }, `Reminder sent to ${names}`);
    }
    case 'fixAddress': {
      const e = svc.employee(r.employeeId);
      const next: Employee = { ...e, home: { ...e.home, location: { lat: body.location!.lat, lon: body.location!.lon }, quality: 'exact', geocoder: 'desk' } };
      svc.db.put('employees', next);
      // Saved Paths trips and the Pareto comparison were asked from the old home (T9); as A6's pin move does.
      forgetSaved(svc, e.id);
      const rec = await svc.opts.commutes.forEmployee(next, svc.site(next.siteId));
      if (rec) svc.db.put('commutes', rec);
      // Every request of the person waiting on the address goes on.
      let variant: 'round' | 'decide' | 'stays' = 'stays';
      for (const x of svc.requestsOf(e.id).filter((y) => y.inbox.includes('addressFailed'))) {
        const s = settle(svc, { ...x, inbox: x.inbox.filter((y) => y !== 'addressFailed'), history: [...x.history, event(svc, by, action, undefined, reason)] });
        if (x.id === r.id) variant = s.variant;
        svc.db.put('requests', s.request);
      }
      return doneText(action, variant, undefined, variant === 'round' ? 'Address fixed: the request waits for its round' : variant === 'decide' ? 'Address fixed: decide the request now' : 'Address fixed');
    }
  }
}

export const deskRoutes: Handlers = {
  'GET /api/desk/inbox': ({ svc, who, query }) => {
    svc.deskRead(who);
    const site = query.get('siteId');
    const today = svc.today();
    const all = svc.db.all('requests');
    const items: InboxItem[] = all
      .filter((r) => (r.inbox.length > 0 && isLive(r)) || (r.inbox.length > 0 && r.status === 'granted'))
      .map((r) => ({ r, e: svc.employee(r.employeeId) }))
      .filter(({ e }) => !site || e.siteId === site)
      .sort((a, b) => (a.r.dueOn ?? '9').localeCompare(b.r.dueOn ?? '9') || a.r.createdAt.localeCompare(b.r.createdAt))
      .map(({ r, e }) => {
        const offer = svc.offer(r.offerId);
        return {
          requestId: r.id,
          employee: { id: e.id, name: svc.nameOf(e), department: e.department, siteId: e.siteId },
          offer: { id: r.offerId, name: offer.name },
          reasons: r.inbox,
          whyText: whyText(r, why(svc, r)),
          standingText: standingText(r, offer, '', place(svc, r)),
          ...(r.dueOn ? { dueOn: r.dueOn } : {}),
          expectedActions: expectedActions(r.inbox),
          whatToCheck: whatToCheck(r.inbox),
          asked: asked(svc, r),
          groups: groupsOf(r.inbox),
        };
      });
    const mainSite = site ?? svc.db.meta.sites[0]!.id;
    const carParks = svc.db.all('carParks').filter((c) => c.siteId === mainSite && c.kind === 'owned').map((c) => c.id);
    // Full-day cells only: the half days repeat the same spaces (360 spaces, not 720).
    const cells = carParks.flatMap((cp) => engine.occupancy(cp, today, today, svc.ctx())).filter((c) => c.part === 'full');
    const rounds = svc.db.all('rounds');
    const daily = rounds.filter((r) => r.kind === 'daily' && r.status === 'open' && carParks.some((cp) => r.carParkIds.includes(cp))).sort((a, b) => a.runsAt.localeCompare(b.runsAt))[0];
    const yearly = rounds.filter((r) => r.kind === 'yearly').sort((a, b) => b.covers.from.localeCompare(a.covers.from))[0];
    const open = all.filter((r) => r.status === 'submitted' || r.status === 'needsCheck');
    return {
      today,
      stats: {
        occupancyToday: { siteId: mainSite, used: cells.reduce((a, c) => a + c.granted + c.booked, 0), capacity: cells.reduce((a, c) => a + c.capacity, 0), releasedRebooked: svc.db.all('releases').filter((r) => r.date === today && r.rebookedBy && !r.undoneAt && carParks.includes(r.carParkId)).length },
        openRequests: { total: open.length, needCheck: items.length, waitingForRound: open.filter((r) => r.status === 'submitted' && r.roundId && svc.db.get('rounds', r.roundId)?.status !== 'published').length },
        nextRound: daily ? { roundId: daily.id, name: daily.name, runsAt: daily.runsAt, requests: svc.roundRequests(daily).length, spaces: daily.capacity } : null,
        yearly: yearly ? { roundId: yearly.id, name: yearly.name, granted: yearly.result?.tiers.reduce((a, t) => a + t.granted, 0) ?? 0, waitlisted: yearly.result?.waitlist.length ?? 0, appealsOpen: all.filter((r) => r.appeal && r.status === 'needsCheck').length } : null,
      },
      items,
      groups: countGroups(items),
    };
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
      const refusal = actionRefusal(r, action, body);
      if (refusal) {
        out.rejected.push({ requestId: id, why: refusal });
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
      out.updated.push(svc.request(id));
      out.done!.push({ requestId: id, action, text });
    }
    return out;
  },

  'GET /api/requests/:id': ({ svc, who, params }) => {
    const r = svc.request(params.id);
    svc.selfOrDesk(who, r.employeeId);
    const e = svc.employee(r.employeeId);
    const offer = svc.offer(r.offerId);
    const task: DeskTask | undefined = r.inbox.length
      ? {
          reasons: r.inbox,
          whyText: whyText(r, why(svc, r)),
          expectedActions: expectedActions(r.inbox),
          whatToCheck: whatToCheck(r.inbox),
          asked: asked(svc, r),
          ...(r.inbox.includes('quota') ? { quotaDays: quotaDays(svc, r) } : {}),
          ...(r.inbox.includes('appeal') ? { appealCapacity: appealCapacity(svc, r) } : {}),
        }
      : undefined;
    return { request: r, employee: e, offer, commute: svc.commuteOf(e), holdings: svc.activeGrants(e.id), placement: r.placement ?? null, related: svc.requestsOf(e.id).filter((x) => x.id !== r.id), ...(task ? { task } : {}) };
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
