/**
 * Prisme feasibility test: the reach of one work site, on the hectare grid of the statistics
 * office. Not product code: it measures what the product would cost to compute and gives real
 * figures for the proposal (docs/prisme-proposal.md).
 *
 *   pnpm tsx tools/prisme-spike/reach.ts --site 46.5253,6.6422 --name CHUV [--out file.json]
 *
 * What it does:
 *  1. Public transport: one "everything that reaches the site by T" search (one-to-all) per arrival
 *     time in the window and per limit on changes (none, one, two, any). Each gives the time from
 *     every stop.
 *  2. Each inhabited hectare walks to the stops around it (straight line x 1.3 at 75 m/min, at
 *     most 25 minutes, the Pareto rule): its time is the best of stop time + walk; its number of
 *     connections is how many different latest departures the window holds.
 *  3. Car: one Valhalla matrix from the middle of every inhabited square kilometre to the site.
 *     The road tiles carry Pareto's rush-hour slow-down (valhalla-jam.py), so the time is the
 *     time at rush hour and the way is chosen knowing it. The minutes to park at the site (by how
 *     dense it is, Pareto's rule) are added: the car's time is door to door.
 *     Bike: one MOTIS street search on 500 m squares.
 *  4. P+Rail (a station car park, then the train) and P+Ride (a car park at the edge of town,
 *     then the city's lines): the drive at rush hour from the squares around each car park, by a
 *     Valhalla matrix; a hectare's time is drive + 5 minutes + public transport from there, under
 *     Pareto's rules. The drives to a car park do not depend on the site: they are kept in
 *     data/build/prisme-drives.json and computed once.
 *
 * Needs MOTIS (MOTIS_URL), two Valhalla services on the tiles prepared by valhalla-jam.py
 * (VALHALLA_URL for drives up to 90 minutes, VALHALLA_NEAR_URL for drives to a station car park),
 * data/build/parking.json and, for the people of working age, data/build/working-age.json
 * (working-age.py). See the README.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDensity, parkingByDensity, wgs84ToLv95, type DensityFile } from '../../packages/engine/src/density.js';
import { loadCityParkRide } from '../../packages/engine/src/places/parking.js';
import { PARETO_RULES } from '../../packages/engine/src/rules.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (name: string, dflt: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : dflt;
};
const MOTIS = process.env.MOTIS_URL ?? 'http://127.0.0.1:8080';
const VALHALLA = process.env.VALHALLA_URL ?? 'http://127.0.0.1:8002';
const VALHALLA_NEAR = process.env.VALHALLA_NEAR_URL ?? 'http://127.0.0.1:8003';
const [siteLat, siteLon] = arg('site', '46.5253,6.6422').split(',').map(Number) as [number, number];
const NAME = arg('name', 'site');
const DATE = arg('date', PARETO_RULES.referenceDate);
const FROM = arg('from', '07:00');
const TO = arg('to', '09:00');
const STEP = Number(arg('step', '5'));
const MAX_PT = Number(arg('max', '120'));
const OUT = arg('out', '');

const WALK_DETOUR = 1.3;
const WALK_M_PER_MIN = 75;
const WALK_MAX_MIN = PARETO_RULES.walkToStopMaxMin;
const WALK_MAX_M = (WALK_MAX_MIN * WALK_M_PER_MIN) / WALK_DETOUR;
const CAPS = [0, 1, 2, -1]; // most changes allowed; -1: any
const UNREACH = 255;
/** Park and rail counts when it saves this many minutes on public transport from the door. */
const PR_MIN_SAVING = Number(arg('pr-saving', '10'));

const t0 = Date.now();
const timings: Record<string, number> = {};
const lap = async <T>(label: string, f: () => Promise<T> | T): Promise<T> => {
  const s = Date.now();
  const r = await f();
  timings[label] = (timings[label] ?? 0) + (Date.now() - s);
  return r;
};

/** LV95 to WGS84 (swisstopo approximate formulas, about 1 m). */
function lv95ToWgs84(e: number, n: number): { lat: number; lon: number } {
  const y = (e - 2_600_000) / 1e6;
  const x = (n - 1_200_000) / 1e6;
  const l = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3;
  const p = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x ** 3;
  return { lat: (p * 100) / 36, lon: (l * 100) / 36 };
}

/** Europe/Zurich local time to UTC ISO (winter: +1, summer: +2; found by formatting back). */
function localIso(date: string, hhmm: string): string {
  for (const off of [1, 2]) {
    const d = new Date(`${date}T${hhmm}:00Z`);
    d.setUTCHours(d.getUTCHours() - off);
    const back = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    if (back === hhmm) return d.toISOString();
  }
  throw new Error('time zone');
}
const addMin = (hhmm: string, m: number): string => {
  const t = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) + m;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

/** Node's built-in fetch stops the process on MOTIS's large answers (see apps/api/src/httpGet.ts): the classic client. */
const agent = new http.Agent({ keepAlive: true, maxSockets: 16 });
function call<T>(method: 'GET' | 'POST', url: URL, body?: string): Promise<T> {
  return new Promise<T>((ok, fail) => {
    const req = http.request(url, { method, agent, headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('error', fail);
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if ((res.statusCode ?? 0) >= 300) fail(new Error(`${url.pathname}: ${res.statusCode} ${text.slice(0, 300)}`));
        else ok(JSON.parse(text) as T);
      });
    });
    req.on('error', fail);
    if (body) req.write(body);
    req.end();
  });
}
async function getJson<T>(path: string, params: Record<string, string | number | boolean>): Promise<T> {
  const u = new URL(path, MOTIS);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  return call<T>('GET', u);
}

/** Street time in minutes from many points to one (or back); null where there is no way within `maxMin`. */
async function streetToOne(one: { lat: number; lon: number }, many: { lat: number; lon: number }[], mode: 'CAR' | 'BIKE', maxMin: number, arriveBy: boolean): Promise<(number | null)[]> {
  const CHUNK = Number(process.env.CHUNK ?? 2000);
  const out: (number | null)[] = [];
  for (let i = 0; i < many.length; i += CHUNK) {
    const part = many.slice(i, i + CHUNK);
    const res = await call<{ duration?: number | null }[]>(
      'POST',
      new URL('/api/v1/one-to-many', MOTIS),
      JSON.stringify({
        one: `${one.lat.toFixed(6)};${one.lon.toFixed(6)}`,
        many: part.map((p) => `${p.lat.toFixed(6)};${p.lon.toFixed(6)}`),
        mode,
        max: Math.round(maxMin * 60),
        maxMatchingDistance: 250,
        arriveBy,
      }),
    );
    for (const d of res) out.push(typeof d.duration === 'number' ? d.duration / 60 : null);
  }
  return out;
}

// --- The grid --------------------------------------------------------------------------------
const f = JSON.parse(readFileSync(resolve(root, 'packages/engine/data/density/density-1km.json'), 'utf8')) as DensityFile;
const density = loadDensity();
const N = f.key.length;
const cellE = new Float64Array(N);
const cellN = new Float64Array(N);
{
  let id = 0;
  for (let i = 0; i < N; i++) {
    id += f.key[i]!;
    cellE[i] = f.e0 + ((id % f.width) + 0.5) * f.cellM;
    cellN[i] = f.n0 + (Math.floor(id / f.width) + 0.5) * f.cellM;
  }
}
const res = f.res;
const jobs = f.jobs ?? new Array<number>(N).fill(0);
const site = wgs84ToLv95(siteLat, siteLon);
const siteLL = { lat: siteLat, lon: siteLon };

// --- 1. Public transport from every stop ---------------------------------------------------------
interface Stop { e: number; n: number; name: string }
const stops: Stop[] = [];
const stopIndex = new Map<string, number>();
const times: string[] = [];
for (let t = FROM; t <= TO; t = addMin(t, STEP)) times.push(t);
/** stopTime[cap][sample] = minutes per stop (grown as stops appear). */
const stopTime: Map<number, number>[][] = CAPS.map(() => []);
let calls = 0;
let callMs = 0;
await lap('pt.oneToAll', async () => {
  const jobsList: { cap: number; ci: number; si: number; time: string }[] = [];
  CAPS.forEach((cap, ci) => times.forEach((time, si) => jobsList.push({ cap, ci, si, time })));
  const PAR = Number(process.env.PAR ?? 4);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const j = jobsList[next++];
      if (!j) return;
      const s = Date.now();
      const params: Record<string, string | number | boolean> = {
        one: `${siteLat.toFixed(6)},${siteLon.toFixed(6)}`,
        time: localIso(DATE, j.time),
        arriveBy: true,
        maxTravelTime: MAX_PT,
      };
      if (j.cap >= 0) params.maxTransfers = j.cap;
      const r = await getJson<{ all?: { place?: { stopId?: string; name: string; lat: number; lon: number }; duration?: number; k?: number }[] }>('/api/v6/one-to-all', params);
      callMs += Date.now() - s;
      calls++;
      const m = new Map<number, number>();
      for (const a of r.all ?? []) {
        if (!a.place || typeof a.duration !== 'number') continue;
        const key = a.place.stopId ?? `${a.place.lat},${a.place.lon}`;
        let ix = stopIndex.get(key);
        if (ix === undefined) {
          ix = stops.length;
          stopIndex.set(key, ix);
          const p = wgs84ToLv95(a.place.lat, a.place.lon);
          stops.push({ e: p.e, n: p.n, name: a.place.name });
        }
        m.set(ix, a.duration);
      }
      stopTime[j.ci]![j.si] = m;
    }
  };
  await Promise.all(Array.from({ length: PAR }, worker));
});
const S = stops.length;

// --- 2. Hectares walk to stops ------------------------------------------------------------------
const B = 500;
const buckets = new Map<number, number[]>();
const bkey = (e: number, n: number): number => Math.floor(e / B) * 100_000 + Math.floor(n / B);
stops.forEach((s, i) => {
  const k = bkey(s.e, s.n);
  const l = buckets.get(k);
  if (l) l.push(i);
  else buckets.set(k, [i]);
});
// Dense per-stop arrays per cap and sample.
const dense: Uint8Array[][] = stopTime.map((perSample) =>
  perSample.map((m) => {
    const a = new Uint8Array(S).fill(UNREACH);
    for (const [ix, d] of m) a[ix] = Math.min(254, Math.round(d));
    return a;
  }),
);
const pt = CAPS.map(() => new Uint8Array(N).fill(UNREACH)); // best minutes per cap
const conn = new Uint8Array(N); // connections in the window (any number of changes)
const walkOnly = new Uint8Array(N).fill(UNREACH);
await lap('pt.join', () => {
  const reachB = Math.ceil(WALK_MAX_M / B);
  const near: number[] = [];
  const nearWalk: number[] = [];
  const anyIx = CAPS.length - 1;
  const nS = times.length;
  for (let c = 0; c < N; c++) {
    const e = cellE[c]!;
    const n = cellN[c]!;
    // Cheap bound: nothing further than MAX_PT minutes of the fastest train.
    near.length = 0;
    nearWalk.length = 0;
    const be = Math.floor(e / B);
    const bn = Math.floor(n / B);
    for (let x = be - reachB; x <= be + reachB; x++) {
      for (let y = bn - reachB; y <= bn + reachB; y++) {
        const l = buckets.get(x * 100_000 + y);
        if (!l) continue;
        for (const s of l) {
          const d = Math.hypot(stops[s]!.e - e, stops[s]!.n - n);
          if (d > WALK_MAX_M) continue;
          near.push(s);
          nearWalk.push((d * WALK_DETOUR) / WALK_M_PER_MIN);
        }
      }
    }
    const dw = (Math.hypot(site.e - e, site.n - n) * WALK_DETOUR) / WALK_M_PER_MIN;
    if (dw <= PARETO_RULES.walkAllWayMaxMin) walkOnly[c] = Math.round(dw);
    if (near.length === 0) continue;
    for (let ci = 0; ci < CAPS.length; ci++) {
      let best = UNREACH as number;
      let lastDep = -Infinity;
      let count = 0;
      const firsts: number[] = [];
      for (let si = 0; si < nS; si++) {
        const arr = dense[ci]![si]!;
        let tmin = Infinity;
        for (let k = 0; k < near.length; k++) {
          const d = arr[near[k]!]!;
          if (d === UNREACH) continue;
          const tt = d + nearWalk[k]!;
          if (tt < tmin) tmin = tt;
        }
        if (tmin === Infinity) continue;
        if (tmin < best) best = tmin;
        if (ci === anyIx) {
          // The latest departure from the door for arrival by sample si; a new value is a new connection.
          const dep = si * STEP - tmin;
          if (dep > lastDep + 0.5) {
            lastDep = dep;
            firsts.push(tmin);
          }
        }
      }
      if (best <= MAX_PT) pt[ci]![c] = Math.round(best);
      if (ci === anyIx && best <= MAX_PT) {
        // Connections no more than 15 minutes slower than the best one (the first sample of a
        // connection carries the least waiting at the site, at most STEP minutes).
        for (const tt of firsts) if (tt <= best + 15 + STEP) count++;
        conn[c] = Math.min(250, count);
      }
    }
  }
});

// Walking all the way needs no change and no timetable.
for (let c = 0; c < N; c++) {
  const w = walkOnly[c]!;
  if (w === UNREACH) continue;
  for (const a of pt) if (w < a[c]!) a[c] = w;
  if (w <= pt[CAPS.length - 1]![c]!) conn[c] = 250;
}

// --- 3. Car and bike -----------------------------------------------------------------------------
interface Square { key: number; e: number; n: number; lat: number; lon: number; cells: number[] }
/** Inhabited squares of `size` metres; each is asked at its busiest hectare, a point where there is a street. */
function squaresOf(size: number): Square[] {
  const m = new Map<number, { cells: number[]; top: number; topW: number }>();
  for (let c = 0; c < N; c++) {
    const k = Math.floor(cellE[c]! / size) * 100_000 + Math.floor(cellN[c]! / size);
    const w = res[c]! + jobs[c]!;
    const q = m.get(k);
    if (!q) m.set(k, { cells: [c], top: c, topW: w });
    else {
      q.cells.push(c);
      if (w > q.topW) { q.top = c; q.topW = w; }
    }
  }
  return [...m.entries()].map(([key, q]) => ({ key, e: cellE[q.top]!, n: cellN[q.top]!, ...lv95ToWgs84(cellE[q.top]!, cellN[q.top]!), cells: q.cells }));
}
const km = (q: { e: number; n: number }, p: { e: number; n: number }): number => Math.hypot(q.e - p.e, q.n - p.n) / 1000;

/**
 * Minutes by car at rush hour from each place to one, by one Valhalla matrix (a single search
 * outward from the one place). The rush hour is in the road speeds ("constrained" speeds written
 * by valhalla-jam.py); null where the search did not reach.
 */
async function driveTo(base: string, to: { lat: number; lon: number }, from: { lat: number; lon: number }[]): Promise<(number | null)[]> {
  if (from.length === 0) return [];
  const loc = (p: { lat: number; lon: number }) => ({ lat: Number(p.lat.toFixed(6)), lon: Number(p.lon.toFixed(6)) });
  const r = await call<{ sources_to_targets: { durations: (number | null)[][] } }>(
    'POST',
    new URL('/sources_to_targets', base),
    JSON.stringify({ sources: from.map(loc), targets: [loc(to)], costing: 'auto', costing_options: { auto: { speed_types: ['constrained'] } }, verbose: false }),
  );
  return r.sources_to_targets.durations.map((d) => (typeof d[0] === 'number' ? d[0] / 60 : null));
}

const sq1km = squaresOf(1000);
const parkMin = parkingByDensity(density.around(siteLL)).minutes;
const car = new Uint8Array(N).fill(UNREACH); // door to door: the drive at rush hour and the time to park
const carDrive = new Float32Array(N).fill(Infinity); // the drive at rush hour only
// Valhalla refuses places further than its limit (95 km as the crow flies in the long-drive service).
const carSquares = sq1km.filter((q) => km(q, site) <= 90);
await lap('car.matrix', async () => {
  const r = await driveTo(VALHALLA, siteLL, carSquares);
  carSquares.forEach((q, i) => {
    const d = r[i];
    if (d == null) return;
    for (const c of q.cells) {
      carDrive[c] = d;
      car[c] = Math.min(254, Math.round(d + parkMin));
    }
  });
});

const bike = new Uint8Array(N).fill(UNREACH);
const bikeSquares = squaresOf(500).filter((q) => km(q, site) <= 20);
await lap('bike.matrix', async () => {
  const r = await streetToOne(siteLL, bikeSquares, 'BIKE', 60, true);
  bikeSquares.forEach((q, i) => {
    const d = r[i];
    if (d == null) return;
    for (const c of q.cells) bike[c] = Math.min(254, Math.round(d));
  });
});

// --- 4. P+Rail and P+Ride -----------------------------------------------------------------------
// The drives to a car park do not depend on the site: kept from one run to the next.
const DRIVES_FILE = resolve(root, 'data/build/prisme-drives.json');
const drives: Record<string, Record<string, number>> = existsSync(DRIVES_FILE) ? (JSON.parse(readFileSync(DRIVES_FILE, 'utf8')) as Record<string, Record<string, number>>) : {};
let drivesComputed = 0;
let drivesReused = 0;
/** Minutes at rush hour from the squares within `radiusKm` of a car park to it, by square. */
async function drivesToPark(base: string, id: string, p: { lat: number; lon: number; e: number; n: number }, radiusKm: number): Promise<Record<string, number>> {
  const hit = drives[id];
  if (hit) { drivesReused++; return hit; }
  const around = sq1km.filter((q) => km(q, p) <= radiusKm);
  const r = await driveTo(base, p, around);
  const out: Record<string, number> = {};
  around.forEach((q, i) => { if (r[i] != null) out[q.key] = Math.round(r[i]! * 10) / 10; });
  drives[id] = out;
  drivesComputed++;
  return out;
}
const bySquare = new Map(sq1km.map((q) => [String(q.key), q]));

const anyBest = new Uint8Array(S).fill(UNREACH);
for (const a of dense[CAPS.length - 1]!) for (let i = 0; i < S; i++) if (a[i]! < anyBest[i]!) anyBest[i] = a[i]!;
/** Public transport from a car park to the site: its nearest reachable stop within 8 minutes on foot (Pareto's onwardMin). */
function onwardFrom(p: { e: number; n: number }): number {
  let onward = Infinity;
  for (let x = -2; x <= 2; x++)
    for (let y = -2; y <= 2; y++)
      for (const st of buckets.get((Math.floor(p.e / B) + x) * 100_000 + Math.floor(p.n / B) + y) ?? []) {
        const w = Math.hypot(stops[st]!.e - p.e, stops[st]!.n - p.n) / WALK_M_PER_MIN;
        if (w <= 8 && anyBest[st]! !== UNREACH) onward = Math.min(onward, anyBest[st]! + w);
      }
  return onward;
}
interface CarPark { id: string; name: string; lat: number; lon: number; e: number; n: number; capacity: number | null; onward: number }
/** `people`: those who gain and for whom this car park is the fastest; `alone`: those who would gain through it were it the only one. */
interface Used { name: string; lat: number; lon: number; onward: number; capacity: number | null; people: number; alone: number }
const priced = (p: { day: number | null; month: number | null; year: number | null }): boolean => [p.day, p.month, p.year].some((v) => v != null && v > 0);

/** Applies the drives of one kind of car park to the hectares; `keep` is the rule on the drive. */
async function access(
  label: string,
  base: string,
  cands: CarPark[],
  radiusKm: number,
  keep: (drive: number, cell: number) => boolean,
): Promise<{ time: Uint8Array; at: Int16Array; used: Used[]; each: Uint8Array[] }> {
  const time = new Uint8Array(N).fill(UNREACH); // by the fastest car park
  const at = new Int16Array(N).fill(-1); // which one that is
  const used: Used[] = [];
  const each: Uint8Array[] = []; // by each car park on its own
  await lap(label, async () => {
    const PAR = Number(process.env.PAR ?? 4);
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const c = cands[next++];
        if (!c) return;
        const table = await drivesToPark(base, c.id, c, radiusKm);
        const ix = used.length;
        used.push({ name: c.name, lat: c.lat, lon: c.lon, onward: Math.round(c.onward), capacity: c.capacity, people: 0, alone: 0 });
        const own = new Uint8Array(N).fill(UNREACH);
        each.push(own);
        for (const [key, drive] of Object.entries(table)) {
          const q = bySquare.get(key);
          if (!q) continue;
          // Not a car park one would walk to (Pareto: not at the door, not a train one can walk to).
          if (km(q, c) * 1000 < Math.max(PARETO_RULES.accessMinKmFromHome * 1000, WALK_MAX_M)) continue;
          const total = drive + PARETO_RULES.parkTransferMin + c.onward;
          for (const cell of q.cells) {
            if (!keep(drive, cell)) continue;
            own[cell] = Math.min(254, Math.round(total));
            if (total < time[cell]!) {
              time[cell] = Math.round(total);
              at[cell] = ix;
            }
          }
        }
      }
    };
    await Promise.all(Array.from({ length: PAR }, worker));
  });
  return { time, at, used, each };
}

// P+Rail: priced station car parks with a train to the site, at least 2 km from it.
interface Site { kind: string; id: string; name: string; lat: number; lon: number; prices: { day: number | null; month: number | null; year: number | null }; capacity: number | null }
const railCands: CarPark[] = [];
for (const s of (JSON.parse(readFileSync(resolve(root, 'data/build/parking.json'), 'utf8')) as { sites: Site[] }).sites) {
  if (s.kind !== 'parkRail' || !priced(s.prices)) continue;
  const p = wgs84ToLv95(s.lat, s.lon);
  if (km(p, site) < PARETO_RULES.accessMinKmFromWork) continue;
  const onward = onwardFrom(p);
  if (onward <= 90) railCands.push({ id: `rail:${s.id}`, name: s.name, lat: s.lat, lon: s.lon, e: p.e, n: p.n, capacity: s.capacity, onward });
}
// Pareto allows 25 minutes of driving on empty roads to a station car park; with the slow-down of
// built-up surroundings that is about 35 minutes at rush hour, the limit used here. The drive is
// also at most half of the whole way by car.
const RAIL_MAX_DRIVE_RUSH = 35;
const rail = await access('parkRail', VALHALLA_NEAR, railCands, 30, (drive, cell) => drive <= RAIL_MAX_DRIVE_RUSH && drive <= carDrive[cell]! * PARETO_RULES.parkRailMaxDriveShare);

// P+Ride: the city's own car parks within 8 km of the site (Pareto's rule), from any distance, as
// long as the drive there is no longer than the drive to the door. Pareto also asks 2 km between a
// car park and the workplace; here a city car park only has to be further than a walk to the door
// (800 m), so that all of a city's car parks are looked at: two of Lausanne's five are 1.5 and
// 1.9 km from CHUV. Each car park is also counted on its own, since the fastest one may be full.
const RIDE_MIN_KM_FROM_SITE = PARETO_RULES.accessMinKmFromHome;
const rideCands: CarPark[] = [];
for (const s of loadCityParkRide()) {
  if (s.lat == null || s.lon == null || !priced(s.prices)) continue;
  const p = wgs84ToLv95(s.lat, s.lon);
  if (km(p, site) > 8 || km(p, site) < RIDE_MIN_KM_FROM_SITE) continue;
  const onward = onwardFrom(p);
  if (onward <= 90) rideCands.push({ id: `ride:${s.id}`, name: s.name, lat: s.lat, lon: s.lon, e: p.e, n: p.n, capacity: s.capacity, onward });
}
const ride = await access('parkRide', VALHALLA, rideCands, 90, (drive, cell) => drive <= carDrive[cell]! * PARETO_RULES.cityParkRideMaxDetour);
if (drivesComputed > 0) {
  mkdirSync(dirname(DRIVES_FILE), { recursive: true });
  writeFileSync(DRIVES_FILE, JSON.stringify(drives));
}

// --- Figures ------------------------------------------------------------------------------------
// Who is counted: people of working age (20 to 64) when the file is there, all residents otherwise.
const WA_FILE = resolve(root, 'data/build/working-age.json');
const working: number[] | null = existsSync(WA_FILE) ? (JSON.parse(readFileSync(WA_FILE, 'utf8')) as { working: number[] }).working : null;
const who = working ?? res;
const anyIx = CAPS.length - 1;
const ptAny = pt[anyIx]!;
const sum = (a: ArrayLike<number>): number => { let s = 0; for (let c = 0; c < N; c++) s += a[c]!; return s; };
const within = (a: Uint8Array, limit: number): number => {
  let s = 0;
  for (let c = 0; c < N; c++) if (a[c]! <= limit) s += who[c]!;
  return s;
};
const limits = [15, 30, 45, 60, 90];
const table = (a: Uint8Array, at: number[] = limits) => Object.fromEntries(at.map((l) => [l, within(a, l)]));
// Within an hour's drive door to door: public transport against the car, and where a car park helps.
// A car park counts for a hectare when it saves at least PR_MIN_SAVING minutes on public transport
// from the door and takes no more than half as long again as the car.
let pool = 0;
const ratio = { ptFaster: 0, upTo1_5: 0, upTo2: 0, over2: 0, noPt: 0 };
const counts = { rail: 0, ride: 0, rideFasterThanCar: 0 };
for (let c = 0; c < N; c++) {
  if (car[c]! > 60) continue;
  const w = who[c]!;
  pool += w;
  const p = ptAny[c]!;
  const k = car[c]!;
  ratio[p === UNREACH || p > 90 ? 'noPt' : p <= k ? 'ptFaster' : p <= k * 1.5 ? 'upTo1_5' : p <= k * 2 ? 'upTo2' : 'over2'] += w;
  const helps = (t: number): boolean => t !== UNREACH && t <= p - PR_MIN_SAVING && t <= k * 1.5;
  if (helps(rail.time[c]!)) { counts.rail += w; rail.used[rail.at[c]!]!.people += w; }
  if (helps(ride.time[c]!)) { counts.ride += w; ride.used[ride.at[c]!]!.people += w; if (ride.time[c]! < k) counts.rideFasterThanCar += w; }
  ride.each.forEach((own, ix) => { if (helps(own[c]!)) ride.used[ix]!.alone += w; });
  rail.each.forEach((own, ix) => { if (helps(own[c]!)) rail.used[ix]!.alone += w; });
}
const top = (u: Used[]) => u.filter((x) => x.people > 0).sort((a, b) => b.people - a.people).slice(0, 12);
const summary = {
  site: { name: NAME, lat: siteLat, lon: siteLon },
  date: DATE,
  window: { from: FROM, to: TO, stepMin: STEP },
  parkingMinAtSite: parkMin,
  counted: working ? 'people of working age (20 to 64)' : 'residents',
  switzerland: { residents: sum(res), workingAge: working ? sum(working) : null, jobs: sum(jobs) },
  stops: S,
  reach: { pt: table(ptAny), ptDirect: table(pt[0]!), ptOneChange: table(pt[1]!), car: table(car), bike: table(bike, [10, 20, 30]) },
  withinAnHoursDrive: { people: pool, ratio, parkRailHelps: counts.rail, parkRideHelps: counts.ride, parkRideFasterThanTheCar: counts.rideFasterThanCar },
  topParkRail: top(rail.used),
  parkRide: [...ride.used].sort((a, b) => b.alone - a.alone),
  cost: {
    oneToAllCalls: calls,
    oneToAllMeanMs: Math.round(callMs / Math.max(1, calls)),
    carSquares: carSquares.length,
    bikeSquares: bikeSquares.length,
    parkRailCarParks: railCands.length,
    parkRideCarParks: rideCands.length,
    drivesToCarParks: { computed: drivesComputed, reused: drivesReused },
    timingsMs: timings,
    totalMs: Date.now() - t0,
  },
};
console.log(JSON.stringify(summary, null, 1));

if (OUT) {
  // For the sketch only: the same drive on empty roads (the road's own speeds), to show what the
  // rush hour adds. Not part of the analysis and not in its timings.
  const carEmpty = new Uint8Array(N).fill(UNREACH);
  const empty = await call<{ sources_to_targets: { durations: (number | null)[][] } }>(
    'POST',
    new URL('/sources_to_targets', VALHALLA),
    JSON.stringify({
      sources: carSquares.map((q) => ({ lat: Number(q.lat.toFixed(6)), lon: Number(q.lon.toFixed(6)) })),
      targets: [{ lat: siteLat, lon: siteLon }],
      costing: 'auto',
      costing_options: { auto: { speed_types: ['predicted'] } },
      verbose: false,
    }),
  );
  carSquares.forEach((q, i) => {
    const d = empty.sources_to_targets.durations[i]?.[0];
    if (typeof d === 'number') for (const c of q.cells) carEmpty[c] = Math.min(254, Math.round(d / 60));
  });
  // Compact file for the sketch: the hectares within 90 minutes by car or by public transport.
  const keep: number[] = [];
  for (let c = 0; c < N; c++) if (car[c]! <= 90 || ptAny[c]! <= 90) keep.push(c);
  const col = (a: ArrayLike<number>): number[] => keep.map((c) => a[c]!);
  const parks = (u: Used[]) => u.map((x) => ({ name: x.name, lat: x.lat, lon: x.lon, onward: x.onward, capacity: x.capacity }));
  writeFileSync(
    resolve(OUT),
    JSON.stringify({
      summary,
      e0: f.e0,
      n0: f.n0,
      cellM: f.cellM,
      site: { e: Math.round(site.e), n: Math.round(site.n) },
      x: keep.map((c) => Math.floor((cellE[c]! - f.e0) / f.cellM)),
      y: keep.map((c) => Math.floor((cellN[c]! - f.n0) / f.cellM)),
      res: col(res),
      wa: col(who),
      jobs: col(jobs),
      pt0: col(pt[0]!),
      pt1: col(pt[1]!),
      pt2: col(pt[2]!),
      pt: col(ptAny),
      conn: col(conn),
      car: col(car),
      carEmpty: col(carEmpty),
      bike: col(bike),
      rail: col(rail.time),
      railAt: col(rail.at),
      ride: col(ride.time),
      rideAt: col(ride.at),
      rideEach: ride.each.map((own) => col(own)),
      railParks: parks(rail.used),
      rideParks: parks(ride.used),
    }),
  );
  console.error(`wrote ${OUT}: ${keep.length} hectares`);
}
