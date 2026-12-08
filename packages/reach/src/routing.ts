import http from 'node:http';
import https from 'node:https';
import type { LatLon } from '../../engine/src/types.js';
import { rasterMinutes, readRaster, type Raster } from './raster.js';
import { SectionReader, roadMinutes, type RoadTimes } from './sections.js';

/** A stop reached by a one-to-all search, with the minutes between it and the place. */
export interface StopTime {
  /** The stop's id in the timetable (or its coordinates when it has none). */
  key: string;
  name: string;
  lat: number;
  lon: number;
  minutes: number;
}

/** On the streets without a car: on foot, by bike, by e-bike. */
export type StreetMode = 'walk' | 'bike' | 'ebike';

/** What the reach engine asks of the routing engines. `towards`: from the many places to the one, else from the one to the many. */
export interface ReachRouting {
  /** Public transport between one place and every stop: arriving at `timeIso` (towards) or leaving then. */
  transit(q: { one: LatLon; timeIso: string; towards: boolean; maxMin: number; maxTransfers?: number }): Promise<StopTime[]>;
  /**
   * Minutes on foot, by bike or by e-bike along the streets and paths, slopes counted, between
   * one place and the centres of many hectares, up to `maxMin`; null where there is no way.
   */
  street(mode: StreetMode, one: LatLon, many: LatLon[], towards: boolean, maxMin: number): Promise<(number | null)[]>;
  /**
   * Minutes by car at rush hour (the road speeds carry the slow-down) between one place and the
   * centres of many hectares, at least up to `maxMin`; null where the search did not reach.
   */
  car(one: LatLon, many: LatLon[], towards: boolean, maxMin: number): Promise<(number | null)[]>;
}

const agents = { 'http:': new http.Agent({ keepAlive: true, maxSockets: 16 }), 'https:': new https.Agent({ keepAlive: true, maxSockets: 16 }) };

/**
 * One JSON call on Node's classic HTTP client: its built-in fetch stops the process on MOTIS's
 * large one-to-all answers (see apps/api/src/httpGet.ts).
 */
export function callJson<T>(method: 'GET' | 'POST', url: URL, body?: string, timeoutMs = 90_000): Promise<T> {
  return new Promise<T>((ok, fail) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(
      url,
      { method, agent: agents[url.protocol as 'http:' | 'https:'], timeout: timeoutMs, headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {} },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('error', fail);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode ?? 0) >= 300) return fail(new Error(`${url.host}${url.pathname}: ${res.statusCode} ${text.slice(0, 200)}`));
          try {
            ok(JSON.parse(text) as T);
          } catch (e) {
            fail(e as Error);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`timeout: ${url.host}${url.pathname}`)));
    req.on('error', fail);
    if (body) req.write(body);
    req.end();
  });
}

const ll = (p: LatLon) => ({ lat: Number(p.lat.toFixed(6)), lon: Number(p.lon.toFixed(6)) });

/**
 * MOTIS for public transport, Valhalla for the streets: the car, the bike, the e-bike and the walk.
 *
 * Valhalla's tiles must carry the rush-hour speeds (data/scripts/valhalla-jam.py) and the slopes
 * (terrain heights at build time), and it must answer isochrones as rasters (GeoTIFF).
 *
 * Every way of travelling is one search outward from the site, or in towards it, and every
 * hectare then reads its own time from the answer. On foot and by bike the answer is a raster
 * of about a hectare a cell: a tenth of a second for every hectare within an hour. By car a
 * raster as far as 90 minutes has cells of 550 by 380 m, so the answer is the road sections
 * reached, each with its time (sections.ts): a hectare takes the nearest point of a road.
 * A matrix, the places joined to their roads one by one, is kept for the prepared drives to the
 * car parks only: from a point inside Zurich's main station it reached 1 km on foot, and by car
 * it is over 3 minutes from the single route for 4 % of hectares.
 */
export class MotisValhallaRouting implements ReachRouting {
  constructor(private readonly cfg: { motisUrl: string; valhallaUrl: string }) {}

  async transit(q: { one: LatLon; timeIso: string; towards: boolean; maxMin: number; maxTransfers?: number }): Promise<StopTime[]> {
    const u = new URL('/api/v6/one-to-all', this.cfg.motisUrl);
    u.searchParams.set('one', `${q.one.lat.toFixed(6)},${q.one.lon.toFixed(6)}`);
    u.searchParams.set('time', q.timeIso);
    u.searchParams.set('arriveBy', String(q.towards));
    u.searchParams.set('maxTravelTime', String(q.maxMin));
    if (q.maxTransfers !== undefined) u.searchParams.set('maxTransfers', String(q.maxTransfers));
    const r = await callJson<{ all?: { place?: { stopId?: string; name: string; lat: number; lon: number }; duration?: number }[] }>('GET', u);
    const out: StopTime[] = [];
    for (const a of r.all ?? []) {
      if (!a.place || typeof a.duration !== 'number') continue;
      out.push({ key: a.place.stopId ?? `${a.place.lat},${a.place.lon}`, name: a.place.name, lat: a.place.lat, lon: a.place.lon, minutes: a.duration });
    }
    return out;
  }

  async street(mode: StreetMode, one: LatLon, many: LatLon[], towards: boolean, maxMin: number): Promise<(number | null)[]> {
    if (many.length === 0) return [];
    const r = await valhallaRaster(this.cfg.valhallaUrl, one, towards, mode, maxMin);
    return many.map((p) => {
      const m = rasterMinutes(r, p.lat, p.lon, OFF_PATH_M_PER_MIN);
      return m <= maxMin ? m : null;
    });
  }

  async car(one: LatLon, many: LatLon[], towards: boolean, maxMin: number): Promise<(number | null)[]> {
    if (many.length === 0) return [];
    const r = await valhallaSections(this.cfg.valhallaUrl, one, towards, 'car', maxMin);
    return many.map((p) => roadMinutes(r, p.lat, p.lon));
  }
}

/**
 * How Valhalla is asked for each way of travelling.
 *
 * Car: the speeds at rush hour ("constrained"). The site, a car park and a place of a matrix are
 * joined to the nearest road a car can start from: not a motorway or an expressway, a ramp or a
 * tunnel that happens to pass by.
 * Walk and bikes: the speed on the flat; Valhalla slows down uphill and speeds up downhill from
 * the slope of each section, so the way there and the way back differ. No boat is taken. The
 * bike is a plain one ridden at 16 km/h, the e-bike one assisted up to 25 km/h ridden at 22: the
 * same taste for hills as the bike (told not to mind them, it went 2 km round for a slower ride).
 */
const LAND = { exclude_ferries: true };
export const VALHALLA_WAYS = {
  car: { costing: 'auto', options: { speed_types: ['constrained'] }, filter: { max_road_class: 'primary', exclude_ramp: true, exclude_tunnel: true } },
  walk: { costing: 'pedestrian', options: { walking_speed: 4.5, ...LAND }, filter: null },
  bike: { costing: 'bicycle', options: { bicycle_type: 'Hybrid', cycling_speed: 16, ...LAND }, filter: null },
  ebike: { costing: 'bicycle', options: { bicycle_type: 'Hybrid', cycling_speed: 22, ...LAND }, filter: null },
} as const;

/** Across a hectare with no path, to the nearest cell that has one: on foot, 1.3 times the straight line at 4.5 km/h. */
const OFF_PATH_M_PER_MIN = 75 / 1.3;

/** The minutes around a place by one way of travelling, up to `maxMin`: Valhalla's isochrone as a raster. */
export async function valhallaRaster(baseUrl: string, one: LatLon, towards: boolean, way: keyof typeof VALHALLA_WAYS, maxMin: number): Promise<Raster> {
  const w = VALHALLA_WAYS[way];
  const body = { locations: [{ ...ll(one), ...(w.filter ? { search_filter: w.filter } : {}) }], costing: w.costing, costing_options: { [w.costing]: w.options }, contours: [{ time: maxMin }], reverse: towards, format: 'geotiff' };
  const r = await fetch(new URL('/isochrone', baseUrl), { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
  const bytes = Buffer.from(await r.arrayBuffer());
  if (!r.ok) throw new Error(`valhalla isochrone: ${r.status} ${bytes.toString('utf8', 0, 200)}`);
  return readRaster(bytes);
}

/**
 * The road sections reached around a place by one way of travelling, each with its time, up to
 * `maxMin` and the ten minutes Valhalla searches beyond: its expansion, read as it arrives.
 */
export function valhallaSections(baseUrl: string, one: LatLon, towards: boolean, way: keyof typeof VALHALLA_WAYS, maxMin: number, timeoutMs = 120_000): Promise<RoadTimes> {
  const w = VALHALLA_WAYS[way];
  const body = JSON.stringify({
    action: 'isochrone',
    locations: [{ ...ll(one), ...(w.filter ? { search_filter: w.filter } : {}) }],
    costing: w.costing,
    costing_options: { [w.costing]: w.options },
    contours: [{ time: maxMin }],
    reverse: towards,
    expansion_properties: ['duration', 'edge_id', 'pred_edge_id'],
    skip_opposites: true,
    dedupe: true,
  });
  const url = new URL('/expansion', baseUrl);
  return new Promise<RoadTimes>((ok, fail) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(url, { method: 'POST', agent: agents[url.protocol as 'http:' | 'https:'], timeout: timeoutMs, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      if ((res.statusCode ?? 0) >= 300) {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => fail(new Error(`valhalla expansion: ${res.statusCode} ${Buffer.concat(chunks).toString('utf8', 0, 200)}`)));
        return;
      }
      const reader = new SectionReader(one);
      res.on('data', (c: Buffer) => {
        try {
          reader.push(c);
        } catch (e) {
          req.destroy(e as Error);
        }
      });
      res.on('error', fail);
      res.on('end', () => {
        try {
          ok(reader.finish());
        } catch (e) {
          fail(e as Error);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`timeout: ${url.host}${url.pathname}`)));
    req.on('error', fail);
    req.write(body);
    req.end();
  });
}

/** One Valhalla matrix between one place and many, in minutes. */
export async function valhallaMatrix(baseUrl: string, one: LatLon, many: LatLon[], towards: boolean, way: keyof typeof VALHALLA_WAYS = 'car'): Promise<(number | null)[]> {
  if (many.length === 0) return [];
  const w = VALHALLA_WAYS[way];
  const place = (p: LatLon) => ({ ...ll(p), ...(w.filter ? { search_filter: w.filter } : {}) });
  const places = many.map(place);
  const r = await callJson<{ sources_to_targets: { durations: (number | null)[][] } }>(
    'POST',
    new URL('/sources_to_targets', baseUrl),
    JSON.stringify({
      sources: towards ? places : [place(one)],
      targets: towards ? [place(one)] : places,
      costing: w.costing,
      costing_options: { [w.costing]: w.options },
      verbose: false,
    }),
  );
  const d = r.sources_to_targets.durations;
  const seconds = towards ? d.map((row) => row[0]) : (d[0] ?? []);
  return seconds.map((s) => (typeof s === 'number' ? s / 60 : null));
}
