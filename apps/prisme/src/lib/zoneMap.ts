import { lv95ToWgs84 } from '@pareto/reach/geo';
import type { Field } from '@pareto/reach/types';

/**
 * The fare zones drawn on the map: a line between two neighbouring hectares that board in
 * different zones, and the name of each zone in its middle. A hectare's zone is the one of the
 * stop it boards at (Field.zoneId), so the lines follow the stops, not the network's own map.
 * Only the hectares the map colours count (`cls`, the classes of the map: 1 to 12 counted).
 */
export interface ZoneShapes {
  lines: GeoJSON.FeatureCollection<GeoJSON.MultiLineString>;
  names: GeoJSON.FeatureCollection<GeoJSON.Point, { name: string; size: number }>;
  /**
   * The zones drawn in the second tone of their colour: of two neighbouring zones with the same
   * number of zones to the site, one is, so that each zone stands apart from the next.
   */
  second: Set<number>;
}

/** Map classes of the second tone: class k (1 to 8) of the fare zones is drawn as TONE2 + k. */
export const TONE2 = 15;

/** A zone with fewer hectares than this is drawn but not named: its name would crowd the map. */
const NAMED_MIN = 12;

export function zoneShapes(f: Field, second: boolean, cls: Uint8Array): ZoneShapes {
  const meta = second ? f.meta.zones2 : f.meta.zones;
  const ids = second ? f.zoneId2 : f.zoneId;
  const names = meta?.names ?? [];
  const empty: ZoneShapes = { lines: { type: 'FeatureCollection', features: [] }, names: { type: 'FeatureCollection', features: [] }, second: new Set() };
  if (!meta || names.length < 2) return empty;

  // The zone of each hectare kept, by its place on the grid.
  const at = new Map<number, number>();
  const key = (x: number, y: number): number => x * 65536 + y;
  const cells = new Map<number, { n: number; sx: number; sy: number; list: number[]; cls: number }>();
  for (let i = 0; i < f.n; i++) {
    const z = ids[i]!;
    if (z === 0 || cls[i]! === 0 || cls[i]! > 12) continue;
    at.set(key(f.x[i]!, f.y[i]!), z);
    let c = cells.get(z);
    if (!c) cells.set(z, (c = { n: 0, sx: 0, sy: 0, list: [], cls: cls[i]! }));
    c.n++;
    c.sx += f.x[i]!;
    c.sy += f.y[i]!;
    c.list.push(i);
  }

  // The edges between two zones, joined where they follow each other along a grid line.
  const vertical = new Map<string, number[]>(); // "edge x|zone|zone" -> rows
  const horizontal = new Map<string, number[]>(); // "edge y|zone|zone" -> columns
  const push = (m: Map<string, number[]>, k: string, v: number): void => {
    const l = m.get(k);
    if (l) l.push(v);
    else m.set(k, [v]);
  };
  const near = new Map<number, Set<number>>();
  const touch = (a: number, b: number): void => {
    if (!near.has(a)) near.set(a, new Set());
    if (!near.has(b)) near.set(b, new Set());
    near.get(a)!.add(b);
    near.get(b)!.add(a);
  };
  for (const [k, z] of at) {
    const x = Math.floor(k / 65536);
    const y = k % 65536;
    const right = at.get(key(x + 1, y));
    if (right !== undefined && right !== z) {
      push(vertical, `${x + 1}|${Math.min(z, right)}|${Math.max(z, right)}`, y);
      touch(z, right);
    }
    const up = at.get(key(x, y + 1));
    if (up !== undefined && up !== z) {
      push(horizontal, `${y + 1}|${Math.min(z, up)}|${Math.max(z, up)}`, x);
      touch(z, up);
    }
  }

  // The tones: the bigger zones first in the first tone, a neighbour of the same colour in the other.
  const toned = new Set<number>();
  for (const [z, c] of [...cells].sort((a, b) => b[1].n - a[1].n)) {
    const sameColour = [...(near.get(z) ?? [])].filter((o) => cells.get(o)?.cls === c.cls);
    if (sameColour.some((o) => !toned.has(o) && o !== z && cells.get(o)!.n >= c.n)) toned.add(z);
  }
  const point = (gx: number, gy: number): [number, number] => {
    const { lat, lon } = lv95ToWgs84(f.meta.e0 + gx * f.meta.cellM, f.meta.n0 + gy * f.meta.cellM);
    return [lon, lat];
  };
  const runs = (m: Map<string, number[]>, along: 'x' | 'y'): [number, number][][] => {
    const out: [number, number][][] = [];
    for (const [k, list] of m) {
      const edge = Number(k.split('|')[0]);
      list.sort((a, b) => a - b);
      let from = list[0]!;
      let to = from + 1;
      const flush = (): void => {
        out.push(along === 'x' ? [point(edge, from), point(edge, to)] : [point(from, edge), point(to, edge)]);
      };
      for (const v of list.slice(1)) {
        if (v === to) to++;
        else {
          flush();
          from = v;
          to = v + 1;
        }
      }
      flush();
    }
    return out;
  };
  const lines = [...runs(vertical, 'x'), ...runs(horizontal, 'y')];

  // Each zone named at its hectare nearest to its middle: inside it, whatever its shape.
  const labels: GeoJSON.Feature<GeoJSON.Point, { name: string; size: number }>[] = [];
  for (const [z, c] of cells) {
    if (c.n < NAMED_MIN || !names[z]) continue;
    const mx = c.sx / c.n;
    const my = c.sy / c.n;
    let best = c.list[0]!;
    let bestD = Infinity;
    for (const i of c.list) {
      const d = (f.x[i]! - mx) ** 2 + (f.y[i]! - my) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    labels.push({ type: 'Feature', geometry: { type: 'Point', coordinates: point(f.x[best]! + 0.5, f.y[best]! + 0.5) }, properties: { name: names[z]!, size: c.n } });
  }

  return {
    lines: { type: 'FeatureCollection', features: lines.length ? [{ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: lines }, properties: {} }] : [] },
    names: { type: 'FeatureCollection', features: labels },
    second: toned,
  };
}
