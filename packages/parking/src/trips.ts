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

/**
 * Pareto's trip as its minutes say (R4, S-04). Pareto prices the car with a city-centre parking
 * search (15 min); the demo replaces it with 3 min from the company car park, so the option's
 * `durationMin` (38 for Ines) is right for a permit holder, but the itinerary's clock times and its
 * drive leg still carry the search (07:01 → 07:52, "Drive 50 min"). The trip is re-timed to the
 * minutes: it leaves `durationMin` before the same arrival, and the first leg (the drive) is
 * shortened by the difference. Chip, trip and the stored commute then all say 38.
 */
export function withTripSpans<R extends { options: { durationMin: number; itinerary: { departure: string; arrival: string; durationMin: number; legs: { departure: string; durationMin: number }[] } }[] }>(result: R): R {
  return {
    ...result,
    options: result.options.map((o) => {
      const arr = Date.parse(o.itinerary.arrival);
      const span = Math.round((arr - Date.parse(o.itinerary.departure)) / 60000);
      const extra = span - o.durationMin;
      if (!Number.isFinite(span) || extra <= 0 || !o.itinerary.legs.length) return o;
      const departure = new Date(arr - o.durationMin * 60000).toISOString();
      const [first, ...rest] = o.itinerary.legs;
      if (!first || first.durationMin <= extra) return o;
      return { ...o, itinerary: { ...o.itinerary, departure, durationMin: o.durationMin, legs: [{ ...first, departure, durationMin: first.durationMin - extra }, ...rest] } };
    }),
  };
}
