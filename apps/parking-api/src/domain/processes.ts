/**
 * Stand-in processes until the allocation engine (W2) writes them: instant, first come first
 * served, desk review, and the exclusivity check. Same signatures as packages/parking.
 */
import type { ProcessContext, ProcessResult } from '@pareto/parking';
import type { Booking, DayPart, ExclusivityGroup, Grant, IsoDate, Localized, Offer, ParkingRequest } from '@pareto/parking/types';
import { L, addDays, hash, localDate, round2 } from '../util.js';
import { localEvaluate } from './rules.js';
import { activeOn } from './occupancy.js';
import { placeBooking } from './rounds.js';

const decided = (r: ParkingRequest, ctx: ProcessContext, outcome: 'granted' | 'refused' | 'waitlisted' | 'needsCheck', sentence: Localized, inbox: ParkingRequest['inbox'] = []): ParkingRequest => ({
  ...r,
  status: outcome,
  inbox,
  decision: { at: ctx.now, by: 'system', outcome, sentence },
  history: [...r.history, { at: ctx.now, by: 'system', kind: 'decided', status: outcome, text: sentence.en ?? sentence.fr }],
});

/** The period a grant covers when the request names none: from today to the end of the year. */
function periodOf(r: ParkingRequest, ctx: ProcessContext): { from: IsoDate; to: IsoDate } {
  if (r.period) return r.period;
  const today = localDate(ctx.now);
  return { from: today, to: `${today.slice(0, 4)}-12-31` };
}

/** Rules and proofs first: a refusal with its reasons, or the desk when something needs a look. */
function screen(r: ParkingRequest, offer: Offer, ctx: ProcessContext): ParkingRequest | null {
  const subject = ctx.subject(r.employeeId);
  const out = localEvaluate(offer.eligibility, subject);
  if (!out.pass && out.needsCheck.length) return decided(r, ctx, 'needsCheck', L('Waiting for the mobility desk to check your declaration.', 'En attente de la vérification de votre déclaration par le bureau de la mobilité.'), ['proofToCheck']);
  if (!out.pass) {
    const why = out.failing.map((f) => f.en ?? f.fr).join('; ');
    const pourquoi = out.failing.map((f) => f.fr).join(' ; ');
    return decided(r, ctx, 'refused', L(`Not granted: ${why}.`, `Pas accordé : ${pourquoi}.`));
  }
  // A purchase is paid once its invoice is checked; a pass is granted on upload and spot-checked.
  if (offer.documents.length && !r.proofs.some((p) => p.ok) && (offer.subsidy?.per === 'purchase' || !r.proofs.length)) {
    return decided(r, ctx, 'needsCheck', L('Waiting for the mobility desk to check your document.', 'En attente de la vérification de votre document par le bureau de la mobilité.'), ['proofToCheck']);
  }
  return null;
}

export function localRunInstant(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const offer = ctx.offers.find((o) => o.id === request.offerId)!;
  const partners = request.carpool?.partners ?? [];
  if (offer.type === 'carpool' && (!partners.length || partners.some((p) => !p.confirmed))) {
    const n = partners.filter((p) => p.confirmed).length;
    return { request: decided(request, ctx, 'needsCheck', L(`Waiting for your partners: ${n} of ${partners.length} confirmed.`, `En attente de vos partenaires : ${n} sur ${partners.length} ont confirmé.`), ['carpoolPartner']), grants: [], bookings: [] };
  }
  const held = screen(request, offer, ctx);
  if (held) return { request: held, grants: [], bookings: [] };
  const period = periodOf(request, ctx);
  const base = { id: `G-${request.id}`, requestId: request.id, employeeId: request.employeeId, offerId: offer.id, from: period.from, to: period.to };
  const grants: Grant[] = [];
  let sentence = L('Granted.', 'Accordé.');
  switch (offer.type) {
    case 'ptSubsidy': {
      const pass = ctx.subject(request.employeeId).commute?.modes.pt?.yearlyChf ?? 0;
      const pctShare = offer.subsidy?.pct ?? ctx.settings.ptSubsidyPct;
      const cap = offer.subsidy?.capChf ?? ctx.settings.ptSubsidyCapChf;
      const chf = Math.min(cap, round2((pass * pctShare) / 100));
      grants.push({ ...base, kind: 'subsidy', subsidyChf: chf });
      sentence = L(`Granted: CHF ${chf} a year towards your pass.`, `Accordé : CHF ${chf} par an pour votre abonnement.`);
      break;
    }
    case 'bikeSubsidy': {
      const chf = offer.subsidy?.fixedChf ?? offer.subsidy?.capChf ?? 0;
      const to = addDays(addDays(period.from, 365 * (offer.subsidy?.everyYears ?? 1)), -1);
      grants.push({ ...base, kind: 'subsidy', to, subsidyChf: chf });
      sentence = L(`Granted: up to CHF ${chf}.`, `Accordé : jusqu’à CHF ${chf}.`);
      break;
    }
    case 'mobilityBudget': {
      const chf = offer.subsidy?.fixedChf ?? 0;
      grants.push({ ...base, kind: 'budget', subsidyChf: chf });
      sentence = L(`Granted: CHF ${chf} a year.`, `Accordé : CHF ${chf} par an.`);
      break;
    }
    case 'carpool': {
      const crew = [request.employeeId, ...partners.map((p) => p.employeeId)];
      const carParkId = request.carParkId ?? offer.carParkIds[0];
      const pool = ctx.pools.find((p) => p.carParkId === carParkId && p.category === 'carpool');
      const price = offer.price ? (carParkId ? offer.price.byCarPark?.[carParkId] : undefined) ?? offer.price.chf : undefined;
      for (const emp of crew) grants.push({ ...base, id: `G-${request.id}-${emp}`, employeeId: emp, kind: 'carpoolPermit', ...(carParkId ? { carParkId } : {}), ...(pool ? { poolId: pool.id } : {}), crew, ...(price !== undefined ? { priceChf: round2(price / crew.length) } : {}) });
      sentence = L(`Granted: one space for your crew of ${crew.length}.`, `Accordé : une place pour votre équipage de ${crew.length}.`);
      break;
    }
    default: {
      const kind: Grant['kind'] = offer.type === 'yearlyPermit' || offer.type === 'monthlyPermit' ? 'permit' : 'subsidy';
      grants.push({ ...base, kind, ...(request.carParkId ? { carParkId: request.carParkId } : {}) });
    }
  }
  // One in five passes granted on an unchecked receipt goes to the desk for a look (guess).
  const spot = offer.documents.length && !request.proofs.some((p) => p.ok) && hash(request.id) % 5 === 0;
  return { request: decided(request, ctx, 'granted', sentence, spot ? ['spotCheck'] : []), grants, bookings: [] };
}

export function localRunFirstCome(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const offer = ctx.offers.find((o) => o.id === request.offerId)!;
  const held = screen(request, offer, ctx);
  if (held) return { request: held, grants: [], bookings: [] };
  const carParkId = request.carParkId ?? offer.carParkIds[0]!;
  if (request.dates?.length) {
    const taken = new Set<string>();
    const bookings: Booking[] = request.dates.map((date, i) =>
      placeBooking({ id: `B-${request.id}-${i + 1}`, employeeId: request.employeeId, carParkId, date, part: (request.part ?? 'full') as DayPart, status: 'granted', requestId: request.id, createdAt: ctx.now, ...(offer.type === 'visitor' ? { visitor: 'visitor' } : {}) }, undefined, ctx, taken),
    );
    const ok = bookings.filter((b) => b.status === 'granted').length;
    const sentence = ok === bookings.length ? L('Granted.', 'Accordé.') : ok ? L(`Granted for ${ok} of ${bookings.length} days; the others are on the waitlist.`, `Accordé pour ${ok} jours sur ${bookings.length} ; les autres sont en liste d’attente.`) : L('No space left: on the waitlist.', 'Plus de place : en liste d’attente.');
    return { request: decided(request, ctx, ok ? 'granted' : 'waitlisted', sentence), grants: [], bookings };
  }
  // A permit for a period: a space of the yearly pool nobody holds over the whole period.
  const period = periodOf(request, ctx);
  const pool = ctx.pools.find((p) => p.carParkId === carParkId && p.category === 'yearly');
  const held2 = pool ? ctx.grants.filter((g) => g.poolId === pool.id && (activeOn(g, period.from) || activeOn(g, period.to))).length : Infinity;
  if (!pool || held2 >= pool.spaces) return { request: decided(request, ctx, 'waitlisted', L('No space left: on the waitlist.', 'Plus de place : en liste d’attente.')), grants: [], bookings: [] };
  const price = offer.price ? offer.price.byCarPark?.[carParkId] ?? offer.price.chf : undefined;
  return {
    request: decided(request, ctx, 'granted', L('Granted.', 'Accordé.')),
    grants: [{ id: `G-${request.id}`, requestId: request.id, employeeId: request.employeeId, offerId: offer.id, kind: 'permit', carParkId, poolId: pool.id, from: period.from, to: period.to, ...(price !== undefined ? { priceChf: price } : {}) }],
    bookings: [],
  };
}

export function localRunDeskReview(request: ParkingRequest, ctx: ProcessContext): ProcessResult {
  const inbox: ParkingRequest['inbox'] = request.proofs.length ? ['manualProcess', 'proofToCheck'] : ['manualProcess'];
  return { request: decided(request, ctx, 'needsCheck', L('Waiting for the mobility desk.', 'En attente du bureau de la mobilité.'), inbox), grants: [], bookings: [] };
}

const overlaps = (a: { from: IsoDate; to: IsoDate }, b: { from: IsoDate; to: IsoDate }) => a.from <= b.to && b.from <= a.to;
const monthsOverlap = (a: { from: IsoDate; to: IsoDate }, b: { from: IsoDate; to: IsoDate }) => a.from.slice(0, 7) <= b.to.slice(0, 7) && b.from.slice(0, 7) <= a.to.slice(0, 7);

export function localExclusivityConflicts(
  offer: Offer,
  groups: ExclusivityGroup[],
  grants: Grant[],
  requests: ParkingRequest[],
  period: { from: IsoDate; to: IsoDate },
): { offerId: string; grantId?: string; requestId?: string; sentence: Localized }[] {
  const out: { offerId: string; grantId?: string; requestId?: string; sentence: Localized }[] = [];
  for (const g of groups.filter((x) => x.offerIds.includes(offer.id))) {
    const others = new Set(g.offerIds.filter((x) => x !== offer.id));
    const test = g.rule === 'oneOf' ? overlaps : monthsOverlap;
    for (const gr of grants) {
      if (!others.has(gr.offerId) || gr.endedOn || !test(gr, period)) continue;
      out.push({ offerId: gr.offerId, grantId: gr.id, sentence: g.rule === 'oneOf' ? L(`You give up what you hold now (${g.name.en ?? g.name.fr}: one of them).`, `Vous renoncez à ce que vous avez (${g.name.fr} : un seul).`) : L('Not in the same month as what you hold now.', 'Pas le même mois que ce que vous avez.') });
    }
    for (const r of requests) {
      if (!others.has(r.offerId) || !['submitted', 'needsCheck', 'waitlisted'].includes(r.status)) continue;
      out.push({ offerId: r.offerId, requestId: r.id, sentence: L('Your other request in the same group is cancelled if this one is granted.', 'Votre autre demande du même groupe est annulée si celle-ci est accordée.') });
    }
  }
  return out;
}
