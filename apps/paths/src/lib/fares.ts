import { useEffect, useState } from 'react';
import { fareTrip } from '@pareto/paths/fares';
import type { Trip, TripFare } from '@pareto/paths/types';
import { fares as askFares } from './api.js';

/**
 * Prices are those of the half-fare travelcard in second class, what most travellers in
 * Switzerland pay, shown as "from …": a saver ticket when there is one.
 */
const HALF_FARE = true;

/** Prices already known in this visit: opening a connection asks nothing again. */
const known = new Map<string, TripFare | null>();
const keyOf = (half: boolean, tripId: string) => `${half ? 'h' : 'f'}|${tripId}`;

/**
 * The second-class price of each trip, asked after the trips are shown (the fare service takes a
 * second or two): undefined while it is asked, null where there is none (abroad, the service busy).
 */
export function useFares(trips: readonly Trip[]): Record<string, TripFare | null | undefined> {
  const halfFare = HALF_FARE;
  const [, rerender] = useState(0);
  const ids = trips.map((t) => t.id).join(' ');
  useEffect(() => {
    const missing = trips.filter((t) => !known.has(keyOf(halfFare, t.id)));
    const asked = missing.flatMap((t) => {
      const f = fareTrip(t);
      if (!f) known.set(keyOf(halfFare, t.id), null);
      return f ? [{ trip: t, fare: f }] : [];
    });
    if (!asked.length) {
      rerender((n) => n + 1);
      return;
    }
    const ac = new AbortController();
    // The service prices one trip per request: at most 12 per call, the first shown first.
    askFares(asked.slice(0, 12).map((a) => a.fare), halfFare, ac.signal)
      .then((got) => {
        for (const a of asked.slice(0, 12)) known.set(keyOf(halfFare, a.trip.id), got[a.fare.id] ?? null);
        rerender((n) => n + 1);
      })
      .catch(() => {
        /* no price shown: the trips stand without */
      });
    return () => ac.abort();
  }, [ids, halfFare]);
  return Object.fromEntries(trips.map((t) => [t.id, known.get(keyOf(halfFare, t.id))]));
}

/** "CHF 36.00". */
export const chf = (n: number) => `CHF ${n.toFixed(2)}`;
