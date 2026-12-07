import type { Trip, TripLeg } from './types.js';

/**
 * A trip as the fare service needs it (apps/otd-gateway, src/fares.ts): each ride by its stops'
 * national numbers (the stops in between too: the route decides the price), timetable times,
 * operator, category and number. Walks are not priced.
 */
export interface FareLeg {
  from: string;
  to: string;
  via?: string[];
  departure: string;
  arrival: string;
  date: string;
  operator: string;
  category: string;
  number: string;
  mode: string;
  line?: string;
}
export interface FareTrip {
  id: string;
  legs: FareLeg[];
}

const OJP_MODE: Record<string, string> = { rail: 'rail', bus: 'bus', tram: 'tram', metro: 'metro', boat: 'water', cableway: 'telecabin', funicular: 'funicular' };
const STOP = /^\d{7}$/;

function fareLeg(l: TripLeg): FareLeg | null {
  const j = l.journey;
  if (!l.line || !j || !l.from.stopId || !l.to.stopId || !STOP.test(l.from.stopId) || !STOP.test(l.to.stopId)) return null;
  const via = (l.intermediateStops ?? []).map((s) => s.stopId).filter((s): s is string => !!s && STOP.test(s));
  return {
    from: l.from.stopId,
    to: l.to.stopId,
    ...(via.length ? { via } : {}),
    departure: l.scheduledDeparture,
    arrival: l.scheduledArrival,
    date: j.day,
    operator: j.operator,
    category: j.category,
    number: j.number ?? '0',
    mode: OJP_MODE[l.mode] ?? 'bus',
    line: l.line.name.slice(0, 40),
  };
}

/** Null when a ride cannot be named to the fare service (a stop abroad without a Swiss number). */
export function fareTrip(trip: Trip): FareTrip | null {
  const rides = trip.legs.filter((l) => !!l.line);
  if (!rides.length) return null;
  const legs = rides.map(fareLeg);
  if (legs.some((l) => !l)) return null;
  // The id is the trip's: it holds characters the service does not take in an id.
  return { id: `t${hash(trip.id)}`, legs: legs as FareLeg[] };
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
