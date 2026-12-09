import { describe, expect, it } from 'vitest';
import type { Trip, TripLeg } from '@pareto/paths/types';
import { scheduledEnds } from '../src/lib/time.js';

const leg = (mode: TripLeg['mode'], dep: string, arr: string, sDep = dep, sArr = arr) =>
  ({ mode, departure: dep, arrival: arr, scheduledDeparture: sDep, scheduledArrival: sArr }) as TripLeg;

describe('scheduledEnds', () => {
  it('makes the ends of a trip as late as its first and last ride, through the walks', () => {
    // A walk to the stop, a train 2 minutes late, a metro 3 minutes late, a walk to the door.
    const trip = {
      departure: '2026-12-07T15:08:00Z',
      arrival: '2026-12-07T15:24:00Z',
      legs: [
        leg('walk', '2026-12-07T15:08:00Z', '2026-12-07T15:10:00Z'),
        leg('rail', '2026-12-07T15:10:00Z', '2026-12-07T15:14:00Z', '2026-12-07T15:08:00Z', '2026-12-07T15:12:00Z'),
        leg('metro', '2026-12-07T15:16:00Z', '2026-12-07T15:21:00Z', '2026-12-07T15:11:00Z', '2026-12-07T15:18:00Z'),
        leg('walk', '2026-12-07T15:21:00Z', '2026-12-07T15:24:00Z'),
      ],
    } satisfies Pick<Trip, 'departure' | 'arrival' | 'legs'>;
    expect(scheduledEnds(trip)).toEqual({ departure: '2026-12-07T15:06:00.000Z', arrival: '2026-12-07T15:21:00.000Z' });
  });

  it('leaves a trip on foot as it is', () => {
    const trip = { departure: '2026-12-07T15:00:00Z', arrival: '2026-12-07T15:20:00Z', legs: [leg('walk', '2026-12-07T15:00:00Z', '2026-12-07T15:20:00Z')] };
    expect(scheduledEnds(trip)).toEqual({ departure: trip.departure, arrival: trip.arrival });
  });
});
