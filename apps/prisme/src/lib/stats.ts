import { FREQ_WALK, UNREACHED as UN, type Field } from '@pareto/reach/types';
import type { Swatch } from './palette.js';

export type Layer = 'time' | 'ratio' | 'rail' | 'ride' | 'car' | 'bike';
export type Weight = 'wa' | 'res' | 'jobs' | 'own';

/** What the reader has set: minutes allowed, most changes (3: any), connections an hour at least, the map layer. */
export interface View {
  D: number;
  cap: 0 | 1 | 2 | 3;
  freq: 0 | 2 | 4;
  layer: Layer;
}

/**
 * Map class of a hectare: 0 outside the count, 1 to 5 a band or class of the layer, OTHER served
 * by another car park than the one picked, FAINT nothing counted there.
 */
export const OTHER = 6;
export const FAINT = 7;

export interface Stats {
  total: number;
  /** Within D minutes. */
  pt: number;
  car: number;
  bike: number;
  withRail: number;
  withRide: number;
  /** Within an hour's drive, and by class of public transport against the car. */
  catch: number;
  ratio: number[];
  /** Through a car park no slower than public transport, among those within D by car. */
  rail: number;
  railBeatsCar: number;
  ride: number;
  rideBeatsCar: number;
  /** By minute allowed, 0 to 90, cumulated. */
  cumPt: Float64Array;
  cumCar: Float64Array;
  cumBike: Float64Array;
  cumRail: Float64Array;
  cumRide: Float64Array;
  /** By public transport duration, 5-minute steps. */
  dur: Float64Array;
  /** By fewest changes needed within D: none, 1, 2, more. */
  chg: number[];
  /** By connections an hour: under 1, 1, 2 to 3, 4 to 5, 6 or more. */
  frq: number[];
  /** By station car park (the fastest one), and where it beats the car too. */
  railParks: Float64Array;
  railParksCar: Float64Array;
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
  const p = layer === 'time' ? 't' : layer === 'car' ? 'c' : layer === 'bike' ? 'b' : layer === 'ratio' ? 'r' : layer === 'rail' ? 'a' : 'k';
  const n = layer === 'rail' || layer === 'ride' ? 2 : 5;
  return ['cell-base', ...Array.from({ length: n }, (_, i) => `${p}${i + 1}` as Swatch)];
}

/**
 * Counts `w` (people, jobs or the reader's own places per hectare) over the times of the field,
 * and writes the map class of every hectare into `cls`. One pass: a few milliseconds.
 * `pick`: a car park of the layer shown (its index). Station car parks: the hectares for which
 * another one is the fastest are classed OTHER. City car parks are counted each on its own, so the
 * hectares that gain through the one picked keep their class and the rest of the gain is OTHER.
 */
export function count(f: Field, w: ArrayLike<number>, v: View, cls: Uint8Array, pick: number | null = null): Stats {
  const n = f.n;
  const col = [f.pt0, f.pt1, f.pt2, f.pt][v.cap]!;
  const D = v.D;
  const fmin = v.freq * 2;
  const layer = v.layer;
  const r: Stats = {
    total: 0, pt: 0, car: 0, bike: 0, withRail: 0, withRide: 0, catch: 0, ratio: [0, 0, 0, 0, 0],
    rail: 0, railBeatsCar: 0, ride: 0, rideBeatsCar: 0,
    cumPt: new Float64Array(92), cumCar: new Float64Array(92), cumBike: new Float64Array(92), cumRail: new Float64Array(92), cumRide: new Float64Array(92),
    dur: new Float64Array(18), chg: [0, 0, 0, 0], frq: [0, 0, 0, 0, 0],
    railParks: new Float64Array(f.railParks.length), railParksCar: new Float64Array(f.railParks.length),
    rideParks: new Float64Array(f.rideParks.length), rideAlone: new Float64Array(f.rideParks.length), rideAloneCar: new Float64Array(f.rideParks.length),
  };
  for (let i = 0; i < n; i++) {
    const wi = w[i]!;
    // Public transport under the limits chosen.
    const t = col[i]! !== UN && (fmin === 0 || f.freq[i]! >= fmin) ? col[i]! : UN;
    const k = f.car[i]!;
    const b = f.bike[i]!;
    const a = f.rail[i]!;
    const p = f.ride[i]!;
    // A car park counts when the trip through it is no slower than public transport from the door.
    const railGain = a !== UN && k <= D && a <= t;
    const rideGain = p !== UN && k <= D && p <= t;
    const rc = ratioClass(t, k);
    if (wi === 0) {
      cls[i] = FAINT;
      continue;
    }
    let c = 0;
    if (layer === 'time') c = t <= D ? band(t) : 0;
    else if (layer === 'car') c = k <= D ? band(k) : 0;
    else if (layer === 'bike') c = b <= D ? band(b) : 0;
    else if (layer === 'ratio') c = k <= 60 ? rc + 1 : 0;
    else if (layer === 'rail') c = !railGain ? 0 : pick !== null && f.railAt[i]! !== pick ? OTHER : a <= k ? 1 : 2;
    else if (pick === null) c = rideGain ? (p <= k ? 1 : 2) : 0;
    else {
      const q = f.rideEach[pick]?.[i] ?? UN;
      c = q !== UN && k <= D && q <= t ? (q <= k ? 1 : 2) : rideGain ? OTHER : 0;
    }
    cls[i] = c;

    r.total += wi;
    const bestRail = a < t ? a : t;
    const bestRide = p < t ? p : t;
    if (t <= 90) {
      r.cumPt[t]! += wi;
      r.dur[Math.min(17, Math.floor(t / 5))]! += wi;
    }
    if (k <= 90) r.cumCar[k]! += wi;
    if (b <= 90) r.cumBike[b]! += wi;
    if (bestRail <= 90) r.cumRail[bestRail]! += wi;
    if (bestRide <= 90) r.cumRide[bestRide]! += wi;
    if (t <= D) r.pt += wi;
    if (bestRail <= D) r.withRail += wi;
    if (bestRide <= D) r.withRide += wi;
    if (k <= D) r.car += wi;
    if (b <= D) r.bike += wi;
    if (railGain) {
      r.rail += wi;
      if (a <= k) r.railBeatsCar += wi;
      const at = f.railAt[i]!;
      if (at !== UN) {
        r.railParks[at]! += wi;
        if (a <= k) r.railParksCar[at]! += wi;
      }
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
        if (q !== UN && q <= t) {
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
  for (const a of [r.cumPt, r.cumCar, r.cumBike, r.cumRail, r.cumRide]) for (let m = 1; m < 92; m++) a[m]! += a[m - 1]!;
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
