import { FIELD_MAX_MIN as MAX, FREQ_WALK, PARK_MIN_GAIN_MIN, UNREACHED as UN, type Field } from '@pareto/reach/types';
import type { Swatch } from './palette.js';

export type Layer = 'best' | 'time' | 'zones' | 'zones2' | 'ratio' | 'rail' | 'ride' | 'car' | 'bike' | 'ebike' | 'walk';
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
 * A selection made in the charts: per chart, the bars or rows clicked. A hectare is in the
 * selection when, for every chart with something selected, it falls in one of its bars (a car
 * park: when that car park serves it). Bars of one chart add up, charts narrow each other.
 */
export const DIMS = ['best', 'zones', 'dur', 'ratio', 'chg', 'frq', 'railCls', 'railPark', 'rideCls', 'ridePark', 'zones2'] as const;
export type Dim = (typeof DIMS)[number];
export type Slices = Partial<Record<Dim, number[]>>;
/** The map layer that shows what a chart counts. */
export const DIM_LAYER: Record<Dim, Layer> = { best: 'best', zones: 'zones', dur: 'time', ratio: 'ratio', chg: 'time', frq: 'time', railCls: 'rail', railPark: 'rail', rideCls: 'ride', ridePark: 'ride', zones2: 'zones2' };
/** The last bar of the fare zones: this many or more. Outside the network is 0. */
export const ZONES_MORE = 9;
export const sliced = (s: Slices): boolean => DIMS.some((d) => (s[d]?.length ?? 0) > 0);

/**
 * Map class of a hectare: 0 outside the count, 1 to 7 a band or class of the layer (six time
 * bands, seven ways of coming), SEL in the
 * selection but outside what the layer counts, OTHER set apart (outside the fare network),
 * FAINT nothing counted there, or not in the selection.
 */
export const SEL = 13;
export const OTHER = 14;
export const FAINT = 15;
export const CLASSES = 16;

/**
 * The counts of the page. With a selection (Slices), everything counts the selection only,
 * except that each chart counts the hectares the other charts leave: its own bars stay whole,
 * so that the selection can be widened or moved there.
 */
export interface Stats {
  /** Everything counted, selection or not. */
  all: number;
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
  /** The same in the second network of the site (meta.zones2). */
  zone2: number[];
  /** Within an hour's drive, and by class of public transport against the car. */
  catch: number;
  ratio: number[];
  /** Through a car park clearly faster than public transport (by PARK_MIN_GAIN_MIN), among those within D by car (the pool). */
  railPool: number;
  rail: number;
  railBeatsCar: number;
  ridePool: number;
  ride: number;
  rideBeatsCar: number;
  /** By minute allowed, 0 to FIELD_MAX_MIN, cumulated. */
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

/** The time bands of the map: up to 15, 30, 45, 60, 90 and 120 minutes. */
export const BAND_FROM = [0, 15, 30, 45, 60, 90] as const;
export const band = (t: number): number => (t <= 15 ? 1 : t <= 30 ? 2 : t <= 45 ? 3 : t <= 60 ? 4 : t <= 90 ? 5 : 6);
/** The 5-minute steps of the chart by duration. */
export const DUR_STEPS = MAX / 5;
/** 0 faster, 1 up to 1.5 times, 2 up to twice, 3 more than twice, 4 none within FIELD_MAX_MIN. */
export const ratioClass = (p: number, k: number): number => (p > MAX ? 4 : p <= k ? 0 : p <= k * 1.5 ? 1 : p <= k * 2 ? 2 : 3);

/** The colours of the classes of a layer, by class (index 0: outside the count). */
export function layerSwatches(layer: Layer): Swatch[] {
  if (layer === 'best') return ['cell-base', ...WAYS.map((w) => WAY_COLOR[w])];
  const zones = layer === 'zones' || layer === 'zones2';
  const p = layer === 'time' ? 't' : layer === 'car' ? 'c' : layer === 'bike' || layer === 'ebike' ? 'b' : layer === 'ratio' ? 'r' : layer === 'rail' ? 'a' : layer === 'ride' ? 'k' : zones ? 'z' : 'v';
  // By public transport and by car the field goes as far as the sixth band; on foot and by bike not.
  // The fare zones: one class per number of zones, eight.
  const n = layer === 'rail' || layer === 'ride' ? 2 : layer === 'time' || layer === 'car' ? 6 : zones ? 8 : 5;
  return ['cell-base', ...Array.from({ length: n }, (_, i) => `${p}${i + 1}` as Swatch)];
}

export const WAY_COLOR: Record<Way, Swatch> = { walk: 'm-walk', bike: 'm-bike', ebike: 'm-ebike', pt: 'm-pt', rail: 'm-pr', ride: 'm-pk', car: 'm-car' };

/** Class of the map of fare zones: up to 2 zones, then one class each from 3 to 8, then 9 or more. */
export const zoneClass = (z: number): number => (z <= 2 ? 1 : z >= 9 ? 8 : z - 1);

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
  return f.walk[i]! <= limitOf(v, 'walk') ? 0 : v.bikeOn && f.bike[i]! <= limitOf(v, 'bike') ? 1 : v.ebikeOn && f.ebike[i]! <= limitOf(v, 'ebike') ? 2 : t <= v.D ? 3 : railOk && (!rideOk || a <= p) ? 4 : rideOk ? 5 : k <= v.D ? 6 : -1;
}

/**
 * Counts `w` (people, jobs or the reader's own places per hectare) over the times of the field,
 * and writes the map class of every hectare into `cls`. One pass: a few milliseconds.
 * `slices`: the selection made in the charts. Only its hectares are counted and keep a class on
 * the map; each chart still counts what the other charts leave (see Stats). Car parks are
 * counted each for everyone they serve (a city car park on its own; a station car park where it
 * is one of the hectare's three), so a car park selected keeps all the hectares that gain
 * through it, with the class of the trip through it.
 */
export function count(f: Field, w: ArrayLike<number>, v: View, cls: Uint8Array, slices: Slices = {}): Stats {
  const n = f.n;
  const col = [f.pt0, f.pt1, f.pt2, f.pt][v.cap]!;
  const D = v.D;
  const fmin = v.freq * 2;
  const maxWalk = limitOf(v, 'walk');
  const maxBike = limitOf(v, 'bike');
  const maxEbike = limitOf(v, 'ebike');
  const layer = v.layer;
  // The bars selected, per chart: 1 at the place of each.
  const want = (d: Dim): Uint8Array | null => {
    const values = slices[d];
    if (!values || values.length === 0) return null;
    const m = new Uint8Array(256);
    for (const x of values) if (x >= 0 && x < 256) m[x] = 1;
    return m;
  };
  const S = DIMS.map(want);
  const any = S.some((m) => m !== null);
  const [sBest, sZones, sDur, sRatio, sChg, sFrq, sRailCls, sRailPark, sRideCls, sRidePark, sZones2] = S as (Uint8Array | null)[];
  const r: Stats = {
    all: 0, total: 0, pt: 0, car: 0, walk: 0, bike: 0, ebike: 0, withRail: 0, withRide: 0, parkRide: 0, any: 0, best: [0, 0, 0, 0, 0, 0, 0],
    zone: new Array<number>(14).fill(0), zone2: new Array<number>(14).fill(0), catch: 0, ratio: [0, 0, 0, 0, 0],
    railPool: 0, rail: 0, railBeatsCar: 0, ridePool: 0, ride: 0, rideBeatsCar: 0,
    cumPt: new Float64Array(MAX + 1), cumCar: new Float64Array(MAX + 1), cumWalk: new Float64Array(MAX + 1), cumBike: new Float64Array(MAX + 1), cumEbike: new Float64Array(MAX + 1),
    cumRail: new Float64Array(MAX + 1), cumRide: new Float64Array(MAX + 1),
    dur: new Float64Array(DUR_STEPS), chg: [0, 0, 0, 0], frq: [0, 0, 0, 0, 0],
    railParks: new Float64Array(f.railParks.length), railAlone: new Float64Array(f.railParks.length), railAloneCar: new Float64Array(f.railParks.length),
    rideParks: new Float64Array(f.rideParks.length), rideAlone: new Float64Array(f.rideParks.length), rideAloneCar: new Float64Array(f.rideParks.length),
  };
  for (let i = 0; i < n; i++) {
    const wi = w[i]!;
    // Public transport under the limits chosen.
    const t = col[i]! !== UN && (fmin === 0 || f.freq[i]! >= fmin) ? col[i]! : UN;
    const k = f.car[i]!;
    const b = f.bike[i]!;
    const eb = f.ebike[i]!;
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
    const z2 = f.zones2[i]!;
    if (wi === 0) {
      cls[i] = FAINT;
      continue;
    }
    // Where the hectare falls in each chart, -1 where the chart does not count it.
    const kZone = t <= D && z !== UN ? Math.min(z, ZONES_MORE) : -1;
    const kZone2 = t <= D && z2 !== UN ? Math.min(z2, ZONES_MORE) : -1;
    const kDur = t <= MAX ? Math.min(DUR_STEPS - 1, Math.floor(t / 5)) : -1;
    const kRatio = k <= 60 ? rc : -1;
    const kChg = f.pt0[i]! <= D ? 0 : f.pt1[i]! <= D ? 1 : f.pt2[i]! <= D ? 2 : f.pt[i]! <= D ? 3 : -1;
    const c2 = f.freq[i]!;
    const kFrq = col[i]! <= D ? (c2 < 2 ? 0 : c2 < 4 ? 1 : c2 < 8 ? 2 : c2 < 12 ? 3 : 4) : -1;
    const kRail = railGain ? (a <= k ? 0 : 1) : -1;
    const kRide = rideGain ? (p <= k ? 0 : 1) : -1;
    // Through the car parks selected: the fastest of those that serve the hectare.
    let qRail = UN;
    if (sRailPark && k <= D)
      for (let j = 0; j < 3; j++) {
        const q = j === 0 ? a : j === 1 ? f.rail2[i]! : f.rail3[i]!;
        const at = j === 0 ? f.railAt[i]! : j === 1 ? f.railAt2[i]! : f.railAt3[i]!;
        if (at !== UN && sRailPark[at] && gains(q, t) && q < qRail) qRail = q;
      }
    let qRide = UN;
    if (sRidePark && k <= D)
      for (let j = 0; j < f.rideEach.length; j++) {
        const q = f.rideEach[j]![i]!;
        if (sRidePark[j] && gains(q, t) && q < qRide) qRide = q;
      }
    // The charts whose selection leaves the hectare out: none (it is in the selection), one
    // (that chart still counts it), or more.
    let miss = 0;
    let missed = -1;
    const fails = (d: number): void => {
      miss++;
      missed = d;
    };
    if (any) {
      if (sBest && !(way >= 0 && sBest[way])) fails(0);
      if (sZones && !(kZone >= 0 && sZones[kZone])) fails(1);
      if (sDur && !(kDur >= 0 && sDur[kDur])) fails(2);
      if (sRatio && !(kRatio >= 0 && sRatio[kRatio])) fails(3);
      if (sChg && !(kChg >= 0 && sChg[kChg])) fails(4);
      if (sFrq && !(kFrq >= 0 && sFrq[kFrq])) fails(5);
      if (sRailCls && !(kRail >= 0 && sRailCls[kRail])) fails(6);
      if (sRailPark && qRail === UN) fails(7);
      if (sRideCls && !(kRide >= 0 && sRideCls[kRide])) fails(8);
      if (sRidePark && qRide === UN) fails(9);
      if (sZones2 && !(kZone2 >= 0 && sZones2[kZone2])) fails(10);
    }
    const sel = miss === 0;
    /** Whether the chart of a dimension (its place in DIMS) counts the hectare. */
    const on = (d: number): boolean => sel || (miss === 1 && missed === d);

    r.all += wi;
    let c = 0;
    if (layer === 'best') c = way + 1;
    else if (layer === 'time') c = t <= D ? band(t) : 0;
    else if (layer === 'zones') c = t > D || z === UN ? 0 : z === 0 ? OTHER : zoneClass(z);
    else if (layer === 'zones2') c = t > D || z2 === UN ? 0 : z2 === 0 ? OTHER : zoneClass(z2);
    else if (layer === 'car') c = k <= D ? band(k) : 0;
    else if (layer === 'bike') c = b <= maxBike ? band(b) : 0;
    else if (layer === 'ebike') c = eb <= maxEbike ? band(eb) : 0;
    else if (layer === 'walk') c = wk <= maxWalk ? band(wk) : 0;
    else if (layer === 'ratio') c = k <= 60 ? rc + 1 : 0;
    else {
      // Car parks selected: the class of the trip through them.
      const q = layer === 'rail' ? (sRailPark ? qRail : a) : sRidePark ? qRide : p;
      c = k <= D && gains(q, t) ? (q <= k ? 1 : 2) : 0;
    }
    // With a selection: its hectares only, visible even where the layer counts nothing.
    cls[i] = !any ? c : !sel ? FAINT : c === 0 ? SEL : c;

    if (on(0) && way >= 0) r.best[way]! += wi;
    if (on(1) && t <= D && z !== UN) r.zone[Math.min(13, z)]! += wi;
    if (on(10) && t <= D && z2 !== UN) r.zone2[Math.min(13, z2)]! += wi;
    if (on(2) && kDur >= 0) r.dur[kDur]! += wi;
    if (on(3) && k <= 60) {
      r.catch += wi;
      r.ratio[rc]! += wi;
    }
    // Fewest changes needed within D, whatever the limit chosen.
    if (on(4) && kChg >= 0) r.chg[kChg]! += wi;
    // Connections an hour, among those within D under the limit on changes.
    if (on(5) && kFrq >= 0) r.frq[kFrq]! += wi;
    if (on(6)) {
      if (k <= D) r.railPool += wi;
      if (railGain) {
        r.rail += wi;
        if (a <= k) r.railBeatsCar += wi;
      }
    }
    if (on(7) && k <= D) {
      if (railGain && f.railAt[i]! !== UN) r.railParks[f.railAt[i]!]! += wi;
      // Each station car park for everyone it serves: the hectare's three.
      for (let j = 0; j < 3; j++) {
        const q = j === 0 ? a : j === 1 ? f.rail2[i]! : f.rail3[i]!;
        const at = j === 0 ? f.railAt[i]! : j === 1 ? f.railAt2[i]! : f.railAt3[i]!;
        if (at === UN || !gains(q, t)) continue;
        r.railAlone[at]! += wi;
        if (q <= k) r.railAloneCar[at]! += wi;
      }
    }
    if (on(8)) {
      if (k <= D) r.ridePool += wi;
      if (rideGain) {
        r.ride += wi;
        if (p <= k) r.rideBeatsCar += wi;
      }
    }
    if (on(9) && k <= D) {
      if (rideGain && f.rideAt[i]! !== UN) r.rideParks[f.rideAt[i]!]! += wi;
      // Each city car park on its own: who would gain through it were it the only one.
      for (let j = 0; j < f.rideEach.length; j++) {
        const q = f.rideEach[j]![i]!;
        if (gains(q, t)) {
          r.rideAlone[j]! += wi;
          if (q <= k) r.rideAloneCar[j]! += wi;
        }
      }
    }
    if (!sel) continue;

    r.total += wi;
    const bestRail = gains(a, t) ? a : t;
    const bestRide = gains(p, t) ? p : t;
    if (t <= MAX) r.cumPt[t]! += wi;
    if (k <= MAX) r.cumCar[k]! += wi;
    if (wk <= MAX) r.cumWalk[wk]! += wi;
    if (b <= MAX) r.cumBike[b]! += wi;
    if (eb <= MAX) r.cumEbike[eb]! += wi;
    if (bestRail <= MAX) r.cumRail[bestRail]! += wi;
    if (bestRide <= MAX) r.cumRide[bestRide]! += wi;
    if (t <= D) r.pt += wi;
    if (way >= 0) r.any += wi;
    if (railOk || rideOk) r.parkRide += wi;
    if (wk <= maxWalk) r.walk += wi;
    if (eb <= maxEbike) r.ebike += wi;
    if (bestRail <= D) r.withRail += wi;
    if (bestRide <= D) r.withRide += wi;
    if (k <= D) r.car += wi;
    if (b <= maxBike) r.bike += wi;
  }
  for (const a of [r.cumPt, r.cumCar, r.cumWalk, r.cumBike, r.cumEbike, r.cumRail, r.cumRide]) for (let m = 1; m <= MAX; m++) a[m]! += a[m - 1]!;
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
