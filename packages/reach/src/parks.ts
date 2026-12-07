import { existsSync } from 'node:fs';
import { loadCityParkRide, loadParking } from '../../engine/src/places/parking.js';
import type { ParkSite } from './field.js';

/** With a price above zero: a price of 0 in the source is far more often a gap than a free car park. */
const priced = (p: { day: number | null; month: number | null; year: number | null }): boolean => [p.day, p.month, p.year].some((v) => v != null && v > 0);

/**
 * The car parks Prisme sends people through, the priced ones as in Pareto: station car parks
 * (data/build/parking.json) and the car parks of a city's own park and ride. Their ids name them
 * in the prepared drives.
 */
export function loadParkSites(parkingPath: string): { parkRail: ParkSite[]; cityParkRide: ParkSite[] } {
  const sites = existsSync(parkingPath) ? loadParking(parkingPath) : [];
  return {
    parkRail: sites.filter((s) => s.kind === 'parkRail' && priced(s.prices)).map((s) => ({ id: `rail:${s.id}`, name: s.stationName ?? s.name, lat: s.lat, lon: s.lon, capacity: s.capacity })),
    cityParkRide: loadCityParkRide()
      .filter((s) => s.lat != null && s.lon != null && priced(s.prices))
      .map((s) => ({ id: `ride:${s.id}`, name: s.name, lat: s.lat!, lon: s.lon!, capacity: s.capacity })),
  };
}
