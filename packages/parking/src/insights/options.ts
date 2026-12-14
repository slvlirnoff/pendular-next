/**
 * Thresholds the insights compute uses. Each is a (guess) of the spec or of W7: a setting with a
 * default, never a constant in the code. Company-wide ones (privacy, carpool, shuttle, space
 * value) live in CompanyConfig; the rest are here and can be passed per call.
 */
import { TOOL_DEFAULTS } from '../config.js';

export interface InsightsOptions {
  /**
   * Bad PT: PT/car ratio at least this (only when PT takes over `ratioFromPtMin` minutes, or there
   * is no PT trip), or PT over `ptMin` minutes, or PT arrives after the start, or fewer than
   * `minConnections` PT connections reach the site in the arrival window (C2; the company's
   * `CompanyConfig.badPt.minDeparturesInWindow` when `InsightsInput.config` is given). People who
   * walk to work within `walkMaxMin` are never bad PT (Cyprien, 10 Dec): with a car trip of a few
   * minutes any PT trip gives a high ratio, and next to the site the router gives no PT trip at all.
   */
  badPt: { ptCarRatio: number; ptMin: number; minConnections: number; ratioFromPtMin?: number };
  /** Could switch: holds a permit and PT/car ratio at most this. Also the modelled-vs-declared gap. */
  couldSwitchRatio: number;
  /** Bike potential: under bikeKm by bike or ebikeKm by e-bike, climb under climbM. */
  bike: { bikeKm: number; ebikeKm: number; climbM: number };
  /** Park and Rail: drive to the station under maxDriveMin, and the train saves at least minSavingMin vs PT. */
  parkRail: { maxDriveMin: number; minSavingMin: number };
  /** Modelled split: walk wins under this many minutes. Also the walking distance the bad-PT and shift-gap finders leave out. */
  walkMaxMin: number;
  /** Realistic potential: the computed alternative a survey "yes or maybe" must stay within. */
  realistic: { ptCarRatio: number; ptMin: number; bikeKm: number; ebikeKm: number; climbM: number };
  /** Working weeks a year; 44 x 5 = 220 commuting days for a full week. */
  workingWeeksPerYear: number;
  /**
   * PT share of rail and bus per person-km for the CO2 factor, when legs are not known. Keys are
   * mobitool factor keys of packages/engine/data/factors/co2.json; shares add up to 1.
   */
  ptMix: Record<string, number>;
  /** Car occupants in a carpool when the survey does not say. */
  carpoolOccupants: number;
  /** Road km per straight-line km, when a mode has no km of its own. */
  roadFactor: number;
  /** Park and Rail: speed of the drive to the station, to split the km into car and train. */
  parkRailDriveKmh: number;
  /**
   * Shuttles: home-area radius (about 10 min by road), seats, loop at the ends, the last leg that
   * counts as "long", and how far from the site a feeder's homes must be (default twice the radius).
   */
  shuttle: { feederRadiusKm: number; seats: number; loopMin: number; lastMileWalkMin: number; lastMileHeadwayMin: number; feederMinSiteKm?: number };
  /** Carpool: speed used to turn a detour in km into minutes when the route has none. */
  carpoolDetourKmh: number;
  /**
   * Carpool (Cyprien 14 Dec, "not real crews"): minutes each pick-up stop costs on top of the drive off
   * the route (leave the main road, wait, get back on), and the share of the driver's drive a rider's
   * own drive must be at least (a colleague 3 km from the site is not picked up 50 km out).
   */
  carpoolStopMin?: number;
  carpoolRiderShare?: number;
  /**
   * Findings (insights review, 14 Dec), fixed until I11 learns them per site: PT at most `ptExtraMin`
   * slower than the car and under `ptMaxMin`; e-bike at most `bikeExtraMin` slower; a long PT
   * commute from `longPtMin`; someone parks from `parksFromDays` day bookings a year; turned away
   * from `minTurnedAwayDays` days.
   */
  findings: { ptExtraMin: number; ptMaxMin: number; bikeExtraMin: number; longPtMin: number; parksFromDays: number; minTurnedAwayDays: number };
  /**
   * Shuttle (I6): share of drivers who would take a trip this many minutes slower than their car
   * (upper bound of each band, then the share). Read from the 2026 year: of the people whose PT trip
   * is that much slower, the share who commute by PT.
   */
  acceptance: [number, number][];
  /** Shuttles: also propose feeders from home areas (off since I6: last mile only). */
  shuttleFeeder?: boolean;
}

export const DEFAULT_INSIGHTS_OPTIONS: InsightsOptions = {
  badPt: { ptCarRatio: 2, ptMin: 60, minConnections: TOOL_DEFAULTS.badPt.minDeparturesInWindow, ratioFromPtMin: 30 },
  couldSwitchRatio: 1.3,
  bike: { bikeKm: 8, ebikeKm: 15, climbM: 300 },
  parkRail: { maxDriveMin: 15, minSavingMin: 5 },
  walkMaxMin: 20,
  realistic: { ptCarRatio: 1.6, ptMin: 60, bikeKm: 8, ebikeKm: 15, climbM: 300 },
  workingWeeksPerYear: 44,
  ptMix: { rail_regional: 0.8, bus_city: 0.2 },
  carpoolOccupants: 2,
  roadFactor: 1.3,
  parkRailDriveKmh: 40,
  shuttle: { feederRadiusKm: 4, seats: 16, loopMin: 10, lastMileWalkMin: 10, lastMileHeadwayMin: 20, feederMinSiteKm: 8 },
  carpoolDetourKmh: 35,
  carpoolStopMin: 3,
  carpoolRiderShare: 0.3,
  findings: { ptExtraMin: 10, ptMaxMin: 45, bikeExtraMin: 10, longPtMin: 60, parksFromDays: 40, minTurnedAwayDays: 5 },
  acceptance: [[0, 0.75], [5, 0.7], [10, 0.56], [15, 0.38], [20, 0.34], [30, 0.3], [45, 0.1], [Infinity, 0]],
};

export function withDefaults(o?: Partial<InsightsOptions>): InsightsOptions {
  return { ...DEFAULT_INSIGHTS_OPTIONS, ...(o ?? {}) };
}

/** The options with the company's configured values (C2: bad-PT connections in the window). */
export function optionsForConfig(config: { badPt?: { minDeparturesInWindow: number } } | null | undefined, o?: Partial<InsightsOptions>): InsightsOptions {
  const base = withDefaults(o);
  const n = config?.badPt?.minDeparturesInWindow;
  return n === undefined ? base : { ...base, badPt: { ...base.badPt, minConnections: n } };
}
