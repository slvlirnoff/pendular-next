import { describe, expect, it } from 'vitest';
import { PARETO_RULES, type AccessCandidate } from '@pareto/engine';
import type { LatLon, StreetRoute } from '@pareto/engine/types';
import { isRushHour, parkRailTrips, type ParkRailDeps, type ParkRailQuery } from '../src/parkRail.js';
import type { Trip, TripLeg } from '../src/types.js';

// A village 6 km from Romont station and 3 km from Lucens station; the destination is far away.
const HOME: LatLon = { lat: 46.69, lon: 6.86 };
const DEST: LatLon = { lat: 46.52, lon: 6.63 };
const site = (name: string, lat: number, lon: number, day: number | null = 8): AccessCandidate => ({ id: name, name, kind: 'parkRail', lat, lon, prices: { day, month: null, year: null } });
const ROMONT = site('Romont', 46.693, 6.912);
const LUCENS = site('Lucens', 46.708, 6.838, 4);
const AT_THE_DOOR = site('Next door', 46.691, 6.861);
const AT_DESTINATION = site('Destination', 46.521, 6.632);
const FREE = site('Free', 46.7, 6.9, 0);
const FAR = site('Far', 47.2, 7.5);

const T0 = Date.parse('2026-12-19T13:00:00Z'); // a Saturday afternoon: no rush hour
const at = (min: number) => new Date(T0 + min * 60000).toISOString().replace('.000Z', 'Z');
const stop = (name: string, p: LatLon = DEST) => ({ name, lat: p.lat, lon: p.lon });
const leg = (mode: TripLeg['mode'], from: string, to: string, dep: number, arr: number, line?: string, tripId?: string): TripLeg => ({
  mode,
  from: stop(from),
  to: stop(to),
  departure: at(dep),
  arrival: at(arr),
  scheduledDeparture: at(dep),
  scheduledArrival: at(arr),
  realTime: false,
  durationMin: arr - dep,
  distanceM: 0,
  ...(line ? { line: { name: line }, tripId: tripId ?? `${line}@${dep}` } : {}),
});
const trip = (id: string, legs: TripLeg[], changes = 0): Trip => ({ id, departure: legs[0]!.departure, arrival: legs[legs.length - 1]!.arrival, durationMin: Math.round((Date.parse(legs[legs.length - 1]!.arrival) - Date.parse(legs[0]!.departure)) / 60000), changes, legs });
/** From a car park: 4 minutes on foot to the platform, then one train. */
const fromPark = (name: string, dep: number, arr: number, line: string, tripId?: string) => trip(`${name}-${dep}`, [leg('walk', 'START', name, dep - 4, dep), leg('rail', name, 'Destination', dep, arr, line, tripId)]);
/** From the door: a bus to the station, then the train. */
const fromDoor = (dep: number, arr: number, line: string, tripId?: string) => trip(`home-${dep}`, [leg('bus', 'Village', 'Station', dep, dep + 10, '475'), leg('rail', 'Station', 'Destination', dep + 15, arr, line, tripId)], 1);

function setup(o: { sites?: AccessCandidate[]; drives?: Record<string, number | null>; carMin?: number; from?: Record<string, Trip[]>; rules?: Partial<typeof PARETO_RULES>; trafficFactor?: ParkRailDeps['trafficFactor']; reach?: { lat: number; lon: number; minutes: number }[] } = {}) {
  const searches: { site: string; time: string; arriveBy: boolean; windowS?: number }[] = [];
  const matrix: LatLon[][] = [];
  const drives = { Romont: 10, Lucens: 5, ...o.drives };
  const routing: ParkRailDeps['routing'] = {
    street: async ({ to }) => (to === DEST || (to.lat === DEST.lat && to.lon === DEST.lon) ? { durationMin: o.carMin ?? 60, distanceM: 50000 } : { durationMin: 1, distanceM: 1, geometry: [[HOME.lon, HOME.lat], [to.lon, to.lat]] }),
    streetMatrix: async ({ points }) => {
      matrix.push(points);
      return points.map((p): StreetRoute | null => {
        const min = drives[(p as AccessCandidate).name as keyof typeof drives];
        return min == null ? null : { durationMin: min, distanceM: min * 1000 };
      });
    },
    ...(o.reach ? { reachability: async () => o.reach! } : {}),
  };
  const deps: ParkRailDeps = { sites: o.sites ?? [ROMONT, LUCENS], routing, rules: { ...PARETO_RULES, ...o.rules }, ...(o.trafficFactor ? { trafficFactor: o.trafficFactor } : {}) };
  const query = (q: Partial<ParkRailQuery> = {}): ParkRailQuery => ({
    from: HOME,
    to: DEST,
    time: new Date(T0),
    arriveBy: false,
    timezone: 'Europe/Zurich',
    home: [],
    search: async (from, time, arriveBy, windowS) => {
      const name = (from as AccessCandidate).name;
      searches.push({ site: name, time: time.toISOString(), arriveBy, ...(windowS ? { windowS } : {}) });
      return o.from?.[name] ?? [];
    },
    ...q,
  });
  return { deps, query, searches, matrix };
}

describe('the car parks asked for a driving time', () => {
  it('leaves out the one at the door, the one at the destination, the one without a price and the one too far', async () => {
    const { deps, query, matrix } = setup({ sites: [ROMONT, LUCENS, AT_THE_DOOR, AT_DESTINATION, FREE, FAR] });
    await parkRailTrips(deps, query());
    expect(matrix[0]!.map((s) => (s as AccessCandidate).name)).toEqual(['Romont', 'Lucens']);
  });

  it('asks nothing without a car park around', async () => {
    const { deps, query, matrix, searches } = setup({ sites: [FAR] });
    expect(await parkRailTrips(deps, query())).toEqual({ trips: [], covered: null });
    expect(matrix).toEqual([]);
    expect(searches).toEqual([]);
  });
});

describe('a connection by car and train', () => {
  it('puts the drive in front: leaving the door in time to park and walk to the platform', async () => {
    const { deps, query, searches } = setup({ sites: [ROMONT], from: { Romont: [fromPark('Romont', 30, 80, 'IR 15')] } });
    const { trips } = await parkRailTrips(deps, query());
    // The car park is searched from when the car can be there: 10 minutes after leaving.
    expect(searches).toEqual([{ site: 'Romont', time: at(10).replace('Z', '.000Z'), arriveBy: false }]);
    expect(trips).toHaveLength(1);
    const [t] = trips;
    // Train at 30, walk from 26; 5 minutes to park of which 4 are the walk: car there at 25, left at 15.
    expect(t).toMatchObject({ departure: at(15), arrival: at(80), durationMin: 65, changes: 0, id: '202612191315-1420-car.IR15' });
    expect(t!.legs.map((l) => l.mode)).toEqual(['car', 'walk', 'rail']);
    expect(t!.legs[0]).toMatchObject({ mode: 'car', departure: at(15), arrival: at(25), durationMin: 10, distanceM: 10000, to: { name: 'Romont' }, parking: { name: 'Romont', pricePerDay: 8 } });
    expect(t!.legs[0]!.geometry).toEqual([[HOME.lon, HOME.lat], [ROMONT.lon, ROMONT.lat]]);
    // The walk starts at the car park, by its name.
    expect(t!.legs[1]!.from.name).toBe('Romont');
  });

  it('takes the walk itself for the time to park when it is longer', async () => {
    const far = trip('x', [leg('walk', 'START', 'Romont', 18, 30), leg('rail', 'Romont', 'Destination', 30, 80, 'IR 15')]);
    const { deps, query } = setup({ sites: [ROMONT], from: { Romont: [far] } });
    const { trips } = await parkRailTrips(deps, query());
    expect(trips[0]).toMatchObject({ departure: at(8) });
    expect(trips[0]!.legs[0]).toMatchObject({ departure: at(8), arrival: at(18) });
  });

  it('does not leave before the time asked', async () => {
    // Train at 18: the car would have had to leave at 3 minutes past, fine; at 12, before the time asked.
    const { deps, query } = setup({ sites: [ROMONT], from: { Romont: [fromPark('Romont', 12, 60, 'S1'), fromPark('Romont', 18, 70, 'S2')] } });
    const { trips } = await parkRailTrips(deps, query());
    expect(trips.map((t) => t.departure)).toEqual([at(3)]);
  });

  it('arrives by a time: the car parks are searched for the same arrival', async () => {
    const { deps, query, searches } = setup({ sites: [ROMONT], from: { Romont: [fromPark('Romont', -70, -10, 'IR 15')] } });
    const { trips } = await parkRailTrips(deps, query({ arriveBy: true }));
    expect(searches).toEqual([{ site: 'Romont', time: at(0).replace('Z', '.000Z'), arriveBy: true }]);
    expect(trips[0]).toMatchObject({ departure: at(-85), arrival: at(-10) });
  });
});

describe('which car parks are searched', () => {
  it('not one that is most of the way by car', async () => {
    // The whole way takes 18 minutes by car: a 10-minute drive to Romont is more than half of it.
    const { deps, query, searches } = setup({ carMin: 18 });
    await parkRailTrips(deps, query());
    expect(searches.map((s) => s.site)).toEqual(['Lucens']);
  });

  it('not one the car cannot reach in time', async () => {
    const { deps, query, searches } = setup({ drives: { Romont: null } });
    await parkRailTrips(deps, query());
    expect(searches.map((s) => s.site)).toEqual(['Lucens']);
  });

  it('the best few only, by the drive and the way on', async () => {
    const { deps, query, searches } = setup({ rules: { accessCandidates: 1 } });
    await parkRailTrips(deps, query());
    // Lucens: 5 minutes' drive, and no further from the destination as the crow flies.
    expect(searches.map((s) => s.site)).toEqual(['Lucens']);
  });

  it('with the time by public transport from every stop: not one with no way on, nor one far slower than from the door', async () => {
    // From Romont's stop 40 minutes on; nothing is known from Lucens.
    const home = [fromDoor(5, 75, 'IR 15')];
    const { deps, query, searches } = setup({ reach: [{ lat: ROMONT.lat, lon: ROMONT.lon, minutes: 40 }] });
    await parkRailTrips(deps, query({ home }));
    expect(searches.map((s) => s.site)).toEqual(['Romont']);
    // 10 + 5 + 95 minutes by Romont against 70 from the door: more than 20 minutes behind.
    const slow = setup({ reach: [{ lat: ROMONT.lat, lon: ROMONT.lon, minutes: 95 }] });
    await parkRailTrips(slow.deps, slow.query({ home }));
    expect(slow.searches).toEqual([]);
  });
});

describe('whether the drive is worth it', () => {
  it('not for a train one walks to from the door', async () => {
    const walkable = trip('home', [leg('walk', 'START', 'Station', 20, 30), leg('rail', 'Station', 'Destination', 30, 95, 'IR 15', 'ir15-a')]);
    const { deps, query } = setup({ sites: [ROMONT], from: { Romont: [fromPark('Romont', 40, 95, 'IR 15', 'ir15-a')] } });
    expect((await parkRailTrips(deps, query({ home: [walkable] }))).trips).toEqual([]);
  });

  it('for a train reached from the door through a feeder bus, only when one leaves clearly later', async () => {
    const home = [fromDoor(5, 95, 'IR 15', 'ir15-a'), fromDoor(65, 155, 'IR 15', 'ir15-b')];
    // The train calls at both car parks: it is boarded at Lucens, the shorter drive, and from
    // there one leaves at 6, a minute later than by bus. Not worth it.
    const { deps, query } = setup({ from: { Lucens: [fromPark('Lucens', 16, 95, 'IR 15', 'ir15-a')], Romont: [fromPark('Romont', 40, 95, 'IR 15', 'ir15-a')] } });
    expect((await parkRailTrips(deps, query({ home }))).trips).toEqual([]);
    // With Romont alone one leaves at 25, twenty minutes later than by bus.
    const later = setup({ sites: [ROMONT], from: { Romont: [fromPark('Romont', 40, 95, 'IR 15', 'ir15-a')] } });
    expect((await parkRailTrips(later.deps, later.query({ home }))).trips.map((t) => t.departure)).toEqual([at(25)]);
  });

  it('boards a train at the car park nearest the door when it calls at several', async () => {
    const { deps, query } = setup({ from: { Lucens: [fromPark('Lucens', 20, 90, 'R9', 'r9-a')], Romont: [fromPark('Romont', 30, 90, 'R9', 'r9-a')] } });
    const { trips } = await parkRailTrips(deps, query());
    expect(trips.map((t) => t.legs[0]!.parking!.name)).toEqual(['Lucens']);
  });

  it('only when it saves five minutes on the fastest connection from the door', async () => {
    const home = [fromDoor(5, 70, 'S1')]; // 65 minutes
    const { deps, query } = setup({ sites: [ROMONT], from: { Romont: [fromPark('Romont', 30, 82, 'IR 15'), fromPark('Romont', 35, 80, 'IC 1')] } });
    const { trips } = await parkRailTrips(deps, query({ home: [...home, fromDoor(40, 105, 'S1')] }));
    // 15 → 82 is 67 minutes: no. 20 → 80 is 60 minutes: yes.
    expect(trips.map((t) => [t.departure, t.durationMin])).toEqual([[at(20), 60]]);
  });

  it('drops a drive that another one beats on leaving, arriving and changing', async () => {
    const home = [fromDoor(0, 200, 'S1'), fromDoor(60, 260, 'S1')];
    const { deps, query } = setup({ from: { Lucens: [fromPark('Lucens', 20, 100, 'R9')], Romont: [fromPark('Romont', 40, 90, 'IR 15')] } });
    const { trips } = await parkRailTrips(deps, query({ home }));
    expect(trips.map((t) => t.legs[0]!.parking!.name)).toEqual(['Romont']);
  });
});

describe('the stretch of the timetable an answer covers', () => {
  it('is the one of the search from the door: each car park is searched over it, and nothing is shown beyond', async () => {
    const home = [fromDoor(5, 100, 'S1'), fromDoor(65, 160, 'S1')];
    const { deps, query, searches } = setup({ sites: [ROMONT], from: { Romont: [fromPark('Romont', 30, 80, 'IR 15'), fromPark('Romont', 90, 140, 'IR 15')] } });
    const answer = await parkRailTrips(deps, query({ home }));
    // 65 minutes from the time asked, and ten more.
    expect(searches[0]!.windowS).toBe(65 * 60 + 600);
    expect(answer.covered).toBe(T0 + 65 * 60000);
    // The train at 90 means leaving at 75: after the last departure from the door, for the next page.
    expect(answer.trips.map((t) => t.departure)).toEqual([at(15)]);
  });

  it('lets what lies just beyond rule out a pointless drive at its end', async () => {
    const home = [fromDoor(5, 150, 'S1'), fromDoor(50, 200, 'S1')];
    // From Lucens leaving at 40 to arrive at 120; from Romont leaving at 55 (beyond the stretch) to arrive at 110.
    const { deps, query } = setup({ from: { Lucens: [fromPark('Lucens', 50, 120, 'R9')], Romont: [fromPark('Romont', 70, 110, 'IR 15')] } });
    expect((await parkRailTrips(deps, query({ home }))).trips).toEqual([]);
  });

  it('without a connection from the door, is what every car park searched covers', async () => {
    const { deps, query } = setup({ from: { Lucens: [fromPark('Lucens', 20, 100, 'R9'), fromPark('Lucens', 140, 220, 'R9')], Romont: [fromPark('Romont', 30, 70, 'IR 15'), fromPark('Romont', 60, 100, 'IR 15')] } });
    const answer = await parkRailTrips(deps, query());
    // Romont is known up to leaving at 45, Lucens up to 130: the answer is complete up to 45.
    expect(answer.covered).toBe(T0 + 45 * 60000);
    expect(answer.trips.map((t) => t.departure)).toEqual([at(15), at(45)]);
  });

  it('is where it starts when arriving by a time', async () => {
    const home = [fromDoor(-130, -30, 'S1'), fromDoor(-100, -5, 'S1')];
    const { deps, query, searches } = setup({ sites: [ROMONT], from: { Romont: [fromPark('Romont', -150, -100, 'IR 15'), fromPark('Romont', -60, -20, 'IR 15')] } });
    const answer = await parkRailTrips(deps, query({ home, arriveBy: true }));
    expect(searches[0]).toMatchObject({ arriveBy: true, windowS: 30 * 60 + 600 });
    expect(answer.covered).toBe(T0 - 30 * 60000);
    expect(answer.trips.map((t) => t.arrival)).toEqual([at(-20)]);
  });
});

describe('the drive at rush hour', () => {
  it('knows rush hour: Monday to Friday, in the morning and in the evening, local time', () => {
    const local = (s: string) => new Date(`${s}+01:00`);
    expect(isRushHour(local('2026-12-15T07:30:00'), 'Europe/Zurich')).toBe(true);
    expect(isRushHour(local('2026-12-15T17:00:00'), 'Europe/Zurich')).toBe(true);
    expect(isRushHour(local('2026-12-15T06:29:00'), 'Europe/Zurich')).toBe(false);
    expect(isRushHour(local('2026-12-15T09:00:00'), 'Europe/Zurich')).toBe(false);
    expect(isRushHour(local('2026-12-15T12:00:00'), 'Europe/Zurich')).toBe(false);
    expect(isRushHour(local('2026-12-19T07:30:00'), 'Europe/Zurich')).toBe(false); // Saturday
    // 07:30 in Zurich in summer is 05:30 UTC.
    expect(isRushHour(new Date('2027-06-15T05:30:00Z'), 'Europe/Zurich')).toBe(true);
  });

  it('takes longer then, by Pareto\'s factor, and not otherwise', async () => {
    const from = { Romont: [fromPark('Romont', 60, 110, 'IR 15')] };
    const calm = setup({ sites: [ROMONT], from });
    expect((await parkRailTrips(calm.deps, calm.query())).trips[0]!.legs[0]!.durationMin).toBe(10);
    // Tuesday 07:30 local.
    const tuesday = new Date('2026-12-15T06:30:00Z');
    const shift = (tuesday.getTime() - T0) / 60000;
    const rushFrom = { Romont: [fromPark('Romont', shift + 60, shift + 110, 'IR 15')] };
    const flat = setup({ sites: [ROMONT], from: rushFrom, rules: { carPeakByDensity: false, carPeakFactor: 1.3 } });
    expect((await parkRailTrips(flat.deps, flat.query({ time: tuesday }))).trips[0]!.legs[0]!.durationMin).toBe(13);
    const dense = setup({ sites: [ROMONT], from: rushFrom, trafficFactor: () => 1.5 });
    const [t] = (await parkRailTrips(dense.deps, dense.query({ time: tuesday }))).trips;
    expect(t!.legs[0]!.durationMin).toBe(15);
    // Leaving 15 minutes' drive and 1 minute's parking before the walk at 56.
    expect(t!.departure).toBe(at(shift + 40));
  });
});
