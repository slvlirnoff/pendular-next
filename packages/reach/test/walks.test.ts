import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WALK_BEYOND, createStopWalks, loadStopWalks, walkPlaceKey, writeStopWalks } from '../src/walks.js';

const DATA = {
  maxMin: 25,
  keys: Uint32Array.of(walkPlaceKey(2_538_010, 1_152_490), walkPlaceKey(2_538_260, 1_152_490)),
  // Three hectares: the first walks to both places, the second to none, the third to the second place.
  start: Uint32Array.of(0, 2, 2, 3),
  place: Uint32Array.of(0, 1, 1),
  toStop: Uint8Array.of(12, 80, 250),
  fromStop: Uint8Array.of(15, 95, WALK_BEYOND),
  // A car park 2.1 minutes from the first place, 2.4 on the way back.
  points: { 'rail:Zürich é': [0, 21, 24] },
};

describe('the walks to the stops', () => {
  it('finds the place of a stop by where it is: the platforms within the same 50 m share it', () => {
    const w = createStopWalks(DATA);
    expect(w.placeAt(2_538_010, 1_152_490)).toBe(0);
    expect(w.placeAt(2_538_045, 1_152_455)).toBe(0);
    expect(w.placeAt(2_538_051, 1_152_490)).toBe(-1);
    expect(w.placeAt(2_538_260, 1_152_499)).toBe(1);
  });

  it('is written and read back, and refuses another grid', () => {
    const dir = mkdtempSync(join(tmpdir(), 'walks-'));
    try {
      const path = join(dir, 'walks.bin');
      writeStopWalks(path, DATA);
      const w = loadStopWalks(path, 3)!;
      expect(w.maxMin).toBe(25);
      expect(w.places).toBe(2);
      expect(Array.from(w.start)).toEqual([0, 2, 2, 3]);
      expect(Array.from(w.place)).toEqual([0, 1, 1]);
      expect(Array.from(w.toStop)).toEqual([12, 80, 250]);
      expect(Array.from(w.fromStop)).toEqual([15, 95, WALK_BEYOND]);
      expect(w.placeAt(2_538_260, 1_152_490)).toBe(1);
      expect(w.points).toEqual({ 'rail:Zürich é': [0, 21, 24] });
      expect(() => loadStopWalks(path, 4)).toThrow(/density grid/);
      expect(loadStopWalks(join(dir, 'none.bin'), 3)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
