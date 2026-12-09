import type { Trip, TripLeg } from './types.js';

/**
 * What a ticket shop needs to sell the ticket of a connection: the stops by their national
 * stop number (DiDok/UIC, as the fare data NOVA has them), the times, and each vehicle.
 */
export interface TicketPayload {
  from: { name: string; stop?: string };
  to: { name: string; stop?: string };
  /** ISO 8601 instants. */
  departure: string;
  arrival: string;
  /** Stop numbers of the changes, in order. */
  via: string[];
  legs: { line: string; operator?: string; from: string; to: string; fromStop?: string; toStop?: string; departure: string; arrival: string; tripId?: string }[];
}

const ride = (l: TripLeg) => !!l.line;

/** Null for a trip without public transport: there is no ticket to buy. */
export function ticketPayload(trip: Trip): TicketPayload | null {
  const rides = trip.legs.filter(ride);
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
    legs: rides.map((l) => ({
      line: l.line!.name,
      ...(l.line!.operator ? { operator: l.line!.operator } : {}),
      from: l.from.name,
      to: l.to.name,
      ...(l.from.stopId ? { fromStop: l.from.stopId } : {}),
      ...(l.to.stopId ? { toStop: l.to.stopId } : {}),
      departure: l.departure,
      arrival: l.arrival,
      ...(l.tripId ? { tripId: l.tripId } : {}),
    })),
  };
}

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
 * Null when there is nothing to sell, or when the pattern needs a stop number the trip lacks.
 */
export function ticketUrl(pattern: string, trip: Trip, lang: string, timezone = 'Europe/Zurich'): string | null {
  const p = ticketPayload(trip);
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
  };
  return pattern.replace(/\{(\w+)\}/g, (whole, k: string) => (k in marks ? encodeURIComponent(marks[k]!) : whole));
}
