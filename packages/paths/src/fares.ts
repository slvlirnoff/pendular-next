import type { FlexFare, Trip, TripLeg } from './types.js';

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

/** A ride for the fare service; null when it cannot be named to it (no journey, a stop without a Swiss number). */
export function fareLeg(l: TripLeg): FareLeg | null {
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
  // A shuttle is not in the national fares: its price is the operator's (TripLeg.onDemand.fare).
  const rides = trip.legs.filter((l) => !!l.line && l.mode !== 'onDemand');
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

/** What a shuttle ride costs a group: the adults, and each child by its age. */
export function groupFare(f: FlexFare, adults: number, children: number[]): number {
  const child = (age: number) => (f.freeUnder !== undefined && age < f.freeUnder && adults > 0 ? 0 : f.halfUnder !== undefined && age < f.halfUnder ? f.chf / 2 : f.chf);
  return Math.round((adults * f.chf + children.reduce((s, a) => s + child(a), 0)) * 100) / 100;
}
