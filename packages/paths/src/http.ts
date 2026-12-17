import type { LatLon } from '@pareto/engine/types';
import { decodeOptions } from './options.js';
import type { Endpoint, TripsQuery } from './types.js';

/** What the address of a request holds, read and checked. A bad request throws with its reason. */
export class BadRequest extends Error {}
const fail = (msg: string): never => {
  throw new BadRequest(msg);
};

/** The area the service answers for: Switzerland and what lies just across its borders. */
export const AREA = { minLat: 45, maxLat: 48.5, minLon: 5, maxLon: 11.5 } as const;
const LANGS = ['fr', 'de', 'it', 'en'];
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
/** Ids and cursors come back as the source gave them: printable, of a reasonable length. */
const TOKEN = /^[\x21-\x7e]{1,400}$/;

export const lang = (q: URLSearchParams): string => (LANGS.includes(q.get('lang') ?? '') ? q.get('lang')! : 'fr');

export function point(v: string | null, name: string): LatLon {
  const m = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(v ?? '');
  if (!m) return fail(`${name} must be "lat,lon"`);
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (lat < AREA.minLat || lat > AREA.maxLat || lon < AREA.minLon || lon > AREA.maxLon) return fail(`${name} is outside the area served`);
  return { lat, lon };
}

export function token(v: string | null, name: string): string {
  return v && TOKEN.test(v) ? v : fail(`${name} is missing or invalid`);
}
const optionalToken = (v: string | null, name: string): string | undefined => (v ? token(v, name) : undefined);

export function localTime(v: string | null): string | undefined {
  if (!v) return undefined;
  return LOCAL_TIME.test(v) && !Number.isNaN(Date.parse(`${v}:00Z`)) ? v : fail('time must be "YYYY-MM-DDTHH:MM"');
}

/** The largest section of the map stops are listed for, in degrees: about a town and its surroundings. */
export const STOPS_MAX_SPAN = 0.6;

export function box(q: URLSearchParams): { min: LatLon; max: LatLon } {
  const a = point(q.get('min'), 'min');
  const b = point(q.get('max'), 'max');
  const min = { lat: Math.min(a.lat, b.lat), lon: Math.min(a.lon, b.lon) };
  const max = { lat: Math.max(a.lat, b.lat), lon: Math.max(a.lon, b.lon) };
  if (max.lat - min.lat > STOPS_MAX_SPAN || max.lon - min.lon > STOPS_MAX_SPAN) return fail('the section of the map is too large');
  return { min, max };
}

function endpoint(q: URLSearchParams, name: 'from' | 'to'): Endpoint {
  const stopId = optionalToken(q.get(`${name}Stop`), `${name}Stop`);
  return { ...point(q.get(name), name), ...(stopId ? { stopId } : {}) };
}

export function tripsQuery(q: URLSearchParams): TripsQuery {
  const time = localTime(q.get('time'));
  const cursor = optionalToken(q.get('cursor'), 'cursor');
  return {
    from: endpoint(q, 'from'),
    to: endpoint(q, 'to'),
    ...(time ? { time } : {}),
    arriveBy: q.get('arr') === '1',
    options: decodeOptions(q.get('o')),
    ...(cursor ? { cursor } : {}),
    lang: lang(q),
    ...(q.get('quick') === '1' ? { quick: true } : {}),
  };
}

export function departuresQuery(q: URLSearchParams): { stopId: string; time?: string; n: number; cursor?: string; lang: string } {
  const time = localTime(q.get('time'));
  const cursor = optionalToken(q.get('cursor'), 'cursor');
  const n = Number(q.get('n') ?? 30);
  return {
    stopId: token(q.get('stop'), 'stop'),
    ...(time ? { time } : {}),
    n: Number.isInteger(n) && n >= 1 && n <= 60 ? n : 30,
    ...(cursor ? { cursor } : {}),
    lang: lang(q),
  };
}
