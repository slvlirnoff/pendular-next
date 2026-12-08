/**
 * Prisme: the walk between every inhabited hectare and the stops around it, along the paths and
 * with their slopes, which the reach engine reads instead of a straight line (packages/reach).
 *
 *   pnpm tsx data/scripts/build-prisme-walks.ts [--parallel 3] [--box latMin,lonMin,latMax,lonMax]
 *
 * Needs the timetable files MOTIS loaded (GTFS_ZIP, several with commas; default every
 * data/raw/gtfs*.zip: only where their stops are is read) and the Valhalla service of
 * data/scripts/build-valhalla.sh (VALHALLA_URL, default http://127.0.0.1:8002), built with the
 * terrain heights and answering isochrones as rasters (GeoTIFF). With data/build/parking.json
 * (PARKING_PATH) the walk between every car park and the stops beside it is prepared too.
 * Writes data/build/prisme-walks.bin (PRISME_WALKS_PATH, 50 MB); about 5 minutes on 4 cores.
 * Run it again after new road data or a new timetable. --box prepares one region only, for a
 * trial.
 *
 * How: the stops that fall in the same square of 50 m are one place. Around each place Valhalla
 * walks outward once (and once towards it: uphill is slower) and returns the minutes as a
 * raster of about a hectare a cell. A hectare takes the slowest cell it touches: the fastest
 * would be a path that only passes by. A car park is a point: it takes the cell it is in (the
 * hectare of a station also holds the far side of the tracks).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { REACH_RULES, WALK_BEYOND, loadGrid, loadParkSites, lv95ToWgs84, rasterMinutes, valhallaRaster, walkPlaceKey, wgs84ToLv95, writeStopWalks, type Raster } from '../../packages/reach/src/index.js';

const root = resolve(import.meta.dirname, '../..');
const OUT = process.env.PRISME_WALKS_PATH ?? resolve(root, 'data/build/prisme-walks.bin');
const RAW = resolve(root, 'data/raw');
const ZIPS = process.env.GTFS_ZIP?.split(',') ?? readdirSync(RAW).filter((f) => /^gtfs.*\.zip$/.test(f)).map((f) => resolve(RAW, f));
if (ZIPS.length === 0) throw new Error(`no timetable file in ${RAW}: run data/scripts/fetch.sh gtfs, or name one with GTFS_ZIP`);
const VALHALLA = process.env.VALHALLA_URL ?? 'http://127.0.0.1:8002';
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? '');
};
const parallel = Number(arg('parallel') ?? 3);
const box = arg('box')?.split(',').map(Number);

const MAX_MIN = REACH_RULES.walkToStopMaxMin;
/** No walk of MAX_MIN goes further than this as the crow flies. */
const REACH_M = MAX_MIN * REACH_RULES.walkMPerMin;

// --- The stops, gathered by place ---------------------------------------------------------------
function stopsOf(zip: string): { lat: number; lon: number }[] {
  const text = execFileSync('unzip', ['-p', zip, 'stops.txt'], { maxBuffer: 1 << 28 }).toString('utf8').replace(/^﻿/, '');
  const lines = text.split(/\r?\n/);
  const cols = (line: string): string[] => (line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
  const head = cols(lines[0]!);
  const iLat = head.indexOf('stop_lat');
  const iLon = head.indexOf('stop_lon');
  if (iLat < 0 || iLon < 0) throw new Error(`${zip}: stops.txt without stop_lat, stop_lon`);
  const out: { lat: number; lon: number }[] = [];
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const c = cols(line);
    const lat = Number(c[iLat]);
    const lon = Number(c[iLon]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0) out.push({ lat, lon });
  }
  return out;
}

const grid = loadGrid();
const N = grid.count;
const B = 500;
const bucketKey = (e: number, n: number): number => Math.floor(e / B) * 100_000 + Math.floor(n / B);
const buckets = new Map<number, number[]>();
const lat = new Float64Array(N);
const lon = new Float64Array(N);
for (let c = 0; c < N; c++) {
  const k = bucketKey(grid.e[c]!, grid.n[c]!);
  const l = buckets.get(k);
  if (l) l.push(c);
  else buckets.set(k, [c]);
  const p = lv95ToWgs84(grid.e[c]!, grid.n[c]!);
  lat[c] = p.lat;
  lon[c] = p.lon;
}
/** The hectares within REACH_M of a point. */
function around(e: number, n: number): number[] {
  const out: number[] = [];
  const r = Math.ceil(REACH_M / B);
  const be = Math.floor(e / B);
  const bn = Math.floor(n / B);
  for (let x = be - r; x <= be + r; x++)
    for (let y = bn - r; y <= bn + r; y++)
      for (const c of buckets.get(x * 100_000 + y) ?? []) if (Math.hypot(grid.e[c]! - e, grid.n[c]! - n) <= REACH_M) out.push(c);
  return out;
}

// The car parks, with the same reach as the engine gives the walk from one to its stop.
const PARK_MIN = REACH_RULES.parkToStopMaxMin;
const PARK_M = PARK_MIN * REACH_RULES.walkMPerMin;
const parkSites = loadParkSites(process.env.PARKING_PATH ?? resolve(root, 'data/build/parking.json'));
const parks = [...parkSites.parkRail, ...parkSites.cityParkRide].map((s) => ({ ...s, ...wgs84ToLv95(s.lat, s.lon) }));
const parkBuckets = new Map<number, number[]>();
parks.forEach((s, i) => {
  const k = bucketKey(s.e, s.n);
  const l = parkBuckets.get(k);
  if (l) l.push(i);
  else parkBuckets.set(k, [i]);
});
function parksAround(e: number, n: number): number[] {
  const out: number[] = [];
  const r = Math.ceil(PARK_M / B);
  const be = Math.floor(e / B);
  const bn = Math.floor(n / B);
  for (let x = be - r; x <= be + r; x++)
    for (let y = bn - r; y <= bn + r; y++)
      for (const i of parkBuckets.get(x * 100_000 + y) ?? []) if (Math.hypot(parks[i]!.e - e, parks[i]!.n - n) <= PARK_M) out.push(i);
  return out;
}

interface Place {
  key: number;
  lat: number;
  lon: number;
  e: number;
  n: number;
  stops: number;
}
const byKey = new Map<number, Place>();
let listed = 0;
for (const s of ZIPS.flatMap(stopsOf)) {
  if (s.lat < 45.7 || s.lat > 47.9 || s.lon < 5.8 || s.lon > 10.6) continue;
  if (box && (s.lat < box[0]! || s.lon < box[1]! || s.lat > box[2]! || s.lon > box[3]!)) continue;
  listed++;
  const p = wgs84ToLv95(s.lat, s.lon);
  const key = walkPlaceKey(p.e, p.n);
  const q = byKey.get(key);
  if (!q) byKey.set(key, { key, lat: s.lat, lon: s.lon, e: p.e, n: p.n, stops: 1 });
  else {
    // The middle of its stops.
    q.lat += (s.lat - q.lat) / ++q.stops;
    q.lon += (s.lon - q.lon) / q.stops;
    q.e += (p.e - q.e) / q.stops;
    q.n += (p.n - q.n) / q.stops;
  }
}
const places = [...byKey.values()].filter((p) => around(p.e, p.n).length > 0 || parksAround(p.e, p.n).length > 0).sort((a, b) => a.key - b.key);
console.log(`${listed} stops${box ? ' in the box' : ''}, ${byKey.size} places, ${places.length} with someone living or working within ${MAX_MIN} minutes`);

// --- The minutes around a place ------------------------------------------------------------------
const OFF_PATH = REACH_RULES.walkMPerMin / REACH_RULES.walkDetour;
const minutesAt = (r: Raster, c: number): number => rasterMinutes(r, lat[c]!, lon[c]!, OFF_PATH);

// --- Every place ---------------------------------------------------------------------------------
let cap = 1 << 22;
let pairCell = new Uint32Array(cap);
let pairPlace = new Uint32Array(cap);
let pairTo = new Uint8Array(cap);
let pairFrom = new Uint8Array(cap);
let pairs = 0;
const grow = <T extends Uint32Array | Uint8Array>(a: T): T => {
  const b = new (a.constructor as new (n: number) => T)(cap);
  b.set(a);
  return b;
};
const tenths = (m: number, max = MAX_MIN): number => (m <= max ? Math.round(m * 10) : WALK_BEYOND);
const points: Record<string, number[]> = {};

let next = 0;
let done = 0;
let failed = 0;
const t0 = Date.now();
const worker = async (): Promise<void> => {
  for (;;) {
    const ix = next++;
    const p = places[ix];
    if (!p) return;
    try {
      const to = await valhallaRaster(VALHALLA, p, true, 'walk', MAX_MIN);
      const from = await valhallaRaster(VALHALLA, p, false, 'walk', MAX_MIN);
      for (const c of around(p.e, p.n)) {
        const a = tenths(minutesAt(to, c));
        const b = tenths(minutesAt(from, c));
        if (a === WALK_BEYOND && b === WALK_BEYOND) continue;
        if (pairs === cap) {
          cap *= 2;
          pairCell = grow(pairCell);
          pairPlace = grow(pairPlace);
          pairTo = grow(pairTo);
          pairFrom = grow(pairFrom);
        }
        pairCell[pairs] = c;
        pairPlace[pairs] = ix;
        pairTo[pairs] = a;
        pairFrom[pairs] = b;
        pairs++;
      }
      for (const i of parksAround(p.e, p.n)) {
        const s = parks[i]!;
        const a = tenths(rasterMinutes(to, s.lat, s.lon, OFF_PATH, 0), PARK_MIN);
        const b = tenths(rasterMinutes(from, s.lat, s.lon, OFF_PATH, 0), PARK_MIN);
        if (a !== WALK_BEYOND || b !== WALK_BEYOND) (points[s.id] ??= []).push(ix, a, b);
      }
    } catch (e) {
      failed++;
      if (failed <= 5) console.error(`place at ${p.lat.toFixed(5)},${p.lon.toFixed(5)}: ${(e as Error).message}`);
      if (failed > places.length / 100 + 5) throw new Error('too many places failed: is Valhalla running, with rasters (GeoTIFF)?');
    }
    if (++done % 2000 === 0) console.log(`${done} / ${places.length} places, ${pairs} walks, ${Math.round((Date.now() - t0) / 1000)} s`);
  }
};
// No await at the top: the data image runs this outside a package (deploy/update-data.sh).
void Promise.all(Array.from({ length: parallel }, worker)).then(() => {
  // --- By hectare ----------------------------------------------------------------------------------
  const start = new Uint32Array(N + 1);
  for (let i = 0; i < pairs; i++) start[pairCell[i]! + 1]!++;
  for (let c = 0; c < N; c++) start[c + 1]! += start[c]!;
  const fill = start.slice(0, N);
  const place = new Uint32Array(pairs);
  const toStop = new Uint8Array(pairs);
  const fromStop = new Uint8Array(pairs);
  for (let i = 0; i < pairs; i++) {
    const o = fill[pairCell[i]!]!++;
    place[o] = pairPlace[i]!;
    toStop[o] = pairTo[i]!;
    fromStop[o] = pairFrom[i]!;
  }
  let withWalk = 0;
  for (let c = 0; c < N; c++) if (start[c + 1]! > start[c]!) withWalk++;
  mkdirSync(dirname(OUT), { recursive: true });
  writeStopWalks(`${OUT}.part`, { maxMin: MAX_MIN, keys: Uint32Array.from(places, (p) => p.key), start, place, toStop, fromStop, points });
  renameSync(`${OUT}.part`, OUT);
  console.log(`${OUT}: ${places.length} places, ${pairs} walks, ${withWalk} of ${N} hectares with a stop within ${MAX_MIN} minutes, ${Object.keys(points).length} of ${parks.length} car parks with a stop within ${PARK_MIN}; ${failed} places failed; ${Math.round((Date.now() - t0) / 1000)} s`);
  if (failed > 0) process.exitCode = 1;
});
