import { TRANSIT_MODES, type Itinerary, type Leg } from '@pendular/engine/types';
import type { ConnectionsQuery } from '@web/lib/api.js';
import type { TicketGroup } from '@web/lib/groups.js';

export type Direction = 'out' | 'back';

const DAY = 24 * 60;
export const clock = (min: number) => `${String(Math.floor((((min % DAY) + DAY) % DAY) / 60)).padStart(2, '0')}:${String((((min % DAY) + DAY) % DAY) % 60).padStart(2, '0')}`;
export const minutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const ms = (iso: string) => new Date(iso).getTime();
const iso = (t: number) => new Date(t).toISOString();
const ZONE_PASSES = new Set(['zonePassYearly', 'zonePassMonthly', 'flexiPass']);

/** How the timetable is held to a ticket: its zones, else the two ends of its main vehicle. */
export function restriction(group: TicketGroup): Pick<ConnectionsQuery, 'zones' | 'via'> {
  const route = group.routes[0]!;
  const ticket = route.cost.products[0];
  if (ticket && ZONE_PASSES.has(ticket.kind) && ticket.alliance && ticket.zones?.length) return { zones: { alliance: ticket.alliance, zones: ticket.zones } };
  if (ticket?.allZones) return {};
  const legs = route.itinerary.legs.filter((l) => TRANSIT_MODES.includes(l.mode));
  // The route of a pass priced by distance: where its main vehicle (the longest ride) is boarded and left.
  const main = legs.length ? legs.reduce((x, y) => (y.durationMin > x.durationMin ? y : x)) : undefined;
  return main?.from.stopId && main.to.stopId ? { via: [main.from.stopId, main.to.stopId] } : {};
}

/**
 * The drive or ride between home and the car park, added to a connection found from the car
 * park: before it on the way to work, after it on the way home, with the same margin to park.
 */
export function withAccess(it: Itinerary, typical: Itinerary, dir: Direction): Itinerary {
  const access = typical.legs[0]!;
  const lead = ms(typical.legs[1]?.departure ?? access.arrival) - ms(access.departure);
  const ride = ms(access.arrival) - ms(access.departure);
  let leg: Leg;
  if (dir === 'out') {
    const dep = ms(it.departure) - lead;
    leg = { ...access, departure: iso(dep), arrival: iso(dep + ride) };
  } else {
    const dep = ms(it.arrival) + (lead - ride);
    leg = { ...access, from: access.to, to: access.from, departure: iso(dep), arrival: iso(dep + ride), geometry: access.geometry ? [...access.geometry].reverse() : undefined };
  }
  const legs = dir === 'out' ? [leg, ...it.legs] : [...it.legs, leg];
  const departure = legs[0]!.departure;
  const arrival = legs[legs.length - 1]!.arrival;
  return { ...it, legs, departure, arrival, durationMin: Math.round((ms(arrival) - ms(departure)) / 60000) };
}

/** The evening period the way home opens on starts here. Minutes of the day. */
export const BACK_FROM = 16 * 60;

/**
 * The period of the day a step shows: the arrival window asked for and its neighbours on the way
 * to work, two hours from the late afternoon on the way home. Null when the step leaves the day.
 */
export function period(dir: Direction, step: number, arrival: { from: string; to: string }): { from: number; to: number } | null {
  const a = minutes(arrival.from);
  let span = minutes(arrival.to) - a;
  if (span <= 0) span += DAY;
  span = Math.min(180, Math.max(60, span));
  const from = (dir === 'out' ? a : BACK_FROM) + step * span;
  return from < 0 || from >= DAY + 120 ? null : { from, to: from + span };
}
