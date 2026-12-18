import { DEFAULT_OPTIONS, type PathsPlace, type PlaceKind, type TripOptions } from '@pareto/paths/types';
import { decodeOptions, encodeOptions } from '@pareto/paths/options';

/** When to travel: now, or leaving at or arriving by a local time "YYYY-MM-DDTHH:MM". */
export type TimeChoice = { mode: 'now' } | { mode: 'depart' | 'arrive'; at: string };

/**
 * Everything the page shows is in its address: no account, nothing stored. A link opens the
 * same place, the same search, the same connection.
 *   p      the place looked at             r     the run of a vehicle leaving from it
 *   from, to                               the ends of a trip (either may be missing while it is chosen)
 *   t, arr the time, leaving or arriving   o     the options (see @pareto/paths/options)
 *   c      the connection open in full
 *   z      an on-demand zone open in full
 */
export interface View {
  place: PathsPlace | null;
  run: string | null;
  /** Planning a trip: the two fields are on screen, even when both are still empty. */
  plan: boolean;
  from: PathsPlace | null;
  to: PathsPlace | null;
  time: TimeChoice;
  options: TripOptions;
  trip: string | null;
  /** An on-demand zone (GTFS-Flex id) open in full, while no place is looked at. */
  zone: string | null;
}

export const EMPTY_VIEW: View = { place: null, run: null, plan: false, from: null, to: null, time: { mode: 'now' }, options: DEFAULT_OPTIONS, trip: null, zone: null };

const TAG: Record<Exclude<PlaceKind, 'stop'>, string> = { address: 'a', place: 'p', point: 'x' };
const KIND: Record<string, PlaceKind> = { a: 'address', p: 'place', x: 'point' };

/** "46.52080,6.63030~Lausanne, Flon~sch_Parent8501181": position, name, then the stop's id or the kind. */
export function encodePlace(p: PathsPlace): string {
  const name = [p.name, p.detail].filter(Boolean).join(', ').replace(/~/g, '-');
  return `${p.lat.toFixed(5)},${p.lon.toFixed(5)}~${name}~${p.kind === 'stop' && p.stopId ? `s${p.stopId}` : TAG[p.kind === 'stop' ? 'place' : p.kind]}`;
}

export function decodePlace(v: string | null): PathsPlace | null {
  if (!v) return null;
  const [pos, name = '', tag = 'x'] = v.split('~');
  const [lat, lon] = (pos ?? '').split(',').map(Number);
  if (lat === undefined || lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  if (tag.startsWith('s') && tag.length > 1) return { name, kind: 'stop', lat, lon, stopId: tag.slice(1) };
  return { name, kind: KIND[tag] ?? 'point', lat, lon };
}

/**
 * An end given by its stop alone, "~Luzern~s8505000" (no position): a shop knows the stops of a ticket by their
 * number and name, not where they are. The page looks the stop up and puts its position in the address.
 */
export function stopOnly(v: string | null): { name: string; stopId: string } | null {
  const m = /^~([^~]*)~s(.+)$/.exec(v ?? '');
  return m ? { name: m[1]!, stopId: m[2]! } : null;
}

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;

export function toQuery(v: View): string {
  const q = new URLSearchParams();
  if (v.plan) {
    if (v.from) q.set('from', encodePlace(v.from));
    if (v.to) q.set('to', encodePlace(v.to));
    if (!v.from && !v.to) q.set('plan', '1');
    if (v.time.mode !== 'now') q.set('t', v.time.at);
    if (v.time.mode === 'arrive') q.set('arr', '1');
    const o = encodeOptions(v.options);
    if (o) q.set('o', o);
    if (v.trip && v.from && v.to) q.set('c', v.trip);
  } else if (v.place) {
    q.set('p', encodePlace(v.place));
    if (v.run) q.set('r', v.run);
  } else if (v.zone) {
    q.set('z', v.zone);
  }
  // Commas and tildes are safe in a query and keep an address readable.
  return q.toString().replace(/%2C/g, ',').replace(/%7E/g, '~').replace(/%3A/g, ':');
}

export function fromQuery(search: string): View {
  const q = new URLSearchParams(search);
  const from = decodePlace(q.get('from'));
  const to = decodePlace(q.get('to'));
  const plan = !!from || !!to || q.get('plan') === '1';
  const t = q.get('t');
  const time: TimeChoice = t && LOCAL_TIME.test(t) ? { mode: q.get('arr') === '1' ? 'arrive' : 'depart', at: t } : { mode: 'now' };
  if (plan) return { place: null, run: null, plan, from, to, time, options: decodeOptions(q.get('o')), trip: from && to ? q.get('c') : null, zone: null };
  const place = decodePlace(q.get('p'));
  const zone = q.get('z');
  return { ...EMPTY_VIEW, place, run: place ? q.get('r') : null, time, options: decodeOptions(q.get('o')), zone: !place && zone && /^[\w:.-]{1,80}$/.test(zone) ? zone : null };
}

/** Two places are the same when they are the same stop, or the same point under the same name. */
export function samePlace(a: PathsPlace | null, b: PathsPlace | null): boolean {
  if (!a || !b) return a === b;
  if (a.stopId || b.stopId) return a.stopId === b.stopId;
  return a.name === b.name && Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5;
}

/** The search a view asks for, as one word: the results on screen belong to one such search. */
export function searchKey(v: View): string | null {
  if (!v.plan || !v.from || !v.to) return null;
  return [encodePlace(v.from), encodePlace(v.to), v.time.mode === 'now' ? 'now' : `${v.time.mode}@${v.time.at}`, encodeOptions(v.options)].join('|');
}
