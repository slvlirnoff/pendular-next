/**
 * Paths answers as the parking apps show them (T9). Paths asked from a point (a home, a site)
 * names that end of the trip "START" or "END", as MOTIS does: "Walk to END" means nothing to a
 * person. The ends get the names of the home and the site instead.
 */
import type { TripsAnswer } from '@pareto/paths/types';

/** The raw names MOTIS gives a trip's ends when they are points, not stops. */
const RAW_START = 'START';
const RAW_END = 'END';

export interface TripEnds {
  /** The home, as the person knows it: "Route de Bercher 12, Echallens". */
  from: string;
  /** The site: "Lausanne HQ". */
  to: string;
}

/** The answer with START and END replaced by the home and the site; the input is not changed. */
export function nameTripEnds<T extends TripsAnswer>(answer: T, ends: TripEnds): T {
  const fix = <P extends { name: string }>(p: P): P => (p.name === RAW_START ? { ...p, name: ends.from } : p.name === RAW_END ? { ...p, name: ends.to } : p);
  const trips = (list: TripsAnswer['trips']) => list.map((t) => ({ ...t, legs: t.legs.map((l) => ({ ...l, from: fix(l.from), to: fix(l.to), ...(l.intermediateStops ? { intermediateStops: l.intermediateStops.map(fix) } : {}) })) }));
  return { ...answer, trips: trips(answer.trips ?? []), direct: trips(answer.direct ?? []) };
}

/** A home's label for a trip: the street and the town, or the town alone. */
export function homeLabel(home: { address?: string; town?: string }): string {
  return [home.address, home.town].filter((x) => x && x.trim()).join(', ');
}
