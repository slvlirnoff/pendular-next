/** The employee app: E1 home, E2 commute, E3 offers and requests, E4 book and release, E5 my requests, E6 survey. */
import { statedCorrection } from './correction.js';
import { asEmployeeSeesIt, firstDaysOf, homeNews, plateKey, roundDatesOf, yearlyAskOf } from '@pareto/parking/contract';
import { quotaDayStates, appealStillOpen, grantChangeToAppeal, madeByText, quotaIncreaseProblem, quotaIncreaseRequest, quotaIncreaseTarget, calendarSlots, leftOnDay, featuredLeftOnDay, heldDaysOf, motorbikeLeftOnDay, hasEv, needsAndWishesOf, offerWindow, yearlyRoundNow, splitOverQuota, vehiclesAfter, vehiclesProblems, pendingCarRequest, motorbikePlate } from '@pareto/parking/contract';
import type { AwayDay, BookBody, CalendarDay, CreateRequestBody, ReleaseBody, DayHolding, HomeDay, ModeChip, MyGrant, MyOffer, MyRequest, OfferEffect } from '@pareto/parking/contract';
import type { Localized, Booking, Grant, ContactChannel, DayPart, MadeByDesk, Employee, EmployeeId, IsoDate, MainMode, Offer, OfferType, ParkingRequest, Release, Round, SurveyAnswer } from '@pareto/parking/types';
import { activeOn, dailyCapacity, engine } from '../domain/engine.js';
import { type Service, HttpError, badRequest, conflict, isLive, isPermitGrant, notFound, dateParam } from '../service.js';
import { L, addDays, at, days, firstOfMonth, isWorkingDay, lastOfMonth, ms, nextWorkingDay, previousWorkingDay } from '../util.js';
import { claimOps } from '@pareto/parking/contract';
import { claimStore } from './claims.js';
import type { Handlers } from './router.js';
import { followVehicles } from './thread.js';
import { commuteFor, paretoFor, tripsFor } from '../saved.js';
import { fleetTodayOf } from './trips.js';
import { proofsFrom } from './files.js';
import { messageCounts } from './messages.js';
import { carpool } from '../domain/carpool.js';
import { withDayOff } from '@pareto/parking';
import { surveyFirst, isPeriodGrant, suspendedOn, suspensionOn, appealOf, bookableSlots, companySlots, featuredBookingMark, fmtChf, fullSlot, reducedMobilityOf, releaseRulesOf, slotFields, slotFor, slotIdOf, slotsOverlap } from '@pareto/parking';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PARTS: DayPart[] = ['full', 'am', 'pm', 'shift'];

/**
 * P2: the desk acting for the person (from a call, an e-mail, at the desk). The request records
 * `madeBy` and a history line saying so; days skip the person's monthly quota.
 */
export interface Acting {
  madeBy: MadeByDesk;
  channel?: ContactChannel;
}

/** A booking's slot: its id and the older day part derived from it (T6). */
type SlotPick = { slotId: string; part: DayPart };

/** T6: the slot asked for (`slotId`, else the older `part`), checked against what the person can book there (400 when not sold). */
function pickSlot(svc: Service, e: Employee, offer: Offer, carParkId: string, b: { slotId?: string; part?: DayPart }): SlotPick {
  if (b.part !== undefined && !PARTS.includes(b.part)) badRequest('part is full, am, pm or shift');
  const id = b.slotId ?? slotIdOf(b);
  if (!bookableHere(svc, e, offer, carParkId).some((s) => s.id === id)) badRequest(`The slot ${id} is not sold at ${carParkId}`);
  return slotFields(svc.config, id);
}

/** The slots a person can book with an offer at a car park, in the order the app shows them (T6). */
function bookableHere(svc: Service, e: Employee, offer: Offer, carParkId: string) {
  const cp = svc.db.get('carParks', carParkId);
  const site = cp ? svc.db.meta.sites.find((s) => s.id === cp.siteId) : undefined;
  return bookableSlots(svc.config, offer, cp, site, e);
}
/** The survey window (guess: early November to mid December). */
const surveyOpen = (year: number) => ({ from: `${year}-11-03`, to: `${year}-12-19` });
/** T13: how long a joiner's invitation stays open after their first day. */
const JOINER_SURVEY_DAYS = 30;
/**
 * The survey window for a person: the yearly one, or for a joiner whose first day comes after it
 * opened, from now until 30 days after their first day (they are invited when they arrive).
 */
function surveyFor(e: Employee, year: number, today: IsoDate): { open: { from: IsoDate; to: IsoDate }; invitation?: { kind: 'joiner'; startsOn: IsoDate } } {
  const open = surveyOpen(year);
  const from = e.employment?.from;
  if (!from || from < open.from) return { open };
  const to = addDays(from, JOINER_SURVEY_DAYS);
  return { open: { from: open.from < today ? open.from : today, to: to > open.to ? to : open.to }, invitation: { kind: 'joiner', startsOn: from } };
}

function holdingOn(svc: Service, e: Employee, date: IsoDate): DayHolding {
  const g = svc.activeGrants(e.id, date);
  const permit = g.find(isPermitGrant);
  if (permit) {
    const rel = svc.db.all('releases').find((r) => r.grantId === permit.id && r.date === date && !r.undoneAt);
    if (rel) {
      const away = rel.pairedWith ? awayDayOf(svc, e, rel.pairedWith, date, rel.carParkId) : undefined;
      return { kind: 'released', grantId: permit.id, releaseId: rel.id, ...(rel.madeBy ? { byDesk: true } : {}), ...(away ? { away } : {}) };
    }
    const sus = suspensionOn(permit, date);
    if (sus) return { kind: 'suspended', grantId: permit.id, from: sus.from, until: sus.to };
    return { kind: 'space', carParkId: permit.carParkId!, ...(permit.space ? { space: permit.space } : {}), grantId: permit.id };
  }
  const b = svc.bookingsOf(e.id).find((x) => x.date === date && x.status === 'granted' && !x.visitor);
  if (b) return { kind: 'booking', carParkId: b.carParkId, ...(b.space ? { space: b.space } : {}), bookingId: b.id, ...(b.madeBy ? { byDesk: true } : {}) };
  const asked = pendingOn(svc, e, date);
  if (asked) return asked.state === 'requested' ? { kind: 'requested', carParkId: asked.carParkId, ...asked.ids, decidedAt: asked.decidedAt } : { kind: 'waitlisted', carParkId: asked.carParkId, ...asked.ids, position: asked.position };
  const pt = g.find((x) => x.kind === 'subsidy' && svc.db.get('offers', x.offerId)?.type === 'ptSubsidy');
  if (pt) return { kind: 'ptSubsidy', grantId: pt.id };
  return { kind: 'none' };
}

const OCCASIONAL_LIVE = new Set(['submitted', 'needsCheck', 'waitlisted']);

/** R4 (T-05): the other-site day a release is paired with: asked, waitlisted or granted. */
function awayDayOf(svc: Service, e: Employee, requestId: string, date: IsoDate, homeCarParkId: string): AwayDay | undefined {
  const r = svc.db.get('requests', requestId);
  if (!r) return undefined;
  const b = svc.bookingsOf(e.id).find((x) => x.requestId === r.id && x.date === date && x.status !== 'cancelled');
  const carParkId = b?.carParkId ?? r.carParkId;
  if (!carParkId) return undefined;
  const ids = { homeCarParkId, ...(b ? { bookingId: b.id } : {}), requestId: r.id };
  if (b?.status === 'granted') return { carParkId, state: 'granted', ...ids, ...(b.space ? { space: b.space } : {}) };
  if (b?.status === 'waitlisted' || r.status === 'waitlisted') return { carParkId, state: 'waitlisted', ...ids };
  return { carParkId, state: 'requested', ...ids, decidedAt: b?.decidedAt ?? dailyDecidedAt(svc, date, carParkId) };
}

/** When the daily round deciding a day runs: the working day before, at the company's round time. */
function dailyDecidedAt(svc: Service, date: IsoDate, carParkId: string): string {
  return svc.db.get('rounds', svc.dailyRoundId(date, carParkId))?.runsAt ?? svc.dailyRunAt(date, carParkId);
}

/** Position on a day's waitlist (1 first): the booking's own, else the request's place among those still waiting. */
function waitlistPosition(svc: Service, r: ParkingRequest | undefined, own?: number): number | null {
  if (own) return own;
  // The request's own waitlist placement wins: an upheld appeal renumbers it to the top (T1).
  if (r?.placement && r.placement.tierId === null && !r.placement.granted) return r.placement.rank;
  if (!r?.roundId) return null;
  const round = svc.db.get('rounds', r.roundId);
  // A round's result is the desk's until it is published.
  if (round?.status !== 'published') return null;
  const order = [...(round?.result?.waitlist ?? []), ...(round?.result?.late ?? [])].map((p) => p.requestId);
  const waiting = order.filter((id) => svc.db.get('requests', id)?.status === 'waitlisted');
  const ix = waiting.indexOf(r.id);
  return ix >= 0 ? ix + 1 : null;
}

/**
 * A day the person asked for and that is not decided yet (T4): the pending booking, or a live
 * one-day request that has none (seeded ones). Asked = waiting for the round or the desk;
 * waitlisted = the round ran and no space was left.
 */
function pendingOn(svc: Service, e: Employee, date: IsoDate, vehicle: 'car' | 'motorbike' = 'car'): { state: 'requested' | 'waitlisted'; carParkId: string; ids: { bookingId?: string; requestId?: string }; decidedAt: string; position: number | null; slot: { slotId?: string; weight?: number } } | null {
  // B3 (Y1): the car days (occasional) or the motorbike day tickets.
  const type = vehicle === 'motorbike' ? 'motorbike' : 'occasional';
  const ofType = (requestId?: string) => !requestId || svc.db.get('offers', svc.db.get('requests', requestId)?.offerId ?? '')?.type === type;
  const b = svc.bookingsOf(e.id).find((x) => x.date === date && !x.visitor && (x.status === 'requested' || x.status === 'waitlisted') && ofType(x.requestId));
  const r = b?.requestId ? svc.db.get('requests', b.requestId) : svc.requestsOf(e.id).find((x) => OCCASIONAL_LIVE.has(x.status) && x.dates?.includes(date) && svc.db.get('offers', x.offerId)?.type === type && !svc.bookingsOf(e.id).some((y) => y.requestId === x.id && y.date === date && (y.status === 'granted' || y.status === 'cancelled')));
  if (!b && !r) return null;
  // The booking can stay "requested" after the round decided the request: the request says.
  if (r && !OCCASIONAL_LIVE.has(r.status)) return null;
  const carParkId = b?.carParkId ?? r?.carParkId ?? svc.carParkFor(e.siteId);
  const waitlisted = b?.status === 'waitlisted' || r?.status === 'waitlisted';
  return {
    state: waitlisted ? 'waitlisted' : 'requested',
    carParkId,
    ids: { ...(b ? { bookingId: b.id } : {}), ...(r ? { requestId: r.id } : {}) },
    decidedAt: b?.decidedAt ?? dailyDecidedAt(svc, date, carParkId),
    position: waitlisted ? waitlistPosition(svc, r, b?.waitlistPosition) : null,
    slot: halfOf(svc, b ?? r ?? {}),
  };
}

/** B3 (Y6): a slot other than the full day, with its weight (Company configuration: a half day 0.5). */
function halfOf(svc: Service, x: { slotId?: string; part?: DayPart }): { slotId?: string; weight?: number } {
  const sl = slotFor(svc.config, { slotId: x.slotId ?? slotIdOf(x) });
  return sl.id === fullSlot(svc.config).id ? {} : { slotId: sl.id, weight: sl.weight };
}

function checkDates(svc: Service, dates: unknown, allowToday = true): IsoDate[] {
  if (!Array.isArray(dates) || !dates.length) return badRequest('dates is a list of YYYY-MM-DD');
  const today = svc.today();
  for (const d of dates) {
    if (typeof d !== 'string' || !DATE.test(d)) badRequest(`${String(d)} is not a date`);
    if (d < today || (!allowToday && d === today)) badRequest(`${d} is in the past`);
    if (!isWorkingDay(d, svc.holidays)) badRequest(`${d} is not a working day`);
  }
  return [...new Set(dates as string[])].sort();
}

/** Granted requests for a period that has not ended (their grant may not exist yet). */
const grantedAhead = (svc: Service, emp: EmployeeId, today: IsoDate) => svc.requestsOf(emp).filter((r) => r.status === 'granted' && r.period && r.period.to >= today && !r.dates?.length);

/** Made after its round closed: never ranked, at the end of the waitlist. */
const isLate = (r: ParkingRequest) => !!r.late || (r.placement?.tierId === null && r.placement.key === '–');

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/**
 * What a carpool passenger sees of the driver's request: the offer and its status, not the
 * driver's declared fields, proofs, plate, placement or history (privacy between employees).
 */
function partnerView(r: ParkingRequest, me: EmployeeId): ParkingRequest {
  return {
    id: r.id,
    employeeId: r.employeeId,
    offerId: r.offerId,
    status: r.status,
    createdAt: r.createdAt,
    ...(r.period ? { period: r.period } : {}),
    ...(r.carParkId ? { carParkId: r.carParkId } : {}),
    declared: {},
    proofs: [],
    inbox: [],
    history: r.history.filter((h) => (h.kind === 'partnerConfirmed' || h.kind === 'partnerDeclined') && h.by === me),
  };
}

function newRequest(svc: Service, e: Employee, offer: Offer, b: CreateRequestBody, act?: Acting): ParkingRequest {
  const id = svc.db.nextId('R-W');
  return {
    id,
    employeeId: e.id,
    offerId: offer.id,
    status: 'submitted',
    createdAt: svc.now,
    // T7: kept for good; the request is decided and charged under this version.
    offerVersion: offer.version ?? 1,
    ...(b.period ? { period: b.period } : {}),
    ...(b.dates ? { dates: b.dates } : {}),
    ...(b.part ? { part: b.part } : {}),
    ...(b.slotId ? { slotId: b.slotId } : {}),
    ...(b.carParkId ? { carParkId: b.carParkId } : {}),
    declared: b.declared ?? {},
    proofs: proofsFrom(svc, e, b.proofs, (i) => `${id}-P${i + 1}`),
    ...(b.plate ? { plate: b.plate } : {}),
    ...(b.acknowledgedGivesUp ? { acknowledgedGivesUp: true } : {}),
    ...(b.extendsGrantId ? { extendsGrantId: b.extendsGrantId } : {}),
    // K3: reduced mobility, EV charging wish, car parks in order (K1 assigns the space from them).
    ...needsAndWishesOf(e, offer, b),
    inbox: [],
    ...(act ? { madeBy: act.madeBy } : {}),
    history: act
      ? [{ at: svc.now, by: act.madeBy.deskUserId, kind: 'submitted', status: 'submitted', sentence: madeByText(act.channel), text: madeByText(act.channel).en }]
      : [{ at: svc.now, by: e.id, kind: 'submitted', status: 'submitted' }],
  };
}

/** A day request with its pair release and charger wish (B3; the wish counts with an EV or PHEV declared, K3). */
function dayRequest(svc: Service, e: Employee, offer: Offer, b: CreateRequestBody, more: DayAsk, act?: Acting): ParkingRequest {
  const r = newRequest(svc, e, offer, { ...b, ...(more.wishes ? { wishes: more.wishes } : {}) }, act);
  return more.pairRelease ? { ...r, pairRelease: more.pairRelease } : r;
}

/**
 * Days of occasional parking (R1). Days within the quota go one by one (`bookDay`); the days over
 * it follow the offer's policy: `strict` refuses the whole save (409 overQuota) before anything is
 * made; `deskApproval` (the default, no maximum) puts them in one Quota request for the desk.
 */
function bookDays(svc: Service, e: Employee, offer: Offer, carParkId: string, dates: IsoDate[], slot: SlotPick, act?: Acting, more: DayAsk = {}): { request: ParkingRequest; booking: Booking | null }[] {
  const within: IsoDate[] = [];
  const over: IsoDate[] = [];
  let limit: number | null = null;
  let policy: 'strict' | 'deskApproval' = 'deskApproval';
  for (const month of [...new Set(dates.map((d) => d.slice(0, 7)))].sort()) {
    const q = svc.quota(e.id, month, offer.id);
    // P2: days the desk books for the person skip their quota. M1: a permit holder's day at another
    // site counts like any day.
    if (act) {
      within.push(...dates.filter((d) => d.slice(0, 7) === month));
      continue;
    }
    if (q.perMonth !== null) limit = q.perMonth;
    policy = q.overQuota;
    const s = splitOverQuota(dates.filter((d) => d.slice(0, 7) === month), q.perMonth === null ? null : q.perMonth - q.used);
    within.push(...s.within);
    over.push(...s.over);
  }
  if (over.length && policy === 'strict') conflict('overQuota', `Over your ${limit} days this month: ${over.join(', ')} cannot be asked for this offer`);
  const out = within.map((d) => bookDay(svc, e, offer, carParkId, d, slot, act, more));
  if (over.length) out.push(...askDesk(svc, e, offer, carParkId, over, slot, limit ?? 0, more));
  return out;
}

/** Days over the quota: one Quota request for the desk, with a pending booking per day so the calendar shows them as asked. */
function askDesk(svc: Service, e: Employee, offer: Offer, carParkId: string, dates: IsoDate[], slot: SlotPick, perMonth: number, more: DayAsk = {}): { request: ParkingRequest; booking: Booking | null }[] {
  const r = dayRequest(svc, e, offer, { offerId: offer.id, dates, ...slot, carParkId }, more);
  const sentence = L(`Over your ${perMonth} days this month: the mobility desk decides.`, `Au-delà de vos ${perMonth} jours ce mois : le bureau de la mobilité décide.`);
  svc.db.put('requests', { ...r, status: 'needsCheck', inbox: ['quota'], dueOn: dates[0]!, decision: { at: svc.now, by: 'system', outcome: 'needsCheck', sentence } });
  const request = svc.request(r.id);
  return dates.map((date) => {
    const booking: Booking = { id: svc.db.nextId('B-W'), employeeId: e.id, carParkId, date, ...slot, status: 'requested', requestId: r.id, createdAt: svc.now };
    svc.db.put('bookings', svc.withVersion(booking));
    return { request, booking };
  });
}

/**
 * One day of occasional parking within the quota: before that day's round runs, the request waits
 * for it (with a pending booking so the calendar shows it); after, first come first served.
 */
function bookDay(svc: Service, e: Employee, offer: Offer, carParkId: string, date: IsoDate, slot: SlotPick, act?: Acting, more: DayAsk = {}): { request: ParkingRequest; booking: Booking | null } {
  const r = dayRequest(svc, e, offer, { offerId: offer.id, dates: [date], ...slot, carParkId }, more, act);
  if (!svc.dailyRoundRan(date, carParkId) && svc.dailyCarParks().includes(carParkId)) {
    const round = svc.dailyRound(date, carParkId);
    svc.db.put('requests', { ...r, roundId: round.id });
    const booking: Booking = { id: svc.db.nextId('B-W'), employeeId: e.id, carParkId, date, ...slot, status: 'requested', requestId: r.id, roundId: round.id, createdAt: svc.now };
    svc.db.put('bookings', svc.withVersion(booking));
    return { request: svc.request(r.id), booking };
  }
  const res = engine.runFirstCome(r, svc.ctx([r]));
  const saved = svc.apply(res);
  return { request: saved, booking: svc.bookingsOf(e.id).find((b) => b.requestId === r.id && b.date === date) ?? null };
}

/** An employee asks for a day only when they hold nothing that day and have not asked yet. */
function checkDaysFree(svc: Service, e: Employee, dates: IsoDate[], away = false): void {
  for (const d of dates) {
    const h = holdingOn(svc, e, d);
    // B3 (QW2): a day at another site releases one's own space instead.
    if (h.kind === 'space' && !away) conflict('holdsSpace', `You have your own space on ${d}`);
    if (h.kind === 'booking') conflict('alreadyBooked', `You already have a space on ${d}`);
    if (svc.bookingsOf(e.id).some((b) => b.date === d && !b.visitor && (b.status === 'requested' || b.status === 'waitlisted'))) conflict('alreadyAsked', `You already asked for ${d}`);
  }
}

const VISITOR_MAX = 80;
function visitorName(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) return badRequest('The visitor needs a name');
  if (v.trim().length > VISITOR_MAX) badRequest(`The visitor name is at most ${VISITOR_MAX} characters`);
  return v.trim();
}

/** A visitor's plate, optional: trimmed, upper case. */
function visitorPlate(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !plateKey(v)) return badRequest('The plate has letters and numbers, e.g. VD 123 456');
  if (v.length > 20) badRequest('The plate is at most 20 characters');
  return v.trim().toUpperCase();
}

/** B8 (Y12): a visitor's arrival time, optional: "HH:MM", 24 h. */
function visitorArrival(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim())) return badRequest('The arrival time is HH:MM, e.g. 09:30');
  return v.trim();
}

export function createRequest(svc: Service, e: Employee, b: CreateRequestBody, act?: Acting): ParkingRequest {
  const offer = svc.offer(b.offerId);
  if (!offer.active) conflict('inactive', 'This offer is closed');
  // G3 (process flows): an offer may need the commute survey first (the person's own asks; the desk acting for them is not held).
  if (!act && surveyFirst(offer, svc.config, svc.db.all('survey').some((a) => a.employeeId === e.id))) conflict('surveyFirst', 'Answer the commute survey first');
  // Sites (10 Dec): people only ask for car parks of their own site.
  const carParks = svc.db.all('carParks');
  if (!engine.offerAtSite(offer, e.siteId, carParks)) conflict('otherSite', 'This offer is not for your site');
  if (b.carParkId && !offer.carParkIds.includes(b.carParkId)) badRequest(`${b.carParkId} is not a car park of this offer`);
  if (b.carParkId && !engine.anySiteOffer(offer) && engine.siteOfCarPark(b.carParkId, carParks) !== e.siteId) conflict('otherSite', `${b.carParkId} is not a car park of your site`);
  // K2: passengers are invited from the driver's carpool matches (opted-in colleagues), never picked from the staff list.
  if (b.carpoolPartnerIds?.length) badRequest('Carpool passengers are invited from your carpool matches (POST /api/me/carpool/crew/invite)');
  // A bike subsidy covers `everyYears` years from the day it is decided; until then, from today (Cyprien 13 Dec).
  if (offer.type === 'bikeSubsidy') b = { ...b, period: engine.oneOffPeriod(offer, svc.today()) };
  // B6 (Y3): a temporary offer (medical parking) runs From to Until, at most the offer's longest stay.
  // An extension starts the day after the grant it extends, on the same car park.
  if (engine.isTemporaryOffer(offer)) {
    if (b.extendsGrantId) {
      const g = svc.db.get('grants', b.extendsGrantId);
      const why = engine.extensionProblem(g, e.id, offer.id, svc.today());
      if (why) conflict('notExtendable', why);
      if (svc.requestsOf(e.id).some((r) => r.extendsGrantId === g!.id && isLive(r) && r.status !== 'granted')) conflict('alreadyAsked', 'You already asked to extend this space');
      const from = engine.extensionStart(g!);
      b = { ...b, period: { from, to: b.period?.to ?? '' }, ...(g!.carParkId ? { carParkId: g!.carParkId } : {}) };
    }
    if (b.period && (!DATE.test(b.period.from) || !DATE.test(b.period.to))) badRequest('period is { from, to } as YYYY-MM-DD');
    const stay = engine.stayProblem(offer, b.period, svc.today());
    if (stay) badRequest(engine.stayProblemText(stay, offer));
  } else if (b.extendsGrantId) badRequest('Only a temporary offer can be extended');
  // One live request per offer and period: a 2026 waitlist place does not block asking for 2027.
  const yearRound = siteRound(svc, offer, e.siteId);
  const asked = b.period ?? (offer.process === 'tieredRound' && offer.calendar.period === 'calendarYear' ? requestPeriod(offer, svc.today(), yearRound) : null);
  const sameTime = (r: ParkingRequest) => !asked || !r.period || (r.period.from <= asked.to && asked.from <= r.period.to);
  if (svc.requestsOf(e.id).some((r) => r.offerId === offer.id && (r.kind ?? 'offer') === 'offer' && isLive(r) && !r.dates?.length && sameTime(r))) conflict('alreadyAsked', 'You already have a request for this offer');
  let switchFrom: ParkingRequest['switchFrom'];
  // T13: a joiner's offers start on their first day, a leaver's end on their last.
  if (engine.isDayOffer(offer)) {
    const outside = (b.dates ?? []).filter((d) => !engine.employedOn(e, d));
    if (outside.length) conflict('notEmployed', `Outside your contract dates (${e.employment?.from ?? '…'} to ${e.employment?.to ?? '…'}): ${outside.join(', ')}`);
  } else if (e.employment && offer.type !== 'bikeSubsidy') {
    const asked = b.period ?? requestPeriod(offer, svc.today(), yearRound);
    const cut = engine.clampToEmployment(asked, e);
    if (!cut) conflict('notEmployed', `Outside your contract dates (${e.employment.from ?? '…'} to ${e.employment.to ?? '…'})`);
    if (cut!.from !== asked.from || cut!.to !== asked.to) b = { ...b, period: cut! };
  }
  if (!engine.isDayOffer(offer)) {
    const today = svc.today();
    const period = b.period ?? requestPeriod(offer, today, yearRound);
    // Already granted for that period (e.g. next year's permit): no second request.
    const overlaps = (x: { from: IsoDate; to: IsoDate }) => x.from <= period.to && x.to >= period.from;
    if (
      svc.grantsOf(e.id).some((g) => g.offerId === offer.id && g.employeeId === e.id && !(g.endedOn && g.endedOn < g.from) && overlaps({ from: g.from, to: g.endedOn ?? g.to })) ||
      grantedAhead(svc, e.id, today).some((r) => r.offerId === offer.id && (r.kind ?? 'offer') === 'offer' && overlaps(r.period!))
    )
      conflict('alreadyHeld', heldText(offer, svc.grantsOf(e.id).filter((g) => g.offerId === offer.id && !(g.endedOn && g.endedOn < g.from))));
    if (b.period) {
      if (!DATE.test(b.period.from) || !DATE.test(b.period.to) || b.period.to < b.period.from) badRequest('period is { from, to } as YYYY-MM-DD');
      if (canPickStart(offer) && b.period.from <= today) badRequest('The start date is tomorrow at the earliest');
    }
    // A switch: what the same "one of" group holds then ends the day before the start (T4, T5).
    const groups = svc.db.all('exclusivityGroups').filter((g) => g.rule === 'oneOf' && g.offerIds.includes(offer.id));
    const from = period.from;
    // M2: a carpool passenger's ride is not given up (a permit granted while riding starts on leave).
    const held = svc.grantsOf(e.id).find((g) => g.employeeId === e.id && g.crewRole !== 'passenger' && g.offerId !== offer.id && groups.some((x) => x.offerIds.includes(g.offerId)) && !(g.endedOn && g.endedOn < g.from) && (g.endedOn ?? g.to) >= from && g.from < from);
    if (held) {
      if (!b.acknowledgedGivesUp) conflict('acknowledge', `Tick that you understand: your ${svc.offerOf(held).name.en ?? held.offerId} ends on ${addDays(from, -1)}`);
      b = { ...b, period };
      switchFrom = { grantId: held.id, offerId: held.offerId, endsOn: addDays(from, -1) };
    }
  }

  if (engine.isDayOffer(offer)) {
    const dates = checkDates(svc, b.dates);
    const carParkId = b.carParkId ?? engine.offerCarParksAt(offer, e.siteId, carParks)[0]!;
    const slot = pickSlot(svc, e, offer, carParkId, b);
    if (offer.type === 'visitor') return visitorRequest(svc, e, offer, { carParkId, dates, slot, visitor: 'visitor' }, act).request;
    checkDaysFree(svc, e, dates);
    // The motorbike day ticket (10 Dec): first come in the motorbike pool, no daily round, no quota.
    if (offer.type === 'motorbike') {
      // The plate typed in the form (saved as the person's motorbike when new), else the declared one.
      const bike = motorbikePlate(e, b.plate);
      if (bike === 'noMotorbike') conflict('noMotorbike', 'Enter your motorbike plate');
      if (bike === 'notAPlate') badRequest(`${b.plate} is not a plate (canton and digits, e.g. VD 123456)`);
      if (bike === 'isCar') badRequest(`${b.plate} is your car: enter your motorbike plate`);
      const got = bike as Exclude<typeof bike, string>;
      if (got.vehicles) svc.db.put('employees', { ...e, vehicles: got.vehicles });
      const r = newRequest(svc, e, offer, { ...b, dates, carParkId, plate: got.plate }, act);
      return svc.apply(engine.runFirstCome(r, svc.ctx([r])));
    }
    return bookDays(svc, e, offer, carParkId, dates, slot, act)[0]!.request;
  }

  const r: ParkingRequest = { ...newRequest(svc, e, offer, b, act), ...(switchFrom ? { switchFrom } : {}) };
  // K2: the driver's carpool permit starts a crew; it is granted once one passenger confirms.
  if (offer.type === 'carpool') return carpool(svc).askPermit(e, r);
  if (offer.process === 'tieredRound') {
    // The yearly round of the period asked, at the car park asked (by default the period of the
    // site's round whose window is open or last opened, else the next calendar year).
    const period = b.period ?? requestPeriod(offer, svc.today(), yearRound);
    const carParkId = b.carParkId ?? engine.offerCarParksAt(offer, e.siteId, carParks)[0]!;
    // The yearly round of the person's site (one per site and year).
    const round = engine.yearlyRoundAt(svc.db.all('rounds'), offer.id, e.siteId, period.from, carParks, period.to);
    const base: ParkingRequest = { ...r, period, carParkId };
    const subject = svc.subject(e.id, base);
    const rules = engine.evaluate(offer.eligibility, subject);
    if (!rules.pass && !rules.needsCheck.length && act) {
      // U1: a request the desk files for someone is never refused by the system; the desk decides it
      // (the failing conditions are in its history so the desk sees why).
      const why = deskDecides(rules.failing);
      return svc.db.put('requests', { ...base, ...(round ? { roundId: round.id } : {}), status: 'needsCheck', inbox: ['manualProcess', ...(base.proofs.length ? (['proofToCheck'] as const) : [])], history: [...base.history, { at: svc.now, by: 'system', kind: 'note', status: 'needsCheck', text: why.en, sentence: why }] });
    }
    if (!rules.pass && !rules.needsCheck.length) {
      const sentence = L(`Not granted: ${rules.failing.map((f) => f.en ?? f.fr).join('; ')}.`, `Pas accordé : ${rules.failing.map((f) => f.fr).join(' ; ')}.`, `Nicht bewilligt: ${rules.failing.map((f) => f.de ?? f.fr).join('; ')}.`, `Non concesso: ${rules.failing.map((f) => f.it ?? f.fr).join('; ')}.`);
      return svc.db.put('requests', { ...base, status: 'refused', decision: { at: svc.now, by: 'system', outcome: 'refused', sentence } });
    }
    const inbox: ParkingRequest['inbox'] = rules.needsCheck.length || base.proofs.length ? ['proofToCheck'] : [];
    // B1 (Y13): no round of the site takes this period yet: it waits, and joins the round once there is one.
    if (!round) return svc.db.put('requests', { ...base, awaitsRound: true, status: inbox.length ? 'needsCheck' : 'submitted', inbox });
    // U1: a reduced-mobility need asked after the close date is still ranked with the on-time requests
    // while the round is not published (need tiers are guaranteed first); other late requests,
    // joiners' included (T13), go to the end of the waitlist.
    const onTime: ParkingRequest['countsOnTime'] =
      round.status !== 'published' && ms(svc.now) > ms(round.closesAt) && (engine.fieldValue('reducedMobility', subject) === true || rules.needsCheck.includes('reducedMobility')) ? 'need' : undefined;
    if (onTime) return svc.db.put('requests', { ...base, roundId: round.id, countsOnTime: onTime, status: inbox.length ? 'needsCheck' : 'submitted', inbox });
    // Late, before the round is published: no rank, no waitlist place yet (results stay with the
    // desk until publish). Publishing puts it at the end of the waitlist in arrival order.
    if (round.status !== 'published' && ms(svc.now) > ms(round.closesAt)) return svc.db.put('requests', { ...base, roundId: round.id, late: true, status: inbox.length ? 'needsCheck' : 'submitted', inbox });
    if (round.status === 'published' && round.policy.lateRequests === 'desk') {
      // Cyprien 13 Dec: the company lets the desk decide requests after the round (a joiner, someone who
      // moved): a free space, or the waitlist at the place the desk picks.
      const why = L('Demandé après le tour : le service mobilité décide.', 'Asked after the round: the mobility desk decides.', 'Nach der Runde gestellt: Der Mobilitätsdienst entscheidet.', 'Chiesto dopo il turno: decide il servizio mobilità.');
      return svc.db.put('requests', { ...base, roundId: round.id, late: true, status: 'needsCheck', inbox: ['lateRequest', ...(inbox.length ? (['proofToCheck'] as const) : [])], history: [...base.history, { at: svc.now, by: 'system', kind: 'note', status: 'needsCheck', text: why.en, sentence: why }] });
    }
    if (round.status === 'published') {
      // Late after publish: straight to the end of the waitlist, promoted when a permit comes back.
      // World run (13 Dec): after the waitlist and the late requests already placed behind it (each read
      // "number 1" before: placed late requests were not counted).
      const waiting = svc.roundRequests(round).filter((x) => x.status === 'waitlisted');
      const rank = Math.max(round.result?.waitlist.length ?? 0, ...waiting.map((x) => x.placement?.rank ?? 0)) + waiting.filter((x) => !x.placement).length + 1;
      const sentence = L(`The round has run: you are number ${rank} on the waitlist.`, `Le tour a eu lieu : vous êtes numéro ${rank} sur la liste d’attente.`, `Die Runde ist gelaufen: Sie sind Nummer ${rank} auf der Warteliste.`, `Il turno è stato eseguito: è il numero ${rank} in lista d’attesa.`);
      const placed = svc.db.put('requests', { ...base, roundId: round.id, late: true, status: inbox.length ? 'needsCheck' : 'waitlisted', inbox, placement: { employeeId: e.id, requestId: base.id, tierId: null, rank, key: '–', granted: false, carParkId, sentence }, decision: { at: svc.now, by: 'system', outcome: 'waitlisted', sentence } });
      // Cyprien 13 Dec: a space the round left free goes to it now (still after anyone waiting on time).
      svc.fillFreePermits(round);
      return svc.db.get('requests', placed.id) ?? placed;
    }
    return svc.db.put('requests', { ...base, roundId: round.id, status: inbox.length ? 'needsCheck' : 'submitted', inbox });
  }
  // One routing function (R2): instant, instant with a spot check, the desk checking the document first, desk review, first come.
  const res = engine.runRoute(r, svc.ctx([r]));
  // U1: desk-made requests never get an automatic refusal; the desk decides them.
  if (act && res.request.status === 'refused' && !res.grants.length) {
    const failing = engine.evaluate(offer.eligibility, svc.subject(e.id, r)).failing;
    const why = deskDecides(failing);
    return svc.db.put('requests', { ...r, status: 'needsCheck', inbox: ['manualProcess', ...(r.proofs.length ? (['proofToCheck'] as const) : [])], history: [...r.history, { at: svc.now, by: 'system', kind: 'note', status: 'needsCheck', text: why.en, sentence: why }] });
  }
  return svc.apply(res, e.id);
}

/** U5: a day request day by day (never "granted for 2 days" when one was refused), and the visitor's name. */
function dayFacts(svc: Service, r: ParkingRequest): Pick<MyRequest, 'days' | 'visitor'> {
  if (!r.dates?.length) return {};
  const mine = svc.bookingsOf(r.employeeId).filter((b) => b.requestId === r.id);
  const states = new Map(quotaDayStates(r, mine).map((d) => [d.date, d.state]));
  const days = r.dates.map((date) => {
    const b = mine.find((x) => x.date === date);
    const q = states.get(date);
    const state: NonNullable<MyRequest['days']>[number]['state'] = q === 'refused' ? 'refused' : q === 'cancelled' || b?.status === 'cancelled' ? 'cancelled' : b?.status === 'granted' ? 'granted' : b?.status === 'waitlisted' ? 'waitlisted' : r.status === 'refused' ? 'refused' : 'waiting';
    return { date, state };
  });
  const vb = mine.find((b) => b.visitor && b.visitor !== 'visitor');
  return { days, ...(vb?.visitor ? { visitor: vb.visitor } : {}), ...(vb?.arrival ? { visitorArrival: vb.arrival } : {}) };
}

/** B6 (Y8): a PT subsidy's yearly amount for the person (their pass, the offer's share and cap). */
function yearlyOf(o: Offer, passYearlyChf: number | undefined): Pick<MyOffer, 'yearlyChf'> {
  if (o.type !== 'ptSubsidy') return {};
  const chf = engine.ptSubsidyAmount(o, passYearlyChf);
  return chf ? { yearlyChf: chf } : {};
}

/** B6 (Y8, QW5): each grant with what a yearly or monthly subsidy pays for its days, its first payslip, and days with nothing before it. */
export function myGrants(svc: Service, grants: Grant[]): MyGrant[] {
  const today = svc.today();
  const offers = new Map(svc.db.all('offers').map((o) => [o.id, o]));
  const type = (id: string) => offers.get(id)?.type;
  const days = { ...(svc.config.payroll ? { cutOffDay: svc.config.payroll.cutOffDay, payDay: svc.config.payroll.payDay } : {}), months: svc.db.all('payrollMonths') };
  return grants.map((g): MyGrant => {
    const pay = engine.subsidyPayOf(g, svc.offerOf(g), today, days);
    const gap = engine.coversCommute(g, type) && g.from > today ? engine.gapBefore(g.from, grants, type, today, g.id) : null;
    return { ...g, ...(pay ? { pay } : {}), ...(gap ? { gapBefore: gap } : {}) };
  });
}

/** Requests as their employee sees them: no round result before the round is published. */
function seen(svc: Service, rs: ParkingRequest[]): ParkingRequest[] {
  return rs.map((r) => asEmployeeSeesIt(r, r.roundId ? svc.db.get('rounds', r.roundId) : undefined));
}

/** B1 (QW4): a yearly request's round: when it runs and when its results come. */
function roundDatesFor(svc: Service, r: ParkingRequest): Pick<MyRequest, 'roundDates'> {
  if (r.dates?.length || !r.roundId) return {};
  const round = svc.db.get('rounds', r.roundId);
  return round && round.kind === 'yearly' ? { roundDates: roundDatesOf(round) } : {};
}

/** U1: why a desk-made request waits for the desk: the conditions it does not meet, if any. */
function deskDecides(failing: Localized[]): Localized {
  const list = (l: 'fr' | 'en' | 'de' | 'it') => failing.map((f) => f[l] ?? f.fr).join('; ');
  if (!failing.length) return L('Made by the desk: the desk decides it.', 'Faite par le guichet : le guichet la décide.', 'Vom Schalter erfasst: der Schalter entscheidet.', 'Fatta dallo sportello: decide lo sportello.');
  return L(`Made by the desk, the desk decides it. Not met: ${list('en')}.`, `Faite par le guichet, le guichet la décide. Non rempli : ${list('fr')}.`, `Vom Schalter erfasst, der Schalter entscheidet. Nicht erfüllt: ${list('de')}.`, `Fatta dallo sportello, decide lo sportello. Non soddisfatto: ${list('it')}.`);
}

function visitorRequest(svc: Service, e: Employee, offer: Offer, b: { carParkId: string; dates: IsoDate[]; slot: SlotPick; visitor: string; plate?: string; arrival?: string }, act?: Acting): { request: ParkingRequest; bookings: Booking[] } {
  const r = newRequest(svc, e, offer, { offerId: offer.id, dates: b.dates, ...b.slot, carParkId: b.carParkId }, act);
  const res = engine.runFirstCome(r, svc.ctx([r]));
  const bookings = res.bookings.map((x) => ({ ...x, visitor: b.visitor, ...(b.plate ? { plate: b.plate } : {}), ...(b.arrival ? { arrival: b.arrival } : {}) }));
  const request = svc.apply({ ...res, bookings });
  return { request, bookings: bookings.map((x) => svc.db.get('bookings', x.id)!) };
}

function nextBest(svc: Service, e: Employee): MyRequest['nextBest'] {
  const s = svc.subject(e.id);
  // Offers by type, never by a demo id (C1).
  const picks: [OfferType, ReturnType<typeof L>][] = [
    ['occasional', L('Book occasional days when you need the car', 'Réservez des jours occasionnels quand vous avez besoin de la voiture', 'Buchen Sie gelegentliche Tage, wenn Sie das Auto brauchen', 'Prenoti giorni occasionali quando le serve l’auto')],
    ['carpool', L('Find carpool partners: a crew gets its own pool', 'Trouvez des partenaires de covoiturage : les équipages ont leurs places', 'Finden Sie Fahrgemeinschafts-Partner: Fahrgemeinschaften haben eigene Plätze', 'Trovi partner di car pooling: gli equipaggi hanno i loro posti')],
    ['ptSubsidy', L('Ask for the PT subsidy', 'Demandez la subvention TP', 'Beantragen Sie den ÖV-Beitrag', 'Chieda il contributo TP')],
    ['mobilityBudget', L('Take the mobility budget instead', 'Prenez plutôt le budget mobilité', 'Nehmen Sie stattdessen das Mobilitätsbudget', 'Prenda invece il budget di mobilità')],
  ];
  const offers = svc.db.all('offers');
  return picks.flatMap(([type, sentence]) => {
    const o = offers.find((x) => x.type === type && x.active && engine.offerAtSite(x, e.siteId, svc.db.all('carParks')));
    return o && (type === 'carpool' || engine.evaluate(o.eligibility, s).pass) ? [{ offerId: o.id, sentence }] : [];
  });
}

function priceLine(o: Offer): ReturnType<typeof L> | undefined {
  if (o.price && o.price.unit !== 'free') {
    const range = o.price.byCarPark ? Object.values(o.price.byCarPark) : [o.price.chf];
    const lo = Math.min(...range);
    const hi = Math.max(...range);
    const amount = lo === hi ? `${fmtChf(lo)}` : `${fmtChf(lo)} to ${fmtChf(hi)}`;
    const unit = { month: ['a month', 'par mois', 'pro Monat', 'al mese'], day: ['a day', 'par jour', 'pro Tag', 'al giorno'], halfDay: ['a half day', 'par demi-journée', 'pro halben Tag', 'per mezza giornata'], year: ['a year', 'par an', 'pro Jahr', 'all’anno'], oneOff: ['once', 'une fois', 'einmalig', 'una tantum'], free: ['', '', '', ''] }[o.price.unit];
    return L(`${amount} ${unit[0]}`, `${amount.replace(' to ', ' à ')} ${unit[1]}`, `${amount.replace(' to ', ' bis ')} ${unit[2]}`, `${amount.replace(' to ', ' a ')} ${unit[3]}`);
  }
  if (o.subsidy) {
    const s = o.subsidy;
    if (s.pct) return L(`${s.pct}% paid, up to ${fmtChf(s.capChf!)}`, `${s.pct} % pris en charge, jusqu’à ${fmtChf(s.capChf!)}`, `${s.pct} % übernommen, bis ${fmtChf(s.capChf!)}`, `${s.pct}% pagato, fino a ${fmtChf(s.capChf!)}`);
    if (s.fixedChf) return L(`${fmtChf(s.fixedChf)} ${s.per === 'year' ? 'a year' : s.per === 'month' ? 'a month' : ''}`.trim(), `${fmtChf(s.fixedChf)} ${s.per === 'year' ? 'par an' : s.per === 'month' ? 'par mois' : ''}`.trim(), `${fmtChf(s.fixedChf)} ${s.per === 'year' ? 'pro Jahr' : s.per === 'month' ? 'pro Monat' : ''}`.trim(), `${fmtChf(s.fixedChf)} ${s.per === 'year' ? 'all’anno' : s.per === 'month' ? 'al mese' : ''}`.trim());
    if (s.capChf) return L(`Up to ${fmtChf(s.capChf)}${s.everyYears ? `, once every ${s.everyYears} years` : ''}`, `Jusqu’à ${fmtChf(s.capChf)}${s.everyYears ? `, une fois tous les ${s.everyYears} ans` : ''}`, `Bis ${fmtChf(s.capChf)}${s.everyYears ? `, einmal alle ${s.everyYears} Jahre` : ''}`, `Fino a ${fmtChf(s.capChf)}${s.everyYears ? `, una volta ogni ${s.everyYears} anni` : ''}`);
  }
  return undefined;
}

/** The period a request asks for by default (the screen may send another start for a switch). */
/** 10 Dec: the yearly round a yearly offer's window and default period read at the person's site. */
function siteRound(svc: Service, o: Offer, siteId: string): Round | undefined {
  if (o.process !== 'tieredRound' || o.calendar.period === 'day' || o.calendar.period === 'month') return undefined;
  return yearlyRoundNow(svc.db.all('rounds'), o.id, siteId, svc.db.all('carParks'), svc.now);
}

function requestPeriod(o: Offer, today: IsoDate, round?: Pick<Round, 'covers'>): { from: IsoDate; to: IsoDate } {
  if (round) return { ...round.covers };
  const year = Number(today.slice(0, 4));
  if (o.calendar.period === 'calendarYear') return o.process === 'tieredRound' ? { from: `${year + 1}-01-01`, to: `${year + 1}-12-31` } : { from: firstOfMonth(nextMonth(today)), to: `${nextMonth(today).slice(0, 4)}-12-31` };
  if (o.calendar.period === 'month') return { from: firstOfMonth(nextMonth(today)), to: lastOfMonth(nextMonth(today)) };
  return { from: today, to: today };
}
const nextMonth = (d: IsoDate) => {
  const [y, m] = d.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/** Offers granted at once for a period: the employee picks the start (a switch from a permit ends it the day before). */
// R1: the carpool permit too (the driver's own permit ends the day before the start picked).
const canPickStart = (o: Offer) => (o.process === 'instant' || o.type === 'carpool') && o.calendar.period === 'calendarYear';

/** The request window (T4): shared with the fixture API and the employee app. */
const windowOf = offerWindow;

/** POST /api/me/bookings, and the desk booking for the person (P2, `act`). */
export function bookFor(svc: Service, e: Employee, body: BookBody, act?: Acting): Booking[] {
  if (!body?.carParkId || !svc.db.get('carParks', body.carParkId)) badRequest('carParkId must be a known car park');
  const dates = checkDates(svc, body.dates);
  if (body.visitor !== undefined) {
    const visitor = visitorName(body.visitor);
    const offer = svc.db.all('offers').find((o) => o.type === 'visitor' && o.active) ?? notFound('visitor offer');
    if (!offer.carParkIds.includes(body.carParkId)) badRequest(`Visitor spaces are not offered at ${body.carParkId}`);
    // Cyprien 10 Dec: a visitor booking carries the car's plate (on the gate list and the plate lookup).
    const plate = visitorPlate(body.plate);
    const arrival = visitorArrival(body.arrival);
    return visitorRequest(svc, e, offer, { carParkId: body.carParkId, dates, slot: pickSlot(svc, e, offer, body.carParkId, body), visitor, ...(plate ? { plate } : {}), ...(arrival ? { arrival } : {}) }, act).bookings;
  }
  const offer = svc.db.all('offers').find((o) => o.type === 'occasional' && o.active) ?? notFound('occasional offer');
  if (!offer.carParkIds.includes(body.carParkId)) badRequest(`Occasional days are not offered at ${body.carParkId}`);
  // R1 (T-21): no day before the first working day or after the last.
  const outside = dates.filter((d) => !engine.employedOn(e, d));
  if (outside.length) conflict('notEmployed', `Outside your contract dates (${e.employment?.from ?? '…'} to ${e.employment?.to ?? '…'}): ${outside.join(', ')}`);
  // Days at any site of the company (Cyprien, 11 Dec: anyone may need to park at the other site);
  // B3 (QW2): for a permit holder each day granted there releases their own space that day.
  const pair = awayPair(svc, e, body.carParkId, dates);
  const slot = pickSlot(svc, e, offer, body.carParkId, body);
  checkDaysFree(svc, e, dates, !!pair);
  const more: DayAsk = { ...(pair ? { pairRelease: pair } : {}), ...(body.wishes?.ev === true ? { wishes: { ev: true } } : {}) };
  const out = bookDays(svc, e, offer, body.carParkId, dates, slot, act, more);
  // B3 (QW2, Cyprien): the holder's own space is released in the same step as the ask; a day not granted gives it back.
  if (pair) for (const x of out) svc.pairAsked(svc.request(x.request.id));
  return out.flatMap((x) => (x.booking ? [x.booking] : []));
}

/** B3: what a day ask carries besides its days: the pair release (QW2) and the charger wish (QW11). */
type DayAsk = { pairRelease?: ParkingRequest['pairRelease']; wishes?: { ev?: boolean } };

/**
 * B3 (QW2): days at a car park of another site than the person's permit: each day releases their
 * own space. Null at their own site, and for someone with no space on any day asked (Cyprien,
 * 11 Dec: anyone may ask a day at another site; it is a plain day there, counted in the monthly
 * days). 409 otherSite when the asked days mix days with and without the space: ask them apart.
 */
function awayPair(svc: Service, e: Employee, carParkId: string, dates: IsoDate[]): ParkingRequest['pairRelease'] | null {
  const site = svc.db.get('carParks', carParkId)?.siteId;
  const permits = dates.map((d) => svc.activeGrants(e.id, d).find((g) => isPermitGrant(g) && g.crewRole !== 'passenger'));
  const g = permits.find((x) => !!x);
  if (!g) return null;
  const permitSite = g.carParkId ? svc.db.get('carParks', g.carParkId)?.siteId : undefined;
  if (site === (permitSite ?? e.siteId)) return null;
  if (permits.some((x) => x?.id !== g.id)) conflict('otherSite', `Some of these days you hold your space at ${g.carParkId} and some not: ask them separately`);
  return { grantId: g.id };
}

/** POST /api/me/releases, and the desk releasing for the person (P2, `act`). */
export function releaseFor(svc: Service, e: Employee, body: ReleaseBody, act?: Acting): Release[] {
  if (body?.part !== undefined && !PARTS.includes(body.part)) badRequest('part is full, am or pm');
  const dates = checkDates(svc, body.dates);
  // T6: the full day, or one slot when the company allows partial releases (409 when it does not).
  const full = fullSlot(svc.config);
  const slotId = body.slotId ?? slotIdOf(body);
  if (!companySlots(svc.config).some((s) => s.id === slotId)) badRequest(`Unknown slot ${slotId}`);
  if (slotId !== full.id && !releaseRulesOf(svc.config).partial) conflict('partialRelease', 'Your company releases whole days only');
  const fields = slotFields(svc.config, slotId);
  const out: Release[] = [];
  for (const d of dates) {
    const permit = svc.activeGrants(e.id, d).find(isPermitGrant);
    if (!permit?.carParkId) conflict('noPermit', `You hold no space on ${d}`);
    if (svc.db.all('releases').some((r) => r.grantId === permit!.id && r.date === d && !r.undoneAt && slotsOverlap(svc.config, r, fields))) conflict('alreadyReleased', `Already released on ${d}`);
  }
  for (const d of dates) {
    const permit = svc.activeGrants(e.id, d).find(isPermitGrant)!;
    const rel: Release = { id: svc.db.nextId('L-W'), grantId: permit.id, employeeId: e.id, carParkId: permit.carParkId!, date: d, ...fields, createdAt: svc.now, ...(act ? { madeBy: act.madeBy } : {}) };
    svc.db.put('releases', rel);
    // B4 (QW7): a crew driver's released day is a day they do not drive: the passengers hear it.
    const off = withDayOff(svc.db.all('crews'), permit, d, true);
    if (off) svc.db.put('crews', off);
    // Once the day's round has run, the space goes to whoever waits for that day.
    if (svc.dailyRoundRan(d, rel.carParkId)) svc.promote({ carParkId: rel.carParkId, date: d, ...fields });
    out.push(svc.db.get('releases', rel.id)!);
  }
  return out;
}

/**
 * A yearly permit held now, none held or granted for `period` (the open round's): the last day held,
 * and whether a live request already asks for that period.
 */
function nextPeriodOf(svc: Service, emp: EmployeeId, offerId: string, kept: Grant[], period: { from: IsoDate; to: IsoDate }, today: IsoDate): { heldUntil: IsoDate; asked: boolean } | undefined {
  const overlaps = (x: { from: IsoDate; to: IsoDate }) => x.from <= period.to && x.to >= period.from;
  const mine = kept.filter((g) => g.offerId === offerId && g.crewRole !== 'passenger');
  if (!mine.length || mine.some((g) => overlaps({ from: g.from, to: g.endedOn ?? g.to }))) return undefined;
  if (grantedAhead(svc, emp, today).some((r) => r.offerId === offerId && (r.kind ?? 'offer') === 'offer' && overlaps(r.period!))) return undefined;
  const heldUntil = mine.map((g) => g.endedOn ?? g.to).sort().pop()!;
  const asked = svc.requestsOf(emp).some((r) => r.offerId === offerId && (r.kind ?? 'offer') === 'offer' && isLive(r) && !r.dates?.length && (!r.period || overlaps(r.period)));
  return { heldUntil, asked };
}

/** R5 (N-05): a held one-off subsidy can be asked again the day after it ends. */
function nextFromOf(held: { to: IsoDate; endedOn?: IsoDate }[]): { nextFrom?: IsoDate } {
  const last = held.map((g) => g.endedOn ?? g.to).sort().pop();
  return last ? { nextFrom: addDays(last, 1) } : {};
}

/** R5 (N-05): the refusal names the rule ("One every 3 years: you can ask again from 2028-04-02"). */
export function heldText(offer: { subsidy?: { everyYears?: number } }, held: { to: IsoDate; endedOn?: IsoDate }[]): string {
  const every = offer.subsidy?.everyYears;
  const next = nextFromOf(held).nextFrom;
  return every && next ? `One every ${every} years: you can ask again from ${next}` : 'You already hold this offer for that period';
}

export const meRoutes: Handlers = {
  'GET /api/me/home': async ({ svc, who, query, save }) => {
    const e = svc.employeeOf(who);
    const from = dateParam(query, 'from', svc.today());
    const n = Math.min(10, Math.max(1, Number(query.get('days') ?? 2) || 2));
    const r = await commuteFor(svc, e, save);
    const occasional = svc.db.all('offers').find((o) => o.type === 'occasional');
    const dayPrice = occasional?.price?.chf ?? null;
    const out: HomeDay[] = [];
    let d = isWorkingDay(from, svc.holidays) ? from : nextWorkingDay(from, svc.holidays);
    for (let i = 0; i < n; i++) {
      const holding = holdingOn(svc, e, d);
      const trip = await tripsFor(svc, e, d, save);
      const car = holding.kind === 'space' || holding.kind === 'booking';
      // The trip that matches what the person holds: by car with a space, by PT otherwise.
      const shown = trip ? (car ? { ...trip, trips: [] } : { ...trip, direct: [] }) : null;
      const chips: ModeChip[] = [
        { mode: 'car', priceChf: car ? 0 : dayPrice, minutes: r?.modes.car?.minutes ?? null, available: holding.kind !== 'released' },
        { mode: 'pt', priceChf: holding.kind === 'ptSubsidy' ? 0 : null, minutes: r?.modes.pt?.minutes ?? null, available: !!r?.modes.pt },
        { mode: 'parkRide', priceChf: r?.parkRail ? 5 : null, minutes: r?.modes.parkRail?.minutes ?? null, available: !!r?.parkRail },
        { mode: 'ebike', priceChf: 0, minutes: r?.modes.ebike?.minutes ?? null, available: !!r?.modes.ebike },
        { mode: 'bike', priceChf: 0, minutes: r?.modes.bike?.minutes ?? null, available: !!r?.modes.bike },
      ];
      const roundRan = svc.dailyRoundRan(d, holding.kind === 'space' ? holding.carParkId : svc.carParkFor(e.siteId));
      // R4 (T-05): a release paired with a day at another site: the day there is what can be cancelled.
      const actions: HomeDay['actions'] = holding.kind === 'released' && holding.away ? ['cancelBooking'] : holding.kind === 'space' ? ['release'] : holding.kind === 'released' ? (svc.db.get('releases', holding.releaseId)?.rebookedBy ? ['book'] : ['undoRelease', 'book']) : holding.kind === 'booking' || holding.kind === 'requested' || holding.kind === 'waitlisted' ? ['cancelBooking'] : ['book'];
      // R4 (E-07): the visitors the person hosts that day.
      const visitors = svc.bookingsOf(e.id).filter((b) => b.date === d && b.status === 'granted' && b.visitor && b.visitor !== 'visitor').map((b) => ({ name: b.visitor!, carParkId: b.carParkId, ...(b.arrival ? { arrival: b.arrival } : {}), ...(b.arrivedAt ? { arrivedAt: b.arrivedAt } : {}) }));
      out.push({ date: d, holding, trip: shown, chips, ...(visitors.length ? { visitors } : {}), actions: roundRan && holding.kind === 'released' ? actions.filter((a) => a !== 'undoRelease' || !svc.db.get('releases', holding.releaseId)?.rebookedBy) : actions });
      d = nextWorkingDay(d, svc.holidays);
    }
    const site = svc.site(e.siteId);
    // T18: what the desk wrote that the person has not read, and the requests waiting on them.
    const msgs = [...messageCounts(svc, svc.requestsOf(e.id), 'employee').entries()];
    const fleetToday = fleetTodayOf(svc, e.id, [svc.today(), addDays(svc.today(), 1)]); // calendar days: a pool car on a Saturday too
    // B1 (QW4): the open yearly request (round dates or waitlist place) and a joiner's first days.
    // R6 (N-15): last year's permit carried over while the round is a draft (its car park on the card).
    const carriedGrant = svc.activeGrants(e.id).find((g) => g.carriedOver);
    const carried = carriedGrant ? { carParkName: carriedGrant.carParkId ? (svc.db.get('carParks', carriedGrant.carParkId)?.name ?? carriedGrant.carParkId) : '' } : null;
    const yearlyAsk = yearlyAskOf(seen(svc, svc.requestsOf(e.id)), svc.db.all('offers'), svc.db.all('rounds'), svc.today(), carried);
    const start = e.employment?.from && e.employment.from > svc.today() ? e.employment.from : svc.today();
    const allParks = svc.db.all('carParks');
    const dayOffer = svc.db.all('offers').find((o) => o.type === 'occasional' && o.active && engine.offerAtSite(o, e.siteId, allParks));
    const firstDays = firstDaysOf({ employment: e.employment, today: svc.today(), hasSpace: svc.activeGrants(e.id, start).some(isPermitGrant), ...(dayOffer ? { dayOffer } : {}), ...(yearlyAsk ? { yearlyRequestId: yearlyAsk.requestId } : {}) });
    return { ...(yearlyAsk ? { yearlyAsk } : {}), ...(firstDays ? { firstDays } : {}), ...(fleetToday.length ? { fleetToday } : {}), news: homeNews(svc.db.all('notifications'), e.id), unreadMessages: msgs.reduce((a, [, m]) => a + m.unread, 0), waitingOnMe: msgs.filter(([, m]) => m.waitingOn === 'employee').map(([id]) => id), employee: { id: e.id, firstName: e.firstName, siteId: e.siteId, ...(e.employment ? { employment: e.employment } : {}) }, arriveBy: e.workPattern.shiftId ? e.workPattern.start : (r?.arrivalWindow.to ?? site.arrivalWindow.to), days: out, tripsToClaim: claimOps(claimStore(svc)).toClaimCount(e.id) };
  },

  'GET /api/me/commute': async ({ svc, who, save }) => {
    const e = svc.employeeOf(who);
    const r = await commuteFor(svc, e, save);
    const held = svc.activeGrants(e.id);
    const pass = r?.modes.pt?.yearlyChf ?? 0;
    // Offers by type (C1); the PT subsidy's share and cap come from its offer only.
    const offers = svc.db.all('offers');
    const byType = (t: OfferType) => offers.find((o) => o.type === t && o.active) ?? offers.find((o) => o.type === t);
    const ptOffer = byType('ptSubsidy');
    const sub = ptOffer?.subsidy ? Math.min(ptOffer.subsidy.capChf ?? Number.POSITIVE_INFINITY, Math.round((pass * (ptOffer.subsidy.pct ?? 0)) / 100)) : 0;
    const effects: OfferEffect[] = [];
    if (r?.modes.pt && ptOffer && sub > 0) effects.push({ offerId: ptOffer.id, sentence: L(`With the PT subsidy your pass costs ${fmtChf(pass - sub)} a year instead of ${fmtChf(pass)}.`, `Avec la subvention TP, votre abonnement coûte ${fmtChf(pass - sub)} par an au lieu de ${fmtChf(pass)}.`, `Mit dem ÖV-Beitrag kostet Ihr Abo ${fmtChf(pass - sub)} pro Jahr statt ${fmtChf(pass)}.`, `Con il contributo TP il suo abbonamento costa ${fmtChf(pass - sub)} all’anno invece di ${fmtChf(pass)}.`), yearlyChfBefore: pass, yearlyChfAfter: pass - sub });
    const car = r?.modes.car?.yearlyChf;
    const budgetOffer = byType('mobilityBudget');
    const budget = budgetOffer?.subsidy?.fixedChf;
    if (car && budget && budgetOffer) effects.push({ offerId: budgetOffer.id, sentence: L(`The mobility budget pays ${fmtChf(budget)} a year towards any mode.`, `Le budget mobilité verse ${fmtChf(budget)} par an, pour le mode de votre choix.`, `Das Mobilitätsbudget zahlt ${fmtChf(budget)} pro Jahr, für jedes Verkehrsmittel.`, `Il budget di mobilità versa ${fmtChf(budget)} all’anno, per qualsiasi mezzo.`), yearlyChfBefore: car, yearlyChfAfter: car - budget });
    const carpoolOffer = byType('carpool');
    const carpool = carpoolOffer?.price?.chf;
    const permit = held.find((g) => g.kind === 'permit');
    if (car && carpool && permit?.priceChf && carpoolOffer) effects.push({ offerId: carpoolOffer.id, sentence: L(`Carpooling halves the permit: ${fmtChf(carpool)} a month instead of ${fmtChf(permit.priceChf)}, plus shared fuel.`, `Le covoiturage divise l’abonnement par deux : ${fmtChf(carpool)} par mois au lieu de ${fmtChf(permit.priceChf)}, et l’essence partagée.`, `Eine Fahrgemeinschaft halbiert die Bewilligung: ${fmtChf(carpool)} pro Monat statt ${fmtChf(permit.priceChf)}, dazu geteiltes Benzin.`, `Il car pooling dimezza il permesso: ${fmtChf(carpool)} al mese invece di ${fmtChf(permit.priceChf)}, più la benzina condivisa.`), yearlyChfBefore: car, yearlyChfAfter: Math.round(car / 2 + (carpool - permit.priceChf) * 12) });
    return {
      employee: { id: e.id, home: e.home, siteId: e.siteId, firstName: e.firstName, lastName: e.lastName },
      record: r,
      pareto: await paretoFor(svc, e, save),
      current: held.some((g) => g.kind === 'carpoolPermit') ? 'carpool' : held.some((g) => g.kind === 'permit') ? 'car' : held.some((g) => svc.db.get('offers', g.offerId)?.type === 'ptSubsidy') ? 'pt' : held.some((g) => svc.db.get('offers', g.offerId)?.type === 'bikeSubsidy') ? 'ebike' : null,
      effects,
    };
  },

  'GET /api/me/offers': ({ svc, who }) => {
    const e = svc.employeeOf(who);
    const today = svc.today();
    const held = svc.activeGrants(e.id);
    // Held: what runs today, and what is granted for later (next year's permit), so it is not asked twice.
    // B4 (Y2): a passenger's grant is not the carpool permit (the driver holds it): a former passenger may ask for one.
    const kept = svc.grantsOf(e.id).filter((g) => (g.endedOn ?? g.to) >= today && !(g.endedOn && g.endedOn < g.from));
    const mine = svc.requestsOf(e.id).filter(isLive);
    // A granted request for a period still to come counts as held too (a 2027 permit before its grant starts).
    // B3 (Y1): only a benefit for a period is "held"; a day offer (occasional, motorbike, visitor) can always be asked again.
    const heldIds = new Set([...kept.filter((g) => g.crewRole !== 'passenger' && isPeriodGrant(g)).map((g) => g.offerId), ...grantedAhead(svc, e.id, today).map((r) => r.offerId)]);
    const answeredSurvey = svc.db.all('survey').some((a) => a.employeeId === e.id);
    const heldDays = heldDaysOf(svc.bookingsOf(e.id), svc.requestsOf(e.id), today);
    const asked = new Set(mine.filter((r) => !r.dates?.length).map((r) => r.offerId));
    const subject = svc.subject(e.id);
    const groups = svc.db.all('exclusivityGroups');
    const offers = svc.db.all('offers');
    const carParks = svc.db.all('carParks');
    const earliest = addDays(today, 1);
    const joinsOn = e.employment?.from;
    return offers
      .filter((o) => o.active && engine.offerAtSite(o, e.siteId, carParks))
      // Only the car parks (and car park prices) of the person's own site.
      .map((o) => engine.offerForSite(o, e.siteId, carParks))
      .map((o): MyOffer => {
        const rules = engine.evaluate(o.eligibility, subject);
        // The motorbike day ticket is open to all: the form asks for the plate (Cyprien, 10 Dec).
        const ev = rules;
        const yearRound = siteRound(svc, o, e.siteId);
        const period = requestPeriod(o, today, yearRound);
        // Usage sim (run 3): this year's permit runs, next year's round is open: held is for the
        // round's period, so the next year's permit can be asked for (once: a live ask shows as requested).
        const nextYear = heldIds.has(o.id) && yearRound && windowOf(o, today, yearRound)?.open ? nextPeriodOf(svc, e.id, o.id, kept, period, today) : undefined;
        const status = nextYear ? (nextYear.asked ? 'requested' : ev.pass || ev.needsCheck.length ? 'eligible' : 'notEligible') : heldIds.has(o.id) ? 'held' : asked.has(o.id) ? 'requested' : ev.pass || ev.needsCheck.length ? 'eligible' : 'notEligible';
        const switchable = canPickStart(o);
        // A switch can start tomorrow: what the person holds from then on may be given up.
        const span = switchable ? { from: earliest, to: period.to } : period;
        const givesUp =
          status === 'held'
            ? []
            : engine.exclusivityConflicts(o, groups, kept.filter((g) => g.offerId !== o.id && g.crewRole !== 'passenger'), mine, span, offers).map((c) => {
                const g = c.grantId ? kept.find((x) => x.id === c.grantId) : undefined;
                const name = svc.db.get('offers', c.offerId)?.name;
                const endsOn = g ? addDays(switchable ? (g.from > earliest ? g.from : earliest) : period.from, -1) : undefined;
                return { offerId: c.offerId, sentence: c.sentence, ...(g ? { grantId: g.id } : {}), ...(name ? { offerName: name } : {}), ...(endsOn ? { endsOn } : {}) };
              });
        const window = windowOf(o, today, yearRound);
        const price = priceLine(o);
        return {
          offer: o,
          status,
          reasons: status === 'notEligible' ? ev.failing : [],
          checks: engine.ruleChecksFor(o.eligibility, subject),
          givesUp,
          ...(window ? { window } : {}),
          ...(surveyFirst(o, svc.config, answeredSurvey) ? { surveyRequired: true } : {}),
          ...(switchable && givesUp.some((g) => g.grantId) ? { earliestStart: earliest } : {}),
          // T13: a joiner picks a start from their first day.
          ...(switchable && joinsOn && joinsOn > earliest ? { earliestStart: joinsOn } : {}),
          ...(price ? { priceLine: price } : {}),
          ...(heldDays.get(o.id)?.length ? { heldDays: heldDays.get(o.id) } : {}),
          ...(status === 'held' && o.subsidy?.everyYears ? nextFromOf(kept.filter((g) => g.offerId === o.id)) : {}),
          ...(nextYear ? { heldUntil: nextYear.heldUntil } : {}),
          ...yearlyOf(o, subject.commute?.modes.pt?.yearlyChf),
        };
      });
  },

  'POST /api/me/requests': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    if (!body?.offerId) badRequest('offerId is required');
    return seen(svc, [createRequest(svc, e, body)])[0]!;
  },

  // Carpool (K2): the driver invites opted-in colleagues; a passenger confirms or declines in their own app.
  'GET /api/me/carpool-invitations': ({ svc, who }) => carpool(svc).invitations(svc.employeeOf(who)),
  'POST /api/me/requests/:id/confirm-carpool': ({ svc, who, params, body }) => {
    const e = svc.employeeOf(who);
    return partnerView(carpool(svc).answer(e, params.id, true, (body as { from?: string } | undefined)?.from), e.id);
  },
  'POST /api/me/requests/:id/decline-carpool': ({ svc, who, params }) => {
    const e = svc.employeeOf(who);
    return partnerView(carpool(svc).answer(e, params.id, false), e.id);
  },
  'POST /api/me/requests/:id/remind-carpool': ({ svc, who, params, body }) => {
    const e = svc.employeeOf(who);
    const r = svc.request(params.id);
    if (r.employeeId !== e.id) notFound(`request ${params.id}`);
    return carpool(svc).remind(r, e.id, typeof body?.partnerId === 'string' ? body.partnerId : undefined);
  },
  // K3: declared vehicles (shared rules in contract/vehicles.ts).
  'GET /api/me/vehicles': ({ svc, who }) => svc.employeeOf(who).vehicles ?? [],
  'PUT /api/me/vehicles': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    const problems = vehiclesProblems(e, body, pendingCarRequest(svc.requestsOf(e.id), svc.db.all('offers'), e.id), svc.today());
    if (problems.length) badRequest(problems.join('; '));
    const vehicles = vehiclesAfter(e, body);
    svc.db.put('employees', { ...e, vehicles });
    // P9: a new vehicle reaches the gate list from tomorrow on a permit (P3 changeVehicle).
    followVehicles(svc, { ...e, vehicles });
    return vehicles;
  },
  'GET /api/me/carpool/profile': ({ svc, who }) => carpool(svc).profile(svc.employeeOf(who)),
  'PUT /api/me/carpool/profile': ({ svc, who, body }) => carpool(svc).saveProfile(svc.employeeOf(who), body),
  'GET /api/me/carpool/matches': ({ svc, who }) => carpool(svc).matches(svc.employeeOf(who)),
  'GET /api/me/carpool/crew': ({ svc, who }) => carpool(svc).myCrew(svc.employeeOf(who)),
  'POST /api/me/carpool/crew/invite': ({ svc, who, body }) => carpool(svc).invite(svc.employeeOf(who), body),
  'POST /api/me/carpool/ask': ({ svc, who, body }) => carpool(svc).askRide(svc.employeeOf(who), body),
  'POST /api/me/carpool/ask/withdraw': ({ svc, who, body }) => carpool(svc).withdrawAsk(svc.employeeOf(who), body),
  'POST /api/me/carpool/crew/answer': ({ svc, who, body }) => carpool(svc).answerAsk(svc.employeeOf(who), body),
  'POST /api/me/carpool/crew/leave': ({ svc, who, body }) => carpool(svc).leave(svc.employeeOf(who), body),

  'GET /api/me/calendar': ({ svc, who, query }) => {
    const e = svc.employeeOf(who);
    const month = query.get('month') ?? svc.today().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) badRequest('month is YYYY-MM');
    // B3 (Y1): the motorbike day ticket's calendar (`vehicle=motorbike`): its car parks, its pool.
    const vehicle = query.get('vehicle') === 'motorbike' ? 'motorbike' : 'car';
    const permits = svc.grantsOf(e.id).filter((g) => isPermitGrant(g) && g.crewRole !== 'passenger' && (g.endedOn ?? g.to) >= firstOfMonth(month) && g.from <= lastOfMonth(month) && (g.endedOn ?? g.to) >= g.from);
    const moto = vehicle === 'motorbike' ? svc.db.all('offers').find((o) => o.type === 'motorbike' && o.active) : undefined;
    if (vehicle === 'motorbike' && !moto) notFound('motorbike offer');
    const defaultCp = moto ? moto.carParkIds[0]! : (permits[0]?.carParkId ?? svc.db.all('carParks').find((c) => c.siteId === e.siteId && c.kind === 'owned')?.id ?? svc.db.all('carParks')[0]!.id);
    const carParkId = query.get('carParkId') ?? defaultCp;
    const today = svc.today();
    const ctx = svc.ctxWindow(firstOfMonth(month), lastOfMonth(month));
    const releases = svc.db.all('releases').filter((r) => r.employeeId === e.id && !r.undoneAt);
    const motoIds = new Set(svc.db.all('offers').filter((o) => o.type === 'motorbike').map((o) => o.id));
    const isMoto = (b: Booking) => !!b.requestId && motoIds.has(svc.db.get('requests', b.requestId)?.offerId ?? '');
    const mine = svc.bookingsOf(e.id).filter((b) => !b.visitor && b.status === 'granted' && isMoto(b) === (vehicle === 'motorbike'));
    // T6: the slots this person can book here, with the occasional offer's price for each.
    const occasional = moto ?? svc.db.all('offers').find((o) => o.type === 'occasional' && o.active);
    const cpRow = svc.db.get('carParks', carParkId);
    const { slots, view } = calendarSlots(svc.config, occasional, cpRow, cpRow ? svc.db.meta.sites.find((s) => s.id === cpRow.siteId) : undefined, e);
    // B1 (Y14): today stays bookable first come (a first come offer, or a round's leftovers) until the leftovers time or the day's start.
    const times = svc.dailyTimes(carParkId);
    const dayStart = fullSlot(svc.config).from;
    // B8 (B1 review): a first-come offer has no leftovers time: today stays open until the day's end.
    const dayEnd = fullSlot(svc.config).to;
    const todayOpen = !!occasional && (moto ? true : ms(svc.now) <= ms(at(today, occasional.process !== 'tieredRound' ? dayEnd : times.leftoversUntil > dayStart ? times.leftoversUntil : dayStart)));
    const todayRan = !moto && svc.db.get('rounds', svc.dailyRoundId(today, carParkId))?.status === 'published';
    // B3 (QW2): a car park of another site than the permit's: a day there releases one's own space.
    const siteOf = (cp?: string) => (cp ? svc.db.get('carParks', cp)?.siteId : undefined);
    const homeCp = permits[0]?.carParkId;
    const away = vehicle === 'car' && !!homeCp && siteOf(homeCp) !== cpRow?.siteId;
    const part = (x: { slotId?: string; part?: DayPart }) => halfOf(svc, x);
    const charger = (b: Booking) => (b.id.endsWith(featuredBookingMark('ev')) ? { charger: true } : {});
    // R4 (K-03): the driver's days off, when the person rides as a confirmed passenger.
    const driverOff = new Set(svc.db.all('crews').filter((c) => c.status !== 'ended' && c.passengers.some((x) => x.employeeId === e.id && x.state === 'confirmed')).flatMap((c) => c.daysOff ?? []));
    const out: CalendarDay[] = [];
    for (const d of days(firstOfMonth(month), lastOfMonth(month))) {
      const closed = !isWorkingDay(d, svc.holidays);
      let left = 0;
      let leftBySlot: Record<string, number> | undefined;
      let featured: { ev?: number; accessible?: number } = {};
      if (!closed && d >= today) {
        if (moto) left = motorbikeLeftOnDay(carParkId, d, ctx);
        else {
          ({ left, leftBySlot } = leftOnDay(carParkId, d, slots, ctx));
          featured = featuredLeftOnDay(carParkId, d, ctx);
        }
      }
      const permit = vehicle === 'car' ? permits.find((g) => activeOn(g, d)) : undefined;
      // B3 (QW2): at another site, a release of one's own space is not a day here (the day is free to ask).
      const rel = away ? undefined : permit && releases.find((r) => r.grantId === permit.id && r.date === d);
      const bk = mine.find((b) => b.date === d);
      const asked = bk || rel || closed ? null : pendingOn(svc, e, d, vehicle);
      const relAway = rel?.pairedWith ? svc.db.get('requests', rel.pairedWith)?.carParkId : undefined;
      const mineOf = (): CalendarDay['mine'] => {
        // At the other site, the day booked there shows as booked (its release is at home).
        if (bk && !rel) return { state: 'booked', bookingId: bk.id, ...part(bk), ...charger(bk), ...(siteOf(bk.carParkId) !== cpRow?.siteId ? { awayAt: bk.carParkId } : {}) };
        if (rel) return { state: 'released', releaseId: rel.id, ...part(rel), ...(relAway ? { awayAt: relAway } : {}) };
        if (asked) return { state: asked.state, ...asked.ids, ...asked.slot, ...(asked.state === 'requested' ? { decidedAt: asked.decidedAt } : asked.position ? { position: asked.position } : {}), ...(siteOf(asked.carParkId) !== cpRow?.siteId ? { awayAt: asked.carParkId } : {}) };
        if (permit && !closed && suspendedOn(permit, d)) return { state: 'suspended' };
        if (permit && !closed && !(away && releases.some((r) => r.grantId === permit.id && r.date === d))) return { state: 'mySpace' };
        return { state: 'none' };
      };
      out.push({
        date: d,
        // R1 (T-21): nothing to book outside the contract (a joiner's calendar starts on the first day).
        book: { state: closed ? 'closed' : d < today || (d === today && !todayOpen) ? 'past' : !engine.employedOn(e, d) ? 'outside' : left > 0 ? 'free' : 'waitlist', left: engine.employedOn(e, d) ? left : 0, ...(leftBySlot ? { leftBySlot } : {}), ...(d === today && todayRan ? { roundRan: true } : {}), ...featured, ...(!moto && driverOff.has(d) ? { carpoolFirst: true } : {}) },
        mine: mineOf(),
      });
    }
    const q = svc.quota(e.id, month);
    const needs = { ev: hasEv(e), accessible: reducedMobilityOf(svc.subject(e.id), svc.config.reducedMobility.source) };
    const quota = moto ? { quota: { perMonth: null, used: 0 } } : { quota: { perMonth: q.perMonth, used: q.used }, quotaStatus: { month, perMonth: q.perMonth, used: q.used, overQuota: q.overQuota, ...(q.groupId ? { groupId: q.groupId } : {}), ...(q.increase ? { increase: q.increase } : {}) } };
    return { month, carParkId, days: out, ...quota, releaseCredit: { ...svc.config.releaseCredit }, ...view, vehicle, ...(away ? { otherSite: { permitCarParkId: homeCp! } } : {}), needs };
  },

  'POST /api/me/bookings': ({ svc, who, body }) => bookFor(svc, svc.employeeOf(who), body),
  // sim-world-1: a contractor gives the van's plate the day before; the host adds it (or the arrival) to the visitor day.
  'PUT /api/me/bookings/:id/visitor': ({ svc, who, params, body }) => {
    const e = svc.employeeOf(who);
    const b = svc.db.get('bookings', params.id);
    if (!b || b.employeeId !== e.id || !b.visitor) return notFound(`visitor booking ${params.id}`);
    if (b.status === 'cancelled') conflict('cancelled', 'This visitor day was cancelled');
    if (b.date < svc.today()) conflict('past', 'A past day cannot be changed');
    const plate = body?.plate === undefined ? b.plate : visitorPlate(body.plate);
    const arrival = body?.arrival === undefined ? b.arrival : visitorArrival(body.arrival);
    const { plate: _p, arrival: _a, ...rest } = b;
    return svc.db.put('bookings', { ...rest, ...(plate ? { plate } : {}), ...(arrival ? { arrival } : {}) });
  },
  'DELETE /api/me/bookings/:id': ({ svc, who, params }) => {
    const e = svc.employeeOf(who);
    const b = svc.db.get('bookings', params.id);
    if (!b || b.employeeId !== e.id) return notFound(`booking ${params.id}`);
    if (b.status === 'cancelled') return b;
    if (b.date < svc.today()) conflict('past', 'A past day cannot be cancelled');
    const was = b.status;
    const next: Booking = { ...b, status: 'cancelled' };
    svc.db.put('bookings', next);
    // B3 (QW2): a day at another site cancelled gives the person's own space back (unless rebooked).
    svc.undoPairRelease(b);
    if (b.releaseId) {
      const rel = svc.db.get('releases', b.releaseId);
      if (rel?.rebookedBy === b.id) {
        const { rebookedBy: _gone, ...rest } = rel;
        svc.db.put('releases', rest);
      }
    }
    const r = b.requestId ? svc.db.get('requests', b.requestId) : undefined;
    if (r && isLive(r) || (r && r.status === 'granted' && (r.dates?.length ?? 0) <= 1)) svc.db.put('requests', { ...r, status: 'cancelled', inbox: [], history: [...r.history, { at: svc.now, by: e.id, kind: 'cancelled', status: 'cancelled' }] });
    if (was === 'granted') svc.promote({ carParkId: b.carParkId, date: b.date, part: b.part, slotId: slotIdOf(b) });
    return next;
  },

  'POST /api/me/releases': ({ svc, who, body }) => releaseFor(svc, svc.employeeOf(who), body),
  'DELETE /api/me/releases/:id': ({ svc, who, params }) => {
    const e = svc.employeeOf(who);
    const r = svc.db.get('releases', params.id);
    if (!r || r.employeeId !== e.id) return notFound(`release ${params.id}`);
    if (r.undoneAt) return r;
    if (r.rebookedBy) conflict('rebooked', 'The day was already given to someone else');
    if (r.date < svc.today() || (r.date === svc.today() && svc.now.slice(11, 16) >= svc.dailyTimes(r.carParkId).leftoversUntil)) conflict('past', 'Too late to take the day back');
    // B4 (QW7): a crew driver who takes the day back drives again that day.
    const g = svc.db.get('grants', r.grantId);
    const back = g ? withDayOff(svc.db.all('crews'), g, r.date, false) : null;
    if (back) svc.db.put('crews', back);
    return svc.db.put('releases', { ...r, undoneAt: svc.now });
  },
  // P4: ask for a higher monthly quota for a period; the desk decides (inbox reason `quota`).
  'POST /api/me/quota-increase': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    if (!body || typeof body !== 'object') badRequest('A body { offerId or groupId, askedPerMonth, period, reason } is required');
    const target = quotaIncreaseTarget(body, svc.db.all('offers'), svc.config);
    if ('problem' in target) return badRequest(target.problem);
    const today = svc.today();
    const month = (body.period?.from && body.period.from > today ? body.period.from : today).slice(0, 7);
    const current = svc.quota(e.id, month, target.offer.id).perMonth ?? 0;
    const problem = quotaIncreaseProblem(body, current, today, svc.requestsOf(e.id), target.countKey);
    if (problem) (problem.startsWith('You already asked') ? conflict('alreadyAsked', problem) : badRequest(problem));
    const r = quotaIncreaseRequest(svc.db.nextId('R-W'), e.id, body, target, current, svc.now, today);
    return svc.db.put('requests', r);
  },
  'GET /api/me/grants': ({ svc, who }) => myGrants(svc, svc.grantsOf(svc.employeeOf(who).id)),

  'GET /api/me/requests': ({ svc, who }) => {
    const e = svc.employeeOf(who);
    const since = `${Number(svc.today().slice(0, 4)) - 1}-01-01`;
    const mine = seen(svc, svc.requestsOf(e.id));
    const msgs = messageCounts(svc, mine, 'employee');
    const subject = mine.some((r) => r.placement?.score) ? svc.subject(e.id) : null;
    return mine
      .filter((r) => r.createdAt >= since)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r): MyRequest => ({
        request: r,
        ...(msgs.get(r.id) ? { unread: msgs.get(r.id)!.unread, waitingOn: msgs.get(r.id)!.waitingOn } : {}),
        offer: { id: r.offerId, name: svc.offerOf(r).name },
        ...(r.placement ? { rank: r.placement.sentence } : {}),
        nextBest: (r.status === 'refused' || r.status === 'waitlisted') && !r.dates?.length ? nextBest(svc, e) : [],
        ...dayFacts(svc, r),
        ...(r.madeBy ? { byDesk: true } : {}),
        ...(r.madeBy && svc.db.meta.deskUsers.find((u) => u.id === r.madeBy!.deskUserId)?.role === 'hr' ? { byHr: true } : {}),
        ...(r.placement?.score ? { scoreWords: engine.scoreWords(r.placement.score.parts, subject) } : {}),
        ...roundDatesFor(svc, r),
        ...(() => {
          const ga = grantChangeToAppeal(r, svc.grantsOf(e.id), svc.offerOf(r), svc.today());
          return ga ? { grantAppeal: ga } : {};
        })(),
      }));
  },
  'POST /api/me/requests/:id/appeal': async ({ svc, who, params, body }) => {
    const e = svc.employeeOf(who);
    const r = svc.request(params.id);
    if (r.employeeId !== e.id) notFound(`request ${r.id}`);
    if (!body?.text?.trim()) badRequest('Say why: the desk reads it');
    // Q4 (process flows): the desk ended or moved the permit; the person may appeal that change.
    const ga = grantChangeToAppeal(r, svc.grantsOf(e.id), svc.offerOf(r), svc.today());
    if (ga) {
      const proofs = proofsFrom(svc, e, body.proofs, (i) => `${r.id}-A${i + 1}`);
      const appeal = { at: svc.now, text: body.text.trim(), proofs, grant: { id: ga.grantId, action: ga.action, changeAt: ga.at } };
      return svc.db.put('requests', { ...r, appeal, proofs: [...r.proofs, ...proofs], inbox: [...new Set([...r.inbox, 'appeal' as const])], dueOn: addDays(svc.today(), 7), history: [...r.history, { at: svc.now, by: e.id, kind: 'appealed', status: r.status }] });
    }
    if (r.status !== 'refused' && r.status !== 'waitlisted') conflict('notDecided', 'Only a refusal or a waitlist can be appealed');
    if (r.appeal) conflict('alreadyAppealed', 'A request can be appealed once');
    // An appeal is against a published decision on a period: not a day, nor a late request (end of the waitlist by rule).
    if (r.dates?.length) conflict('notAppealable', 'A day request cannot be appealed: book another day');
    if (!appealOf(svc.offerOf(r)).allowed) conflict('notAppealable', 'This offer has no appeal: ask again instead');
    if (isLate(r)) conflict('notAppealable', 'A request made after the round goes to the end of the waitlist by rule');
    if (!appealStillOpen(svc.offerOf(r), r, svc.today())) conflict('appealClosed', 'The time to appeal this decision is over');
    // 11 Dec: "my address on record is wrong": the stated address waits for the desk, checked before the appeal is decided.
    const addr = body.address;
    if (addr !== undefined && (!addr?.address?.trim() || !addr.town?.trim())) badRequest('address: street and town are required');
    if (addr?.postcode?.trim() && !/^\d{4}$/.test(addr.postcode.trim())) badRequest('postcode must be 4 digits');
    const proofs = proofsFrom(svc, e, body.proofs, (i) => `${r.id}-A${i + 1}`);
    if (addr) {
      const note = typeof addr.note === 'string' && addr.note.trim() ? addr.note.trim().slice(0, 500) : undefined;
      await statedCorrection(svc, e, { address: addr.address.trim(), postcode: (addr.postcode ?? '').trim(), town: addr.town.trim() }, note, 'appeal', { appealOf: r.id });
    }
    return svc.db.put('requests', { ...svc.request(r.id), appeal: { at: svc.now, text: body.text.trim(), proofs }, proofs: [...r.proofs, ...proofs], status: 'needsCheck', inbox: ['appeal'], dueOn: addDays(svc.today(), 7), history: [...r.history, { at: svc.now, by: e.id, kind: 'appealed', status: 'needsCheck' }] });
  },
  'POST /api/me/requests/:id/cancel': ({ svc, who, params }) => {
    const e = svc.employeeOf(who);
    const r = svc.request(params.id);
    if (r.employeeId !== e.id) notFound(`request ${r.id}`);
    if (r.status === 'cancelled') return r;
    svc.takeBack(r);
    return svc.db.put('requests', { ...svc.request(r.id), status: 'cancelled', inbox: [], history: [...r.history, { at: svc.now, by: e.id, kind: 'cancelled', status: 'cancelled' }] });
  },

  'GET /api/me/survey': ({ svc, who }) => {
    const e = svc.employeeOf(who);
    const year = Number(svc.today().slice(0, 4));
    const r = svc.commuteOf(e);
    const alt: { mode: MainMode; why: ReturnType<typeof L> }[] = [];
    const car = r?.modes.car?.minutes;
    if (r?.modes.pt && r.modes.pt.minutes <= Math.max(60, (car ?? 0) * 2)) alt.push({ mode: 'pt', why: L(`It takes ${r.modes.pt.minutes} min for you, vs ${car ?? '–'} by car`, `Il vous faut ${r.modes.pt.minutes} min, contre ${car ?? '–'} en voiture`, `Sie brauchen ${r.modes.pt.minutes} Min., gegenüber ${car ?? '–'} mit dem Auto`, `Le servono ${r.modes.pt.minutes} min, contro ${car ?? '–'} in auto`) });
    if (r?.parkRail && r.modes.parkRail) alt.push({ mode: 'parkRail', why: L(`${r.modes.parkRail.minutes} min with P+Rail at ${r.parkRail.station}`, `${r.modes.parkRail.minutes} min avec P+Rail à ${r.parkRail.station}`, `${r.modes.parkRail.minutes} Min. mit P+Rail in ${r.parkRail.station}`, `${r.modes.parkRail.minutes} min con P+Rail a ${r.parkRail.station}`) });
    if (r?.modes.ebike && r.modes.ebike.minutes <= 45) alt.push({ mode: 'ebike', why: L(`${r.modes.ebike.minutes} min by e-bike`, `${r.modes.ebike.minutes} min en vélo électrique`, `${r.modes.ebike.minutes} Min. mit dem E-Bike`, `${r.modes.ebike.minutes} min in e-bike`) });
    if (r && r.segment === 'noAlternative') alt.push({ mode: 'carpool', why: L('Colleagues live along your way', 'Des collègues habitent sur votre trajet', 'Kolleginnen und Kollegen wohnen an Ihrem Weg', 'Dei colleghi abitano lungo il suo tragitto') });
    const { open, invitation } = surveyFor(e, year, svc.today());
    return {
      year,
      open,
      ...(invitation ? { invitation } : {}),
      answer: svc.db.get('survey', `${e.id}@${year}`) ?? null,
      alternatives: alt,
      levers: [
        { id: 'ptSubsidy75', text: L('the PT subsidy covered 75% of the pass', 'la subvention TP couvrait 75 % de l’abonnement', 'der ÖV-Beitrag 75 % des Abos decken würde', 'il contributo TP coprisse il 75% dell’abbonamento') },
        { id: 'carpoolPartner', text: L('a carpool partner were found for me', 'on me trouvait un partenaire de covoiturage', 'sich ein Fahrgemeinschafts-Partner für mich fände', 'mi si trovasse un partner di car pooling') },
        { id: 'guaranteedRideHome', text: L('a guaranteed ride home existed for late shifts', 'un retour garanti existait pour les horaires tardifs', 'es eine garantierte Heimfahrt bei späten Schichten gäbe', 'esistesse un rientro garantito per i turni serali') },
        { id: 'bikeParking', text: L('there were secure bike parking and showers', 'il y avait un parking vélo sûr et des douches', 'es sichere Veloabstellplätze und Duschen gäbe', 'ci fossero parcheggi bici sicuri e docce') },
        { id: 'shuttle', text: L('a shuttle ran from my station at shift times', 'une navette partait de ma gare aux heures de service', 'ein Shuttle zu Schichtzeiten ab meinem Bahnhof führe', 'una navetta partisse dalla mia stazione agli orari dei turni') },
        { id: 'flexibleStart', text: L('I could start 30 min later', 'je pouvais commencer 30 min plus tard', 'ich 30 Min. später anfangen könnte', 'potessi iniziare 30 min più tardi') },
      ],
    };
  },
  'PUT /api/me/survey': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    const year = Number(svc.today().slice(0, 4));
    const today = svc.today();
    const { open } = surveyFor(e, year, today);
    if (today < open.from || today > open.to) throw new HttpError(409, 'closed', `The survey is open from ${open.from} to ${open.to}`);
    if (!body?.week || typeof body.week !== 'object') badRequest('week is required');
    if (![1, 2, 3, 4, 5].includes(body.satisfaction)) badRequest('satisfaction is 1 to 5');
    const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 1000) : undefined);
    const week: SurveyAnswer['week'] = {};
    for (const [day, v] of Object.entries(body.week as Record<string, unknown>)) {
      if (!WEEKDAYS.includes(day as never)) badRequest(`${day} is not a weekday (mon to sun)`);
      const t = v as { main?: unknown; second?: unknown } | null;
      if (typeof t?.main !== 'string') badRequest(`week.${day}.main is a mode`);
      week[day as keyof SurveyAnswer['week']] = { main: t!.main as MainMode, ...(typeof t!.second === 'string' ? { second: t!.second as MainMode } : {}) };
    }
    if (body.willingness !== undefined && !Array.isArray(body.willingness)) badRequest('willingness is a list');
    const willingness = (body.willingness ?? []).map((w) => {
      if (!w || typeof w.alternative !== 'string' || typeof w.lever !== 'string' || !['yes', 'maybe', 'no'].includes(w.answer)) badRequest('each willingness has alternative, lever and answer (yes, maybe, no)');
      return { alternative: w.alternative, lever: w.lever, answer: w.answer };
    });
    const car = body.car && typeof body.car === 'object' ? body.car : undefined;
    if (car && (!['petrol', 'diesel', 'hybrid', 'electric'].includes(car.fuel) || !Number.isInteger(car.occupants) || car.occupants < 1 || car.occupants > 9)) badRequest('car is { fuel, occupants 1 to 9 }');
    const barrier = body.mainBarrier && typeof body.mainBarrier.choice === 'string' ? { choice: body.mainBarrier.choice.slice(0, 100), ...(text(body.mainBarrier.text) ? { text: text(body.mainBarrier.text)! } : {}) } : undefined;
    const a: SurveyAnswer = { employeeId: e.id, year, submittedAt: svc.now, week, satisfaction: body.satisfaction, willingness, ...(car ? { car: { fuel: car.fuel, occupants: car.occupants } } : {}), ...(barrier ? { mainBarrier: barrier } : {}) };
    return svc.db.put('survey', a);
  },
};

