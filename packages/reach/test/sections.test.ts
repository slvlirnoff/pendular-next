import { describe, expect, it } from 'vitest';
import { SectionReader, roadMinutes } from '../src/sections.js';

// A site at the south end of a road going north, then a side road going east from its end.
// About 1113 m to 0.01 degree of latitude, 766 m to 0.01 degree of longitude here.
const SITE = { lat: 46.5, lon: 6.6 };
const feature = (coordinates: number[][], duration: number, edge_id: number, pred_edge_id: number) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { duration, edge_id, pred_edge_id } });
const ANSWER = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    // Listed before the section it follows, as Valhalla may.
    feature([[6.6, 46.51], [6.61, 46.51]], 240, 2, 1),
    feature([[6.6, 46.5], [6.6, 46.505], [6.6, 46.51]], 120, 1, 99),
  ],
  properties: { algorithm: 'dijkstras', note: 'a brace } and a bracket ] in a text' },
});

function read(pieceBytes: number) {
  const r = new SectionReader(SITE);
  const bytes = Buffer.from(ANSWER);
  for (let i = 0; i < bytes.length; i += pieceBytes) r.push(bytes.subarray(i, i + pieceBytes));
  return r.finish();
}

describe('the road sections reached', () => {
  it('reads the answer whole or in pieces of any size', () => {
    const whole = read(1 << 20);
    expect(whole.sections).toBe(2);
    for (const size of [1, 7, 64, 200]) {
      const r = read(size);
      expect(r.sections).toBe(2);
      expect(Array.from(r.minutes)).toEqual(Array.from(whole.minutes));
    }
  });

  it('gives a place the time at the nearest point of a road: between the section before and the far end', () => {
    const r = read(50);
    // Half way up the first road, 30 m to its side: half of its 2 minutes.
    expect(roadMinutes(r, 46.505, 6.6004)!).toBeCloseTo(1, 1);
    // Half way along the side road: 2 minutes at its near end, 4 at its far end.
    expect(roadMinutes(r, 46.5101, 6.605)!).toBeCloseTo(3, 1);
    // At the site itself.
    expect(roadMinutes(r, 46.5, 6.6)!).toBeLessThan(0.1);
  });

  it('reaches a road some hundred metres away, and gives no time beyond a kilometre', () => {
    const r = read(50);
    // 460 m west of the first road, level with its middle.
    expect(roadMinutes(r, 46.505, 6.594)!).toBeCloseTo(1, 1);
    // 1.5 km west of it, and far outside the squares altogether.
    expect(roadMinutes(r, 46.505, 6.58)).toBeNull();
    expect(roadMinutes(r, 47.2, 8.5)).toBeNull();
  });

  it('is empty when nothing was reached', () => {
    const r = new SectionReader(SITE);
    r.push(Buffer.from('{"type":"FeatureCollection","features":[],"properties":{"algorithm":"dijkstras"}}'));
    const none = r.finish();
    expect(none.sections).toBe(0);
    expect(roadMinutes(none, 46.5, 6.6)).toBeNull();
  });
});
