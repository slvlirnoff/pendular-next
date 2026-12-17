import type { CataloguePlace } from './api';

/** The id of a place picked on the map in Paths (not one of the list). */
export const PICKED = 'picked';
/** A place of the list this close to the one picked is taken instead (as the operator does). */
const SNAP_M = 150;
/** A list place with the very name sent is taken up to this far (a station placed differently by Paths and the list). */
const NAME_M = 1000;
const metres = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 76_000, (a[1] - b[1]) * 111_000);

/**
 * The From place of /ride?from=&fromName= (from Paths): a list place by stop number or very name, else a place
 * picked on the map away from the list (added under the name Paths gave it), else the nearest list place.
 */
export function fromPlace(ps: CataloguePlace[], from?: string | null, fromName?: string | null): { picked?: CataloguePlace; hit?: CataloguePlace } {
  // Paths sends "lat,lon"; accept "lon,lat" too (Swiss latitudes are above 45, longitudes below 11)
  const [a1, a2] = (from ?? '').split(',').map(Number);
  const [lon, lat] = a1 && a2 && a1 > a2 ? [a2, a1] : [a1, a2];
  const at: [number, number] | undefined = lon && lat ? [lon, lat] : undefined;
  const near = at ? [...ps].filter((p) => p.coord).sort((a, b) => metres(a.coord!, at) - metres(b.coord!, at))[0] : undefined;
  const fname = fromName?.trim().toLowerCase();
  const named = ps.find((p) => (p.stop && p.stop === from) || (fname && p.name.toLowerCase() === fname && (!at || !p.coord || metres(p.coord, at) <= NAME_M)));
  const picked: CataloguePlace | undefined = !named && at && fromName?.trim() && (!near || metres(near.coord!, at) > SNAP_M) ? { id: PICKED, zone: 'gotthard', name: fromName.trim().slice(0, 120), coord: at } : undefined;
  const hit = named ?? picked ?? ps.find((p) => p.id === from) ?? near ?? ps.find((p) => fname && p.name.toLowerCase().startsWith(fname));
  return { picked, hit };
}
