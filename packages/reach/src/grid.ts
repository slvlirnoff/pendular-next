import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DensityFile } from '../../engine/src/density.js';
import { lv95ToWgs84 } from './geo.js';

/** A square of the grid asked as one point: its busiest hectare, where there is a street. */
export interface Square {
  /** floor(e / size) * 100000 + floor(n / size): the name of the square in the prepared drives. */
  key: number;
  e: number;
  n: number;
  lat: number;
  lon: number;
  cells: number[];
}

/** The inhabited hectares of Switzerland with who lives and works there, read once. */
export interface Grid {
  count: number;
  e0: number;
  n0: number;
  cellM: number;
  /** Column and row of each hectare, and the LV95 coordinates of its centre. */
  gx: Uint16Array;
  gy: Uint16Array;
  e: Float64Array;
  n: Float64Array;
  res: Uint16Array;
  /** Residents aged 20 to 64, aged 15 to 24, aged 65 or more. */
  wa: Uint16Array;
  young: Uint16Array;
  senior: Uint16Array;
  jobs: Uint16Array;
  /** Squares of 1 km (car) and of 500 m (bike). */
  km: Square[];
  half: Square[];
  kmByKey: Map<number, Square>;
}

const DENSITY = fileURLToPath(new URL('../../engine/data/density/density-1km.json', import.meta.url));
const AGES = fileURLToPath(new URL('../data/ages.json', import.meta.url));

/** Residents by age per hectare, in the order of the density file (data/scripts/build-ages.py). */
export interface Ages {
  working: number[];
  young: number[];
  senior: number[];
}

function squares(g: Pick<Grid, 'count' | 'e' | 'n' | 'res' | 'jobs'>, size: number): Square[] {
  const m = new Map<number, { cells: number[]; top: number; topW: number }>();
  for (let c = 0; c < g.count; c++) {
    const k = Math.floor(g.e[c]! / size) * 100_000 + Math.floor(g.n[c]! / size);
    const w = g.res[c]! + g.jobs[c]!;
    const q = m.get(k);
    if (!q) m.set(k, { cells: [c], top: c, topW: w });
    else {
      q.cells.push(c);
      if (w > q.topW) {
        q.top = c;
        q.topW = w;
      }
    }
  }
  return [...m.entries()].map(([key, q]) => ({ key, e: g.e[q.top]!, n: g.n[q.top]!, ...lv95ToWgs84(g.e[q.top]!, g.n[q.top]!), cells: q.cells }));
}

/** Builds the grid from a density file and the residents by age in the same order. */
export function gridFrom(f: DensityFile, ages: Ages | null): Grid {
  const count = f.key.length;
  const g = {
    count,
    e0: f.e0,
    n0: f.n0,
    cellM: f.cellM,
    gx: new Uint16Array(count),
    gy: new Uint16Array(count),
    e: new Float64Array(count),
    n: new Float64Array(count),
    res: new Uint16Array(count),
    wa: new Uint16Array(count),
    young: new Uint16Array(count),
    senior: new Uint16Array(count),
    jobs: new Uint16Array(count),
  };
  let id = 0;
  for (let i = 0; i < count; i++) {
    id += f.key[i]!;
    const x = id % f.width;
    const y = Math.floor(id / f.width);
    g.gx[i] = x;
    g.gy[i] = y;
    g.e[i] = f.e0 + (x + 0.5) * f.cellM;
    g.n[i] = f.n0 + (y + 0.5) * f.cellM;
    g.res[i] = Math.min(65535, f.res[i]!);
    g.wa[i] = Math.min(65535, ages ? ages.working[i]! : f.res[i]!);
    g.young[i] = Math.min(65535, ages?.young[i] ?? 0);
    g.senior[i] = Math.min(65535, ages?.senior[i] ?? 0);
    g.jobs[i] = Math.min(65535, f.jobs?.[i] ?? 0);
  }
  const km = squares(g, 1000);
  return { ...g, km, half: squares(g, 500), kmByKey: new Map(km.map((q) => [q.key, q])) };
}

export function loadGrid(): Grid {
  const f = JSON.parse(readFileSync(DENSITY, 'utf8')) as DensityFile;
  const a = JSON.parse(readFileSync(AGES, 'utf8')) as Ages;
  if (a.working.length !== f.key.length) throw new Error('ages.json does not match the density grid: build it again (data/scripts/build-ages.py)');
  return gridFrom(f, a);
}
