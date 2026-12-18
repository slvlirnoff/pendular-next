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
 * What the shop sells of a trip: the whole trip, or its public transport without the shuttle.
 * Paths on its own hands any trip to its ticket shop. Plaza sells all public transport (trains,
 * buses, trams, boats, cable cars: one SBB ticket), and shuttles only in its zones
 * (CONFIG.shopZones, mybuxi Gotthard). A shuttle of another zone is not in the shop: the trip's
 * public transport is booked without it ("Book the public transport"), the shuttle with its
 * operator. Null: nothing the shop sells (a shuttle of another zone alone).
 */
export function shopSells(trip: Trip): 'all' | 'transit' | null {
  if (!CONFIG.shopUrl) return 'all';
  const rides = trip.legs.filter(isRide);
  const foreign = rides.some((l) => l.mode === 'onDemand' && !(l.onDemand && CONFIG.shopZones.includes(l.onDemand.zone)));
  if (!foreign) return 'all';
  return rides.some((l) => l.mode !== 'onDemand') ? 'transit' : null;
}

/** The shop sells rides of this on-demand zone ("Book a ride"): Paths on its own, any zone. */
export const shopRides = (zone: string) => !CONFIG.shopUrl || CONFIG.shopZones.includes(zone);

/** Plaza sells this zone's rides with the trip: the operator's own booking page is not offered (Paths on its own: never). */
export const shopSellsZone = (zone: string) => !!CONFIG.shopUrl && CONFIG.shopZones.includes(zone);

const transitOf = (trip: Trip): Trip => ({ ...trip, legs: trip.legs.filter((l) => l.mode !== 'onDemand') });

export function bookLink(trip: Trip, lang: string, group: Group, ends?: TripEnds): BookLink | null {
  if (trip.legs.some((l) => l.cancelled)) return null;
  const sells = shopSells(trip);
  if (!sells) return null;
  // Without the shuttle of a zone the shop does not serve: that one is booked with its operator.
  const sold = sells === 'transit' ? transitOf(trip) : trip;
  const href = ticketUrl(CONFIG.ticketUrl, sold, lang, undefined, travellersOf(group), ends);
  if (!href) return null;
  const rides = sold.legs.filter(isRide);
  const label: K = sells === 'transit' ? 'p.trip.bookTransit' : !hasOnDemand(sold) ? 'p.trip.ticket' : rides.every((l) => l.mode === 'onDemand') ? 'p.trip.bookShuttle' : 'p.trip.bookAll';
  return { href, target: onThisSite(href) ? '_self' : '_blank', label };
}

/**
 * What the whole trip costs the group, when it is known: the train's price (half fare, second
 * class) and the shuttles'. Undefined while a price is still asked or where one part has none.
 */
export function tripTotal(whole: Trip, group: Group, fare: TripFare | null | undefined): number | undefined {
  // Where the shop sells the public transport alone, the price is its.
  const trip = shopSells(whole) === 'transit' ? transitOf(whole) : whole;
  const train = fare?.second ? fare.second.chf * trainPayers(group) : undefined;
  const shuttle = shuttleFare(trip, group);
  // A shuttle without a known fare: no total (the train's price alone would say too little).
  if (shuttle === null && trip.legs.some((l) => l.mode === 'onDemand')) return undefined;
  const trainRides = trip.legs.some((l) => isRide(l) && l.mode !== 'onDemand');
  if (shuttle !== null) return trainRides ? (train !== undefined ? train + shuttle : undefined) : shuttle;
  return train;
}
