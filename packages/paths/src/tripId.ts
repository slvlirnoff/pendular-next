import type { TripLeg } from './types.js';

/**
 * The same connection of the timetable has the same id on any day it is looked up again: its
 * times and its lines ("202612150727-0825-IR15.M2"), "car" first when it starts with a drive.
 */
export function tripId(legs: Pick<TripLeg, 'mode' | 'line'>[], departure: string, arrival: string): string {
  const lines = legs.filter((l) => l.line).map((l) => l.line!.name.replace(/[^A-Za-z0-9]/g, '') || l.mode);
  if (legs[0]?.mode === 'car' && lines.length) lines.unshift('car');
  const stamp = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return `${stamp(departure)}-${stamp(arrival).slice(8)}-${lines.join('.') || 'direct'}`;
}
