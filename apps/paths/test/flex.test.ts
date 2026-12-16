import { describe, expect, it } from 'vitest';
import type { Trip, TripLeg } from '@pareto/paths/types';
import { shuttleWait } from '../src/lib/flex.js';

const at = (hm: string) => `2026-12-19T${hm}:00Z`;
const leg = (mode: TripLeg['mode'], dep: string, arr: string, from = '', to = ''): TripLeg => ({
  mode,
  from: { name: from, lat: 46.6, lon: 8.6 },
  to: { name: to, lat: 46.6, lon: 8.6 },
  departure: at(dep),
  arrival: at(arr),
  scheduledDeparture: at(dep),
  scheduledArrival: at(arr),
  realTime: false,
  durationMin: (Number(arr.slice(3)) - Number(dep.slice(3)) + 60 * (Number(arr.slice(0, 2)) - Number(dep.slice(0, 2)))),
  distanceM: 0,
});

describe('the wait for a shuttle', () => {
  it('runs from the train to the pick-up, the walk to it left out', () => {
    const trip: Pick<Trip, 'legs'> = { legs: [leg('rail', '09:54', '10:06', 'Göschenen', 'Andermatt'), leg('walk', '10:06', '10:07'), leg('onDemand', '10:14', '10:23', 'Andermatt')] };
    expect(shuttleWait(trip)).toEqual({ min: 7, place: 'Andermatt' });
  });

  it('is not shown when the shuttle is waiting, or comes first', () => {
    expect(shuttleWait({ legs: [leg('rail', '09:54', '10:06', 'Göschenen', 'Andermatt'), leg('onDemand', '10:07', '10:16')] })).toBeNull();
    expect(shuttleWait({ legs: [leg('onDemand', '09:30', '09:40'), leg('rail', '09:50', '10:06')] })).toBeNull();
  });
});
