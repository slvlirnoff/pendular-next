/**
 * A sample timetable around Andermatt, for trying the widget with no Paths server (attribute
 * `demo`): the configurator, the example sites, a sales meeting offline. A few real lines with
 * simplified, invented times, the myBuxi Gotthard zone as the national GTFS-Flex feed draws it
 * (simplified), and a small earliest-arrival search over them. It is not the timetable.
 */
import type { Leg, Place, Provider, Trip, TripQuery, Zone } from './types.js';

const S = (name: string, lat: number, lon: number, stopId: string): Place => ({ name, lat, lon, kind: 'stop', stopId });

const STOPS = {
  zurich: S('Zürich HB', 47.37819, 8.54019, '8503000'),
  zug: S('Zug', 47.17363, 8.51503, '8502204'),
  basel: S('Basel SBB', 47.54741, 7.58956, '8500010'),
  luzern: S('Luzern', 47.05017, 8.31018, '8505000'),
  bern: S('Bern', 46.94883, 7.43913, '8507000'),
  goldau: S('Arth-Goldau', 47.0493, 8.5481, '8505004'),
  erstfeld: S('Erstfeld', 46.8219, 8.65068, '8505112'),
  goeschenen: S('Göschenen', 46.66762, 8.58756, '8505162'),
  andermatt: S('Andermatt', 46.63463, 8.59448, '8505169'),
  hospental: S('Hospental', 46.61896, 8.56968, '8505170'),
  realp: S('Realp', 46.59826, 8.50288, '8505172'),
  airolo: S('Airolo', 46.52857, 8.60982, '8505213'),
  oberalp: S('Oberalppass', 46.65866, 8.67136, '8509270'),
  sedrun: S('Sedrun', 46.67962, 8.77391, '8509266'),
  disentis: S('Disentis/Mustér', 46.70375, 8.85489, '8509261'),
};
type StopKey = keyof typeof STOPS;

/** Places that are not stops: an address, a cable car, a hotel. */
export const DEMO_PLACES: Place[] = [
  { name: 'Hotel Gletschblick', detail: 'Gotthardstrasse, Andermatt', lat: 46.6357, lon: 8.5921, kind: 'address' },
  { name: 'Gemsstock cable car', detail: 'Andermatt', lat: 46.6318, lon: 8.5912, kind: 'place' },
  { name: 'Göscheneralp', detail: 'reservoir, Göschenen', lat: 46.6503, lon: 8.497, kind: 'place' },
  { name: 'Pesciüm cable car', detail: 'Airolo', lat: 46.5195, lon: 8.6005, kind: 'place' },
  { name: 'Furka car train', detail: 'Realp', lat: 46.5973, lon: 8.5049, kind: 'place' },
  { name: 'Oberalp ski area', detail: 'Nätschen, Andermatt', lat: 46.6414, lon: 8.6143, kind: 'place' },
];

const ALL: Place[] = [...Object.values(STOPS), ...DEMO_PLACES];

/** myBuxi Gotthard (odv_31), simplified. */
export const DEMO_ZONES: Zone[] = [
  {
    id: 'odv_31',
    name: 'myBuxi Gotthard',
    operator: 'mybuxi',
    hours: 'daily 06:00–01:00',
    polygon: [
      [8.455, 46.692], [8.548, 46.71], [8.612, 46.69], [8.638, 46.66], [8.645, 46.615], [8.662, 46.548], [8.628, 46.505],
      [8.57, 46.506], [8.52, 46.552], [8.455, 46.578], [8.43, 46.628], [8.455, 46.692],
    ],
  },
];

interface Line {
  name: string;
  category: string;
  operator: string;
  mode: 'rail' | 'bus';
  stops: [StopKey, number, string?][];
  /** Minutes between runs, minute of the first run from either end. */
  every: number;
  first: [number, number];
}

const LINES: Line[] = [
  { name: 'IR 46', category: 'IR', operator: 'SOB', mode: 'rail', stops: [['zurich', 0, '8'], ['zug', 22, '2'], ['goldau', 42, '4'], ['erstfeld', 68, '2'], ['goeschenen', 96, '1'], ['airolo', 108, '2']], every: 60, first: [309, 362] },
  { name: 'IR 26', category: 'IR', operator: 'SOB', mode: 'rail', stops: [['basel', 0, '9'], ['luzern', 65, '6'], ['goldau', 92, '3'], ['erstfeld', 116, '1'], ['goeschenen', 141, '2'], ['airolo', 153, '1']], every: 60, first: [333, 337] },
  { name: 'IR 15', category: 'IR', operator: 'SBB', mode: 'rail', stops: [['bern', 0, '5'], ['luzern', 60, '7']], every: 60, first: [335, 330] },
  { name: 'R', category: 'R', operator: 'MGB', mode: 'rail', stops: [['goeschenen', 0, '3'], ['andermatt', 10, '1']], every: 30, first: [349, 334] },
  { name: 'RE', category: 'RE', operator: 'MGB', mode: 'rail', stops: [['disentis', 0, '1'], ['sedrun', 14, '1'], ['oberalp', 40, '1'], ['andermatt', 62, '2'], ['hospental', 68], ['realp', 79, '1']], every: 60, first: [305, 330] },
];

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;
export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function inZone(p: { lat: number; lon: number }, z: Zone): boolean {
  let inside = false;
  const pts = z.polygon;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!;
    const [xj, yj] = pts[j]!;
    if (yi > p.lat !== yj > p.lat && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// --- Time: minutes of a local day in Zurich, and back to ISO instants ------------------------------

function zurichOffset(d: Date): number {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Zurich', timeZoneName: 'shortOffset' }).formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+1';
  const m = /GMT([+-]\d+)(?::(\d+))?/.exec(part);
  return m ? Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] ?? 0) : 60;
}

function localNow(): { day: string; min: number } {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '00';
  return { day: `${g('year')}-${g('month')}-${g('day')}`, min: Number(g('hour')) * 60 + Number(g('minute')) };
}

function iso(day: string, min: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const guess = new Date(Date.UTC(y!, m! - 1, d!, 0, min));
  const off = zurichOffset(guess);
  const t = new Date(guess.getTime() - off * 60000);
  const sign = off >= 0 ? '+' : '-';
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0');
  const local = new Date(t.getTime() + off * 60000).toISOString().slice(0, 16);
  return `${local}:00${sign}${hh}:${String(Math.abs(off) % 60).padStart(2, '0')}`;
}

// --- The search ------------------------------------------------------------------------------------

type Node = string; // stop key, or 'o' and 'd' for the two ends
interface Edge {
  kind: 'ride' | 'walk' | 'ondemand';
  to: Node;
  dep: number;
  arr: number;
  line?: Line;
  fromIdx?: number;
  toIdx?: number;
}

const WALK_KMH = 4.5;
const SHUTTLE_KMH = 38;
const NOTICE = 30;
const CHANGE = 3;
/** Minutes a boarding counts for, beyond its time. */
const BOARDING = 8;

function point(n: Node, q: TripQuery): Place {
  if (n === 'o') return q.from;
  if (n === 'd') return q.to;
  return STOPS[n as StopKey];
}

function nearestStopKey(p: Place): StopKey | null {
  if (p.kind !== 'stop' || !p.stopId) return null;
  return (Object.keys(STOPS) as StopKey[]).find((k) => STOPS[k].stopId === p.stopId) ?? null;
}

/** Runs of a line leaving stop `i` towards `j` at or after `t` (one, the next). */
function nextRide(line: Line, i: number, j: number, t: number): { dep: number; arr: number } | null {
  const forward = j > i;
  const base = line.stops[forward ? 0 : line.stops.length - 1]![1];
  const at = (k: number) => (forward ? line.stops[k]![1] - base : base - line.stops[k]![1]);
  const offI = at(i);
  const first = line.first[forward ? 0 : 1] + offI;
  const last = 24 * 60 + 30 + offI;
  const n = Math.max(0, Math.ceil((t - first) / line.every));
  const dep = first + n * line.every;
  if (dep > last) return null;
  return { dep, arr: dep + (at(j) - offI) };
}

function search(q: TripQuery, startMin: number, zone: Zone | undefined, readyMin: number): { arr: number; path: (Edge & { from: Node })[] } | null {
  const nodes: Node[] = ['o', 'd', ...Object.keys(STOPS)];
  // Dijkstra on arrival plus a penalty for each boarding, so that a train to the next stop and a
  // shuttle from there does not beat the shuttle from the door by a minute.
  const best = new Map<Node, number>([['o', startMin]]);
  const cost = new Map<Node, number>([['o', startMin]]);
  const prev = new Map<Node, Edge & { from: Node }>();
  const done = new Set<Node>();
  const oKey = nearestStopKey(q.from);
  const dKey = nearestStopKey(q.to);
  const alias = (n: Node): Node => (n === oKey ? 'o' : n === dKey ? 'd' : n);
  const shuttleOk = (n: Node) => q.onDemand && !!zone && inZone(point(n, q), zone);
  while (true) {
    let u: Node | null = null;
    for (const n of nodes) if (!done.has(n) && cost.has(n) && (u === null || cost.get(n)! < cost.get(u)!)) u = n;
    if (u === null) return null;
    if (u === 'd') break;
    done.add(u);
    const t = best.get(u)!;
    const came = prev.get(u);
    const edges: Edge[] = [];
    const here = point(u, q);
    const stopKey = u === 'o' ? oKey : u === 'd' ? dKey : (u as StopKey);
    // Rides
    if (stopKey)
      for (const line of LINES) {
        const i = line.stops.findIndex((s) => s[0] === stopKey);
        if (i < 0) continue;
        for (let j = 0; j < line.stops.length; j++) {
          if (j === i) continue;
          const board = t + (came && came.kind !== 'walk' && came.line !== line ? CHANGE : 0);
          const r = nextRide(line, i, j, board);
          if (r) edges.push({ kind: 'ride', to: alias(line.stops[j]![0]), dep: r.dep, arr: r.arr, line, fromIdx: i, toIdx: j });
        }
      }
    // Walks and shuttles to every other node
    for (const v of nodes) {
      if (v === u || done.has(v) || (v === 'o')) continue;
      if (v === oKey || v === dKey) continue;
      const there = point(v, q);
      const d = km(here, there);
      if (came?.kind !== 'walk' && d < 1.3) edges.push({ kind: 'walk', to: v, dep: t, arr: t + Math.max(1, Math.round((d * 1.25 * 60) / WALK_KMH)) });
      if (came?.kind !== 'ondemand' && d > 0.7 && shuttleOk(u) && shuttleOk(v)) {
        const dep = Math.max(t + (came ? 4 : 0), readyMin);
        if (dep >= 6 * 60) edges.push({ kind: 'ondemand', to: v, dep, arr: dep + Math.round((d * 1.35 * 60) / SHUTTLE_KMH) + 3 });
      }
    }
    const c0 = cost.get(u)! - t;
    for (const e of edges) {
      if (done.has(e.to)) continue;
      const c = e.arr + c0 + (e.kind === 'walk' ? 0 : BOARDING);
      if (c < (cost.get(e.to) ?? Infinity)) {
        cost.set(e.to, c);
        best.set(e.to, e.arr);
        prev.set(e.to, { ...e, from: u });
      }
    }
  }
  const path: (Edge & { from: Node })[] = [];
  for (let n: Node = 'd'; n !== 'o'; ) {
    const e = prev.get(n)!;
    path.unshift(e);
    n = e.from;
  }
  return { arr: best.get('d')!, path };
}

function toTrip(q: TripQuery, day: string, path: (Edge & { from: Node })[], zone: Zone | undefined): Trip | null {
  if (!path.length) return null;
  // Leading walks and shuttles end just before the first ride; the shuttle waits for a train.
  const firstRide = path.findIndex((e) => e.kind === 'ride');
  if (firstRide > 0) {
    let end = path[firstRide]!.dep - (path[firstRide - 1]!.kind === 'ondemand' ? 6 : 1);
    for (let k = firstRide - 1; k >= 0; k--) {
      const e = path[k]!;
      const len = e.arr - e.dep;
      e.arr = end;
      e.dep = end - len;
      end = e.dep;
    }
  }
  const legs: Leg[] = path.map((e) => {
    const from = point(e.from, q);
    const to = point(e.to, q);
    const stop = (p: Place, platform?: string) => ({ name: p.name, lat: p.lat, lon: p.lon, ...(p.stopId ? { stopId: p.stopId } : {}), ...(platform ? { platform } : {}) });
    const base = { from: stop(from), to: stop(to), departure: iso(day, e.dep), arrival: iso(day, e.arr), durationMin: e.arr - e.dep };
    if (e.kind === 'ride') {
      const line = e.line!;
      const lo = Math.min(e.fromIdx!, e.toIdx!);
      const hi = Math.max(e.fromIdx!, e.toIdx!);
      const between = line.stops.slice(lo + 1, hi).map((s) => STOPS[s[0]]);
      if (e.fromIdx! > e.toIdx!) between.reverse();
      const end = line.stops[e.toIdx! > e.fromIdx! ? line.stops.length - 1 : 0]![0];
      const dir = e.toIdx! > e.fromIdx! ? 1 : -1;
      const pts = line.stops.slice(lo, hi + 1).map((s) => STOPS[s[0]]);
      if (dir < 0) pts.reverse();
      return {
        ...base,
        from: stop(from, line.stops[e.fromIdx!]![2]),
        to: stop(to, line.stops[e.toIdx!]![2]),
        mode: line.mode,
        line: { name: line.name, category: line.category, operator: line.operator },
        headsign: STOPS[end].name,
        intermediateStops: between.map((p) => stop(p)),
        geometry: pts.map((p) => [p.lon, p.lat] as [number, number]),
      };
    }
    if (e.kind === 'ondemand')
      return {
        ...base,
        mode: 'ondemand',
        line: { name: 'myBuxi', operator: 'mybuxi' },
        demand: { operator: 'mybuxi', zone: zone?.name ?? 'myBuxi Gotthard', notice: NOTICE, window: [iso(day, e.dep - 5), iso(day, e.dep + 5)] },
        geometry: [[from.lon, from.lat], [to.lon, to.lat]],
      };
    return { ...base, mode: 'walk', geometry: [[from.lon, from.lat], [to.lon, to.lat]] };
  });
  const rides = legs.filter((l) => l.mode !== 'walk');
  const first = legs[0]!;
  const last = legs[legs.length - 1]!;
  const dep = Date.parse(first.departure);
  const arr = Date.parse(last.arrival);
  return {
    id: `demo-${first.departure}-${legs.map((l) => l.line?.name ?? l.mode).join('.')}`,
    departure: first.departure,
    arrival: last.arrival,
    durationMin: Math.round((arr - dep) / 60000),
    changes: Math.max(0, rides.length - 1),
    legs,
  };
}

function parseAt(at: string | undefined, now: { day: string; min: number }): { day: string; min: number } {
  if (!at) return now;
  const full = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(at);
  if (full) return { day: full[1]!, min: Number(full[2]) * 60 + Number(full[3]) };
  return now;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const demoProvider: Provider = {
  async places(text) {
    const q = norm(text.trim());
    if (!q) return [];
    return ALL.filter((p) => norm(`${p.name} ${p.detail ?? ''}`).includes(q))
      .sort((a, b) => Number(!norm(a.name).startsWith(q)) - Number(!norm(b.name).startsWith(q)))
      .slice(0, 6);
  },
  async trips(q) {
    await new Promise((r) => setTimeout(r, 350));
    const now = localNow();
    const when = parseAt(q.at, now);
    const zone = DEMO_ZONES[0];
    const ready = when.day === now.day ? now.min + NOTICE : 0;
    const out: Trip[] = [];
    const seen = new Set<string>();
    let start = q.arrive ? when.min - 300 : when.min;
    for (let k = 0; k < 14 && out.length < (q.arrive ? 12 : q.n); k++) {
      const r = search(q, start, zone, ready);
      if (!r) break;
      const trip = toTrip(q, when.day, r.path, zone);
      if (!trip) break;
      const depMin = start + Math.max(1, Math.round((Date.parse(trip.departure) - Date.parse(iso(when.day, start))) / 60000));
      start = depMin + 1;
      if (seen.has(trip.id)) continue;
      seen.add(trip.id);
      if (q.arrive && Date.parse(trip.arrival) > Date.parse(iso(when.day, when.min))) break;
      out.push(trip);
    }
    return { now: iso(now.day, now.min), trips: q.arrive ? out.slice(-q.n) : out };
  },
  async zones() {
    return DEMO_ZONES;
  },
};

export const DEMO_STOPS = STOPS;
export const DEMO_LINES = LINES.map((l) => ({ name: `${l.operator} ${l.name}`, coords: l.stops.map((s) => [STOPS[s[0]].lon, STOPS[s[0]].lat] as [number, number]) }));
