import type { LatLon } from '@pareto/engine/types';
import { encodeOptions } from '@pareto/paths/options';
import type { FareTrip } from '@pareto/paths/fares';
import type { FlexZone, FlexZoneSummary, Formation, Journey, MapStop, PathsPlace, Run, StopBoard, TripFare, TripOptions, TripsAnswer } from '@pareto/paths/types';
import type { TimeChoice } from './url.js';

type Params = Record<string, string | undefined>;

const query = (params: Params) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  return q;
};

async function answer<T>(path: string, res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return (await res.json()) as T;
}

/** What says nothing about the traveller: a stop, a vehicle, a section of the map. */
const get = async <T>(path: string, params: Params, signal?: AbortSignal) => answer<T>(path, await fetch(`/api/paths/${path}?${query(params)}`, { signal }));

/**
 * What says where someone is or goes (a position, the ends of a trip, what is typed in the
 * search) is sent in the body of the request: addresses of requests end up in server logs.
 */
const post = async <T>(path: string, params: Params, signal?: AbortSignal) => answer<T>(path, await fetch(`/api/paths/${path}`, { method: 'POST', body: query(params), signal }));

const ll = (p: LatLon) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

export const searchPlaces = (text: string, lang: string, near: LatLon | null, signal?: AbortSignal) =>
  post<PathsPlace[]>('places', { q: text, lang, near: near ? ll(near) : undefined }, signal);

export const placeAt = (at: LatLon, lang: string, signal?: AbortSignal) => post<PathsPlace>('at', { ll: ll(at), lang }, signal);

export const stopsIn = (min: LatLon, max: LatLon, lang: string, signal?: AbortSignal) => get<MapStop[]>('stops', { min: ll(min), max: ll(max), lang }, signal);

export const departures = (stopId: string, lang: string, cursor?: string, signal?: AbortSignal) => get<StopBoard>('departures', { stop: stopId, lang, cursor, n: '30' }, signal);

export const run = (tripId: string, lang: string, signal?: AbortSignal) => get<Run>('run', { id: tripId, lang }, signal);

export interface TripSearch {
  from: PathsPlace;
  to: PathsPlace;
  time: TimeChoice;
  options: TripOptions;
}

/** `quick`: public transport alone, at once (the answer says whether shuttles may follow). */
export const trips = (s: TripSearch, lang: string, cursor?: string, signal?: AbortSignal, quick = false) =>
  post<TripsAnswer>(
    'trips',
    {
      from: ll(s.from),
      fromStop: s.from.stopId,
      to: ll(s.to),
      toStop: s.to.stopId,
      time: s.time.mode === 'now' ? undefined : s.time.at,
      arr: s.time.mode === 'arrive' ? '1' : undefined,
      o: encodeOptions(s.options),
      cursor,
      lang,
      quick: quick ? '1' : undefined,
    },
    signal,
  );

/** The train at the platform where a ride boards it (today only). Stops and a train: nothing about the traveller. */
export const formation = (j: Journey, from: string, to: string | undefined, signal?: AbortSignal) =>
  get<Formation>('formation', { op: j.operator, train: j.number, day: j.day, from, to }, signal);

/** Prices of trips (fareTrip of @pareto/paths/fares), in the body: they say where someone goes. */
export const fares = async (trips: FareTrip[], halfFare: boolean, signal?: AbortSignal) =>
  answer<Record<string, TripFare | null>>('fares', await fetch('/api/paths/fares', { method: 'POST', body: JSON.stringify({ trips, halfFare }), headers: { 'content-type': 'application/json' }, signal }));

/** The on-demand zones overlapping a section of the map (outlines and stops; any size). */
export const zonesIn = (min: LatLon, max: LatLon, signal?: AbortSignal) => get<FlexZoneSummary[]>('zones', { min: ll(min), max: ll(max) }, signal);

/** One zone in full: hours, booking, price, whether it runs now, its pick-up points. */
export const zone = (id: string, lang: string, signal?: AbortSignal) => get<FlexZone>('zone', { id, lang }, signal);
