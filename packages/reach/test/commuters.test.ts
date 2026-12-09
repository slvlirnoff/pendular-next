import { describe, expect, it } from 'vitest';
import type { DensityFile } from '../../engine/src/density.js';
import { createCommuting, loadCommuting, type CommuterFile } from '../src/commuters.js';
import { gridFrom, loadGrid } from '../src/grid.js';

/** Five hectares in a row: three in the town, one in the village, one in no municipality. */
function grid(working: number[]) {
  const f: DensityFile = {
    format: 'pareto-density/1', cellM: 100, e0: 2_500_000, n0: 1_150_000, width: 1000, radiusM: 1000,
    sources: { residents: { name: 'test', year: 2024 }, jobs: null },
    key: [5, 1, 1, 1, 1],
    res: working.map((w) => w * 2),
  };
  return gridFrom(f, { working, young: working.map(() => 0), senior: working.map(() => 0) });
}
const FILE: CommuterFile = {
  source: 'test', year: 2020, ids: [100, 200, 300], names: ['Town', 'Village', 'Hamlet'],
  cells: [0, 3, 1, 1, -1, 1],
  // To the town: 30 of its own, 7 from the village, 5 from a hamlet with no hectare. To the village: 2 from the town.
  flows: [[0, 30, 1, 7, 2, 5], [0, 2], []],
  other: [4, 0, 0],
};

describe('the people who work in a municipality', () => {
  it('puts them on the hectares of their municipality like its residents of working age', () => {
    const to = createCommuting(FILE, grid([60, 30, 30, 50, 80])).to(1)!;
    expect(to).toMatchObject({ commune: 100, name: 'Town', year: 2020, total: 46, placed: 37 });
    expect(Array.from(to.perCell)).toEqual([15, 8, 7, 7, 0]);
  });

  it('keeps whole persons and the total of each municipality', () => {
    // Two commuters over three hectares of 60, 30 and 30: the running share is 1, 1.5 and 2, and a
    // hectare gets a person each time its rounding goes up.
    const to = createCommuting(FILE, grid([60, 30, 30, 50, 80])).to(3)!;
    expect(to.name).toBe('Village');
    expect(Array.from(to.perCell)).toEqual([1, 1, 0, 0, 0]);
    expect(to.placed).toBe(2);
  });

  it('knows nobody for a hectare outside every municipality, or a municipality without workers', () => {
    const c = createCommuting({ ...FILE, cells: [0, 3, 2, 1, -1, 1] }, grid([60, 30, 30, 50, 80]));
    expect(c.to(4)).toBeNull();
    expect(c.to(3)).toBeNull();
    expect(() => createCommuting({ ...FILE, cells: [0, 3] }, grid([60, 30, 30, 50, 80]))).toThrow('density grid');
  });

  it('reads the file of the repository: Lausanne', () => {
    const g = loadGrid();
    const c = loadCommuting(g)!;
    // The hectare nearest to the CHUV (LV95 2538980 / 1153150).
    let cell = 0;
    for (let i = 0; i < g.count; i++) if (Math.hypot(g.e[i]! - 2_538_980, g.n[i]! - 1_153_150) < Math.hypot(g.e[cell]! - 2_538_980, g.n[cell]! - 1_153_150)) cell = i;
    const to = c.to(cell)!;
    expect(to.name).toBe('Lausanne');
    expect(to.commune).toBe(5586);
    expect(to.total).toBeGreaterThan(90_000);
    expect(to.placed / to.total).toBeGreaterThan(0.95);
    expect(Array.from(to.perCell).reduce((a, b) => a + b)).toBe(to.placed);
  });
});
