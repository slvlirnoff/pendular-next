/**
 * G1: business travel and pool vehicle CO2 factors, from the same mobitool v3.1 file as commuting
 * (insights/scope3.ts), life cycle (headline) and direct only. The travel policy's own CO2 factors
 * are no longer read (Cyprien, 10 Dec 2026: one factor set for the climate report).
 *
 * - PT: Swiss rail (a work trip by public transport is a train trip, not the commuting rail and city
 *   bus mix): long-distance rail from LONG_DISTANCE_KM one way, else regional rail.
 * - Car, car sharing: mobitool car per vehicle-km, one person in the car.
 * - Electric car: mobitool electric car.
 * - Van: no van row in the factor file: counted as a car (guess, said in the method).
 * - E-bike: mobitool e-bike life cycle, nothing direct.
 */
import { co2Factor } from '../../../engine/src/environment/co2.js';
import type { TravelFactor } from '../contract/climateTypes.js';
import { DIRECT_FACTORS_VERSION, FACTORS_VERSION, factorValue, type FactorSet } from '../insights/scope3.js';

export { DIRECT_FACTORS_VERSION, FACTORS_VERSION, type FactorSet };

/** The factor file key behind each travel factor (for the method tables). */
/** One way from this many km, a work trip by train counts as long-distance rail. */
export const LONG_DISTANCE_KM = 40;

export const TRAVEL_FACTOR_KEYS: Record<TravelFactor, string> = {
  pt: `rail_regional, rail_long from ${LONG_DISTANCE_KM} km one way`,
  car: 'car',
  ev: 'car_electric',
  van: 'car (no van row)',
  ebike: 'ebike',
  none: 'none',
};

/** g CO2e per km for a business trip or a pool vehicle km. `oneWayKm`: the trip's length one way (PT: regional or long-distance rail). */
export function travelGPerKm(f: TravelFactor, set: FactorSet = 'lifecycle', oneWayKm?: number): number {
  switch (f) {
    case 'pt':
      return factorValue(oneWayKm !== undefined && oneWayKm >= LONG_DISTANCE_KM ? 'rail_long' : 'rail_regional', set);
    case 'car':
    case 'van':
      return factorValue('car', set);
    case 'ev':
      return factorValue('car_electric', set);
    case 'ebike':
      return set === 'direct' ? 0 : (co2Factor('ebike')?.gPerKm ?? 0);
    case 'none':
      return 0;
  }
}

/** kg CO2e per km (the trip search and the policy read this). */
export function travelKgPerKm(f: TravelFactor, set: FactorSet = 'lifecycle', oneWayKm?: number): number {
  return travelGPerKm(f, set, oneWayKm) / 1000;
}

/**
 * Pool vehicles as the company's own emissions (GHG Protocol, ch. 4 and 6), g per vehicle-km,
 * from the same mobitool v3.1 rows (read 10 Dec 2026 on Cyprien's copy of the workbook, sheet
 * mobitool-Faktoren-v3.1, GWP100a, per pkm x the row's load, column T):
 * - Scope 1, fuel burnt (car, van): direct, columns Z + AA (row 59: (110.41 + 2.58) x 1.6).
 * - Scope 2, electricity (electric car, e-bike): energy chain, column AB (row 90: 19.233 x 1.6;
 *   row 10: 0.965 x 1). The energy chain of mobitool is the Swiss consumer mix from the plant to
 *   the socket: a location-based Scope 2.
 * The vehicle, its upkeep and the road (the rest of the life cycle) are Scope 3 (cat. 1 and 2),
 * shown beside as the life-cycle figure.
 */
export const SCOPE_G_PER_VKM = { car: 180.784, van: 180.784, ev: 30.773, ebike: 0.965 } as const;

/** The Scope 1 or 2 factor of a pool vehicle (0 for a factor that is no pool vehicle). */
export function scopeGPerKm(f: TravelFactor): number {
  return f === 'car' || f === 'van' || f === 'ev' || f === 'ebike' ? SCOPE_G_PER_VKM[f] : 0;
}
