import { hasOnDemand, ticketUrl, type TripEnds } from '@pareto/paths/ticket';
import { trainPayers, travellersOf } from '@pareto/paths/options';
import type { Trip, TripFare } from '@pareto/paths/types';
import { CONFIG } from '../config.js';
import type { K } from '../i18n/index.js';
import { shuttleFare, type Group } from './flex.js';
import { isRide } from './mapdata.js';

/** Where "Book" goes for a trip, and how it opens. Null: no shop for it (no ride, a cancelled one, no shop set). */
export interface BookLink {
  href: string;
  /** The shop on this site (Plaza around Paths) opens in place; another site in a new tab. */
  target: '_self' | '_blank';
  /** The words of the button: a shuttle alone, train and shuttle, or a ticket. */
  label: K;
}

/** Whether an address is on this site: the basket of Plaza, served beside Paths. */
export function onThisSite(href: string): boolean {
  try {
    return new URL(href, location.href).origin === location.origin;
  } catch {
    return false;
  }
}

/**
 * What the shop sells of a trip: the whole trip, its trains alone, or nothing. Paths on its own
 * hands any trip to its ticket shop. Plaza sells shuttles only in its zones (CONFIG.shopZones,
 * mybuxi Gotthard), with the trains and buses around them; elsewhere it sells trains only: a
 * shuttle of another zone is left out ("Book the train"), and a trip that takes a bus, a tram,
 * a boat or a cable car there has no Book button.
 */
export function shopSells(trip: Trip): 'all' | 'trains' | null {
  if (!CONFIG.shopUrl) return 'all';
  const rides = trip.legs.filter(isRide);
  const shuttles = rides.filter((l) => l.mode === 'onDemand');
  if (shuttles.length && shuttles.every((l) => !!l.onDemand && CONFIG.shopZones.includes(l.onDemand.zone))) return 'all';
  const others = rides.filter((l) => l.mode !== 'onDemand');
  if (!others.length || !others.every((l) => l.mode === 'rail')) return null;
  return shuttles.length ? 'trains' : 'all';
}

const trainsOf = (trip: Trip): Trip => ({ ...trip, legs: trip.legs.filter((l) => l.mode !== 'onDemand') });

export function bookLink(trip: Trip, lang: string, group: Group, ends?: TripEnds): BookLink | null {
  if (trip.legs.some((l) => l.cancelled)) return null;
  const sells = shopSells(trip);
  if (!sells) return null;
  // The trains alone: the shuttle of a zone the shop does not serve is booked with its operator.
  const sold = sells === 'trains' ? trainsOf(trip) : trip;
  const href = ticketUrl(CONFIG.ticketUrl, sold, lang, undefined, travellersOf(group), ends);
  if (!href) return null;
  const rides = sold.legs.filter(isRide);
  const label: K = sells === 'trains' ? 'p.trip.bookTrain' : !hasOnDemand(sold) ? 'p.trip.ticket' : rides.every((l) => l.mode === 'onDemand') ? 'p.trip.bookShuttle' : 'p.trip.bookAll';
  return { href, target: onThisSite(href) ? '_self' : '_blank', label };
}

/**
 * What the whole trip costs the group, when it is known: the train's price (half fare, second
 * class) and the shuttles'. Undefined while a price is still asked or where one part has none.
 */
export function tripTotal(whole: Trip, group: Group, fare: TripFare | null | undefined): number | undefined {
  // Where the shop sells the trains alone, the price is theirs.
  const trip = shopSells(whole) === 'trains' ? trainsOf(whole) : whole;
  const train = fare?.second ? fare.second.chf * trainPayers(group) : undefined;
  const shuttle = shuttleFare(trip, group);
  // A shuttle without a known fare: no total (the train's price alone would say too little).
  if (shuttle === null && trip.legs.some((l) => l.mode === 'onDemand')) return undefined;
  const trainRides = trip.legs.some((l) => isRide(l) && l.mode !== 'onDemand');
  if (shuttle !== null) return trainRides ? (train !== undefined ? train + shuttle : undefined) : shuttle;
  return train;
}
