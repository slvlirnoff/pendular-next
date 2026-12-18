import type { FlexBooking, Traveller, Trip, TripLeg } from './types.js';
import { operatorName } from './names.js';
import { fareLeg, type FareLeg } from './fares.js';

/** A ride of the payload: public transport (no `mode`, or 'pt'), or an on-demand shuttle. */
export interface TicketLeg {
  /** Absent: public transport (the payload as it was before shuttles). */
  mode?: 'pt' | 'ondemand';
  /** The line ("IR 26"); for a shuttle, the service ("myBuxi-Gotthard"). */
  line: string;
  operator?: string;
  from: string;
  to: string;
  fromStop?: string;
  toStop?: string;
  /** The planned times, ISO 8601 instants. */
  departure: string;
  arrival: string;
  tripId?: string;
  /** Shuttle only: the GTFS-Flex zone ("odv_31"), its service, where it picks up and drops off. */
  zone?: string;
  service?: string;
  fromCoord?: [number, number];
  toCoord?: [number, number];
  /** Shuttle only: when the vehicle may come for the traveller. */
  window?: { start: string; end: string };
  booking?: FlexBooking;
  /**
   * Public transport only: the ride as the national fares (NOVA) need it, with every stop in between, the
   * operator's number, category and train number (FareLeg). The shop's seller prices the ticket from it.
   */
  fare?: FareLeg;
}

/**
 * What a ticket shop needs to sell the ticket of a connection: the stops by their national
 * stop number (DiDok/UIC, as the fare data NOVA has them), the times, and each vehicle.
 * Shuttles are in it too (`mode: 'ondemand'`): the shop books them with their operator.
 */
export interface TicketPayload {
  from: { name: string; stop?: string };
  to: { name: string; stop?: string };
  /** ISO 8601 instants. */
  departure: string;
  arrival: string;
  /** Stop numbers of the changes, in order. */
  via: string[];
  legs: TicketLeg[];
  /** Who travels (absent: one adult): the shop asks for their names and reductions. */
  travellers?: Traveller[];
}

const ride = (l: TripLeg) => !!l.line;
const coord = (p: { lat: number; lon: number }): [number, number] => [Math.round(p.lon * 1e6) / 1e6, Math.round(p.lat * 1e6) / 1e6];

function ticketLeg(l: TripLeg): TicketLeg {
  const base = {
    line: l.line!.name,
    ...(l.line!.operator ? { operator: l.line!.operator } : {}),
    from: l.from.name,
    to: l.to.name,
    ...(l.from.stopId ? { fromStop: l.from.stopId } : {}),
    ...(l.to.stopId ? { toStop: l.to.stopId } : {}),
    departure: l.departure,
    arrival: l.arrival,
  };
  if (l.mode !== 'onDemand') {
    const fare = fareLeg(l);
    return { ...base, ...(l.tripId ? { tripId: l.tripId } : {}), ...(fare ? { fare } : {}) };
  }
  const d = l.onDemand;
  return {
    mode: 'ondemand',
    ...base,
    ...(d ? { line: `${operatorName(d.service)} on demand`, operator: d.operator, zone: d.zone, service: d.service, window: d.pickup, booking: d.booking } : {}),
    fromCoord: coord(l.from),
    toCoord: coord(l.to),
  };
}

/**
 * The names the traveller gave the two ends ("Walchwilerhus, Hospental", picked on the map):
 * the timetable has no name for a door, so a shuttle from or to it is named after it.
 */
export interface TripEnds {
  from?: string;
  to?: string;
  /** A shuttle that starts or ends a walk away from the end: "near {place}", in the page's language. */
  near?: (place: string) => string;
}

/** A walk to or from a door this short still starts or ends there. */
const DOOR_M = 300;
const walk = (legs: TripLeg[]) => (legs.every((l) => !ride(l)) ? legs.reduce((m, l) => m + l.distanceM, 0) : Infinity);

/**
 * For each leg of the trip, the name of an end the timetable left without one: the first ride
 * from a door is named after the start the traveller gave, the last ride to a door after the end
 * ("near …" past a walk of 300 m). The trip view and the shop's payload both use it.
 */
export function doorNames(trip: Trip, ends?: TripEnds): { from: string; to: string }[] {
  const legs = trip.legs;
  const firstAt = legs.findIndex(ride);
  let lastAt = -1;
  legs.forEach((l, i) => {
    if (ride(l)) lastAt = i;
  });
  const name = (place: string | undefined, metres: number) => (!place ? '' : metres < DOOR_M ? place : metres < Infinity && ends?.near ? ends.near(place) : '');
  return legs.map((l, i) => ({
    from: !l.from.name && !l.from.stopId && i === firstAt ? name(ends?.from, walk(legs.slice(0, i))) : '',
    to: !l.to.name && !l.to.stopId && i === lastAt ? name(ends?.to, walk(legs.slice(i + 1))) : '',
  }));
}

/** The trip's rides, a ride at a door without a name named after the end the traveller gave. */
function namedRides(trip: Trip, ends?: TripEnds): TripLeg[] {
  const names = doorNames(trip, ends);
  return trip.legs.flatMap((l, i) => {
    if (!ride(l)) return [];
    const { from, to } = names[i]!;
    return [from || to ? { ...l, ...(from ? { from: { ...l.from, name: from } } : {}), ...(to ? { to: { ...l.to, name: to } } : {}) } : l];
  });
}

/** Null for a trip without public transport or shuttle: there is no ticket to buy. */
export function ticketPayload(trip: Trip, travellers?: Traveller[], ends?: TripEnds): TicketPayload | null {
  const rides = namedRides(trip, ends);
  const first = rides[0];
  const last = rides[rides.length - 1];
  if (!first || !last) return null;
  const stop = (s: { name: string; stopId?: string }) => ({ name: s.name, ...(s.stopId ? { stop: s.stopId } : {}) });
  return {
    from: stop(first.from),
    to: stop(last.to),
    departure: first.departure,
    arrival: last.arrival,
    via: rides.slice(0, -1).flatMap((l) => (l.to.stopId ? [l.to.stopId] : [])),
    legs: rides.map(ticketLeg),
    ...(travellers && (travellers.length !== 1 || travellers[0]!.kind !== 'adult') ? { travellers } : {}),
  };
}

/** The trip has a shuttle to book. */
export const hasOnDemand = (trip: Trip) => trip.legs.some((l) => l.mode === 'onDemand');

const local = (iso: string, timezone: string) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso));
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
};

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The address of the shop for a connection, from a pattern with these marks:
 *   {from} {to}            stop numbers            {fromName} {toName}   stop names
 *   {date} {time}          local departure         {via}                 stop numbers of the changes
 *   {lang}                 language of the page    {payload}             the whole payload, JSON in base64url
 *   {adults} {children}    how many travel         (children: their ages, "4,9")
 * Null when there is nothing to sell, or when the pattern needs a stop number the trip lacks.
 * Plaza, the shop of the demonstration: "https://plaza.example/basket/new?payload={payload}&lang={lang}".
 */
export function ticketUrl(pattern: string, trip: Trip, lang: string, timezone = 'Europe/Zurich', travellers?: Traveller[], ends?: TripEnds): string | null {
  const p = ticketPayload(trip, travellers, ends);
  if (!pattern || !p) return null;
  if ((pattern.includes('{from}') && !p.from.stop) || (pattern.includes('{to}') && !p.to.stop)) return null;
  const at = local(p.departure, timezone);
  const marks: Record<string, string> = {
    from: p.from.stop ?? '',
    to: p.to.stop ?? '',
    fromName: p.from.name,
    toName: p.to.name,
    date: at.date,
    time: at.time,
    via: p.via.join(','),
    lang,
    payload: base64Url(JSON.stringify(p)),
    ...groupMarks(travellers),
  };
  return pattern.replace(/\{(\w+)\}/g, (whole, k: string) => (k in marks ? encodeURIComponent(marks[k]!) : whole));
}

/** {adults} and {children} (the children's ages, "4,9"); no travellers: one adult. */
function groupMarks(travellers?: Traveller[]): { adults: string; children: string } {
  return {
    adults: String((travellers ?? [{ kind: 'adult' }]).filter((x) => x.kind === 'adult').length),
    children: (travellers ?? []).flatMap((x) => (x.kind === 'child' ? [String(x.age ?? '')] : [])).join(','),
  };
}

/**
 * The address of a ride in a zone in the shop, from a pattern with these marks:
 *   {zone} the zone's id   {lang}   {from} "lat,lon" of a pick-up point   {fromName} its name
 *   {adults} {children} who travels, as in ticketUrl
 * A pick-up point that is not given leaves its marks empty.
 * Plaza: "https://plaza.example/ride?zone={zone}&from={from}&fromName={fromName}&adults={adults}&children={children}&lang={lang}".
 */
export function rideUrl(pattern: string, zone: string, lang: string, from?: { name: string; lat: number; lon: number }, travellers?: Traveller[]): string | null {
  if (!pattern) return null;
  const marks: Record<string, string> = {
    zone,
    lang,
    from: from ? `${from.lat.toFixed(6)},${from.lon.toFixed(6)}` : '',
    fromName: from?.name ?? '',
    ...groupMarks(travellers),
  };
  return pattern.replace(/\{(\w+)\}/g, (whole, k: string) => (k in marks ? encodeURIComponent(marks[k]!) : whole));
}
