import type { LatLon } from '../../engine/src/types.js';
import { PARETO_RULES } from '../../engine/src/rules.js';
import { localToUtc } from '../../engine/src/time.js';
import { wgs84ToLv95 } from './geo.js';
import type { Grid, Square } from './grid.js';
import type { ReachRouting } from './routing.js';
import type { Commuting } from './commuters.js';
import type { SiteZoning, Zoning } from './zones.js';
import { BIKE_MAX_MIN, BadField, FREQ_WALK, PARK_MIN_GAIN_MIN, UNREACHED, WALK_MAX_MIN, type CarPark, type DayKind, type Field, type FieldEvent, type FieldRequest, type Stage } from './types.js';

/** A car park the engine may send people through. */
export interface ParkSite {
  /** Its name in the prepared drives: "rail:<id>" or "ride:<id>". */
  id: string;
  name: string;
  lat: number;
  lon: number;
  capacity: number | null;
}

export interface ReachDeps {
  grid: Grid;
  routing: ReachRouting;
  /** Priced station car parks (P+Rail) and priced city car parks (P+Ride). */
  parkRail: ParkSite[];
  cityParkRide: ParkSite[];
  /**
   * Minutes at rush hour between the 1 km squares around a car park and it, prepared with each
   * data release (data/scripts/build-prisme-drives.ts): drives[site id][square key]. They do not
   * depend on the site analysed. A car park without an entry is left out.
   */
  drives: Record<string, Record<string, number>>;
  /** Minutes to park at a place (Pareto's rule by density). */
  parkingMinutes(at: LatLon): number;
  /** The fare zones (packages/reach/src/zones.ts); without it no hectare has a zone count. */
  zoning?: Zoning;
  /** Who works in each municipality (packages/reach/src/commuters.ts); without it nobody is counted as working near the site. */
  commuting?: Commuting | null;
  /** Timetable searches at once (default 4). */
  parallel?: number;
}

/** The assumptions of the engine. Those Pareto has too are read from its rules. */
export const REACH_RULES = {
  /** Walk to a stop: straight line times this, at this speed. */
  walkDetour: 1.3,
  walkMPerMin: 75,
  walkToStopMaxMin: PARETO_RULES.walkToStopMaxMin,
  walkAllWayMaxMin: PARETO_RULES.walkAllWayMaxMin,
  /** Public transport is searched up to this; hectares are kept within keepMin by car or public transport. */
  transitMaxMin: 120,
  keepMin: 90,
  /** The car is asked within this distance as the crow flies (Valhalla's matrix limit is 95 km). */
  carMaxKm: 90,
  /** On foot all the way, as its own way of coming (public transport keeps walkAllWayMaxMin). */
  walkMaxMin: WALK_MAX_MIN,
  /** As far as an e-bike goes in an hour: the bike's time divided by 1.35 (ebikeMinutes). */
  bikeMaxKm: 25,
  bikeMaxMin: BIKE_MAX_MIN,
  /** The stops of the site, for its fare zone: within this distance, else the nearest one. */
  siteStopM: 400,
  /** The site is in the municipality of the nearest hectare with residents or jobs, up to this far. */
  siteCommuneM: 1000,
  /** Parking and changing at a car park; the walk from a car park to its stop. */
  parkTransferMin: PARETO_RULES.parkTransferMin,
  parkToStopMaxMin: 8,
  /**
   * A car park counts when it saves this many minutes: against public transport from the door
   * (the page counts, PARK_MIN_GAIN_MIN), and for a station car park against one nearer home
   * (there, at least the extra minutes of driving as well). Pareto's rule for driving on to board
   * the same vehicle (sameVehicleMinSaving). It also keeps out those who live within a walk of
   * the car park's stop, so no distance from home is asked.
   */
  parkMinGainMin: PARK_MIN_GAIN_MIN,
  /** P+Rail: at least this far from the site; the drive at most this long at rush hour (Pareto: 25 on empty roads) and this share of the car trip. */
  railMinKmFromSite: PARETO_RULES.accessMinKmFromWork,
  railMaxDriveMin: 35,
  railMaxDriveShare: PARETO_RULES.parkRailMaxDriveShare,
  /** P+Ride: a city car park within these distances of the site; the drive at most this share of the drive to the site. */
  rideMaxKmFromSite: 8,
  rideMinKmFromSite: PARETO_RULES.accessMinKmFromHome,
  rideMaxDriveShare: PARETO_RULES.cityParkRideMaxDetour,
  /** Longest window, and the most arrival (or departure) times tried in it. */
  windowMaxMin: 240,
  windowMinMin: 15,
} as const;

const CAPS: (number | undefined)[] = [0, 1, 2, undefined]; // most changes; undefined: any
const ANY = CAPS.length - 1;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const hhmmOf = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** The date computed for a kind of day: Pareto's reference Tuesday, and the Saturday and Sunday of its week. */
export function dateOf(day: DayKind): string {
  const d = new Date(`${PARETO_RULES.referenceDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (day === 'saturday' ? 4 : day === 'sunday' ? 5 : 0));
  return d.toISOString().slice(0, 10);
}

/** Checks a request and rounds the site to a metre; throws BadField. */
export function checkRequest(r: FieldRequest): FieldRequest {
  const bad = (m: string): never => {
    throw new BadField(m);
  };
  if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon) || r.lat < 45.7 || r.lat > 47.9 || r.lon < 5.8 || r.lon > 10.6) bad('site: a place in Switzerland');
  if (r.dir !== 'to' && r.dir !== 'from') bad('dir: to or from');
  if (r.day !== 'weekday' && r.day !== 'saturday' && r.day !== 'sunday') bad('day: weekday, saturday or sunday');
  if (!HHMM.test(r.from) || !HHMM.test(r.to)) bad('from, to: HH:MM');
  const w = minutesOf(r.to) - minutesOf(r.from);
  if (w < REACH_RULES.windowMinMin || w > REACH_RULES.windowMaxMin) bad(`window: ${REACH_RULES.windowMinMin} minutes to ${REACH_RULES.windowMaxMin / 60} hours, within one day`);
  return { lat: Number(r.lat.toFixed(5)), lon: Number(r.lon.toFixed(5)), dir: r.dir, day: r.day, from: r.from, to: r.to };
}

/** What names a computation: the same key, the same field. */
export const fieldKey = (r: FieldRequest): string => `${r.lat.toFixed(5)},${r.lon.toFixed(5)}|${r.dir}|${r.day}|${r.from}-${r.to}`;

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));
const kmBetween = (a: { e: number; n: number }, b: { e: number; n: number }): number => Math.hypot(a.e - b.e, a.n - b.n) / 1000;

/**
 * Computes the field of a site. `emit` receives the progress, previews of the hectares as their
 * public transport time is known (nearest first) and, last, the field. The work on the hectares
 * gives the event loop back between rings, so that the server keeps answering.
 */
export async function computeField(request: FieldRequest, deps: ReachDeps, emit: (e: FieldEvent) => void, signal?: AbortSignal): Promise<Field> {
  const req = checkRequest(request);
  const R = REACH_RULES;
  const { grid: g, routing } = deps;
  const N = g.count;
  const towards = req.dir === 'to';
  const siteLL = { lat: req.lat, lon: req.lon };
  const site = wgs84ToLv95(req.lat, req.lon);
  const date = dateOf(req.day);
  const windowMin = minutesOf(req.to) - minutesOf(req.from);
  const step = windowMin <= 120 ? 5 : 10;
  const times: string[] = [];
  for (let m = minutesOf(req.from); m <= minutesOf(req.to); m += step) times.push(hhmmOf(m));
  const nS = times.length;
  const walkMaxM = (R.walkToStopMaxMin * R.walkMPerMin) / R.walkDetour;
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const stopIf = (): void => {
    if (signal?.aborted) throw new Error('aborted');
  };
  const progress = (stage: Stage, done: number, total: number): void => emit({ t: 'progress', stage, done, total });

  emit({ t: 'start', meta: { site: { ...siteLL, e: Math.round(site.e), n: Math.round(site.n) }, dir: req.dir, day: req.day, date, from: req.from, to: req.to, e0: g.e0, n0: g.n0, cellM: g.cellM } });

  // --- Car and bike: one search each, started now and read after the timetable ------------------
  const carSquares = g.km.filter((q) => kmBetween(q, site) <= R.carMaxKm);
  const bikeSquares = g.half.filter((q) => kmBetween(q, site) <= R.bikeMaxKm);
  progress('car', 0, 1);
  progress('bike', 0, 1);
  const timed = async <T>(label: string, stage: Stage, p: Promise<T>): Promise<T> => {
    const s = Date.now();
    const r = await p;
    timings[label] = Date.now() - s;
    progress(stage, 1, 1);
    return r;
  };
  const carP = timed('car', 'car', routing.car(siteLL, carSquares, towards));
  const bikeP = timed('bike', 'bike', routing.bike(siteLL, bikeSquares, towards, R.bikeMaxMin));
  // A failure is read where the result is awaited, not before.
  carP.catch(() => undefined);
  bikeP.catch(() => undefined);

  // --- 1. Public transport between the site and every stop ---------------------------------------
  // The searches with any number of changes come first: once they are back, the hectares can be
  // shown while the searches with a limit on changes still run.
  const stops: { e: number; n: number }[] = [];
  const stopIds: string[] = [];
  const stopIndex = new Map<string, number>();
  const found: Map<number, number>[][] = CAPS.map(() => []);
  const sTransit = Date.now();
  const jobs: { ci: number; si: number }[] = [];
  for (const ci of [ANY, 0, 1, 2]) times.forEach((_, si) => jobs.push({ ci, si }));
  let next = 0;
  let done = 0;
  let anyLeft = nS;
  let anyBack!: () => void;
  const anyReady = new Promise<void>((r) => (anyBack = r));
  progress('transit', 0, jobs.length);
  const worker = async (): Promise<void> => {
    for (;;) {
      const j = jobs[next++];
      if (!j) return;
      stopIf();
      const cap = CAPS[j.ci];
      const all = await routing.transit({
        one: siteLL,
        timeIso: localToUtc(date, times[j.si]!, PARETO_RULES.timezone).toISOString(),
        towards,
        maxMin: R.transitMaxMin,
        ...(cap !== undefined ? { maxTransfers: cap } : {}),
      });
      const m = new Map<number, number>();
      for (const a of all) {
        let ix = stopIndex.get(a.key);
        if (ix === undefined) {
          ix = stops.length;
          stopIndex.set(a.key, ix);
          stops.push(wgs84ToLv95(a.lat, a.lon));
          stopIds.push(a.key);
        }
        m.set(ix, a.minutes);
      }
      found[j.ci]![j.si] = m;
      progress('transit', ++done, jobs.length);
      if (j.ci === ANY && --anyLeft === 0) anyBack();
    }
  };
  const transitP = Promise.all(Array.from({ length: deps.parallel ?? 4 }, worker)).then(() => {
    timings.transit = Date.now() - sTransit;
  });
  transitP.catch(() => undefined);
  await Promise.race([anyReady, transitP]);
  stopIf();

  // The stops any number of changes reaches: a search with a limit reaches no other.
  const S = stops.length;
  const toDense = (m: Map<number, number>): Uint8Array => {
    const a = new Uint8Array(S).fill(UNREACHED);
    for (const [ix, d] of m) if (ix < S) a[ix] = Math.min(254, Math.round(d));
    return a;
  };
  const dense: Uint8Array[][] = CAPS.map(() => []);
  dense[ANY] = found[ANY]!.map(toDense);
  /** The best time of each stop, any number of changes. */
  const anyBest = new Uint8Array(S).fill(UNREACHED);
  for (const a of dense[ANY]!) for (let i = 0; i < S; i++) if (a[i]! < anyBest[i]!) anyBest[i] = a[i]!;
  const B = 500;
  const buckets = new Map<number, number[]>();
  for (let i = 0; i < S; i++) {
    const k = Math.floor(stops[i]!.e / B) * 100_000 + Math.floor(stops[i]!.n / B);
    const l = buckets.get(k);
    if (l) l.push(i);
    else buckets.set(k, [i]);
  }

  // The fare zones: the networks of the stops at the site (two on the edge of two), and for every
  // stop the zones of the smallest pass from there to the site in each.
  let zonings: SiteZoning[] = [];
  if (deps.zoning) {
    const at = Array.from({ length: S }, (_, i) => ({ i, d: Math.hypot(stops[i]!.e - site.e, stops[i]!.n - site.n) }))
      .filter((s) => anyBest[s.i] !== UNREACHED && s.d <= walkMaxM)
      .sort((a, b) => a.d - b.d);
    const siteStops = at.filter((s, k) => k === 0 || s.d <= R.siteStopM);
    zonings = deps.zoning.forSite(siteStops.map((s) => stopIds[s.i]!));
  }

  // --- 2. Every hectare walks to the stops around it, nearest to the site first -------------------
  const pt = CAPS.map(() => new Uint8Array(N).fill(UNREACHED));
  const freq = new Uint8Array(N);
  const walkAll = new Uint8Array(N).fill(UNREACHED);
  /** The stop each hectare uses for its fastest time (any number of changes); -1: none. */
  const via = new Int32Array(N).fill(-1);
  const RING = 2000;
  const ringOf = new Uint16Array(N);
  let rings = 0;
  for (let c = 0; c < N; c++) {
    const r = Math.min(65535, Math.floor(Math.hypot(g.e[c]! - site.e, g.n[c]! - site.n) / RING));
    ringOf[c] = r;
    if (r >= rings) rings = r + 1;
  }
  const start = new Uint32Array(rings + 1);
  for (let c = 0; c < N; c++) start[ringOf[c]! + 1]!++;
  for (let r = 0; r < rings; r++) start[r + 1]! += start[r]!;
  const order = new Uint32Array(N);
  {
    const fill = start.slice(0, rings);
    for (let c = 0; c < N; c++) order[fill[ringOf[c]!]!++] = c;
  }
  const reachB = Math.ceil(walkMaxM / B);
  let sHectares = 0;
  /**
   * The times of every hectare for these limits on changes. The first pass (any number of
   * changes) also counts the connections and sends the hectares as a preview.
   */
  const join = async (caps: number[], first: boolean): Promise<void> => {
    const s = Date.now();
    const near: number[] = [];
    const nearWalk: number[] = [];
    const firsts: number[] = [];
    let pending: number[] = [];
    const flush = (): void => {
      if (pending.length === 0) return;
      const x = new Uint16Array(pending.length);
      const y = new Uint16Array(pending.length);
      const t = new Uint8Array(pending.length);
      pending.forEach((c, i) => {
        x[i] = g.gx[c]!;
        y[i] = g.gy[c]!;
        t[i] = pt[ANY]![c]!;
      });
      emit({ t: 'cells', x, y, pt: t });
      pending = [];
    };
    for (let r = 0; r < rings; r++) {
      for (let o = start[r]!; o < start[r + 1]!; o++) {
        const c = order[o]!;
        const e = g.e[c]!;
        const n = g.n[c]!;
        near.length = 0;
        nearWalk.length = 0;
        const be = Math.floor(e / B);
        const bn = Math.floor(n / B);
        for (let x = be - reachB; x <= be + reachB; x++) {
          for (let y = bn - reachB; y <= bn + reachB; y++) {
            const l = buckets.get(x * 100_000 + y);
            if (!l) continue;
            for (const st of l) {
              if (anyBest[st] === UNREACHED) continue;
              const d = Math.hypot(stops[st]!.e - e, stops[st]!.n - n);
              if (d > walkMaxM) continue;
              near.push(st);
              nearWalk.push((d * R.walkDetour) / R.walkMPerMin);
            }
          }
        }
        if (near.length > 0) {
          for (const ci of caps) {
            let best = Infinity;
            let bestStop = -1;
            let last = -Infinity;
            firsts.length = 0;
            for (let j = 0; j < nS; j++) {
              // Towards the site, the first arrival time a connection serves waits least there; home
              // from it, the last departure time before it leaves does.
              const si = towards ? j : nS - 1 - j;
              const arr = dense[ci]![si]!;
              let tmin = Infinity;
              let kmin = -1;
              for (let k = 0; k < near.length; k++) {
                const d = arr[near[k]!]!;
                if (d === UNREACHED) continue;
                const tt = d + nearWalk[k]!;
                if (tt < tmin) {
                  tmin = tt;
                  kmin = k;
                }
              }
              if (tmin === Infinity) continue;
              if (tmin < best) {
                best = tmin;
                bestStop = near[kmin]!;
              }
              if (ci === ANY) {
                // The time at the door: a new one is another connection.
                const mark = towards ? si * step - tmin : -(si * step + tmin);
                if (mark > last + 0.5) {
                  last = mark;
                  firsts.push(tmin);
                }
              }
            }
            if (best > R.transitMaxMin) continue;
            pt[ci]![c] = Math.round(best);
            if (ci === ANY) {
              via[c] = bestStop;
              // Connections at most 15 minutes slower than the best (plus the wait a sample can add), per hour, times two.
              let count = 0;
              for (const tt of firsts) if (tt <= best + 15 + step) count++;
              freq[c] = Math.min(FREQ_WALK - 1, Math.round((count * 120) / windowMin));
            }
          }
        }
        // Walking all the way needs no change and no timetable.
        const walk = (Math.hypot(site.e - e, site.n - n) * R.walkDetour) / R.walkMPerMin;
        if (first && walk <= R.walkMaxMin) walkAll[c] = Math.round(walk);
        if (walk <= R.walkAllWayMaxMin) {
          const w = Math.round(walk);
          for (const ci of caps) {
            if (ci === ANY && w <= pt[ANY]![c]!) freq[c] = FREQ_WALK;
            if (w < pt[ci]![c]!) pt[ci]![c] = w;
          }
        }
        if (first && pt[ANY]![c]! <= R.keepMin) pending.push(c);
      }
      if (first && (pending.length >= 1500 || r === rings - 1)) flush();
      if (r % 2 === 1) {
        progress('hectares', (first ? 0 : rings) + r + 1, rings * 2);
        await tick();
        stopIf();
      }
    }
    sHectares += Date.now() - s;
  };
  await join([ANY], true);
  await transitP;
  stopIf();
  for (const ci of [0, 1, 2]) dense[ci] = found[ci]!.map(toDense);
  await join([0, 1, 2], false);
  progress('hectares', rings * 2, rings * 2);
  timings.hectares = sHectares;

  // --- 3. Car and bike ----------------------------------------------------------------------------
  const parkMin = deps.parkingMinutes(siteLL);
  const car = new Uint8Array(N).fill(UNREACHED); // door to door: the drive at rush hour and the time to park
  const carDrive = new Float32Array(N).fill(Infinity);
  const bike = new Uint8Array(N).fill(UNREACHED);
  const spread = (squares: Square[], minutes: (number | null)[], each: (cell: number, m: number) => void): void => {
    squares.forEach((q, i) => {
      const d = minutes[i];
      if (d == null) return;
      for (const c of q.cells) each(c, d);
    });
  };
  spread(carSquares, await carP, (c, d) => {
    carDrive[c] = d;
    car[c] = Math.min(254, Math.round(d + parkMin));
  });
  spread(bikeSquares, await bikeP, (c, d) => {
    bike[c] = Math.min(254, Math.round(d));
  });
  stopIf();

  // --- 4. P+Rail and P+Ride -----------------------------------------------------------------------
  const sParks = Date.now();
  progress('parks', 0, 1);
  /** Public transport between a car park and the site: its nearest reachable stop within a short walk. */
  const onwardFrom = (p: { e: number; n: number }): number => {
    let onward = Infinity;
    for (let x = -2; x <= 2; x++)
      for (let y = -2; y <= 2; y++)
        for (const st of buckets.get((Math.floor(p.e / B) + x) * 100_000 + Math.floor(p.n / B) + y) ?? []) {
          const w = Math.hypot(stops[st]!.e - p.e, stops[st]!.n - p.n) / R.walkMPerMin;
          if (w <= R.parkToStopMaxMin && anyBest[st]! !== UNREACHED) onward = Math.min(onward, anyBest[st]! + w);
        }
    return onward;
  };
  let missingDrives = 0;
  interface Cand extends ParkSite { e: number; n: number; onward: number; table: Record<string, number> }
  const candidates = (sites: ParkSite[], minKm: number, maxKm: number): Cand[] => {
    const out: Cand[] = [];
    for (const s of sites) {
      const p = wgs84ToLv95(s.lat, s.lon);
      const d = kmBetween(p, site);
      if (d < minKm || d > maxKm) continue;
      const onward = onwardFrom(p);
      if (onward > R.keepMin) continue;
      const table = deps.drives[s.id];
      if (!table) {
        missingDrives++;
        continue;
      }
      out.push({ ...s, ...p, onward, table });
    }
    // The fastest onward first; at most 254 can be named in a byte.
    return out.sort((a, b) => a.onward - b.onward).slice(0, 254);
  };
  /**
   * The time of every hectare through city car parks: the fastest and which one, and each car
   * park on its own (there are a handful).
   */
  const throughEach = (cands: Cand[], keep: (drive: number, cell: number) => boolean) => {
    const time = new Uint8Array(N).fill(UNREACHED);
    const at = new Uint8Array(N).fill(UNREACHED);
    const each: Uint8Array[] = [];
    cands.forEach((c, ix) => {
      const mine = new Uint8Array(N).fill(UNREACHED);
      each.push(mine);
      for (const key in c.table) {
        const q = g.kmByKey.get(Number(key));
        if (!q) continue;
        const drive = c.table[key]!;
        const total = Math.min(254, Math.round(drive + R.parkTransferMin + c.onward));
        for (const cell of q.cells) {
          if (!keep(drive, cell)) continue;
          mine[cell] = total;
          if (total < time[cell]!) {
            time[cell] = total;
            at[cell] = ix;
          }
        }
      }
    });
    return { time, at, each };
  };
  /**
   * The time of every hectare through station car parks: the three it would use, fastest first.
   * There are hundreds, many of them along the same line, where driving on to the next station
   * mostly means boarding the same train later. So a car park further from home than another
   * counts only if the trip through it is shorter by parkMinGainMin, and by as many minutes as
   * the extra drive: P+Rail is to drive less, and of two about as fast, one takes the nearer.
   */
  const throughNearest = (cands: Cand[], keep: (drive: number, cell: number) => boolean) => {
    const column = (): Uint8Array => new Uint8Array(N).fill(UNREACHED);
    const time = column();
    const at = column();
    const time2 = column();
    const at2 = column();
    const time3 = column();
    const at3 = column();
    // The car parks of every square, by the drive to them.
    const bySquare = new Map<Square, { ix: number; drive: number; total: number }[]>();
    cands.forEach((c, ix) => {
      for (const key in c.table) {
        const q = g.kmByKey.get(Number(key));
        if (!q) continue;
        const drive = c.table[key]!;
        const list = bySquare.get(q) ?? [];
        if (list.length === 0) bySquare.set(q, list);
        list.push({ ix, drive, total: Math.min(254, Math.round(drive + R.parkTransferMin + c.onward)) });
      }
    });
    // The drive to the fastest car park kept so far.
    const driven = new Float32Array(N);
    for (const [q, list] of bySquare) {
      list.sort((a, b) => a.drive - b.drive);
      for (const cell of q.cells)
        for (const p of list) {
          if (!keep(p.drive, cell)) continue;
          // Further than the ones kept so far: only if clearly faster than the fastest of them,
          // by more than it adds at the wheel.
          if (time[cell]! !== UNREACHED && p.total > time[cell]! - Math.max(R.parkMinGainMin, p.drive - driven[cell]!)) continue;
          driven[cell] = p.drive;
          time3[cell] = time2[cell]!;
          at3[cell] = at2[cell]!;
          time2[cell] = time[cell]!;
          at2[cell] = at[cell]!;
          time[cell] = p.total;
          at[cell] = p.ix;
        }
    }
    return { time, at, time2, at2, time3, at3 };
  };
  const railCands = candidates(deps.parkRail, R.railMinKmFromSite, Infinity);
  const rail = throughNearest(railCands, (drive, cell) => drive <= R.railMaxDriveMin && drive <= carDrive[cell]! * R.railMaxDriveShare);
  const rideCands = candidates(deps.cityParkRide, R.rideMinKmFromSite, R.rideMaxKmFromSite);
  const ride = throughEach(rideCands, (drive, cell) => drive <= carDrive[cell]! * R.rideMaxDriveShare);
  timings.parks = Date.now() - sParks;
  progress('parks', 1, 1);

  // --- Fare zones of each hectare: those of the stop it uses, or of the site when it walks ---------
  // In each network of the site, at most two; the one that holds more of the people within reach first.
  const zoneCols = zonings.map((zoning) => {
    const zones = new Uint8Array(N).fill(UNREACHED);
    let people = 0;
    for (let c = 0; c < N; c++) {
      if (pt[ANY]![c] === UNREACHED) continue;
      zones[c] = freq[c] === FREQ_WALK || via[c]! < 0 ? zoning.site : Math.min(250, zoning.zonesFor(stopIds[via[c]!]!));
      if (zones[c]! > 0) people += g.res[c]!;
    }
    return { zoning, zones, people };
  });
  zoneCols.sort((a, b) => b.people - a.people);
  const [zA, zB] = zoneCols;
  const noZones = (): Uint8Array => new Uint8Array(N).fill(UNREACHED);
  const zoneMeta = (z: SiteZoning | undefined) => (z ? { network: z.network, label: z.label, yearly: z.yearly } : null);

  // --- The field: the hectares within reach -------------------------------------------------------
  const keep: number[] = [];
  for (let c = 0; c < N; c++) if (car[c]! <= R.keepMin || pt[ANY]![c]! <= R.keepMin) keep.push(c);
  const n = keep.length;
  const col8 = (a: Uint8Array): Uint8Array => {
    const o = new Uint8Array(n);
    for (let i = 0; i < n; i++) o[i] = a[keep[i]!]!;
    return o;
  };
  const col16 = (a: Uint16Array): Uint16Array => {
    const o = new Uint16Array(n);
    for (let i = 0; i < n; i++) o[i] = a[keep[i]!]!;
    return o;
  };
  // The people who work in the municipality of the site: that of the nearest hectare.
  let siteCell = -1;
  let nearest = R.siteCommuneM ** 2;
  for (let c = 0; c < N; c++) {
    const d2 = (g.e[c]! - site.e) ** 2 + (g.n[c]! - site.n) ** 2;
    if (d2 < nearest) {
      nearest = d2;
      siteCell = c;
    }
  }
  const commuters = siteCell < 0 ? null : (deps.commuting?.to(siteCell) ?? null);
  const park = (c: Cand): CarPark => ({ name: c.name, lat: c.lat, lon: c.lon, capacity: c.capacity, onward: Math.round(c.onward) });
  const field: Field = {
    meta: {
      site: { ...siteLL, e: Math.round(site.e), n: Math.round(site.n) },
      dir: req.dir, day: req.day, date, from: req.from, to: req.to,
      stepMin: step, parkMin, e0: g.e0, n0: g.n0, cellM: g.cellM,
      zones: zoneMeta(zA?.zoning),
      zones2: zoneMeta(zB?.zoning),
      commuters: commuters ? { commune: commuters.commune, name: commuters.name, year: commuters.year, total: commuters.total, placed: commuters.placed } : null,
      missingDrives, computedMs: Date.now() - t0, timingsMs: timings,
    },
    n,
    x: col16(g.gx), y: col16(g.gy), res: col16(g.res), wa: col16(g.wa), young: col16(g.young), senior: col16(g.senior), jobs: col16(g.jobs),
    commuters: commuters ? col16(commuters.perCell) : new Uint16Array(n),
    pt0: col8(pt[0]!), pt1: col8(pt[1]!), pt2: col8(pt[2]!), pt: col8(pt[ANY]!), freq: col8(freq),
    car: col8(car), walk: col8(walkAll), bike: col8(bike), zones: col8(zA?.zones ?? noZones()), zones2: col8(zB?.zones ?? noZones()),
    rail: col8(rail.time), railAt: col8(rail.at), rail2: col8(rail.time2), railAt2: col8(rail.at2), rail3: col8(rail.time3), railAt3: col8(rail.at3),
    ride: col8(ride.time), rideAt: col8(ride.at),
    rideEach: ride.each.map(col8),
    railParks: railCands.map(park),
    rideParks: rideCands.map(park),
  };
  emit({ t: 'field', field });
  return field;
}
