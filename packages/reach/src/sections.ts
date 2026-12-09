/**
 * The roads reached from a place, with the minutes at every point along them.
 *
 * Valhalla's expansion lists every road section its search reached, with the time at its far
 * end and the section before it (GeoJSON, 200 to 300 MB for two hours by car around a city). Read as
 * it arrives, never held whole, it becomes points every 25 m along the roads, each with its
 * time, sorted into squares of 100 m. A hectare then takes the time of the nearest point: what
 * routing that hectare on its own gives (median 0.02 minutes apart, over 3 minutes for 0.5 % of
 * hectares, measured at Lausanne against single routes), where a 1 km square was 0.9 minutes
 * apart and a matrix of every hectare 0.2.
 */
import type { LatLon } from '../../engine/src/types.js';

const M_PER_DEG = 111_320;
/** A point every so many metres along a section. */
const STEP_M = 25;
/** The squares the points are sorted into. */
const CELL_M = 100;
/** A place further than this from every road reached has no time. */
const MAX_OFF_ROAD_M = 1000;

/** Points along the roads reached, by square of 100 m, on a plane around the place they were reached from. */
export interface RoadTimes {
  lat0: number;
  lon0: number;
  /** Metres to a degree of longitude at lat0. */
  mLon: number;
  minX: number;
  minY: number;
  w: number;
  h: number;
  /** The points of square c: start[c] to start[c + 1]. */
  start: Uint32Array;
  x: Float32Array;
  y: Float32Array;
  minutes: Float32Array;
  sections: number;
}

/** Valhalla's number for "no section": what the sections that leave the place have before them. */
const NO_SECTION = 0x3fffffffffff;

class Grow<T extends Float64Array | Float32Array | Uint32Array> {
  n = 0;
  constructor(public a: T) {}
  push(v: number): void {
    if (this.n === this.a.length) {
      const b = new (this.a.constructor as new (n: number) => T)(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
}

/**
 * Reads the answer of Valhalla's /expansion as it arrives: `push` every piece, then `finish`.
 * Asked with expansion_properties duration, edge_id and pred_edge_id.
 */
export class SectionReader {
  private carry: Buffer = Buffer.alloc(0);
  private depth = 0;
  private inString = false;
  private escaped = false;
  private inFeatures = false;
  /** In `carry`: where the first feature not read yet begins, and the one still open. */
  private first = -1;
  private cur = -1;
  private readonly mLon: number;
  private readonly id = new Grow(new Float64Array(1 << 16));
  private readonly pred = new Grow(new Float64Array(1 << 16));
  private readonly secs = new Grow(new Float32Array(1 << 16));
  /** The first vertex of each section; its last is before the first of the next. */
  private readonly from = new Grow(new Uint32Array(1 << 16));
  private readonly vx = new Grow(new Float32Array(1 << 18));
  private readonly vy = new Grow(new Float32Array(1 << 18));

  constructor(private readonly origin: LatLon) {
    this.mLon = M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180);
  }

  push(chunk: Uint8Array): void {
    const piece = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const base = this.carry.length;
    const buf = base > 0 ? Buffer.concat([this.carry, piece]) : piece;
    let { depth, inString, escaped, inFeatures, first, cur } = this;
    let end = -1;
    // The features are the objects of the array in the root: they open at depth 3.
    for (let i = base; i < buf.length; i++) {
      const b = buf[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (b === 92) escaped = true;
        else if (b === 34) inString = false;
      } else if (b === 34) inString = true;
      else if (b === 123) {
        if (++depth === 3 && inFeatures) {
          cur = i;
          if (first < 0) first = i;
        }
      } else if (b === 91) {
        if (++depth === 2) inFeatures = true;
      } else if (b === 125) {
        if (--depth === 2 && inFeatures) end = i + 1;
      } else if (b === 93) {
        if (--depth === 1) inFeatures = false;
      }
    }
    if (end > 0 && first >= 0 && end > first) {
      this.take(JSON.parse(`[${buf.toString('latin1', first, end)}]`) as Feature[]);
      first = cur >= end ? cur : -1;
    }
    // Kept for the next piece: the feature still open.
    if (first >= 0) {
      this.carry = Buffer.from(buf.subarray(first));
      cur -= first;
      first = 0;
    } else {
      this.carry = Buffer.alloc(0);
      cur = -1;
    }
    Object.assign(this, { depth, inString, escaped, inFeatures, first, cur });
  }

  private take(features: Feature[]): void {
    const { lat, lon } = this.origin;
    for (const f of features) {
      const c = f.geometry?.coordinates;
      const p = f.properties;
      if (!c || c.length < 2 || !p || typeof p.duration !== 'number') continue;
      this.id.push(p.edge_id ?? -1);
      this.pred.push(p.pred_edge_id ?? -1);
      this.secs.push(p.duration);
      this.from.push(this.vx.n);
      for (const q of c) {
        this.vx.push((q[0]! - lon) * this.mLon);
        this.vy.push((q[1]! - lat) * M_PER_DEG);
      }
    }
  }

  /** The points along the sections, each with its time: that of the section before at the near end, its own at the far end. */
  finish(): RoadTimes {
    const n = this.id.n;
    const id = this.id.a;
    const pred = this.pred.a;
    const secs = this.secs.a;
    const from = this.from.a;
    const vx = this.vx.a;
    const vy = this.vy.a;
    const vertices = this.vx.n;
    const lastOf = (s: number): number => (s + 1 < n ? from[s + 1]! : vertices) - 1;
    // The time at the near end of each section: that of the section before it.
    const index = new Map<number, number>();
    for (let s = 0; s < n; s++) index.set(id[s]!, s);
    // A section whose section before was left out (the same road the other way, told once) has
    // no time for its near end: it keeps its own all along, a few seconds too many. Only the
    // sections that leave the place itself start at zero.
    const near = new Float32Array(n);
    for (let s = 0; s < n; s++) {
      const before = index.get(pred[s]!);
      near[s] = before !== undefined ? Math.min(secs[before]!, secs[s]!) : pred[s]! < 0 || pred[s]! >= NO_SECTION ? 0 : secs[s]!;
    }
    index.clear();

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let v = 0; v < vertices; v++) {
      const x = vx[v]!;
      const y = vy[v]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (n === 0) minX = minY = maxX = maxY = 0;
    const w = Math.floor((maxX - minX) / CELL_M) + 1;
    const h = Math.floor((maxY - minY) / CELL_M) + 1;
    const start = new Uint32Array(w * h + 1);

    // Twice along every section: to count the points of each square, then to put them there.
    let x = new Float32Array(0);
    let y = new Float32Array(0);
    let minutes = new Float32Array(0);
    for (const fill of [false, true]) {
      for (let s = 0; s < n; s++) {
        const a = from[s]!;
        const b = lastOf(s);
        let length = 0;
        if (fill) for (let v = a; v < b; v++) length += Math.sqrt((vx[v + 1]! - vx[v]!) ** 2 + (vy[v + 1]! - vy[v]!) ** 2);
        const t1 = secs[s]!;
        const t0 = near[s]!;
        let done = 0;
        for (let v = a; v < b; v++) {
          const dx = vx[v + 1]! - vx[v]!;
          const dy = vy[v + 1]! - vy[v]!;
          const d = Math.sqrt(dx * dx + dy * dy);
          const k = Math.max(1, Math.ceil(d / STEP_M));
          for (let j = 0; j < k; j++) {
            const f = (j + 0.5) / k;
            const px = vx[v]! + dx * f;
            const py = vy[v]! + dy * f;
            const cell = Math.floor((py - minY) / CELL_M) * w + Math.floor((px - minX) / CELL_M);
            if (!fill) start[cell + 1]!++;
            else {
              const o = --start[cell + 1]!;
              x[o] = px;
              y[o] = py;
              minutes[o] = (t0 + (t1 - t0) * (length > 0 ? (done + d * f) / length : 1)) / 60;
            }
          }
          done += d;
        }
      }
      if (!fill) {
        // start[c + 1] becomes the end of square c; filling from the end leaves it at the start of c.
        for (let c = 0; c < w * h; c++) start[c + 1]! += start[c]!;
        const points = start[w * h]!;
        x = new Float32Array(points);
        y = new Float32Array(points);
        minutes = new Float32Array(points);
      }
    }
    // After the fill start[c + 1] is the start of c: one place back, and the total at the end.
    start.copyWithin(0, 1);
    start[w * h] = x.length;
    return { lat0: this.origin.lat, lon0: this.origin.lon, mLon: this.mLon, minX, minY, w, h, start, x, y, minutes, sections: n };
  }
}

interface Feature {
  geometry?: { coordinates?: number[][] };
  properties?: { duration?: number; edge_id?: number; pred_edge_id?: number };
}

/** The minutes at the point of the roads nearest to a place; null where no road was reached within a kilometre. */
export function roadMinutes(r: RoadTimes, lat: number, lon: number): number | null {
  const px = (lon - r.lon0) * r.mLon;
  const py = (lat - r.lat0) * M_PER_DEG;
  const cx = Math.floor((px - r.minX) / CELL_M);
  const cy = Math.floor((py - r.minY) / CELL_M);
  const maxRing = MAX_OFF_ROAD_M / CELL_M;
  let ring = 1;
  for (;;) {
    let best = Infinity;
    let at = -1;
    for (let gy = Math.max(0, cy - ring); gy <= Math.min(r.h - 1, cy + ring); gy++) {
      const x0 = Math.max(0, cx - ring);
      const x1 = Math.min(r.w - 1, cx + ring);
      if (x1 < x0) continue;
      // The squares of a row follow each other: one run of points.
      for (let o = r.start[gy * r.w + x0]!; o < r.start[gy * r.w + x1 + 1]!; o++) {
        const d = (r.x[o]! - px) ** 2 + (r.y[o]! - py) ** 2;
        if (d < best) {
          best = d;
          at = o;
        }
      }
    }
    // Squares `ring` around hold every point within ring × 100 m: a point found nearer is the nearest.
    const reach = ring * CELL_M;
    if (at >= 0 && best <= reach * reach) return r.minutes[at]!;
    if (ring >= maxRing) return at >= 0 && best <= MAX_OFF_ROAD_M ** 2 ? r.minutes[at]! : null;
    ring = Math.min(maxRing, at >= 0 ? Math.max(ring + 1, Math.ceil(Math.sqrt(best) / CELL_M)) : ring * 2 + 1);
  }
}
