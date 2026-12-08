import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Grid } from './grid.js';

/**
 * The people who work in the municipality of a site today, on the hectares where they live.
 *
 * The statistics office counts the employed by municipality of home and of work (2020, from the
 * registers; data/scripts/build-commuters.py). That says how many of a municipality's workers
 * live in each other municipality, not where in it: they are put on its hectares like its
 * residents aged 20 to 64, as whole persons.
 */
export interface CommuterFile {
  source: string;
  year: number;
  /** The municipalities: official number and name. */
  ids: number[];
  names: string[];
  /** The municipality of every hectare of the density file, as runs: [municipality, hectares, ...]; -1: none. */
  cells: number[];
  /** By municipality of work: [municipality of home, employed, ...], those of at least 5. */
  flows: number[][];
  /** By municipality of work: the employed from the other municipalities, which the source does not name. */
  other: number[];
}

/** Who works in the municipality of a site. */
export interface SiteCommuters {
  /** The municipality: official number and name. */
  commune: number;
  name: string;
  year: number;
  /** Everyone working there, and those whose municipality of home is known and inhabited. */
  total: number;
  placed: number;
  /** Per hectare of the grid. */
  perCell: Uint16Array;
}

export interface Commuting {
  /** The workers of the municipality that holds a hectare of the grid; null where none is known. */
  to(cell: number): SiteCommuters | null;
  /** The municipality of every hectare of the grid, as its place in `ids` and `names`; -1: none. */
  communeOf: Int16Array;
  ids: number[];
  names: string[];
}

export function createCommuting(file: CommuterFile, grid: Grid): Commuting {
  const communeOf = new Int16Array(grid.count);
  let at = 0;
  for (let i = 0; i < file.cells.length; i += 2) {
    communeOf.fill(file.cells[i]!, at, at + file.cells[i + 1]!);
    at += file.cells[i + 1]!;
  }
  if (at !== grid.count) throw new Error('commuters.json does not match the density grid: build it again (data/scripts/build-commuters.py)');
  const workingAge = new Float64Array(file.ids.length);
  for (let c = 0; c < grid.count; c++) if (communeOf[c]! >= 0) workingAge[communeOf[c]!]! += grid.wa[c]!;

  return {
    communeOf,
    ids: file.ids,
    names: file.names,
    to(cell) {
      const k = communeOf[cell] ?? -1;
      const flows = k < 0 ? undefined : file.flows[k];
      if (!flows || flows.length === 0) return null;
      // Per municipality of home: workers for each resident of working age.
      const rate = new Float64Array(file.ids.length);
      let placed = 0;
      for (let i = 0; i < flows.length; i += 2) {
        const home = flows[i]!;
        if (workingAge[home]! <= 0) continue;
        rate[home] = flows[i + 1]! / workingAge[home]!;
        placed += flows[i + 1]!;
      }
      // Whole persons: along the hectares of a municipality the shares add up, and a hectare
      // gets one each time the sum passes a whole number. The municipality's total is kept.
      const sum = new Float64Array(file.ids.length);
      const perCell = new Uint16Array(grid.count);
      for (let c = 0; c < grid.count; c++) {
        const home = communeOf[c]!;
        if (home < 0 || rate[home] === 0) continue;
        const before = sum[home]!;
        sum[home] = before + rate[home]! * grid.wa[c]!;
        perCell[c] = Math.min(65535, Math.round(sum[home]!) - Math.round(before));
      }
      return { commune: file.ids[k]!, name: file.names[k]!, year: file.year, total: sumOf(flows) + file.other[k]!, placed, perCell };
    },
  };
}

const sumOf = (flows: number[]): number => {
  let s = 0;
  for (let i = 1; i < flows.length; i += 2) s += flows[i]!;
  return s;
};

const FILE = fileURLToPath(new URL('../data/commuters.json', import.meta.url));

/** The commuters of the repository's file; null without it (the dataset is then not offered). */
export function loadCommuting(grid: Grid): Commuting | null {
  return existsSync(FILE) ? createCommuting(JSON.parse(readFileSync(FILE, 'utf8')) as CommuterFile, grid) : null;
}
