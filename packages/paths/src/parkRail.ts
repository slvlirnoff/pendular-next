import {
  ACCESS_MIN_SAVING,
  REACH_MAX_MIN,
  localHHMM,
  mergeReach,
  parkRailCandidates,
  parkingPerYear,
  rankAccessSites,
  tzOffsetMin,
  worthTheAccess,
  type AccessCandidate,
  type HomeConnection,
} from '@pareto/engine';
import type { LatLon, ReachableStop, RoutingProvider, RuleSet, StreetRoute } from '@pareto/engine/types';
import { tripId } from './tripId.js';
import type { Trip, TripLeg } from './types.js';

/**
 * Park and rail, as Pareto plans it (packages/engine/src/planner/access.ts holds the rules both
 * share): the car is driven to a P+Rail car park, not to any stop, and only where that earns
 * its place against public transport from the door.
 *
 *   1. The car parks within reach of the origin, with a known price, not at the door and not
 *      next to the destination.
 *   2. The drive to each (one matrix call). Driving most of the way is not park and rail.
 *   3. The best few by drive + time to park + public transport on from there.
 *   4. A timetable search from each of those. A train one can walk to, or board at a car park
 *      nearer the origin, is not driven after; neither is a connection that saves less than
 *      five minutes on the fastest one from the door.
 *
 * What differs from Pareto: Pareto compares commutes, always at rush hour, and Paths knows the
 * time of the trip, so the rush-hour factor of the drive applies at rush hour only.
 */
export interface ParkRailDeps {
  /** The P+Rail car parks (data/build/parking.json), as Pareto loads them. */
  sites: AccessCandidate[];
  routing: Pick<RoutingProvider, 'street' | 'streetMatrix' | 'reachability'>;
  rules: Pick<
    RuleSet,
    | 'parkRailMaxDriveMin'
    | 'parkRailMaxDriveShare'
    | 'parkTransferMin'
    | 'accessMinKmFromHome'
    | 'accessMinKmFromWork'
    | 'accessCandidates'
    | 'sameVehicleMinSaving'
    | 'cityParkRideMaxDetour'
    | 'bikeRideMinMin'
    | 'carPeakFactor'
    | 'carPeakByDensity'
  >;
  /** Rush-hour factor of a drive along [lon, lat] points, from how built-up it is. */
  trafficFactor?: (route: [number, number][]) => number;
}

export interface ParkRailQuery {
  from: LatLon;
  to: LatLon;
  /** Leave at this time or later; with `arriveBy`, arrive by it. */
  time: Date;
  arriveBy: boolean;
  timezone: string;
  /** The connections from the door on foot, already found for the same time. */
  home: Trip[];
  /**
   * Public transport from a point (a car park) to the destination: every connection leaving
   * within `windowS` seconds after `time` (arriving within them before it, with `arriveBy`),
   * and more when those are few.
   */
  search: (from: LatLon, time: Date, arriveBy: boolean, windowS?: number) => Promise<Trip[]>;
}

export interface ParkRailAnswer {
  trips: Trip[];
  /**
   * The answer is complete up to this instant for trips leaving at a time (from it, for trips
   * arriving by one), ms: where "later" ("earlier") goes on. Null when nothing was found at all.
   */
  covered: number | null;
}

const ms = (iso: string) => new Date(iso).getTime();
/** As the timetable writes instants: to the second. */
const iso = (t: number) => new Date(t).toISOString().replace('.000Z', 'Z');
const isRide = (l: TripLeg) => !!l.line;
/** A vehicle, as the planner tells vehicles apart (compare.ts, `vehiclesOf`). */
const vehicle = (l: TripLeg) => l.tripId ?? `${l.line?.name}|${l.arrival}|${l.to.stopId ?? l.to.name}`;
const vehiclesOf = (t: Trip) => t.legs.filter(isRide).map(vehicle);
/** The vehicle one spends the longest in. */
function mainVehicle(t: Trip): string | undefined {
  const rides = t.legs.filter(isRide);
  return rides.length ? vehicle(rides.reduce((a, b) => (b.durationMin > a.durationMin ? b : a))) : undefined;
}

/** Monday to Friday, 6:30 to 9:00 and 16:00 to 18:30, local time: when a drive takes longer. */
export function isRushHour(at: Date, timezone: string): boolean {
  const local = new Date(at.getTime() + tzOffsetMin(at, timezone) * 60000);
  const day = local.getUTCDay();
  if (day === 0 || day === 6) return false;
  const min = local.getUTCHours() * 60 + local.getUTCMinutes();
  return (min >= 390 && min < 540) || (min >= 960 && min < 1110);
}

const localDate = (at: Date, timezone: string) => new Date(at.getTime() + tzOffsetMin(at, timezone) * 60000).toISOString().slice(0, 10);

/** The connections that start with a drive to a P+Rail car park, each door to door. */
export async function parkRailTrips(deps: ParkRailDeps, q: ParkRailQuery): Promise<ParkRailAnswer> {
  const { rules, routing } = deps;
  const safe = <T>(p: Promise<T>, fallback: T): Promise<T> => p.catch(() => fallback);
  // Same rule as Pareto: offered only with a known price above zero.
  const cands = parkRailCandidates(deps.sites, q.from, q.to, rules, (s) => (parkingPerYear(s, 1)?.yearly ?? 0) > 0);
  const withRide = q.home.filter((t) => t.legs.some(isRide));
  const quickest = Math.min(...withRide.map((t) => t.durationMin));
  // The search from the door sets the stretch of the timetable looked at: up to its last
  // departure (from its first arrival, when arriving by a time).
  const homeEdge = withRide.length === 0 ? null : q.arriveBy ? Math.min(...withRide.map((t) => ms(t.arrival))) : Math.max(...withRide.map((t) => ms(t.departure)));
  const none: ParkRailAnswer = { trips: [], covered: homeEdge };
  if (cands.length === 0) return none;
  // Public transport time from every stop to the destination, for the arrivals in question.
  const arrivals = q.arriveBy ? [q.time] : withRide.length ? [new Date(Math.min(...withRide.map((t) => ms(t.arrival)))), new Date(Math.max(...withRide.map((t) => ms(t.arrival))))] : [];
  const reachTimes = [...new Set(arrivals.map((a) => a.getTime()))].map((t) => new Date(t));
  const [car, drives, reach] = await Promise.all([
    safe(routing.street({ from: q.from, to: q.to, profile: 'car' }), null),
    safe(routing.streetMatrix({ points: cands, anchor: q.from, profile: 'car', direction: 'fromAnchor', maxMin: rules.parkRailMaxDriveMin }), cands.map(() => null) as (StreetRoute | null)[]),
    routing.reachability && reachTimes.length
      ? Promise.all(
          reachTimes.map((at) => safe(routing.reachability!({ to: q.to, date: localDate(at, q.timezone), time: localHHMM(at, q.timezone), maxMin: REACH_MAX_MIN }), null as ReachableStop[] | null)),
        ).then(mergeReach)
      : Promise.resolve(null),
  ]);

  const rush = isRushHour(q.time, q.timezone);
  const byDensity = rules.carPeakByDensity && !!deps.trafficFactor;
  /** Without the route's shape (times from a matrix), the straight line stands in for it. */
  const peakOf = (r: StreetRoute, to: LatLon): number =>
    !rush ? 1 : byDensity ? deps.trafficFactor!(r.geometry && r.geometry.length > 1 ? r.geometry : [[q.from.lon, q.from.lat], [to.lon, to.lat]]) : rules.carPeakFactor;
  const carMin = car ? car.durationMin * peakOf(car, q.to) : Infinity;
  const ranked = rankAccessSites('parkRail', cands, drives, { work: q.to, legMode: 'car', transferMin: rules.parkTransferMin, carMin, peakOf, reach, quickest, rules });
  if (ranked.length === 0) return none;

  const transferMs = rules.parkTransferMin * 60000;
  const found = await Promise.all(
    ranked.map(async (c) => {
      const rideMs = c.route.durationMin * peakOf(c.route, c.site) * 60000;
      // Leaving at a time: the car is at the car park after the drive at the earliest. Each car
      // park is searched over the stretch the search from the door covers, so that every
      // connection in it is known.
      const from = q.arriveBy ? q.time : new Date(q.time.getTime() + rideMs);
      const windowS = homeEdge === null ? undefined : Math.max(900, Math.round(Math.abs(homeEdge - q.time.getTime()) / 1000) + 600);
      const its = (await safe(q.search(c.site, from, q.arriveBy, windowS), [])).filter((t) => t.legs.some(isRide));
      // Leaving the door for each: parking and the walk to the platform together take the
      // transfer time, or the walk itself when it is longer (the search already walks it).
      const leaves = its.map((it) => {
        const first = it.legs[0]!;
        const walkMs = isRide(first) ? 0 : ms(first.arrival) - ms(first.departure);
        return ms(it.departure) - rideMs - Math.max(0, transferMs - walkMs);
      });
      return { ...c, rideMs, its, leaves };
    }),
  );

  // The same train or bus can be boarded at several car parks along its way: the one with the
  // shortest drive from the origin is the one to use.
  const shortestRide = new Map<string, number>();
  for (const f of found) {
    for (const it of f.its) {
      const v = vehiclesOf(it)[0];
      if (v !== undefined && f.rideMs < (shortestRide.get(v) ?? Infinity)) shortestRide.set(v, f.rideMs);
    }
  }
  const fromHome: HomeConnection[] = withRide.map((t) => ({ dep: ms(t.departure), vehicles: vehiclesOf(t) }));

  // Without a connection from the door, the stretch is the one every car park's search covers:
  // beyond it, a better car park could not be told from one that was not looked at.
  const edges = found.filter((f) => f.its.length > 0).map((f) => (q.arriveBy ? Math.min(...f.its.map((it) => ms(it.arrival))) : Math.max(...f.leaves)));
  const covered = homeEdge ?? (edges.length === 0 ? null : q.arriveBy ? Math.max(...edges) : Math.min(...edges));
  if (covered === null) return none;

  const kept: { site: AccessCandidate; rideMs: number; route: StreetRoute; it: Trip; dep: number }[] = [];
  for (const f of found) {
    for (const [i, it] of f.its.entries()) {
      const dep = f.leaves[i]!;
      if (!q.arriveBy && dep < q.time.getTime() - 30000) continue;
      if (!worthTheAccess(mainVehicle(it), f.rideMs, dep, shortestRide, fromHome, rules)) continue;
      // The drive has to earn its place: at least five minutes less than the fastest from the door.
      const min = (ms(it.arrival) - dep) / 60000;
      if (Number.isFinite(quickest) && min > quickest - ACCESS_MIN_SAVING) continue;
      kept.push({ site: f.site, rideMs: f.rideMs, route: f.route, it, dep });
    }
  }
  // Of two that drive, the one that leaves no earlier, arrives no later and changes no more.
  // What lies just beyond the stretch still counts here: a connection is not shown at the end
  // of the list when the next one, a few minutes later, makes it pointless.
  const best = kept
    .filter(
      (x) => !kept.some((y) => y !== x && y.dep >= x.dep && ms(y.it.arrival) <= ms(x.it.arrival) && y.it.changes <= x.it.changes && (y.dep > x.dep || ms(y.it.arrival) < ms(x.it.arrival) || y.it.changes < x.it.changes || y.rideMs < x.rideMs)),
    )
    .filter((x) => (q.arriveBy ? ms(x.it.arrival) >= covered : x.dep <= covered));

  // The way to each car park used, for the map (the matrix gives times only).
  const sites = [...new Set(best.map((x) => x.site))];
  const shapes = new Map(await Promise.all(sites.map(async (s) => [s, await safe(routing.street({ from: q.from, to: s, profile: 'car' }), null)] as const)));

  const trips = best
    .map(({ site, rideMs, route, it, dep }): Trip => {
      const departure = iso(dep);
      const arrival = iso(dep + rideMs);
      const price = site.prices.day;
      const drive: TripLeg = {
        mode: 'car',
        from: { name: 'START', lat: q.from.lat, lon: q.from.lon },
        to: { name: site.name, lat: site.lat, lon: site.lon },
        departure,
        arrival,
        scheduledDeparture: departure,
        scheduledArrival: arrival,
        realTime: false,
        durationMin: Math.round(rideMs / 60000),
        distanceM: Math.round(route.distanceM),
        geometry: shapes.get(site)?.geometry ?? [[q.from.lon, q.from.lat], [site.lon, site.lat]],
        parking: { name: site.name, ...(price !== null && price > 0 ? { pricePerDay: price } : {}) },
      };
      // The walk from the car park starts at the car park, not at a nameless point.
      const legs = it.legs.map((l, i) => (i === 0 && !isRide(l) ? { ...l, from: { ...l.from, name: site.name } } : l));
      const all = [drive, ...legs];
      return { id: tripId(all, departure, it.arrival), departure, arrival: it.arrival, durationMin: Math.round((ms(it.arrival) - dep) / 60000), changes: it.changes, legs: all };
    })
    .sort((a, b) => ms(a.departure) - ms(b.departure) || ms(a.arrival) - ms(b.arrival));
  return { trips, covered };
}
