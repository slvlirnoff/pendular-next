import { CHILD_UNDER, DEFAULT_OPTIONS, MAX_ADULTS, MAX_CHILDREN, TRANSIT_GROUPS, type TransitGroup, type Traveller, type TripOptions } from './types.js';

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
 *   no-ondemand           no on-demand shuttle
 *   p2                    two adults (one by default)
 *   k4-9                  children aged 4 and 9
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
  if (!o.onDemand) w.push('no-ondemand');
  if (o.adults !== 1) w.push(`p${o.adults}`);
  if (o.children.length) w.push(`k${o.children.join('-')}`);
  return w.join('.');
}

export function decodeOptions(s: string | null | undefined): TripOptions {
  const o: TripOptions = { ...DEFAULT_OPTIONS, modes: [...DEFAULT_OPTIONS.modes], children: [] };
  for (const w of (s ?? '').split('.')) {
    if (w === 'c0' || w === 'c1' || w === 'c2') o.maxChanges = Number(w[1]) as 0 | 1 | 2;
    else if (w === 'slow' || w === 'fast') o.walk = w;
    else if (w === 'stepfree') o.stepFree = true;
    else if (w === 'bike') o.bikeAlong = true;
    else if (w === 'by-bike' || w === 'by-car') o.access = w.slice(3) as 'bike' | 'car';
    else if (w === 'to-bike') o.egress = 'bike';
    else if (w === 'no-ondemand') o.onDemand = false;
    else if (/^p\d$/.test(w)) o.adults = Math.min(MAX_ADULTS, Math.max(1, Number(w.slice(1))));
    else if (/^k\d{1,2}(-\d{1,2})*$/.test(w)) o.children = w.slice(1).split('-').map(Number).filter((a) => a < CHILD_UNDER).slice(0, MAX_CHILDREN);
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

/** The people of the options, adults first, as the shop is told. */
export const travellersOf = (o: Pick<TripOptions, 'adults' | 'children'>): Traveller[] => [
  ...Array.from({ length: o.adults }, () => ({ kind: 'adult' as const })),
  ...o.children.map((age) => ({ kind: 'child' as const, age })),
];

/** Who pays the train: the adults, and the children from 6 (under 6 they travel free). */
export const trainPayers = (o: Pick<TripOptions, 'adults' | 'children'>): number => o.adults + o.children.filter((a) => a >= 6).length;
