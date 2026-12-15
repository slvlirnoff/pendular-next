/**
 * The processes a single request goes through (spec, "Allocation processes and calendar"):
 * instant on eligibility, first come first served until the pool is full then waitlist, desk
 * review; and waitlist promotion when a permit is returned or a day released.
 */
import { homeToCheck } from '../contract/addressCorrection.js';
import { readsCommute } from '../contract/addressCheck.js';
import type { Booking, CarpoolCrew, DayPart, Grant, InboxReason, IsoDate, Lang, Localized, Offer, ParkingRequest, Release } from '../types.js';
import { aboard, carpoolConfigOf, driverRateChf, grantCrew } from './carpool.js';
import {
  activeOn,
  chf,
  consumeRelease,
  giveUp,
  quotaFor,
  releaseFits,
  sameMonthConflicts,
  withinQuota,
  dailyRoundAt,
  dailyTimesAt,
  localAt,
  decide,
  defaultPeriod,
  generalCategory,
  isPermit,
  offerFor,
  poolsOf,
  priceFor,
  subjectWith,
  today,
} from './common.js';
import type { ProcessContext, ProcessResult } from './context.js';
import { addDays, addYears, eachDate } from './dates.js';
import { workCalendar } from '../calendar.js';
import { TOOL_DEFAULTS } from '../config.js';
import { freeIn, freeSpaces, occupancy, poolFreeSpaces } from './occupancy.js';
import { dailyReleaseCarParks, featuredBookingMark, featuredFree } from './spaces.js';
import { evaluate } from './rules.js';
import { each, L, num } from './text.js';
import { fmtChf, fmtDate } from '../format.js';
import { invoiceOf, itemCapOf, oneOffPeriod, routeOf } from './routing.js';
import { promotedFromSentence } from './employment.js';
import { fullSlot, gridFor, releaseRulesOf, segsOf, slotFields, slotFor, slotIdOf, slotsOverlap, slotWithin } from './slots.js';
import { yearlyAmountFor } from './subsidyPay.js';
import { waitlistClosed } from './waitlistClose.js';

const NOT_ELIGIBLE = L('Pas accessible', 'Not eligible', 'Nicht berechtigt', 'Non ammesso');
const TO_CHECK = L(
  'Le bureau mobilité vérifie vos données déclarées.',
  'The mobility desk checks what you declared.',
  'Das Mobilitätsbüro prüft Ihre Angaben.',
  'L’ufficio mobilità verifica i dati dichiarati.',
);
const PARTNER = L(
  'En attente de la confirmation de vos partenaires de covoiturage.',
  'Waiting for your carpool partners to confirm.',
  'Wartet auf die Bestätigung Ihrer Fahrgemeinschaft.',
  'In attesa della conferma dei suoi partner di car pooling.',
);

function refusedFor(failing: Localized[]): Localized {
  return each((l) => `${NOT_ELIGIBLE[l]}: ${failing.map((f) => (f[l] ?? f.fr).replace(/\.$/, '')).join('; ')}.`);
}

/**
 * Checks eligibility: a result when the request cannot go on (refused, or waiting for a check),
 * null when it is eligible.
 */
function gate(request: ParkingRequest, offer: Offer, ctx: ProcessContext): ProcessResult | null {
  const ev = evaluate(offer.eligibility, subjectWith(ctx, request));
  if (ev.pass) return null;
  if (ev.needsCheck.length) {
    const partner = ev.needsCheck.includes('carpoolConfirmed');
    const reasons: InboxReason[] = partner ? ['carpoolPartner'] : ['proofToCheck'];
    if (ev.needsCheck.some((f) => f !== 'carpoolConfirmed') && partner) reasons.push('proofToCheck');
    return {
      request: decide(request, ctx.now, 'needsCheck', partner ? PARTNER : TO_CHECK, { inbox: [...new Set([...request.inbox, ...reasons])] }),
      grants: [],
      bookings: [],
    };
  }
  return { request: decide(request, ctx.now, 'refused', refusedFor(ev.failing)), grants: [], bookings: [] };
}

/** Refuses a request that would hold two offers of a "not in the same month" group at once. */
function sameMonth(request: ParkingRequest, offer: Offer, from: IsoDate, to: IsoDate, ctx: ProcessContext): ProcessResult | null {
  const clash = sameMonthConflicts(request.employeeId, offer, from, to, ctx);
  if (!clash.length) return null;
  return { request: decide(request, ctx.now, 'refused', refusedFor(clash)), grants: [], bookings: [] };
}

function periodOf(request: ParkingRequest, offer: Offer, ctx: ProcessContext): { from: IsoDate; to: IsoDate } {
  if (offer.calendar.period === 'oneOff' && offer.type === 'bikeSubsidy') return oneOffPeriod(offer, today(ctx));
  return request.period ?? defaultPeriod(offer, today(ctx));
}

/** A bike subsidy is once every n years: refused when one was granted less than n years before this one starts. */
function bikeAgain(request: ParkingRequest, offer: Offer, ctx: ProcessContext): ProcessResult | null {
  const every = offer.subsidy?.everyYears ?? 0;
  const { from } = periodOf(request, offer, ctx);
  const recent = ctx.grants.find((g) => g.employeeId === request.employeeId && g.offerId === offer.id && g.requestId !== request.id && !(g.endedOn && g.endedOn < g.from) && addYears(g.from, every) > from);
  if (!recent) return null;
  const again = addYears(recent.from, every);
  const why = each((l) => `${NOT_ELIGIBLE[l]}: ${{ fr: `déjà accordé le ${recent.from}, à nouveau dès le ${again}`, en: `already granted on ${recent.from}, again from ${again}`, de: `bereits am ${recent.from} bewilligt, wieder ab ${again}`, it: `già concesso il ${recent.from}, di nuovo dal ${again}` }[l]}.`);
  return { request: decide(request, ctx.now, 'refused', why), grants: [], bookings: [] };
}

/**
 * The PT subsidy for a pass price (C1: the offer's share, up to its cap) and the words of the
 * decision the person reads; a start during the year says the prorated amount (B6, Y8, Q6).
 */
export function ptSubsidyOf(offer: Pick<Offer, 'subsidy' | 'name'>, passChf: number, from: IsoDate, to: IsoDate, todayIso: IsoDate): { amount: number; extra: Record<Lang, string>; sentence: Localized } {
  const pct = offer.subsidy?.pct ?? 0;
  const cap = offer.subsidy?.capChf ?? Number.POSITIVE_INFINITY;
  const amount = chf(offer.subsidy?.fixedChf ?? Math.min((passChf * pct) / 100, cap));
  let extra: Record<Lang, string> = {
    fr: `${fmtChf(amount)} par an pour votre abonnement`,
    en: `${fmtChf(amount)} a year towards your pass`,
    de: `${fmtChf(amount)} pro Jahr an Ihr Abonnement`,
    it: `${fmtChf(amount)} all’anno per il suo abbonamento`,
  };
  const held = yearlyAmountFor(amount, from, to, todayIso);
  if (held?.prorated) {
    const d = (x: string, l: Lang) => fmtDate(x, l, { year: true });
    extra = {
      fr: `${fmtChf(held.heldChf)} du ${d(from, 'fr')} au ${d(to, 'fr')} pour votre abonnement (${fmtChf(amount)} par an, au prorata des jours)`,
      en: `${fmtChf(held.heldChf)} from ${d(from, 'en')} to ${d(to, 'en')} towards your pass (${fmtChf(amount)} a year, prorated by day)`,
      de: `${fmtChf(held.heldChf)} vom ${d(from, 'de')} bis ${d(to, 'de')} an Ihr Abonnement (${fmtChf(amount)} pro Jahr, anteilig nach Tagen)`,
      it: `${fmtChf(held.heldChf)} dal ${d(from, 'it')} al ${d(to, 'it')} per il suo abbonamento (${fmtChf(amount)} all’anno, pro rata dei giorni)`,
    };
  }
  return { amount, extra, sentence: grantSentence(offer, extra) };
}

const GRANTED = L('Accordé', 'Granted', 'Bewilligt', 'Concesso');

function grantSentence(offer: Pick<Offer, 'name'>, extra: Record<Lang, string> | null): Localized {
  return each((l) => (extra ? `${GRANTED[l]}: ${extra[l]}.` : `${GRANTED[l]}: ${offer.name[l] ?? offer.name.fr}.`));
}

// --- Carpool (K2: driver-led crews) ------------------------------------------------------------

const CREW_GRANTED: Record<Lang, (n: number, price: string | null) => string> = {
  fr: (n, p) => `abonnement covoiturage avec ${n} passager·ère${n > 1 ? 's' : ''}${p ? `, ${p} par mois` : ''}`,
  en: (n, p) => `carpool permit with ${n} passenger${n > 1 ? 's' : ''}${p ? `, ${p} a month` : ''}`,
  de: (n, p) => `Fahrgemeinschafts-Bewilligung mit ${n} Mitfahrenden${p ? `, ${p} pro Monat` : ''}`,
  it: (n, p) => `permesso car pooling con ${n} passegger${n > 1 ? 'i' : 'o'}${p ? `, ${p} al mese` : ''}`,
};
const NO_CREW = L(
  'Pas de covoiturage : demandez l’abonnement depuis l’écran covoiturage et invitez un·e passager·ère.',
  'No carpool: ask for the permit from the carpool screen and invite a passenger.',
  'Keine Fahrgemeinschaft: Beantragen Sie die Bewilligung im Fahrgemeinschafts-Bildschirm und laden Sie eine mitfahrende Person ein.',
  'Nessun car pooling: chieda il permesso dalla schermata car pooling e inviti un passeggero.',
);
const PASSENGER_WAIT = L(
  'En attente d’un·e passager·ère : l’abonnement est accordé dès qu’une personne confirme.',
  'Waiting for a passenger: the permit is granted as soon as one confirms.',
  'Wartet auf eine mitfahrende Person: Bewilligt wird, sobald eine bestätigt.',
  'In attesa di un passeggero: il permesso è concesso appena uno conferma.',
);
const FULL_CARPOOL = L(
  'Complet : votre équipage est en liste d’attente, en tête des covoiturages.',
  'Full: your crew is on the waitlist, ahead of other permits.',
  'Ausgebucht: Ihre Fahrgemeinschaft steht auf der Warteliste.',
  'Completo: il suo equipaggio è in lista d’attesa.',
);

/**
 * A driver's carpool permit (K2). Waits until one passenger confirms; then the driver's
 * eligibility, then a space: the car park's carpool pool first, then its yearly pool, else the
 * waitlist. Granted: one carpool permit for the driver at the carpool rate (no split), a passenger
 * grant per riding passenger, and what each gives up (the driver's own permit or subsidy; a
 * passenger's own permit, and the PT subsidy only where the company says so).
 */
export function runCarpool(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const offer = offerFor(ctx, request);
  const crew = request.crewId ? ctx.crews?.find((c) => c.id === request.crewId) : undefined;
  if (!crew) return { request: decide(request, ctx.now, 'refused', NO_CREW, { inbox: [] }), grants: [], bookings: [] };
  if (!aboard(crew).length) {
    const inbox = [...new Set([...request.inbox, 'carpoolPartner' as const])];
    if (request.status === 'needsCheck' && request.inbox.includes('carpoolPartner')) return { request: { ...request, inbox }, grants: [], bookings: [] };
    return { request: decide(request, ctx.now, 'needsCheck', PASSENGER_WAIT, { inbox }), grants: [], bookings: [] };
  }
  const inbox = request.inbox.filter((x) => x !== 'carpoolPartner');
  const blocked = gate({ ...request, inbox }, offer, ctx);
  if (blocked) return blocked;
  const { from, to } = periodOf(request, offer, ctx);
  const clash = sameMonth(request, offer, from, to, ctx);
  if (clash) return clash;
  const carParks = request.carParkId ? [request.carParkId] : offer.carParkIds;
  const pools = [...poolsOf(ctx, carParks, 'carpool'), ...poolsOf(ctx, carParks, 'yearly')];
  const placed = pools.map((p) => ({ p, start: permitStartIn(p, from, to, ctx) })).find((x) => x.start !== null);
  if (!placed) return { request: decide(request, ctx.now, 'waitlisted', FULL_CARPOOL, { inbox }), grants: [], bookings: [] };
  const pool = placed.p;
  return { ...grantCrew(request, offer, crew, { from: placed.start!, to, carParkId: pool.carParkId, poolId: pool.id }, ctx), request: decide(request, ctx.now, 'granted', crewSentence(offer, crew, pool.carParkId, ctx), { inbox }) };
}

function crewSentence(offer: Offer, crew: CarpoolCrew, carParkId: string | undefined, ctx: ProcessContext): Localized {
  const price = driverRateChf(offer, ctx.offers, carParkId, carpoolConfigOf(ctx));
  const n = aboard(crew).length;
  return grantSentence(offer, each((l) => CREW_GRANTED[l](n, price !== undefined ? fmtChf(price) : null)));
}

// --- Instant -------------------------------------------------------------------------------------

/**
 * Instant on eligibility: subsidies (PT: share of the pass up to the cap; bike: once every n
 * years; budget), release of my space (one release per working day the permit covers, until the
 * day's round has run). A carpool goes to `runCarpool`. Proofs are spot-checked afterwards:
 * a required document not uploaded yet puts the request in the inbox (`spotCheck`).
 */
export function runInstant(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const offer = offerFor(ctx, request);
  // A carpool is the driver's permit with its crew (K2), never an instant grant.
  if (offer.type === 'carpool') return runCarpool(request, ctx);
  const blocked = gate(request, offer, ctx);
  if (blocked) return blocked;
  const now = ctx.now;
  const s = ctx.subject(request.employeeId);

  if (offer.type === 'release') return release(request, offer, ctx);

  const { from, to } = periodOf(request, offer, ctx);
  const clash = sameMonth(request, offer, from, to, ctx);
  if (clash) return clash;
  const missingProof = offer.documents.some((d) => !request.proofs.some((p) => p.kind === d));
  const inbox: InboxReason[] = missingProof ? [...new Set([...request.inbox, 'spotCheck' as const])] : request.inbox;
  const base = { id: `G-${request.id}`, requestId: request.id, employeeId: request.employeeId, offerId: offer.id, from, to };
  let grant: Grant;
  let extra: Record<Lang, string> | null = null;

  switch (offer.type) {
    case 'ptSubsidy': {
      // Demo SA policy (Cyprien 13 Dec): the share is of the yearly pass the route planner prices for the
      // commute, never of the pass bought. The spot check only confirms the pass bought costs at least that.
      const pass = s.commute?.modes.pt?.yearlyChf ?? 0;
      const pt = ptSubsidyOf(offer, pass, from, to, today(ctx));
      grant = { ...base, kind: 'subsidy', subsidyChf: pt.amount };
      extra = pt.extra;
      break;
    }
    case 'bikeSubsidy': {
      const again = bikeAgain(request, offer, ctx);
      if (again) return again;
      // The period runs from the decision day (Cyprien 13 Dec); the amount is the invoice's, up to the item's cap.
      const inv = invoiceOf(request.proofs);
      const period = oneOffPeriod(offer, today(ctx));
      const cap = itemCapOf(offer, inv?.item);
      const amount = offer.subsidy?.fixedChf ?? (inv?.amountChf !== undefined && cap !== undefined ? Math.min(inv.amountChf, cap) : cap) ?? 0;
      grant = { ...base, from: period.from, to: period.to, kind: 'subsidy', subsidyChf: amount };
      break;
    }
    case 'mobilityBudget':
      grant = { ...base, kind: 'budget', subsidyChf: offer.subsidy?.fixedChf ?? 0 };
      break;
    default: {
      const pool = poolsOf(ctx, request.carParkId ? [request.carParkId] : offer.carParkIds, generalCategory(offer.type))[0];
      const price = priceFor(offer, pool?.carParkId);
      grant = {
        ...base,
        kind: offer.type === 'yearlyPermit' || offer.type === 'monthlyPermit' || offer.type === 'temporaryPermit' ? 'permit' : 'subsidy',
        ...(pool ? { poolId: pool.id, carParkId: pool.carParkId } : {}),
        ...(price !== undefined ? { priceChf: price } : {}),
        ...(offer.subsidy?.fixedChf ? { subsidyChf: offer.subsidy.fixedChf } : {}),
      };
    }
  }
  const ended = giveUp(request.employeeId, offer, from, to, ctx);
  return { request: decide(request, now, 'granted', grantSentence(offer, extra), { inbox, ...(offer.type === 'bikeSubsidy' ? { period: { from: grant.from, to: grant.to } } : {}) }), grants: [grant], bookings: [], ...(ended.length ? { ended } : {}) };
}

const TOO_LATE = {
  fr: (d: string) => `le tour du ${d} a déjà eu lieu`,
  en: (d: string) => `the round for ${d} has already run`,
  de: (d: string) => `die Runde für den ${d} ist schon gelaufen`,
  it: (d: string) => `il turno del ${d} è già stato fatto`,
};

/** Release of my space: one release per date the person holds a permit, until that day's round ran. */
function release(request: ParkingRequest, offer: Offer, ctx: ProcessContext): ProcessResult {
  // T6: one slot of a day only when the company allows partial releases; else the full day.
  const asked = slotFor(ctx.config, request);
  const slot = releaseRulesOf(ctx.config).partial ? asked : fullSlot(ctx.config);
  const fields = slotFields(ctx.config, slot.id);
  const nowMs = Date.parse(ctx.now);
  const cal = workCalendar(ctx.config);
  const out: Release[] = [];
  const late: string[] = [];
  for (const d of request.dates ?? []) {
    if (!cal.isWorkingDay(d)) continue;
    const g = ctx.grants.find((x) => x.employeeId === request.employeeId && isPermit(x) && activeOn(x, d));
    if (!g) continue;
    if (Date.parse(dailyRoundAt(d, ctx.config, dailyTimesAt(ctx, g.carParkId ?? offer.carParkIds[0]).runsAt)) <= nowMs) {
      late.push(d);
      continue;
    }
    // A crew shares one space: a release by any member of the crew counts for all of them.
    const crewKey = g.crew?.length ? [...g.crew].sort().join('+') : null;
    const sameSpace = new Set(crewKey ? ctx.grants.filter((x) => x.crew?.length && [...x.crew].sort().join('+') === crewKey).map((x) => x.id) : [g.id]);
    const taken = ctx.releases.some((r) => sameSpace.has(r.grantId) && r.date === d && !r.undoneAt && slotsOverlap(ctx.config, r, fields));
    if (taken) continue;
    out.push({ id: `L-${request.id}-${d}`, grantId: g.id, employeeId: request.employeeId, carParkId: g.carParkId ?? offer.carParkIds[0]!, date: d, ...fields, createdAt: ctx.now });
  }
  if (out.length === 0) {
    const why = late.length ? each((l) => `${NOT_ELIGIBLE[l]}: ${TOO_LATE[l](late.join(', '))}.`) : refusedFor([L('aucun jour avec une place à libérer', 'no day with a space to release', 'kein Tag mit einem Platz zum Freigeben', 'nessun giorno con un posto da liberare')]);
    return { request: decide(request, ctx.now, 'refused', why), grants: [], bookings: [], releases: [] };
  }
  const credit = ctx.config.releaseCredit.chf;
  const when = ctx.config.releaseCredit.onlyWhenRebooked;
  const n = out.length;
  const sentence: Localized = {
    fr: `Libéré : ${n} jour${n > 1 ? 's' : ''}. Crédit de ${fmtChf(credit)} par jour${when ? ' si quelqu’un y parque' : ''}.`,
    en: `Released: ${n} day${n > 1 ? 's' : ''}. Credit ${fmtChf(credit)} a day${when ? ' if someone parks there' : ''}.`,
    de: `Freigegeben: ${n} Tag${n > 1 ? 'e' : ''}. Gutschrift ${fmtChf(credit)} pro Tag${when ? ', wenn jemand dort parkiert' : ''}.`,
    it: `Liberato: ${n} giorn${n > 1 ? 'i' : 'o'}. Credito ${fmtChf(credit)} al giorno${when ? ' se qualcuno parcheggia' : ''}.`,
  };
  return { request: decide(request, ctx.now, 'granted', sentence), grants: [], bookings: [], releases: out };
}

// --- First come, first served -------------------------------------------------------------------

/** "Your request waits for the 15:00 daily round", at the company's round time (C1). */
const WAIT_ROUND = (t: string) => {
  const fr = t.endsWith(':00') ? `${Number(t.slice(0, 2))} h` : t.replace(':', ' h ');
  const de = t.endsWith(':00') ? `${Number(t.slice(0, 2))} Uhr` : `${t} Uhr`;
  const it = t.endsWith(':00') ? `delle ${Number(t.slice(0, 2))}` : `delle ${t}`;
  return L(`Votre demande attend le tour quotidien de ${fr}.`, `Your request waits for the ${t} daily round.`, `Ihr Gesuch wartet auf die tägliche Runde um ${de}.`, `La sua richiesta attende il turno giornaliero ${it}.`);
};
const LEFTOVERS_CLOSED = {
  fr: (d: string) => `les places restantes du ${d} ne sont plus ouvertes`,
  en: (d: string) => `leftover spaces for ${d} are closed`,
  de: (d: string) => `die Restplätze für den ${d} sind geschlossen`,
  it: (d: string) => `i posti rimasti del ${d} non sono più aperti`,
};
/** A day in a sentence ("Mon 14 Dec"), with the year only when it is not this year's. */
const inWords = (d: IsoDate, l: Lang, ctx: ProcessContext): string => fmtDate(d, l, { weekday: 'short', month: 'long', today: today(ctx) }).replace(/,/g, '');

/** B3 (QW11): how a charger wish went on the days granted. */
const WITH_CHARGER = L('Avec une borne de recharge.', 'With a charger.', 'Mit Ladestation.', 'Con una colonnina di ricarica.');
const SOME_CHARGER = L('Une borne de recharge seulement certains jours : les autres jours, une place normale.', 'A charger on some days only: a normal space on the others.', 'Nur an einigen Tagen mit Ladestation: an den anderen ein normaler Platz.', 'Colonnina di ricarica solo alcuni giorni: gli altri giorni un posto normale.');
const NO_CHARGER = L('Aucune place avec borne libre : une place normale.', 'No space with a charger was free: a normal space.', 'Kein Platz mit Ladestation frei: ein normaler Platz.', 'Nessun posto con colonnina libero: un posto normale.');

const QUOTA = {
  fr: (n: number) => `quota de ${n} jours par mois atteint`,
  en: (n: number) => `quota of ${n} days a month reached`,
  de: (n: number) => `Kontingent von ${n} Tagen pro Monat erreicht`,
  it: (n: number) => `quota di ${n} giorni al mese raggiunta`,
};

/**
 * First come first served until the pool is full, then waitlist. A permit (monthly) takes a space
 * in the offer's pool for the period; days (occasional, visitor) take a space per date and half
 * day. Occasional days open first come only after that day's round ran and until the leftovers
 * close (09:00 on the day); released permit spaces count as free but are used last, once the
 * offer's pools are full, so an unused release can still be taken back. The monthly quota applies, lower for subsidy holders (setting).
 */
export function runFirstCome(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const offer = offerFor(ctx, request);
  const blocked = gate(request, offer, ctx);
  if (blocked) return blocked;
  if (request.dates?.length) return firstComeDays(request, offer, ctx);

  const { from, to } = periodOf(request, offer, ctx);
  const clash = sameMonth(request, offer, from, to, ctx);
  if (clash) return clash;
  const carParks = request.carParkId ? [request.carParkId] : offer.carParkIds;
  const pools = poolsOf(ctx, carParks, generalCategory(offer.type));
  for (const pool of pools) {
    const start = permitStartIn(pool, from, to, ctx);
    if (start === null) continue;
    const price = priceFor(offer, pool.carParkId);
    const grant: Grant = { id: `G-${request.id}`, requestId: request.id, employeeId: request.employeeId, offerId: offer.id, kind: 'permit', carParkId: pool.carParkId, poolId: pool.id, from: start, to, ...(price !== undefined ? { priceChf: price } : {}) };
    // What it replaces ends the day before the permit really starts (no day with neither).
    const ended = giveUp(request.employeeId, offer, start, to, ctx);
    return { request: decide(request, ctx.now, 'granted', grantSentence(offer, null)), grants: [grant], bookings: [], ...(ended.length ? { ended } : {}) };
  }
  return { request: decide(request, ctx.now, 'waitlisted', FULL), grants: [], bookings: [] };
}

/**
 * Cyprien 14 Dec (never over capacity): the first day a new permit in this pool can start from `from`
 * to `to`. Day bookings already on the pool's spare spaces (the daily round gives spaces nobody holds)
 * keep their day: the permit starts the day after the last day they fill the pool. Null when permits
 * alone already fill it.
 */
export function permitStartIn(pool: { id: string; spaces: number }, from: IsoDate, to: IsoDate, ctx: ProcessContext): IsoDate | null {
  if (peakHeld(pool.id, from, to, ctx) >= pool.spaces) return null;
  const booked = new Map<IsoDate, number>();
  for (const b of ctx.bookings) {
    if (b.poolId !== pool.id || b.releaseId || b.date < from || b.date > to || (b.status !== 'granted' && b.status !== 'noShow')) continue;
    booked.set(b.date, (booked.get(b.date) ?? 0) + 1);
  }
  let start = from;
  for (const [d, n] of [...booked].sort(([a], [b]) => a.localeCompare(b))) {
    if (peakHeld(pool.id, d, d, ctx) + n >= pool.spaces && d >= start) start = addDays(d, 1);
  }
  return start <= to ? start : null;
}

/** The most permits held on any one day of [from, to] in a pool (a crew counts once). */
function peakHeld(poolId: string, from: IsoDate, to: IsoDate, ctx: ProcessContext): number {
  const permits = ctx.grants.filter((g) => isPermit(g) && g.poolId === poolId && g.from <= to && (g.endedOn ?? g.to) >= from);
  let peak = 0;
  for (const d of eachDate(from, to)) {
    const held = new Set(permits.filter((g) => activeOn(g, d)).map((g) => (g.crew?.length ? [...g.crew].sort().join('+') : g.id)));
    peak = Math.max(peak, held.size);
  }
  return peak;
}

const FULL = L(
  'Complet : vous êtes en liste d’attente.',
  'Full: you are on the waitlist.',
  'Ausgebucht: Sie stehen auf der Warteliste.',
  'Completo: è in lista d’attesa.',
);

function firstComeDays(request: ParkingRequest, offer: Offer, ctx: ProcessContext): ProcessResult {
  const fields = slotFields(ctx.config, slotIdOf(request));
  const nowMs = Date.parse(ctx.now);
  const quota = quotaFor(offer, ctx, request.employeeId, request.carParkId);
  const category = generalCategory(offer.type);
  const carParks = request.carParkId ? [request.carParkId] : offer.carParkIds;
  const bookings: Booking[] = [];
  // Releases as this request leaves them: reused halves marked, the other halves free again.
  const releases = new Map<string, Release>(ctx.releases.map((r) => [r.id, r]));
  const changed = new Map<string, Release>();
  const reasons: Localized[] = [];
  let waiting = false;

  for (const d of request.dates ?? []) {
    if (offer.type === 'occasional') {
      // 10 Dec: the round time and leftover deadline of the car park's daily policy.
      const times = dailyTimesAt(ctx, carParks[0]);
      // B1 (Y14, Q8): first come occasional parking is granted at once when a space is free; only a
      // tier-based offer waits for the day's round.
      if (offer.process === 'tieredRound' && Date.parse(dailyRoundAt(d, ctx.config, times.runsAt)) > nowMs) {
        waiting = true;
        continue;
      }
      // T6 (Q6): leftovers stay bookable until the policy's leftovers time or the slot's start, whichever is later.
      // B8 (B1 review): a first-come offer has no leftovers: a day stays bookable while a space is
      // free, until the slot ends.
      const slot = slotFor(ctx.config, fields);
      const slotStart = slot.from;
      const until = offer.process !== 'tieredRound' ? (slot.to > slot.from ? slot.to : '23:59') : slotStart > times.leftoversUntil ? slotStart : times.leftoversUntil;
      if (Date.parse(localAt(d, until, ctx.config)) < nowMs) {
        reasons.push(each((l) => LEFTOVERS_CLOSED[l](inWords(d, l, ctx))));
        continue;
      }
    }
    if (quota !== undefined && !withinQuota(offer, ctx, request.employeeId, d, fields, bookings.filter((b) => b.status === 'granted'), carParks[0])) {
      reasons.push(each((l) => `${inWords(d, l, ctx)}: ${QUOTA[l](quota)}`));
      continue;
    }
    const id = `B-${request.id}-${d}`;
    let placed: Booking | null = null;
    // B3 (QW11): a charger wish takes a free EV space first (one nobody holds that day, not a
    // holder's release); none free: a normal space below, and the answer says so.
    if (offer.type === 'occasional' && request.wishes?.ev) {
      const ctxNow = { ...ctx, bookings: [...ctx.bookings, ...bookings], releases: [...releases.values()] };
      const segs = segsOf(gridFor(ctx, carParks), slotFor(ctx.config, fields));
      // Without releases: a holder's released charger space is given out last, like any release.
      const ev = featuredFree({ ...ctxNow, releases: [] }, carParks, d, ['ev']).find((f) => segs.every((h) => (f.free[h] ?? 0) > 0));
      if (ev) placed = { id: `${id}${featuredBookingMark('ev')}`, employeeId: request.employeeId, carParkId: ev.carParkId, poolId: ev.poolId, date: d, ...fields, status: 'granted', requestId: request.id, createdAt: ctx.now };
    }
    // The offer's pools first, released permit spaces last: a release nobody needed can still be
    // taken back or cancelled by the desk, and the credit no longer depends on a rebooking.
    for (const cp of placed ? [] : carParks) {
      const pool = poolsOf(ctx, [cp], category)[0];
      if (!pool) continue;
      const ctxNow = { ...ctx, bookings: [...ctx.bookings, ...bookings], releases: [...releases.values()] };
      // The occasional pool's own spaces: released ones sit in its capacity but go last.
      const free = pool.category === 'occasional' ? poolFreeSpaces([cp], d, fields, ctxNow) : freeIn(occupancy(cp, d, d, ctxNow), pool.id, d, segsOf(gridFor(ctx, [cp]), slotFor(ctx.config, fields)));
      if (free > 0) {
        placed = { id, employeeId: request.employeeId, carParkId: cp, poolId: pool.id, date: d, ...fields, status: 'granted', requestId: request.id, createdAt: ctx.now };
        break;
      }
    }
    // Released spaces last, and only when the car park's daily policy ticks them (11 Dec).
    if (!placed && offer.type === 'occasional' && (offer.process !== 'tieredRound' || (ctx.dailySources?.(carParks[0]) ?? new Set(['released'])).has('released'))) {
      // I10: releases in the site's car parks with no daily round of their own too (a Park and Rail lot).
      const site = ctx.carParks.find((c) => c.id === carParks[0])?.siteId;
      const relCps = offer.type === 'occasional' && site ? dailyReleaseCarParks({ siteId: site, carParkIds: carParks }, ctx) : carParks;
      const rel = [...releases.values()].find((r) => r.date === d && carParks.includes(r.carParkId) && releaseFits(r, fields, ctx.config)) ?? [...releases.values()].find((r) => r.date === d && relCps.includes(r.carParkId) && releaseFits(r, fields, ctx.config));
      if (rel) {
        placed = { id, employeeId: request.employeeId, carParkId: rel.carParkId, date: d, ...fields, status: 'granted', requestId: request.id, createdAt: ctx.now, releaseId: rel.id };
        for (const x of consumeRelease(rel, fields, id, ctx.config)) {
          releases.set(x.id, x);
          changed.set(x.id, x);
        }
      }
    }
    if (placed) {
      bookings.push(placed);
    } else {
      bookings.push({ id, employeeId: request.employeeId, carParkId: carParks[0]!, date: d, ...fields, status: 'waitlisted', requestId: request.id, createdAt: ctx.now });
    }
  }

  const granted = bookings.filter((b) => b.status === 'granted');
  const wait = bookings.filter((b) => b.status === 'waitlisted');
  if (bookings.length === 0) {
    if (waiting) return { request: { ...request, status: 'submitted', history: [...request.history, { at: ctx.now, by: 'system', kind: 'note', text: WAIT_ROUND(dailyTimesAt(ctx, carParks[0]).runsAt).en, sentence: WAIT_ROUND(dailyTimesAt(ctx, carParks[0]).runsAt) }] }, grants: [], bookings: [] };
    const why = refusedFor(reasons);
    return { request: decide(request, ctx.now, 'refused', why), grants: [], bookings: [] };
  }
  // Y1: days in words in every language ("Mon 14 Dec"), never ISO dates; QW11: a charger wish says how it went.
  const days = (b: Booking[], l: Lang) => b.map((x) => inWords(x.date, l, ctx)).join(', ');
  const chargerOf = (l: Lang) => (request.wishes?.ev && granted.length ? ` ${(granted.every((b) => b.id.endsWith(featuredBookingMark('ev'))) ? WITH_CHARGER : granted.some((b) => b.id.endsWith(featuredBookingMark('ev'))) ? SOME_CHARGER : NO_CHARGER)[l]}` : '');
  const sentence: Localized =
    wait.length === 0
      ? each((l) => `${GRANTED[l]}: ${days(granted, l)}.${chargerOf(l)}`)
      : granted.length === 0
        ? FULL
        : each((l) => `${GRANTED[l]}: ${days(granted, l)}. ${FULL[l]} (${days(wait, l)})${chargerOf(l)}`);
  const status = granted.length ? 'granted' : 'waitlisted';
  return { request: decide(request, ctx.now, status, sentence), grants: [], bookings, releases: [...changed.values()] };
}

/**
 * A free day space in these car parks, as a booking takes it: a free space of the `category` pool
 * first, else a holder's release (consumed, so nobody else gets it), else null. Cyprien 14 Dec: never
 * over capacity, whatever path books the day (desk, reception, a report at the gate).
 */
export function freeDaySpace(
  ctx: ProcessContext,
  carParks: string[],
  date: IsoDate,
  fields: Parameters<typeof slotFor>[1],
  category: Parameters<typeof poolsOf>[2],
  bookingId: string,
): { carParkId: string; poolId?: string; releaseId?: string; releases: Release[] } | null {
  for (const cp of carParks) {
    const pool = poolsOf(ctx, [cp], category)[0];
    if (!pool) continue;
    const free = pool.category === 'occasional' ? poolFreeSpaces([cp], date, fields, ctx) : freeIn(occupancy(cp, date, date, ctx), pool.id, date, segsOf(gridFor(ctx, [cp]), slotFor(ctx.config, fields)));
    if (free > 0) return { carParkId: cp, poolId: pool.id, releases: [] };
  }
  if (category !== 'occasional') return null;
  // A release only where the car park has room at all (a closure may leave releases with no space).
  const rel = ctx.releases.find((r) => r.date === date && !r.undoneAt && !r.rebookedBy && carParks.includes(r.carParkId) && releaseFits(r, fields, ctx.config) && freeSpaces([r.carParkId], date, fields, ctx) > 0);
  if (!rel) return null;
  const occ = poolsOf(ctx, [rel.carParkId], category)[0];
  return { carParkId: rel.carParkId, ...(occ ? { poolId: occ.id } : {}), releaseId: rel.id, releases: consumeRelease(rel, fields, bookingId, ctx.config) };
}

/** A day the desk gives by hand (a grant, a day allowed over the quota): `freeDaySpace` for the request, or null (the day waits on the waitlist). */
export function deskDaySpace(
  request: ParkingRequest,
  offer: Offer,
  date: IsoDate,
  ctx: ProcessContext,
  id: string = `B-${request.id}-${date}`,
): { booking: Booking; releases: Release[] } | null {
  const fields = slotFields(ctx.config, slotIdOf(request));
  const carParks = request.carParkId ? [request.carParkId] : offer.carParkIds;
  const got = freeDaySpace(ctx, carParks, date, fields, generalCategory(offer.type), id);
  if (!got) return null;
  const { releases, ...where } = got;
  return { booking: { id, employeeId: request.employeeId, date, ...fields, status: 'granted', requestId: request.id, createdAt: ctx.now, ...where }, releases };
}

// --- Desk review --------------------------------------------------------------------------------

const REVIEW = {
  fr: (d: string) => `Le bureau mobilité examine votre demande d’ici au ${d}.`,
  en: (d: string) => `The mobility desk reviews your request by ${d}.`,
  de: (d: string) => `Das Mobilitätsbüro prüft Ihr Gesuch bis am ${d}.`,
  it: (d: string) => `L’ufficio mobilità esamina la sua richiesta entro il ${d}.`,
};

/** Working days the desk has to answer a request sent for review: the tool default (C1: `CompanyConfig.deskReviewWorkingDays`). */
export const DESK_REVIEW_WORKING_DAYS: number = TOOL_DEFAULTS.deskReviewWorkingDays;

/** The due date of a desk review or check: `deskReviewWorkingDays` working days of the company calendar after today. */
function deskDue(ctx: ProcessContext): IsoDate {
  return workCalendar(ctx.config).add(today(ctx), ctx.config.deskReviewWorkingDays ?? DESK_REVIEW_WORKING_DAYS);
}

/**
 * Desk review: the request goes to the inbox with every reason it is there (manual process, a
 * proof to check, an address that failed to geocode, an appeal) and a due date; the eligibility
 * outcome goes in its history so the desk sees what failed.
 */
export function runDeskReview(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const offer = offerFor(ctx, request);
  const subject = subjectWith(ctx, request);
  const ev = evaluate(offer.eligibility, subject);
  const reasons: InboxReason[] = ['manualProcess'];
  if (request.proofs.some((p) => !p.checkedAt) || ev.needsCheck.length) reasons.push('proofToCheck');
  // 11 Dec (Cyprien): a doubtful home waits for the desk when the offer reads the commute (a failed one always).
  const home = subject.employee.home;
  if (home.quality === 'failed' || (homeToCheck(home) && readsCommute(offer))) reasons.push('addressFailed');
  if (request.appeal) reasons.push('appeal');
  const due = deskDue(ctx);
  // B8 (B6 review): the date in words ("Mon 14 December"), never ISO.
  const sentence = each((l) => REVIEW[l](inWords(due, l, ctx)));
  const next = decide(request, ctx.now, 'needsCheck', sentence, { inbox: [...new Set([...request.inbox, ...reasons])], dueOn: request.dueOn ?? due });
  if (!ev.pass) next.history.push({ at: ctx.now, by: 'system', kind: 'note', text: ev.failing.map((f) => f.en ?? f.fr).join('; ') || 'needs a check', ...(ev.failing.length ? { sentence: each((l) => ev.failing.map((f) => f[l] ?? f.fr).join('; ')) } : {}) });
  return { request: next, grants: [], bookings: [] };
}

// --- Desk checks the document first (R2) -------------------------------------------------------

const CHECK_FIRST = {
  fr: (d: string) => `Le bureau mobilité vérifie votre justificatif d’ici au ${d}, puis accorde la demande.`,
  en: (d: string) => `The mobility desk checks your document by ${d}, then grants the request.`,
  de: (d: string) => `Das Mobilitätsbüro prüft Ihren Beleg bis am ${d} und bewilligt dann das Gesuch.`,
  it: (d: string) => `L’ufficio mobilità verifica il documento entro il ${d}, poi concede la richiesta.`,
};

/**
 * An instant offer whose proof is checked before granting (bike invoice, `proofTiming: before`):
 * eligibility first (refused at once when the rules fail), then the inbox with the document to
 * check and a due date. The desk's "Proof valid" grants it.
 */
export function runCheckFirst(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const offer = offerFor(ctx, request);
  const ev = evaluate(offer.eligibility, subjectWith(ctx, request));
  if (!ev.pass && !ev.needsCheck.length) return { request: decide(request, ctx.now, 'refused', refusedFor(ev.failing)), grants: [], bookings: [] };
  if (offer.type === 'bikeSubsidy') {
    const again = bikeAgain(request, offer, ctx);
    if (again) return again;
  }
  const due = deskDue(ctx);
  const inbox: InboxReason[] = [...new Set([...request.inbox.filter((x) => x !== 'manualProcess'), 'proofToCheck' as const])];
  return { request: decide(request, ctx.now, 'needsCheck', each((l) => CHECK_FIRST[l](due)), { inbox, dueOn: request.dueOn ?? due }), grants: [], bookings: [] };
}

/**
 * Runs a request through the process its route names (`routeOf`): instant (with or without a
 * spot check, carpool after its partners), the desk checking the document first, desk review,
 * first come. Requests for a tiered round are placed in their round by the caller.
 */
export function runRoute(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const offer = offerFor(ctx, request);
  if (offer.type === 'carpool') return runCarpool(request, ctx);
  switch (routeOf(offer)) {
    case 'instant':
    case 'instantSpotCheck':
    case 'partners':
      return runInstant(request, ctx);
    case 'deskChecksFirst':
      return runCheckFirst(request, ctx);
    case 'firstCome':
      return runFirstCome(request, ctx);
    case 'deskReview':
      return runDeskReview(request, ctx);
    case 'round':
    case 'lateWaitlist':
      throw new Error(`${offer.id} is decided in a round: place the request in its round`);
  }
}

// --- Waitlist --------------------------------------------------------------------------------------

function waitOrder(a: ParkingRequest, b: ParkingRequest): number {
  const ra = a.placement && a.placement.tierId === null ? a.placement.rank : Number.POSITIVE_INFINITY;
  const rb = b.placement && b.placement.tierId === null ? b.placement.rank : Number.POSITIVE_INFINITY;
  return ra - rb || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

const PROMOTED = L(
  'Une place s’est libérée : elle est à vous.',
  'A space came free: it is yours.',
  'Ein Platz wurde frei: Er gehört Ihnen.',
  'Si è liberato un posto: è suo.',
);

/**
 * Waitlist promotion when a space frees. With a date (a day released, a booking cancelled): the
 * first waitlisted request for that day and car park whose half days fit gets a booking. Without
 * (a permit returned): the first waitlisted permit request for the car park, in the round's
 * waitlist order, gets a permit from today (or `freed.from`, the day after a leaver's last day,
 * T13) to the end of its period. Requests that are no longer eligible are skipped. Returns null
 * when nobody is waiting.
 */
export function promoteWaitlist(
  freed: { carParkId: string; poolId?: string; date?: IsoDate; part?: DayPart; from?: IsoDate; slotId?: string },
  requests: ParkingRequest[],
  ctx: ProcessContext,
): ProcessResult | null {
  const offers = new Map(ctx.offers.map((o) => [o.id, o]));
  const day = today(ctx);
  const waiting = requests.filter((r) => r.status === 'waitlisted' && (!r.carParkId || r.carParkId === freed.carParkId)).sort(waitOrder);
  for (const r of waiting) {
    const offer = offers.has(r.offerId) ? offerFor(ctx, r) : undefined;
    if (!offer || !offer.carParkIds.includes(freed.carParkId)) continue;
    if (!evaluate(offer.eligibility, subjectWith(ctx, r)).pass) continue;
    if (freed.date) {
      if (!(r.dates ?? []).includes(freed.date)) continue;
      // The waiting request's slot must lie in what was freed (T6).
      if (!slotWithin(ctx.config, r, freed)) continue;
      // ST1: the day's waiting list has closed (slot start, or the company's time the day before): nothing more from it.
      if (waitlistClosed(freed.date, r, ctx.now, ctx.config)) continue;
      if (!withinQuota(offer, ctx, r.employeeId, freed.date, r)) continue;
      const id = `B-${r.id}-${freed.date}`;
      // A released day: link the booking to the release (occupancy, and the credit when the company pays only rebooked days).
      const rel = ctx.releases.find((x) => x.date === freed.date && x.carParkId === freed.carParkId && releaseFits(x, r, ctx.config));
      const pool = rel ? undefined : (freed.poolId ?? poolsOf(ctx, [freed.carParkId], generalCategory(offer.type))[0]?.id);
      const booking: Booking = {
        id,
        employeeId: r.employeeId,
        carParkId: freed.carParkId,
        date: freed.date,
        ...slotFields(ctx.config, slotIdOf(r)),
        status: 'granted',
        requestId: r.id,
        createdAt: ctx.now,
        ...(pool ? { poolId: pool } : {}),
        ...(rel ? { releaseId: rel.id } : {}),
      };
      return { request: decide(r, ctx.now, 'granted', PROMOTED), grants: [], bookings: [booking], releases: rel ? consumeRelease(rel, booking, id, ctx.config) : [] };
    }
    if (offer.type === 'carpool') {
      // A waiting crew takes the freed space with its passengers (K2), from today at the earliest.
      const period = periodOf(r, offer, ctx);
      // From today at the earliest, or the day after a leaver's last day (T13).
      const from = [period.from, day, freed.from ?? day].sort().at(-1)!;
      const crew = r.crewId ? ctx.crews?.find((c) => c.id === r.crewId) : undefined;
      if (!crew || !aboard(crew).length || from > period.to) continue;
      const pool = freed.poolId ?? poolsOf(ctx, [freed.carParkId], 'carpool')[0]?.id ?? poolsOf(ctx, [freed.carParkId], 'yearly')[0]?.id;
      const res = grantCrew(r, offer, crew, { id: `G-${r.id}-w`, from, to: period.to, carParkId: freed.carParkId, ...(pool ? { poolId: pool } : {}) }, ctx);
      return { ...res, request: decide(r, ctx.now, 'granted', PROMOTED) };
    }
    if (offer.type !== 'yearlyPermit' && offer.type !== 'monthlyPermit') continue;
    const period = periodOf(r, offer, ctx);
    const from = [period.from, day, freed.from ?? day].sort().at(-1)!;
    if (from > period.to) continue;
    const pool = freed.poolId ?? poolsOf(ctx, [freed.carParkId], 'yearly')[0]?.id;
    const price = priceFor(offer, freed.carParkId);
    const grant: Grant = {
      id: `G-${r.id}-w`,
      requestId: r.id,
      employeeId: r.employeeId,
      offerId: offer.id,
      kind: 'permit',
      carParkId: freed.carParkId,
      from,
      to: period.to,
      ...(pool ? { poolId: pool } : {}),
      ...(price !== undefined ? { priceChf: chf(price) } : {}),
    };
    const ended = giveUp(r.employeeId, offer, from, period.to, ctx);
    return { request: decide(r, ctx.now, 'granted', from > day ? promotedFromSentence(from) : PROMOTED), grants: [grant], bookings: [], ...(ended.length ? { ended } : {}) };
  }
  return null;
}
