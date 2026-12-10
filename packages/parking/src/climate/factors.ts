/**
 * G1: business travel and pool vehicle CO2 factors, from the same mobitool v3.1 file as commuting
 * (insights/scope3.ts), life cycle (headline) and direct only. The travel policy's own CO2 factors
 * are no longer read (Cyprien, 10 Dec 2026: one factor set for the climate report).
 *
 * - PT: the rail and bus mix of the insights options (legs are not known per trip).
 * - Car, car sharing: mobitool car per vehicle-km, one person in the car.
 * - Electric car: mobitool electric car.
 * - Van: no van row in the factor file: counted as a car (guess, said in the method).
 * - E-bike: mobitool e-bike life cycle, nothing direct.
 */
import { co2Factor } from '../../../engine/src/environment/co2.js';
import type { TravelFactor } from '../contract/climateTypes.js';
import { DEFAULT_INSIGHTS_OPTIONS } from '../insights/options.js';
import { DIRECT_FACTORS_VERSION, FACTORS_VERSION, factorValue, type FactorSet } from '../insights/scope3.js';

export { DIRECT_FACTORS_VERSION, FACTORS_VERSION, type FactorSet };

/** The factor file key behind each travel factor (for the method tables). */
export const TRAVEL_FACTOR_KEYS: Record<TravelFactor, string> = {
  pt: Object.entries(DEFAULT_INSIGHTS_OPTIONS.ptMix)
    .map(([k, s]) => `${k} ${Math.round(s * 100)}%`)
    .join(' + '),
  car: 'car',
  ev: 'car_electric',
  van: 'car (no van row)',
  ebike: 'ebike',
  none: 'none',
};

/** g CO2e per km for a business trip or a pool vehicle km. */
export function travelGPerKm(f: TravelFactor, set: FactorSet = 'lifecycle', ptMix: Record<string, number> = DEFAULT_INSIGHTS_OPTIONS.ptMix): number {
  switch (f) {
    case 'pt':
      return Object.entries(ptMix).reduce((a, [k, s]) => a + factorValue(k, set) * s, 0);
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
export function travelKgPerKm(f: TravelFactor, set: FactorSet = 'lifecycle'): number {
  return travelGPerKm(f, set) / 1000;
}
