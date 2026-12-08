import { describe, expect, it } from 'vitest';
import { rasterMinutes, readRaster } from '../src/raster.js';

/** A GeoTIFF as Valhalla writes one: a single strip of 16 bits, PackBits or plain, cells of 0.001 degree. */
function tiff(w: number, h: number, cells: number[], packed: boolean, x0 = 6.6, y0 = 46.53): Buffer {
  const plain = Buffer.alloc(w * h * 2);
  cells.forEach((v, i) => plain.writeUInt16LE(v, i * 2));
  // Packed: every byte as a run of one literal, then a run of three equal bytes to finish with nothing.
  const strip = packed ? Buffer.concat([...plain].map((byte) => Buffer.from([0, byte]))) : plain;
  const doubles = (a: number[]): Buffer => {
    const b = Buffer.alloc(a.length * 8);
    a.forEach((v, i) => b.writeDoubleLE(v, i * 8));
    return b;
  };
  const scale = doubles([0.001, 0.001, 0]);
  const tie = doubles([0, 0, 0, x0, y0, 0]);
  const nodata = Buffer.from('65535\0', 'ascii');
  const entries: [number, number, number, number | Buffer][] = [
    [256, 3, 1, w], [257, 3, 1, h], [258, 3, 1, 16], [259, 3, 1, packed ? 32773 : 1], [273, 4, 1, strip], [277, 3, 1, 1], [278, 3, 1, h], [279, 4, 1, strip.length],
    [33550, 12, 3, scale], [33922, 12, 6, tie], [42113, 2, nodata.length, nodata],
  ];
  const ifdAt = 8;
  let dataAt = ifdAt + 2 + entries.length * 12 + 4;
  const ifd = Buffer.alloc(2 + entries.length * 12 + 4);
  ifd.writeUInt16LE(entries.length, 0);
  const blobs: Buffer[] = [];
  entries.forEach(([tag, type, count, value], i) => {
    const o = 2 + i * 12;
    ifd.writeUInt16LE(tag, o);
    ifd.writeUInt16LE(type, o + 2);
    ifd.writeUInt32LE(count, o + 4);
    if (Buffer.isBuffer(value)) {
      ifd.writeUInt32LE(dataAt, o + 8);
      blobs.push(value);
      dataAt += value.length;
    } else if (type === 3) ifd.writeUInt16LE(value, o + 8);
    else ifd.writeUInt32LE(value, o + 8);
  });
  const head = Buffer.alloc(8);
  head.write('II', 0, 'ascii');
  head.writeUInt16LE(42, 2);
  head.writeUInt32LE(ifdAt, 4);
  return Buffer.concat([head, ifd, ...blobs]);
}

// Three cells by two, in seconds; one without a way.
const CELLS = [60, 120, 65535, 300, 600, 900];

describe('a raster of travel times', () => {
  it('is read plain and packed', () => {
    for (const packed of [false, true]) {
      const r = readRaster(tiff(3, 2, CELLS, packed));
      expect([r.w, r.h, r.nodata]).toEqual([3, 2, 65535]);
      expect(r.px).toBeCloseTo(0.001);
      expect([r.x0, r.y0]).toEqual([6.6, 46.53]);
      expect(Array.from(r.data)).toEqual(CELLS);
    }
    expect(() => readRaster(Buffer.from('{"error":"no"}'))).toThrow(/not a raster/);
  });

  it('gives a hectare the slowest cell it touches', () => {
    const r = readRaster(tiff(3, 2, CELLS, false));
    // In the middle of the first cell: a hectare is 100 m across, the cell 76 m by 111, so it touches the second too.
    expect(rasterMinutes(r, 46.5295, 6.6005, 58)).toBe(2);
    // Astride the two rows on the left: 1, 2, 5 and 10 minutes.
    expect(rasterMinutes(r, 46.529, 6.6005, 58)).toBe(10);
  });

  it('gives a point the cell it is in', () => {
    const r = readRaster(tiff(3, 2, CELLS, false));
    expect(rasterMinutes(r, 46.5295, 6.6005, 58, 0)).toBe(1);
    expect(rasterMinutes(r, 46.5295, 6.6015, 58, 0)).toBe(2);
  });

  it('walks to the nearest cell with a way where the hectare touches none, and gives up further', () => {
    // The hectare touches the first two cells; the one around them is looked at, no further.
    const lone = readRaster(tiff(5, 1, [65535, 65535, 65535, 65535, 600], false));
    expect(rasterMinutes(lone, 46.5295, 6.6012, 58)).toBeNaN();
    // 10 minutes at the third cell, whose middle is about 100 m east: nearly 2 minutes more at 58 m a minute.
    const beside = readRaster(tiff(5, 1, [65535, 65535, 600, 65535, 65535], false));
    expect(rasterMinutes(beside, 46.5295, 6.6012, 58)).toBeCloseTo(10 + 100 / 58, 1);
  });
});
