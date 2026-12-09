/**
 * Where a request goes (R2): one function, used by the API's submit, by the desk's fixAddress and
 * by the mock (fixture API), so the form, the confirmation and the card say the same thing about
 * what happens next. From the offer's process and proof timing, and the request's state.
 */
import type { IsoDate, Offer, ParkingRequest, Proof, ProofItem, Round } from '../types.js';
import { addDays, addYears } from './dates.js';

/**
 * Where a request goes, or where it stands while open:
 * - round: waits for its allocation round (tiered); lateWaitlist: the round closed, end of the waitlist
 * - firstCome: granted in order of arrival while spaces last, else the waitlist
 * - instant: granted at once if the rules fit
 * - instantSpotCheck: granted at once; the desk may check the receipt afterwards (PT pass)
 * - deskChecksFirst: the desk checks the document, then grants (bike invoice)
 * - deskReview: the desk decides (manual process)
 * - partners: carpool partners confirm first, then it is granted at once if the rules fit
 */
export type RouteKind = 'round' | 'lateWaitlist' | 'firstCome' | 'instant' | 'instantSpotCheck' | 'deskChecksFirst' | 'deskReview' | 'partners';

/** Whether the desk checks an offer's documents before granting, or spot-checks them after. */
export type ProofTiming = 'before' | 'after';

/**
 * The offer's proof timing. X0 adds `Offer.proofTiming`; until then: a bike invoice is checked
 * before granting (one-off, amounts vary; Cyprien, Q2), other documents (PT receipt) after.
 */
export function proofTimingOf(offer: Pick<Offer, 'documents'> & { proofTiming?: ProofTiming }): ProofTiming {
  if (offer.proofTiming === 'before' || offer.proofTiming === 'after') return offer.proofTiming;
  return offer.documents.includes('bikeInvoice') ? 'before' : 'after';
}

type RouteState = Pick<ParkingRequest, 'status' | 'inbox'> & Partial<Pick<ParkingRequest, 'late' | 'carpool' | 'roundId'>>;

/**
 * Where a request for this offer goes. Without a request: what the form promises. With one: where
 * it stands now (an open request waiting on partners, a document or the desk).
 */
export function routeOf(offer: Pick<Offer, 'type' | 'process' | 'documents'> & { proofTiming?: ProofTiming }, r?: RouteState): RouteKind {
  if (r) {
    if (r.inbox.includes('carpoolPartner') || r.carpool?.partners.some((p) => !p.confirmed && !p.declinedAt)) return 'partners';
    if (offer.process !== 'tieredRound' && (r.inbox.includes('proofToCheck') || r.inbox.includes('addressFailed'))) return 'deskChecksFirst';
    if (r.inbox.includes('manualProcess')) return 'deskReview';
    if (r.late) return 'lateWaitlist';
  }
  switch (offer.process) {
    case 'tieredRound':
      return 'round';
    case 'firstCome':
      return 'firstCome';
    case 'deskReview':
      return 'deskReview';
    case 'instant':
      if (offer.type === 'carpool') return 'partners';
      if (!offer.documents.length) return 'instant';
      return proofTimingOf(offer) === 'before' ? 'deskChecksFirst' : 'instantSpotCheck';
  }
}

/** The yearly round a request of a tiered offer belongs to: its own, else the one covering its period at its car park. */
export function roundOf(r: Pick<ParkingRequest, 'offerId' | 'roundId' | 'carParkId' | 'period'>, rounds: Round[]): Round | undefined {
  if (r.roundId) return rounds.find((x) => x.id === r.roundId);
  const from = r.period?.from;
  return rounds.find((x) => x.kind === 'yearly' && x.offerId === r.offerId && (!r.carParkId || x.carParkIds.includes(r.carParkId)) && !!from && x.covers.from <= from && x.covers.to >= from);
}

/**
 * Back to its round (fixAddress, a proof checked): an unpublished round takes it again with its
 * original submission date, so it is late only if it was sent after the round closed. A published
 * round cannot take it: null (the desk decides it).
 */
export function backToRound(r: ParkingRequest, rounds: Round[]): ParkingRequest | null {
  const round = roundOf(r, rounds);
  if (!round || round.status === 'published') return null;
  const late = Date.parse(r.createdAt) > Date.parse(round.closesAt);
  const { late: _old, ...rest } = r;
  return { ...rest, roundId: round.id, status: r.inbox.length ? 'needsCheck' : 'submitted', ...(late ? { late: true } : {}) };
}

/**
 * Per item caps of the bike subsidy, from its description ("CHF 300 for a bike, 600 for an
 * e-bike"); the offer data only has the overall cap. A guess until offers carry per-item caps.
 */
export const BIKE_ITEM_CAP: Partial<Record<ProofItem, number>> = { bike: 300 };

/** The cap of a subsidy for an item (bike, e-bike), else the offer's cap. */
export function itemCapOf(offer: Pick<Offer, 'type' | 'subsidy'>, item: ProofItem | undefined): number | undefined {
  const own = offer.type === 'bikeSubsidy' && item ? BIKE_ITEM_CAP[item] : undefined;
  return own ?? offer.subsidy?.capChf;
}

/**
 * The period a one-off subsidy covers: from the invoice date for `everyYears` years (bike: three
 * years from the invoice), else from today.
 */
export function oneOffPeriod(offer: Pick<Offer, 'subsidy'>, invoiceDate: IsoDate | undefined, today: IsoDate): { from: IsoDate; to: IsoDate } {
  const from = invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate) ? invoiceDate : today;
  return { from, to: addDays(addYears(from, offer.subsidy?.everyYears ?? 1), -1) };
}

/** The invoice of a bike subsidy request, when there is one. */
export const invoiceOf = (proofs: Pick<Proof, 'kind' | 'documentDate' | 'item' | 'amountChf'>[]) => proofs.find((p) => p.kind === 'bikeInvoice');

/**
 * The last day a withdrawn or refused grant is held (A9-04): the day the desk decides (or picks),
 * never before the grant starts. A grant that has not started yet ends the day before it would
 * have started (never held).
 */
export function lastDayHeld(grant: { from: IsoDate }, decidedOn: IsoDate, picked?: IsoDate): IsoDate {
  const day = picked && picked > decidedOn ? picked : decidedOn;
  if (grant.from > day) return addDays(grant.from, -1);
  return day;
}
