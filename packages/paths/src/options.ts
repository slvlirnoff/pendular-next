import { DEFAULT_OPTIONS, TRANSIT_GROUPS, type TransitGroup, type TripOptions } from './types.js';

/**
 * The traveller's options as one short word of an address: "c1.slow.no-boat". Only what
 * differs from the defaults is written, so that a plain search has none.
 *   c0, c1, c2            at most that many changes
 *   slow, fast            walking speed
 *   stepfree              no steps
 *   bike                  the bike comes along
 *   by-bike, by-car       how the first stop is reached
 *   to-bike               how the door is reached from the last stop
 *   no-rail, no-tram…     public transport left out
 */
export function encodeOptions(o: TripOptions): string {
  const w: string[] = [];
  if (o.maxChanges !== null) w.push(`c${o.maxChanges}`);
  if (o.walk !== 'normal') w.push(o.walk);
  if (o.stepFree) w.push('stepfree');
  if (o.bikeAlong) w.push('bike');
  if (o.access !== 'walk') w.push(`by-${o.access}`);
  if (o.egress !== 'walk') w.push(`to-${o.egress}`);
  for (const g of TRANSIT_GROUPS) if (!o.modes.includes(g)) w.push(`no-${g}`);
  return w.join('.');
}

export function decodeOptions(s: string | null | undefined): TripOptions {
  const o: TripOptions = { ...DEFAULT_OPTIONS, modes: [...DEFAULT_OPTIONS.modes] };
  for (const w of (s ?? '').split('.')) {
    if (w === 'c0' || w === 'c1' || w === 'c2') o.maxChanges = Number(w[1]) as 0 | 1 | 2;
    else if (w === 'slow' || w === 'fast') o.walk = w;
    else if (w === 'stepfree') o.stepFree = true;
    else if (w === 'bike') o.bikeAlong = true;
    else if (w === 'by-bike' || w === 'by-car') o.access = w.slice(3) as 'bike' | 'car';
    else if (w === 'to-bike') o.egress = 'bike';
    else if (w.startsWith('no-')) o.modes = o.modes.filter((g) => g !== (w.slice(3) as TransitGroup));
  }
  // Leaving everything out would leave nothing to search: all public transport again.
  if (o.modes.length === 0) o.modes = [...TRANSIT_GROUPS];
  return o;
}

/** How many options differ from the defaults: the number shown on the options button. */
export function changedOptions(o: TripOptions): number {
  return encodeOptions(o).split('.').filter(Boolean).length;
}
