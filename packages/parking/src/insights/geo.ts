/** Small geometry helpers for the insights compute (WGS84 in degrees, distances in km). */
import type { LatLon } from '../types.js';

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Local flat projection around a latitude: km east and north of the origin. */
function toXY(p: LatLon, lat0: number): [number, number] {
  return [rad(p.lon) * R * Math.cos(rad(lat0)), rad(p.lat) * R];
}

const prepared = new WeakMap<[number, number][], { x: number[]; y: number[] }>();

/**
 * Distance from a point to a polyline given as [lon, lat] pairs, and how far along the line the
 * closest point is (0 = start, 1 = end, by length).
 */
export function distanceToLine(p: LatLon, line: [number, number][]): { km: number; along: number } {
  if (line.length === 0) return { km: Infinity, along: 0 };
  // Perf (10 Dec): the line's radians times R are kept per line; only the cosine of this point's
  // latitude changes, so the points are the same numbers as toXY gives (carpool asks a route many times).
  let pre = prepared.get(line);
  if (!pre) prepared.set(line, (pre = { x: line.map(([lon]) => rad(lon) * R), y: line.map(([, lat]) => rad(lat) * R) }));
  const cos = Math.cos(rad(p.lat));
  const pts = pre.x.map((x, i): [number, number] => [x * cos, pre!.y[i]!]);
  const [px, py] = toXY(p, p.lat);
  if (pts.length === 1) return { km: Math.hypot(px - pts[0]![0], py - pts[0]![1]), along: 0 };
  let best = Infinity;
  let bestAt = 0;
  let total = 0;
  const lens: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    lens.push(l);
    total += l;
  }
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < best) {
      best = d;
      bestAt = run + t * lens[i - 1]!;
    }
    run += lens[i - 1]!;
  }
  return { km: best, along: total === 0 ? 0 : bestAt / total };
}

/** Compass bearing from a to b in degrees, 0 = north, clockwise. */
export function bearing(a: LatLon, b: LatLon): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** swisstopo's approximate LV95 to WGS84 (accuracy about 1 m), same formula as packages/reach. */
export function lv95ToWgs84(e: number, n: number): LatLon {
  const y = (e - 2_600_000) / 1_000_000;
  const x = (n - 1_200_000) / 1_000_000;
  const lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y;
  const lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x * x * x;
  return { lat: (lat * 100) / 36, lon: (lon * 100) / 36 };
}

/** A Prism hectare key (e*100000+n in 100 m units, south-west corner) to the hectare's centre. */
export function hectareCentre(key: number): { e: number; n: number } {
  const eh = Math.floor(key / 100_000);
  const nh = key - eh * 100_000;
  return { e: eh * 100 + 50, n: nh * 100 + 50 };
}

export const round = (x: number, digits = 0) => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};

export const pct = (part: number, whole: number, digits = 1) => (whole > 0 ? round((part / whole) * 100, digits) : 0);
