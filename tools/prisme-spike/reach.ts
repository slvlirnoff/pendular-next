/**
 * Prisme feasibility test: the reach of one work site, on the hectare grid of the statistics
 * office. Not product code: it measures what the product would cost to compute and gives real
 * figures for the proposal (docs/prisme-proposal.md).
 *
 *   pnpm tsx tools/prisme-spike/reach.ts --site 46.5253,6.6422 --name CHUV [--out file.json]
 *
 * Needs MOTIS on MOTIS_URL (default http://127.0.0.1:8080) and data/build/parking.json.
 *
 * What it does:
 *  1. Public transport: one "everything that reaches the site by T" search (one-to-all) per arrival
 *     time in the window and per limit on changes (none, one, two, any). Each gives the time from
 *     every stop.
 *  2. Each inhabited hectare walks to the stops around it (straight line x 1.3 at 75 m/min, at
 *     most 25 minutes, the Pareto rule): its time is the best of stop time + walk; its number of
 *     connections is how many different latest departures the window holds.
 *  3. Car and bike: one street search from the site to the middle of every inhabited square
 *     kilometre (car) or 500 m square (bike); the hectares take the time of their square. The
 *     rush-hour factor is Pareto's (by how built-up the way is), read along the straight line.
 *  4. Park and rail: for each priced P+Rail car park with a train to the site, the drive from the
 *     squares around it; a hectare's time is drive + 5 minutes + train, under Pareto's rules.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDensity, parkingByDensity, wgs84ToLv95, TRAFFIC_CLASSES, type DensityFile } from '../../packages/engine/src/density.js';
import { PARETO_RULES } from '../../packages/engine/src/rules.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (name: string, dflt: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : dflt;
};
const MOTIS = process.env.MOTIS_URL ?? 'http://127.0.0.1:8080';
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
interface Square { e: number; n: number; cells: number[]; w: number }
function squares(size: number, maxKm: number): Square[] {
  const m = new Map<number, { cells: number[]; top: number; topW: number; w: number }>();
  for (let c = 0; c < N; c++) {
    if (Math.hypot(cellE[c]! - site.e, cellN[c]! - site.n) > maxKm * 1000) continue;
    const k = Math.floor(cellE[c]! / size) * 100_000 + Math.floor(cellN[c]! / size);
    const w = res[c]! + jobs[c]!;
    const q = m.get(k);
    if (!q) m.set(k, { cells: [c], top: c, topW: w, w });
    else {
      q.cells.push(c);
      q.w += w;
      if (w > q.topW) { q.top = c; q.topW = w; }
    }
  }
  // The square is asked at its busiest hectare: a point where there is a street.
  return [...m.values()].map((q) => ({ e: cellE[q.top]!, n: cellN[q.top]!, cells: q.cells, w: q.w }));
}

// Density class per square kilometre, for the rush-hour factor along a straight line.
const classRaster = new Map<number, { factor: number; kmh: number }>();
function classAt(e: number, n: number): { factor: number; kmh: number } {
  const k = Math.floor(e / 1000) * 100_000 + Math.floor(n / 1000);
  let v = classRaster.get(k);
  if (!v) {
    const a = density.aroundLv95(Math.floor(e / 1000) * 1000 + 500, Math.floor(n / 1000) * 1000 + 500);
    const d = a.residents + (a.jobs ?? 0);
    const c = TRAFFIC_CLASSES.find((x) => d >= x.minDensity) ?? TRAFFIC_CLASSES[TRAFFIC_CLASSES.length - 1]!;
    v = { factor: c.factor, kmh: c.freeKmh };
    classRaster.set(k, v);
  }
  return v;
}
function peakFactor(e1: number, n1: number, e2: number, n2: number): number {
  const len = Math.hypot(e2 - e1, n2 - n1);
  const steps = Math.max(1, Math.round(len / 500));
  let free = 0;
  let peak = 0;
  for (let i = 0; i <= steps; i++) {
    const c = classAt(e1 + ((e2 - e1) * i) / steps, n1 + ((n2 - n1) * i) / steps);
    free += 1 / c.kmh;
    peak += c.factor / c.kmh;
  }
  return peak / free;
}

const parkMin = parkingByDensity(density.around(siteLL)).minutes;
const car = new Uint8Array(N).fill(UNREACH); // door to door at rush hour, with parking
const carDrive = new Float32Array(N).fill(Infinity); // driving at rush hour only
const carSquares = squares(1000, 90);
await lap('car.matrix', async () => {
  const r = await streetToOne(siteLL, carSquares.map((q) => lv95ToWgs84(q.e, q.n)), 'CAR', 90, true);
  carSquares.forEach((q, i) => {
    const d = r[i];
    if (d == null) return;
    const drive = d * peakFactor(q.e, q.n, site.e, site.n);
    for (const c of q.cells) {
      carDrive[c] = drive;
      car[c] = Math.min(254, Math.round(drive + parkMin));
    }
  });
});

const bike = new Uint8Array(N).fill(UNREACH);
const bikeSquares = squares(500, 20);
await lap('bike.matrix', async () => {
  const r = await streetToOne(siteLL, bikeSquares.map((q) => lv95ToWgs84(q.e, q.n)), 'BIKE', 60, true);
  bikeSquares.forEach((q, i) => {
    const d = r[i];
    if (d == null) return;
    for (const c of q.cells) bike[c] = Math.min(254, Math.round(d));
  });
});

// --- 4. Park and rail ---------------------------------------------------------------------------
interface Site { kind: string; name: string; lat: number; lon: number; prices: { day: number | null; month: number | null; year: number | null }; capacity: number | null }
const parking = (JSON.parse(readFileSync(resolve(root, 'data/build/parking.json'), 'utf8')) as { sites: Site[] }).sites.filter(
  (s) => s.kind === 'parkRail' && [s.prices.day, s.prices.month, s.prices.year].some((p) => p != null && p > 0),
);
const anyBest = new Uint8Array(S).fill(UNREACH);
for (const a of dense[CAPS.length - 1]!) for (let i = 0; i < S; i++) if (a[i]! < anyBest[i]!) anyBest[i] = a[i]!;
const pr = new Uint8Array(N).fill(UNREACH);
const prSite = new Int16Array(N).fill(-1);
const used: { name: string; lat: number; lon: number; onward: number; capacity: number | null; residents: number }[] = [];
let prCalls = 0;
await lap('parkRail', async () => {
  const cands: { s: Site; e: number; n: number; onward: number }[] = [];
  for (const s of parking) {
    const p = wgs84ToLv95(s.lat, s.lon);
    if (Math.hypot(p.e - site.e, p.n - site.n) < PARETO_RULES.accessMinKmFromWork * 1000) continue;
    // The train from the car park: its nearest reachable stop within 8 minutes on foot.
    let onward = Infinity;
    for (let x = -2; x <= 2; x++)
      for (let y = -2; y <= 2; y++)
        for (const st of buckets.get((Math.floor(p.e / B) + x) * 100_000 + Math.floor(p.n / B) + y) ?? []) {
          const w = Math.hypot(stops[st]!.e - p.e, stops[st]!.n - p.n) / WALK_M_PER_MIN;
          if (w <= 8 && anyBest[st]! !== UNREACH) onward = Math.min(onward, anyBest[st]! + w);
        }
    if (onward <= 90) cands.push({ s, e: p.e, n: p.n, onward });
  }
  const maxDrive = PARETO_RULES.parkRailMaxDriveMin;
  const sq = squares(1000, 150);
  const PAR = Number(process.env.PAR ?? 4);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const ci = next++;
      const c = cands[ci];
      if (!c) return;
      const around = sq.filter((q) => Math.hypot(q.e - c.e, q.n - c.n) <= maxDrive * 1000 * 1.1);
      if (around.length === 0) continue;
      prCalls++;
      const r = await streetToOne({ lat: c.s.lat, lon: c.s.lon }, around.map((q) => lv95ToWgs84(q.e, q.n)), 'CAR', maxDrive, true);
      const ix = used.length;
      used.push({ name: c.s.name, lat: c.s.lat, lon: c.s.lon, onward: Math.round(c.onward), capacity: c.s.capacity, residents: 0 });
      around.forEach((q, i) => {
        const d = r[i];
        if (d == null) return;
        // Not a car park one would walk to (Pareto: not at the door, not a train one can walk to).
        if (Math.hypot(q.e - c.e, q.n - c.n) < Math.max(PARETO_RULES.accessMinKmFromHome * 1000, WALK_MAX_M)) return;
        const drive = d * peakFactor(q.e, q.n, c.e, c.n);
        const total = drive + PARETO_RULES.parkTransferMin + c.onward;
        for (const cell of q.cells) {
          // Pareto: the drive is at most half of the whole way by car.
          if (drive > carDrive[cell]! * PARETO_RULES.parkRailMaxDriveShare) continue;
          if (total < pr[cell]!) {
            pr[cell] = Math.round(total);
            prSite[cell] = ix;
          }
        }
      });
    }
  };
  await Promise.all(Array.from({ length: PAR }, worker));
});

// --- Figures ------------------------------------------------------------------------------------
const anyIx = CAPS.length - 1;
const total = { residents: 0, jobs: 0 };
for (let c = 0; c < N; c++) { total.residents += res[c]!; total.jobs += jobs[c]!; }
const within = (a: Uint8Array, limit: number, also?: (c: number) => boolean): number => {
  let s = 0;
  for (let c = 0; c < N; c++) if (a[c]! <= limit && (!also || also(c))) s += res[c]!;
  return s;
};
const ptAny = pt[anyIx]!;
const limits = [15, 30, 45, 60, 90];
const reach = {
  pt: Object.fromEntries(limits.map((l) => [l, within(ptAny, l)])),
  ptDirect: Object.fromEntries(limits.map((l) => [l, within(pt[0]!, l)])),
  ptOneChange: Object.fromEntries(limits.map((l) => [l, within(pt[1]!, l)])),
  car: Object.fromEntries(limits.map((l) => [l, within(car, l)])),
  bike: Object.fromEntries([10, 20, 30].map((l) => [l, within(bike, l)])),
};
// Catchment: residents within 60 minutes by car door to door (the pool a site can draw on).
let pool = 0;
const ratio = { ptFaster: 0, upTo1_5: 0, upTo2: 0, over2: 0, noPt: 0 };
let prGain = 0;
let prGainOfPoor = 0;
let poor = 0;
for (let c = 0; c < N; c++) {
  if (car[c]! > 60) continue;
  const w = res[c]!;
  pool += w;
  const p = ptAny[c]!;
  const k = car[c]!;
  const cls = p === UNREACH || p > 90 ? 'noPt' : p <= k ? 'ptFaster' : p <= k * 1.5 ? 'upTo1_5' : p <= k * 2 ? 'upTo2' : 'over2';
  ratio[cls] += w;
  const isPoor = cls === 'over2' || cls === 'noPt' || cls === 'upTo2';
  if (isPoor) poor += w;
  // Park and rail helps: at least PR_MIN_SAVING minutes faster than public transport from the door, and no
  // more than half as long again as the car.
  if (pr[c]! !== UNREACH && pr[c]! <= p - PR_MIN_SAVING && pr[c]! <= k * 1.5) {
    prGain += w;
    if (isPoor) prGainOfPoor += w;
    if (prSite[c]! >= 0) used[prSite[c]!]!.residents += w;
  }
}
const hist = (a: Uint8Array, step: number, max: number): number[] => {
  const h = new Array<number>(max / step).fill(0);
  for (let c = 0; c < N; c++) if (a[c]! < max) h[Math.floor(a[c]! / step)]! += res[c]!;
  return h;
};
const summary = {
  site: { name: NAME, lat: siteLat, lon: siteLon },
  date: DATE,
  window: { from: FROM, to: TO, stepMin: STEP },
  parkingMinAtSite: parkMin,
  switzerland: total,
  stops: S,
  reachResidents: reach,
  catchment: { residentsWithin60ByCar: pool, ratio, parkRailHelps: prGain, parkRailHelpsWherePtIsPoor: prGainOfPoor, ptPoor: poor },
  histogramPt5min: hist(ptAny, 5, 120),
  histogramCar5min: hist(car, 5, 120),
  topCarParks: used.filter((u) => u.residents > 0).sort((a, b) => b.residents - a.residents).slice(0, 12),
  cost: { oneToAllCalls: calls, oneToAllMeanMs: Math.round(callMs / Math.max(1, calls)), carSquares: carSquares.length, bikeSquares: bikeSquares.length, parkRailCalls: prCalls, timingsMs: timings, totalMs: Date.now() - t0 },
};
console.log(JSON.stringify(summary, null, 1));

if (OUT) {
  // Compact file for the mock-up: the hectares that matter (car within 75 or public transport within 120).
  const keep: number[] = [];
  for (let c = 0; c < N; c++) if (car[c]! <= 75 || ptAny[c]! <= 120) keep.push(c);
  const col = (a: ArrayLike<number>): number[] => keep.map((c) => a[c]!);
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
      jobs: col(jobs),
      pt0: col(pt[0]!),
      pt1: col(pt[1]!),
      pt2: col(pt[2]!),
      pt: col(ptAny),
      conn: col(conn),
      car: col(car),
      bike: col(bike),
      pr: col(pr),
      prSite: col(prSite),
      carParks: used,
      stops: stops.map((s, i) => ({ e: Math.round(s.e), n: Math.round(s.n), name: s.name, min: anyBest[i]! })).filter((s) => s.min <= 60),
    }),
  );
  console.error(`wrote ${OUT}: ${keep.length} hectares`);
}
