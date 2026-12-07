import { FREQ_WALK, PARK_MIN_GAIN_MIN, UNREACHED as UN, ebikeMinutes, type Field } from '@pareto/reach/types';
import type { Swatch } from './palette.js';

export type Layer = 'best' | 'time' | 'zones' | 'ratio' | 'rail' | 'ride' | 'car' | 'bike' | 'ebike' | 'walk';
export type Weight = 'wa' | 'res' | 'young' | 'senior' | 'commuters' | 'jobs' | 'own';

/**
 * What the reader has set: minutes allowed door to door; what a good public transport
 * connection is (most changes, 3: any; connections an hour at least); the minutes one accepts
 * on foot, by bike and by e-bike, and whether the bike and the e-bike count as ways of coming
 * at all; the map layer.
 */
export interface View {
  D: number;
  cap: 0 | 1 | 2 | 3;
  freq: 0 | 2 | 4;
  walk: number;
  bike: number;
  ebike: number;
  bikeOn: boolean;
  ebikeOn: boolean;
  layer: Layer;
}

/**
 * The ways of coming, in the order of preference of the map of the best way: the first one
 * that is possible within its limit is the hectare's. Class 1 to 7 of that map.
 */
export const WAYS = ['walk', 'bike', 'ebike', 'pt', 'rail', 'ride', 'car'] as const;
export type Way = (typeof WAYS)[number];

/**
 * Map class of a hectare: 0 outside the count, 1 to 7 a band or class of the layer, OTHER
 * set apart (another car park than the one picked, outside the fare network), FAINT nothing
 * counted there.
 */
export const OTHER = 14;
export const FAINT = 15;
export const CLASSES = 16;

export interface Stats {
  total: number;
  /**
   * By good public transport and by car within D minutes; on foot, by bike, by e-bike within
   * their own limit (limitOf), whether or not the bike and the e-bike count as ways of coming.
   */
  pt: number;
  car: number;
  walk: number;
  bike: number;
  ebike: number;
  withRail: number;
  withRide: number;
  /** Through a car park within D minutes, clearly faster than public transport (P+Rail or P+Ride). */
  parkRide: number;
  /** By any of the ways that count, and by the best one of each hectare (index: its place in WAYS). */
  any: number;
  best: number[];
  /**
   * Within D by good public transport, by fare zones of the pass to the site: index 0 outside
   * the site's network, 1 to 12 that many zones, 13 more.
   */
  zone: number[];
  /** Within an hour's drive, and by class of public transport against the car. */
  catch: number;
  ratio: number[];
  /** Through a car park clearly faster than public transport (by PARK_MIN_GAIN_MIN), among those within D by car. */
  rail: number;
  railBeatsCar: number;
  ride: number;
  rideBeatsCar: number;
  /** By minute allowed, 0 to 90, cumulated. */
  cumPt: Float64Array;
  cumCar: Float64Array;
  cumWalk: Float64Array;
  cumBike: Float64Array;
  cumEbike: Float64Array;
  cumRail: Float64Array;
  cumRide: Float64Array;
  /** By public transport duration, 5-minute steps. */
  dur: Float64Array;
  /** By fewest changes needed within D: none, 1, 2, more. */
  chg: number[];
  /** By connections an hour: under 1, 1, 2 to 3, 4 to 5, 6 or more. */
  frq: number[];
  /**
   * By station car park: where it is the fastest, and each for everyone it serves (it is one of
   * the hectare's three and clearly faster than public transport), of which faster than the car.
   */
  railParks: Float64Array;
  railAlone: Float64Array;
  railAloneCar: Float64Array;
  /** By city car park: where it is the fastest, and each on its own. */
  rideParks: Float64Array;
  rideAlone: Float64Array;
  rideAloneCar: Float64Array;
}

export const band = (t: number): number => (t <= 15 ? 1 : t <= 30 ? 2 : t <= 45 ? 3 : t <= 60 ? 4 : 5);
/** 0 faster, 1 up to 1.5 times, 2 up to twice, 3 more than twice, 4 none within 90 minutes. */
export const ratioClass = (p: number, k: number): number => (p > 90 ? 4 : p <= k ? 0 : p <= k * 1.5 ? 1 : p <= k * 2 ? 2 : 3);

/** The colours of the classes of a layer, by class (index 0: outside the count). */
export function layerSwatches(layer: Layer): Swatch[] {
  if (layer === 'best') return ['cell-base', ...WAYS.map((w) => WAY_COLOR[w])];
  const p = layer === 'time' ? 't' : layer === 'car' ? 'c' : layer === 'bike' || layer === 'ebike' ? 'b' : layer === 'ratio' ? 'r' : layer === 'rail' ? 'a' : layer === 'ride' ? 'k' : 'v';
  const n = layer === 'rail' || layer === 'ride' ? 2 : 5;
  return ['cell-base', ...Array.from({ length: n }, (_, i) => `${p}${i + 1}` as Swatch)];
}

export const WAY_COLOR: Record<Way, Swatch> = { walk: 'm-walk', bike: 'm-bike', ebike: 'm-ebike', pt: 'm-pt', rail: 'm-pr', ride: 'm-pk', car: 'm-car' };

/** Class of the map of fare zones: up to 2 zones, 3, 4, 5 or 6, more. */
export const zoneClass = (z: number): number => (z <= 2 ? 1 : z <= 4 ? z - 1 : z <= 6 ? 4 : 5);

/**
 * The minutes that count on foot, by bike and by e-bike: those accepted, and never more than
 * the minutes allowed door to door.
 */
export const limitOf = (v: View, way: 'walk' | 'bike' | 'ebike'): number => Math.min(v[way], v.D);

/** The ways that count: on foot always, the bike and the e-bike when the reader has them on. */
export const waysOf = (v: View): Way[] => WAYS.filter((w) => (w === 'bike' ? v.bikeOn : w === 'ebike' ? v.ebikeOn : true));

/**
 * A car park counts when the trip through it is clearly faster than public transport from the
 * door (`t`, UNREACHED without): by PARK_MIN_GAIN_MIN, so that driving a few stops ahead to board
 * the same bus or train is not counted.
 */
const gains = (park: number, t: number): boolean => park !== UN && park + PARK_MIN_GAIN_MIN <= t;

/** Public transport of a hectare under the limits chosen for a good connection, or UNREACHED. */
const goodPt = (f: Field, i: number, v: View): number => {
  const t = [f.pt0, f.pt1, f.pt2, f.pt][v.cap]![i]!;
  return t !== UN && (v.freq === 0 || f.freq[i]! >= v.freq * 2) ? t : UN;
};

/**
 * The best way of a hectare, as its place in WAYS (-1: none within the limits): the first
 * possible one among those that count (waysOf), on foot before the bike, the bike before public transport, a car park before
 * the car all the way. A car park counts when the trip through it is clearly faster than public
 * transport from the door; of two car parks, the faster.
 */
export function bestWay(f: Field, i: number, v: View): number {
  const t = goodPt(f, i, v);
  const k = f.car[i]!;
  const a = f.rail[i]!;
  const p = f.ride[i]!;
  const railOk = k <= v.D && gains(a, t) && a <= v.D;
  const rideOk = k <= v.D && gains(p, t) && p <= v.D;
  return f.walk[i]! <= limitOf(v, 'walk') ? 0 : v.bikeOn && f.bike[i]! <= limitOf(v, 'bike') ? 1 : v.ebikeOn && ebikeMinutes(f.bike[i]!) <= limitOf(v, 'ebike') ? 2 : t <= v.D ? 3 : railOk && (!rideOk || a <= p) ? 4 : rideOk ? 5 : k <= v.D ? 6 : -1;
}

/**
 * Counts `w` (people, jobs or the reader's own places per hectare) over the times of the field,
 * and writes the map class of every hectare into `cls`. One pass: a few milliseconds.
 * `pick`: a car park of the layer shown (its index). Car parks are counted each for everyone they
 * serve (a city car park on its own; a station car park where it is one of the hectare's three
 * fastest), so the hectares that gain through the one picked keep their class and the rest of
 * the gain is OTHER.
 */
export function count(f: Field, w: ArrayLike<number>, v: View, cls: Uint8Array, pick: number | null = null): Stats {
  const n = f.n;
  const col = [f.pt0, f.pt1, f.pt2, f.pt][v.cap]!;
  const D = v.D;
  const fmin = v.freq * 2;
  const maxWalk = limitOf(v, 'walk');
  const maxBike = limitOf(v, 'bike');
  const maxEbike = limitOf(v, 'ebike');
  const layer = v.layer;
  const r: Stats = {
    total: 0, pt: 0, car: 0, walk: 0, bike: 0, ebike: 0, withRail: 0, withRide: 0, parkRide: 0, any: 0, best: [0, 0, 0, 0, 0, 0, 0],
    zone: new Array<number>(14).fill(0), catch: 0, ratio: [0, 0, 0, 0, 0],
    rail: 0, railBeatsCar: 0, ride: 0, rideBeatsCar: 0,
    cumPt: new Float64Array(92), cumCar: new Float64Array(92), cumWalk: new Float64Array(92), cumBike: new Float64Array(92), cumEbike: new Float64Array(92),
    cumRail: new Float64Array(92), cumRide: new Float64Array(92),
    dur: new Float64Array(18), chg: [0, 0, 0, 0], frq: [0, 0, 0, 0, 0],
    railParks: new Float64Array(f.railParks.length), railAlone: new Float64Array(f.railParks.length), railAloneCar: new Float64Array(f.railParks.length),
    rideParks: new Float64Array(f.rideParks.length), rideAlone: new Float64Array(f.rideParks.length), rideAloneCar: new Float64Array(f.rideParks.length),
  };
  for (let i = 0; i < n; i++) {
    const wi = w[i]!;
    // Public transport under the limits chosen.
    const t = col[i]! !== UN && (fmin === 0 || f.freq[i]! >= fmin) ? col[i]! : UN;
    const k = f.car[i]!;
    const b = f.bike[i]!;
    const eb = ebikeMinutes(b);
    const wk = f.walk[i]!;
    const a = f.rail[i]!;
    const p = f.ride[i]!;
    const railGain = k <= D && gains(a, t);
    const rideGain = k <= D && gains(p, t);
    const rc = ratioClass(t, k);
    const railOk = railGain && a <= D;
    const rideOk = rideGain && p <= D;
    const way = bestWay(f, i, v);
    const z = f.zones[i]!;
    if (wi === 0) {
      cls[i] = FAINT;
      continue;
    }
    let c = 0;
    if (layer === 'best') c = way + 1;
    else if (layer === 'time') c = t <= D ? band(t) : 0;
    else if (layer === 'zones') c = t > D || z === UN ? 0 : z === 0 ? OTHER : zoneClass(z);
    else if (layer === 'car') c = k <= D ? band(k) : 0;
    else if (layer === 'bike') c = b <= maxBike ? band(b) : 0;
    else if (layer === 'ebike') c = eb <= maxEbike ? band(eb) : 0;
    else if (layer === 'walk') c = wk <= maxWalk ? band(wk) : 0;
    else if (layer === 'ratio') c = k <= 60 ? rc + 1 : 0;
    else if (layer === 'rail' && pick === null) c = railGain ? (a <= k ? 1 : 2) : 0;
    else if (layer === 'ride' && pick === null) c = rideGain ? (p <= k ? 1 : 2) : 0;
    else {
      // A car park picked: its hectares keep their class, the rest of the gain is set apart.
      const q = layer === 'rail' ? (f.railAt[i]! === pick ? a : f.railAt2[i]! === pick ? f.rail2[i]! : f.railAt3[i]! === pick ? f.rail3[i]! : UN) : (f.rideEach[pick!]?.[i] ?? UN);
      c = k <= D && gains(q, t) ? (q <= k ? 1 : 2) : (layer === 'rail' ? railGain : rideGain) ? OTHER : 0;
    }
    cls[i] = c;

    r.total += wi;
    const bestRail = gains(a, t) ? a : t;
    const bestRide = gains(p, t) ? p : t;
    if (t <= 90) {
      r.cumPt[t]! += wi;
      r.dur[Math.min(17, Math.floor(t / 5))]! += wi;
    }
    if (k <= 90) r.cumCar[k]! += wi;
    if (wk <= 90) r.cumWalk[wk]! += wi;
    if (b <= 90) r.cumBike[b]! += wi;
    if (eb <= 90) r.cumEbike[eb]! += wi;
    if (bestRail <= 90) r.cumRail[bestRail]! += wi;
    if (bestRide <= 90) r.cumRide[bestRide]! += wi;
    if (t <= D) {
      r.pt += wi;
      if (z !== UN) r.zone[Math.min(13, z)]! += wi;
    }
    if (way >= 0) {
      r.any += wi;
      r.best[way]! += wi;
    }
    if (railOk || rideOk) r.parkRide += wi;
    if (wk <= maxWalk) r.walk += wi;
    if (eb <= maxEbike) r.ebike += wi;
    if (bestRail <= D) r.withRail += wi;
    if (bestRide <= D) r.withRide += wi;
    if (k <= D) r.car += wi;
    if (b <= maxBike) r.bike += wi;
    if (railGain) {
      r.rail += wi;
      if (a <= k) r.railBeatsCar += wi;
      if (f.railAt[i]! !== UN) r.railParks[f.railAt[i]!]! += wi;
    }
    // Each station car park for everyone it serves: the hectare's three.
    if (k <= D)
      for (let j = 0; j < 3; j++) {
        const q = j === 0 ? a : j === 1 ? f.rail2[i]! : f.rail3[i]!;
        const at = j === 0 ? f.railAt[i]! : j === 1 ? f.railAt2[i]! : f.railAt3[i]!;
        if (at === UN || !gains(q, t)) continue;
        r.railAlone[at]! += wi;
        if (q <= k) r.railAloneCar[at]! += wi;
      }
    if (rideGain) {
      r.ride += wi;
      if (p <= k) r.rideBeatsCar += wi;
      if (f.rideAt[i]! !== UN) r.rideParks[f.rideAt[i]!]! += wi;
    }
    // Each city car park on its own: who would gain through it were it the only one.
    if (k <= D)
      for (let j = 0; j < f.rideEach.length; j++) {
        const q = f.rideEach[j]![i]!;
        if (gains(q, t)) {
          r.rideAlone[j]! += wi;
          if (q <= k) r.rideAloneCar[j]! += wi;
        }
      }
    if (k <= 60) {
      r.catch += wi;
      r.ratio[rc]! += wi;
    }
    // Fewest changes needed within D, whatever the limit chosen.
    if (f.pt0[i]! <= D) r.chg[0]! += wi;
    else if (f.pt1[i]! <= D) r.chg[1]! += wi;
    else if (f.pt2[i]! <= D) r.chg[2]! += wi;
    else if (f.pt[i]! <= D) r.chg[3]! += wi;
    // Connections an hour, among those within D under the limit on changes.
    if (col[i]! <= D) {
      const c2 = f.freq[i]!;
      r.frq[c2 < 2 ? 0 : c2 < 4 ? 1 : c2 < 8 ? 2 : c2 < 12 ? 3 : 4]! += wi;
    }
  }
  for (const a of [r.cumPt, r.cumCar, r.cumWalk, r.cumBike, r.cumEbike, r.cumRail, r.cumRide]) for (let m = 1; m < 92; m++) a[m]! += a[m - 1]!;
  return r;
}

/** Fewest changes of the fastest trip of a hectare (within two minutes of it): 0 to 3, or null without public transport. */
export function changesOf(f: Field, i: number): number | null {
  const t = f.pt[i]!;
  if (t === UN) return null;
  return f.pt0[i]! <= t + 2 ? 0 : f.pt1[i]! <= t + 2 ? 1 : f.pt2[i]! <= t + 2 ? 2 : 3;
}

/** Connections an hour of a hectare: null where one walks or nothing runs. */
export function perHour(f: Field, i: number): number | null {
  const c = f.freq[i]!;
  return f.pt[i]! === UN || c === FREQ_WALK ? null : c / 2;
}
