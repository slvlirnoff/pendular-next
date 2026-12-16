/**
 * Sites across offers, rounds and requests (Cyprien, 10 Dec). The site is the boundary for anything
 * that hands out a space:
 * - an employee only asks for, books or is placed in car parks of their own site;
 * - an offer decided by a yearly round belongs to one site (its tiers, capacity, price and calendar
 *   are that site's): one yearly permit offer per site;
 * - a round belongs to one site and covers the car parks its offer lists there (one yearly round per
 *   site and year, one daily round per car park and day).
 * Day offers (occasional, visitor, release), the monthly permit and subsidies may list several sites:
 * each employee sees the car parks of their own site only.
 */
import type { CarPark, CarParkId, Offer, Round, SiteId } from './types.js';

type Parks = Pick<CarPark, 'id' | 'siteId'>[];

/** Offers asked for by the day (a date, not a period): occasional, visitor and the motorbike day ticket. */
export function isDayOffer(o: Pick<Offer, 'type'>): boolean {
  return o.type === 'occasional' || o.type === 'visitor' || o.type === 'motorbike';
}

/** The motorbike day ticket needs a motorbike declared (Me, Vehicles). */
export function hasMotorbike(e: { vehicles?: { kind: string }[] }): boolean {
  return (e.vehicles ?? []).some((v) => v.kind === 'motorbike');
}

/** The site of a car park, if known. */
export function siteOfCarPark(carParkId: CarParkId | undefined, carParks: Parks): SiteId | undefined {
  return carParkId ? carParks.find((c) => c.id === carParkId)?.siteId : undefined;
}

/** Visitor spaces stay open at every site of the offer (Cyprien, 10 Dec): a host books a guest where the guest goes. */
export function anySiteOffer(o: Pick<Offer, 'type'>): boolean {
  // JM task 2 (O4): a work day may be at a car park of any site.
  return o.type === 'visitor' || o.type === 'workDay';
}

/** The car parks an offer lists at one site. */
export function offerCarParksAt(offer: Pick<Offer, 'carParkIds'>, siteId: SiteId, carParks: Parks): CarParkId[] {
  return offer.carParkIds.filter((id) => siteOfCarPark(id, carParks) === siteId);
}

/** Whether people of a site can ask for the offer: it lists the site, and a car park there when it hands out spaces. */
export function offerAtSite(offer: Pick<Offer, 'siteIds' | 'carParkIds'>, siteId: SiteId, carParks: Parks): boolean {
  if (!offer.siteIds.includes(siteId)) return false;
  return !offer.carParkIds.length || offerCarParksAt(offer, siteId, carParks).length > 0;
}

/** An offer decided by a yearly round: one site only. */
export function oneSiteOffer(offer: Pick<Offer, 'process' | 'calendar' | 'type'>): boolean {
  return offer.process === 'tieredRound' && offer.calendar.period !== 'day';
}

/**
 * The offer as one employee sees it: the car parks (and car park prices) of their own site only.
 * Desk screens keep the whole offer.
 */
export function offerForSite<O extends Pick<Offer, 'carParkIds' | 'price' | 'type'>>(offer: O, siteId: SiteId, carParks: Parks): O {
  if (anySiteOffer(offer)) return offer;
  const carParkIds = offerCarParksAt(offer, siteId, carParks);
  if (carParkIds.length === offer.carParkIds.length) return offer;
  const byCarPark = offer.price?.byCarPark ? Object.fromEntries(Object.entries(offer.price.byCarPark).filter(([id]) => carParkIds.includes(id))) : undefined;
  return { ...offer, carParkIds, ...(offer.price ? { price: { ...offer.price, ...(byCarPark ? { byCarPark } : {}) } } : {}) };
}

/** What is wrong with an offer's sites and car parks (offer editor, onboarding check). English. */
export function offerSiteProblems(offer: Pick<Offer, 'siteIds' | 'carParkIds' | 'process' | 'calendar' | 'type'>, carParks: Parks): string[] {
  const out: string[] = [];
  if (oneSiteOffer(offer) && offer.siteIds.length > 1) out.push('an offer decided by a yearly round covers one site: make one offer per site');
  for (const id of offer.carParkIds) {
    const s = siteOfCarPark(id, carParks);
    if (s && !offer.siteIds.includes(s)) out.push(`car park ${id} is not at a site of this offer`);
  }
  return out;
}

/** The site of a round: its own, else the site of its first car park (older data). */
export function roundSite(round: Pick<Round, 'siteId' | 'carParkIds'>, carParks: Parks): SiteId | undefined {
  return round.siteId ?? siteOfCarPark(round.carParkIds[0], carParks);
}

/**
 * Which of these yearly rounds takes a period starting on `from` (to `to`, else a year): the one
 * covering `from`; else (B1, Y13: a round set up late, or whose dates the desk moved) the first one
 * starting after `from` that the period reaches.
 */
export function roundForPeriod<R extends Pick<Round, 'covers'>>(rounds: R[], from: string, to?: string): R | undefined {
  const covering = rounds.find((x) => x.covers.from <= from && x.covers.to >= from);
  if (covering) return covering;
  const until = to ?? `${String(Number(from.slice(0, 4)) + 1).padStart(4, '0')}${from.slice(4)}`;
  return rounds.filter((x) => x.covers.from > from && x.covers.from <= until).sort((a, b) => a.covers.from.localeCompare(b.covers.from))[0];
}

/** The yearly round of an offer at a site that takes a period starting on a date (`roundForPeriod`). */
export function yearlyRoundAt<R extends Pick<Round, 'kind' | 'offerId' | 'siteId' | 'carParkIds' | 'covers'>>(rounds: R[], offerId: string, siteId: SiteId, from: string, carParks: Parks, to?: string): R | undefined {
  return roundForPeriod(
    rounds.filter((x) => x.kind === 'yearly' && x.offerId === offerId && roundSite(x, carParks) === siteId),
    from,
    to,
  );
}
