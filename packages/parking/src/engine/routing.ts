/**
 * Where a request goes (R2): one function, used by the API's submit, by the desk's fixAddress and
 * by the mock (fixture API), so the form, the confirmation and the card say the same thing about
 * what happens next. From the offer's process and proof timing, and the request's state.
 */
import type { CarPark, IsoDate, Offer, ParkingRequest, Proof, ProofItem, Round } from '../types.js';
import { addDays, addYears } from './dates.js';
import { proofTimingOf } from '../config.js';
import { roundForPeriod, roundSite, siteOfCarPark } from '../sites.js';

/**
 * Where a request goes, or where it stands while open:
 * - round: waits for its allocation round (tiered); lateWaitlist: the round closed, end of the waitlist
 * - firstCome: granted in order of arrival while spaces last, else the waitlist
 * - instant: granted at once if the rules fit
 * - instantSpotCheck: granted at once; the desk may check the receipt afterwards (PT pass)
 * - deskChecksFirst: the desk checks the document, then grants (bike invoice)
 * - deskReview: the desk decides (manual process)
 * - partners: a carpool permit waits for one passenger to confirm, then takes a free space or the waitlist (K2)
 */
export type RouteKind = 'round' | 'lateWaitlist' | 'firstCome' | 'instant' | 'instantSpotCheck' | 'deskChecksFirst' | 'deskReview' | 'partners';

/** Whether the desk checks an offer's documents before granting, or spot-checks them after (`Offer.proofTiming`, X0). */
export type ProofTiming = NonNullable<Offer['proofTiming']>;

type RouteState = Pick<ParkingRequest, 'status' | 'inbox'> & Partial<Pick<ParkingRequest, 'late' | 'roundId' | 'crewId'>>;

/**
 * Where a request for this offer goes. Without a request: what the form promises. With one: where
 * it stands now (an open request waiting on partners, a document or the desk).
 */
export function routeOf(offer: Pick<Offer, 'type' | 'process' | 'documents' | 'proofTiming'>, r?: RouteState): RouteKind {
  if (r) {
    // A K2 crew request waits on its crew (inbox carpoolPartner).
    if (r.inbox.includes('carpoolPartner')) return 'partners';
    if (offer.process !== 'tieredRound' && (r.inbox.includes('proofToCheck') || r.inbox.includes('addressFailed'))) return 'deskChecksFirst';
    if (r.inbox.includes('manualProcess')) return 'deskReview';
    if (r.late) return 'lateWaitlist';
  }
  if (offer.type === 'carpool' && offer.process !== 'tieredRound') return 'partners';
  switch (offer.process) {
    case 'tieredRound':
      return 'round';
    case 'firstCome':
      return 'firstCome';
    case 'deskReview':
      return 'deskReview';
    case 'instant':
      if (!offer.documents.length) return 'instant';
      return proofTimingOf(offer) === 'before' ? 'deskChecksFirst' : 'instantSpotCheck';
  }
}

/**
 * The yearly round a request of a tiered offer belongs to: its own, else the one taking its period
 * at its car park (`roundForPeriod`: the round covering its start, else, B1 Y13, the next one its
 * period reaches, for a request whose start is before the round's first day).
 */
export function roundOf(r: Pick<ParkingRequest, 'offerId' | 'roundId' | 'carParkId' | 'period'>, rounds: Round[]): Round | undefined {
  if (r.roundId) return rounds.find((x) => x.id === r.roundId);
  if (!r.period?.from) return undefined;
  return roundForPeriod(
    rounds.filter((x) => x.kind === 'yearly' && x.offerId === r.offerId && (!r.carParkId || x.carParkIds.includes(r.carParkId))),
    r.period.from,
    r.period.to,
  );
}

/**
 * B1 (Y13): requests that wait for a round (`awaitsRound`, asked before any round of their site
 * took their period) and that this round takes: offer, site and period. Returns them joined to it.
 * A published round takes none (the desk decides those).
 */
export function pullIntoRound(round: Round, requests: readonly ParkingRequest[], carParks: Pick<CarPark, 'id' | 'siteId'>[]): ParkingRequest[] {
  if (round.kind !== 'yearly' || round.status === 'published') return [];
  const site = roundSite(round, carParks);
  const out: ParkingRequest[] = [];
  for (const r of requests) {
    if (!r.awaitsRound || r.roundId || r.offerId !== round.offerId || !r.period) continue;
    if (r.status !== 'submitted' && r.status !== 'needsCheck') continue;
    if (r.carParkId && !round.carParkIds.includes(r.carParkId) && siteOfCarPark(r.carParkId, carParks) !== site) continue;
    if (!roundForPeriod([round], r.period.from, r.period.to)) continue;
    const { awaitsRound: _w, ...rest } = r;
    out.push({ ...rest, roundId: round.id });
  }
  return out;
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
 * The cap of a subsidy for an item (bike, e-bike): the offer's `subsidy.itemCaps` (C1, "CHF 300
 * for a bike"), else its overall cap.
 */
export function itemCapOf(offer: Pick<Offer, 'type' | 'subsidy'>, item: ProofItem | undefined): number | undefined {
  const own = item ? offer.subsidy?.itemCaps?.[item] : undefined;
  return own ?? offer.subsidy?.capChf;
}

/**
 * The period of a one-off subsidy (bike): `everyYears` years from the day it is decided (Cyprien 13 Dec).
 * The invoice may be older; its date is a fact the desk checks, it does not move the start, so a
 * subsidy never lands in a payroll month that has already closed.
 */
export function oneOffPeriod(offer: Pick<Offer, 'subsidy'>, startOn: IsoDate): { from: IsoDate; to: IsoDate } {
  return { from: startOn, to: addDays(addYears(startOn, offer.subsidy?.everyYears ?? 1), -1) };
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
