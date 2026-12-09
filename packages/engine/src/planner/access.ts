import { haversineKm } from '../places/parking.js';
import type { LatLon, LegMode, ReachableStop, RuleSet, StreetRoute } from '../types.js';

/**
 * Driving or riding to a station and going on by public transport: which sites are worth it.
 * These rules are shared by the commute comparison (planner/compare.ts) and by the trip planner
 * Paths (packages/paths), so that both suggest the same car parks for the same trip.
 */

/** Longest public transport time considered from an access station to the destination, minutes. */
export const REACH_MAX_MIN = 120;
/** A station is searched when its estimate is within this many minutes of public transport from home. */
export const REACH_MARGIN_MIN = 20;
/** Minutes a car or bike access must save on public transport from home to be shown. */
export const ACCESS_MIN_SAVING = 5;

/** Sites within `km` of home as the crow flies, and not right next to the destination. */
export function accessSitesNear<S extends LatLon>(sites: S[], home: LatLon, work: LatLon, km: number, rules: Pick<RuleSet, 'accessMinKmFromWork'>): S[] {
  return sites.filter((s) => haversineKm(home, s) <= km && haversineKm(work, s) >= rules.accessMinKmFromWork);
}

/**
 * The P+Rail car parks worth asking a driving time for: within reach of home, not at the door
 * (one walks there), not next to the destination. `priced`: a car park is offered only with a
 * known price above zero (a price of CHF 0 in the source is far more often a gap than a free
 * car park).
 */
export function parkRailCandidates<S extends LatLon>(
  sites: S[],
  home: LatLon,
  work: LatLon,
  rules: Pick<RuleSet, 'parkRailMaxDriveMin' | 'accessMinKmFromHome' | 'accessMinKmFromWork'>,
  priced: (s: S) => boolean,
): S[] {
  return accessSitesNear(sites, home, work, rules.parkRailMaxDriveMin * 1.1, rules).filter((s) => priced(s) && haversineKm(home, s) >= rules.accessMinKmFromHome);
}

/** The shortest time per stop over several answers; null when none came back. */
export function mergeReach(answers: (ReachableStop[] | null)[]): ReachableStop[] | null {
  const ok = answers.filter((a): a is ReachableStop[] => a !== null);
  if (ok.length === 0) return null;
  const best = new Map<string, ReachableStop>();
  for (const a of ok) {
    for (const r of a) {
      const key = `${r.lat},${r.lon}`;
      const prev = best.get(key);
      if (!prev || r.minutes < prev.minutes) best.set(key, r);
    }
  }
  return [...best.values()];
}

/** Minutes by public transport from a site to the destination: its nearest reachable stop, plus the walk to it. */
export function onwardMin(reach: ReachableStop[] | null, site: LatLon): number | null {
  if (!reach) return null;
  let best: number | null = null;
  for (const r of reach) {
    if (Math.abs(r.lat - site.lat) > 0.006 || Math.abs(r.lon - site.lon) > 0.009) continue;
    const walkMin = (haversineKm(site, r) * 1000) / 75;
    if (walkMin > 8) continue;
    if (best === null || r.minutes + walkMin < best) best = r.minutes + walkMin;
  }
  return best;
}

export interface RankedSite<S> {
  site: S;
  route: StreetRoute;
  /** The public transport time from the site is known (from `reach`), not guessed. */
  known: boolean;
  /** Minutes door to door by this site, estimated: the way there, the change, the way on. */
  guess: number;
}

/**
 * The sites worth a full timetable search, best first.
 *   carMin    the whole way by car at rush hour, minutes (Infinity when unknown)
 *   peakOf    rush-hour factor of a drive to a place
 *   reach     public transport time from every stop to the destination (null: guessed from the
 *             straight line)
 *   quickest  fastest public transport from home, minutes (Infinity when there is none)
 */
export function rankAccessSites<S extends LatLon>(
  kind: 'parkRail' | 'cityParkRide' | 'bikeRide',
  cands: S[],
  routes: (StreetRoute | null)[],
  o: {
    work: LatLon;
    legMode: LegMode;
    transferMin: number;
    carMin: number;
    peakOf: (r: StreetRoute, to: LatLon) => number;
    reach: ReachableStop[] | null;
    quickest: number;
    rules: Pick<RuleSet, 'cityParkRideMaxDetour' | 'parkRailMaxDriveShare' | 'bikeRideMinMin' | 'accessCandidates'>;
  },
): RankedSite<S>[] {
  const { rules, carMin, peakOf, reach, quickest } = o;
  return (
    cands
      .map((site, i) => ({ site, route: routes[i] ?? null }))
      .filter((c): c is { site: S; route: StreetRoute } => c.route !== null)
      // Driving most of the way and then changing is not park and ride; a two-minute ride is a walk.
      .filter((c) => kind !== 'cityParkRide' || c.route.durationMin * peakOf(c.route, c.site) <= carMin * rules.cityParkRideMaxDetour)
      .filter((c) => kind !== 'parkRail' || c.route.durationMin * peakOf(c.route, c.site) <= carMin * rules.parkRailMaxDriveShare)
      .filter((c) => kind !== 'bikeRide' || c.route.durationMin >= rules.bikeRideMinMin)
      // Rank by access time plus the public transport time from the site to the destination.
      // That time comes from the one-to-all answer; without it, from a straight-line guess.
      .map((c) => {
        const pt = onwardMin(reach, c.site);
        return { ...c, known: pt !== null, guess: c.route.durationMin * (o.legMode === 'car' ? peakOf(c.route, c.site) : 1) + o.transferMin + (pt ?? (haversineKm(c.site, o.work) / 55) * 60) };
      })
      // With real times: a site with no public transport to the destination within the limit is
      // out, and so is one that cannot come near the fastest public transport from home (the
      // one-to-all time includes waiting, hence the margin).
      .filter((c) => !reach || c.known)
      .filter((c) => !reach || !Number.isFinite(quickest) || c.guess <= quickest + REACH_MARGIN_MIN)
      .sort((a, b) => a.guess - b.guess)
      .slice(0, rules.accessCandidates)
  );
}

/** A connection from home, as far as the drive to a station is judged against it. */
export interface HomeConnection {
  /** Leaving home, ms. */
  dep: number;
  /** Its vehicles in order (trip ids). */
  vehicles?: string[];
}

/**
 * Whether a connection from a site is worth the drive or ride there. A vehicle that one can
 * walk to from home, or board at a site nearer home, is not chased further down its line. One
 * reached from home only through a feeder is worth it when one leaves home clearly later.
 *   main          the vehicle one spends the longest in (undefined: no vehicle, always kept)
 *   rideMs        the drive or ride to this site
 *   dep           leaving home for this connection, ms
 *   shortestRide  per vehicle boarded at a site, the shortest drive or ride to such a site
 */
export function worthTheAccess(
  main: string | undefined,
  rideMs: number,
  dep: number,
  shortestRide: ReadonlyMap<string, number>,
  fromHome: HomeConnection[],
  rules: Pick<RuleSet, 'sameVehicleMinSaving'>,
): boolean {
  if (main === undefined) return true;
  if ((shortestRide.get(main) ?? Infinity) < rideMs - 60000) return false;
  const same = fromHome.filter((h) => h.vehicles?.includes(main));
  if (same.some((h) => h.vehicles?.[0] === main)) return false;
  return same.every((h) => dep - h.dep >= rules.sameVehicleMinSaving * 60000);
}
