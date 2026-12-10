/** Places (a staff list, customers) on the hectares of a field: Prism's own dataset, and the parking report's staff homes. */
import { wgs84ToLv95 } from './geo.js';
import type { Field } from './types.js';

export const NOWHERE = -2;
export const OUTSIDE = -1;

/** The reader's places on the hectares of a field. */
export interface OwnOnField {
  /** How much counts in each hectare of the field. */
  w: Uint32Array;
  /** Per row of the list: the hectare it falls in, OUTSIDE or NOWHERE. */
  cell: Int32Array;
  placed: number;
  outside: number;
}

/** A hectare of the field by its column and row. */
export function cellIndex(f: Field): Map<number, number> {
  const m = new Map<number, number>();
  for (let i = 0; i < f.n; i++) m.set(f.y[i]! * 65536 + f.x[i]!, i);
  return m;
}

/**
 * Puts places on the hectares of a field: the hectare a place falls in, or the nearest inhabited
 * one within 300 m (a workplace, a station forecourt). Places further from any are outside the
 * analysis: beyond two hours by car and by public transport, or abroad. Rows without a place stay
 * NOWHERE.
 */
export function placeOnField(f: Field, index: Map<number, number>, rows: { n: number; at: { lat: number; lon: number } | null }[]): OwnOnField {
  const w = new Uint32Array(f.n);
  const out: OwnOnField = { w, cell: new Int32Array(rows.length).fill(NOWHERE), placed: 0, outside: 0 };
  rows.forEach((p, r) => {
    if (!p.at) return;
    const { e, n } = wgs84ToLv95(p.at.lat, p.at.lon);
    const x = Math.floor((e - f.meta.e0) / f.meta.cellM);
    const y = Math.floor((n - f.meta.n0) / f.meta.cellM);
    let cell = index.get(y * 65536 + x) ?? OUTSIDE;
    if (cell < 0) {
      let best = Infinity;
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++) {
          const i = index.get((y + dy) * 65536 + (x + dx));
          if (i !== undefined && dx * dx + dy * dy < best) {
            best = dx * dx + dy * dy;
            cell = i;
          }
        }
    }
    if (cell >= 0) {
      w[cell]! += p.n;
      out.placed += p.n;
    } else out.outside += p.n;
    out.cell[r] = cell;
  });
  return out;
}
