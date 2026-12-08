import { inflateSync } from 'node:zlib';

/**
 * Travel times around a place as Valhalla returns them for an isochrone asked as a raster
 * (GeoTIFF): seconds, in cells of about a hectare on foot and by bike.
 */
export interface Raster {
  w: number;
  h: number;
  /** Degrees a cell, and the north-west corner. */
  px: number;
  x0: number;
  y0: number;
  nodata: number;
  /** Seconds, row by row from the north. */
  data: Uint16Array;
}

/** Reads the GeoTIFF Valhalla writes: one band of 16 bits in strips, packed or not. */
export function readRaster(b: Buffer): Raster {
  const order = b.toString('ascii', 0, 2);
  const le = order === 'II';
  if (!le && order !== 'MM') throw new Error(`not a raster: ${b.toString('utf8', 0, 200)}`);
  const u16 = (o: number): number => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (o: number): number => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const f64 = (o: number): number => (le ? b.readDoubleLE(o) : b.readDoubleBE(o));
  if (u16(2) !== 42) throw new Error('not a TIFF');
  const ifd = u32(4);
  const tags = new Map<number, { type: number; count: number; at: number }>();
  for (let i = 0; i < u16(ifd); i++) {
    const o = ifd + 2 + i * 12;
    const type = u16(o + 2);
    const count = u32(o + 4);
    const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 12: 8 } as Record<number, number>)[type] ?? 0;
    tags.set(u16(o), { type, count, at: size * count <= 4 ? o + 8 : u32(o + 8) });
  }
  const nums = (tag: number): number[] => {
    const t = tags.get(tag);
    if (!t) return [];
    return Array.from({ length: t.count }, (_, i) => (t.type === 3 ? u16(t.at + i * 2) : t.type === 4 ? u32(t.at + i * 4) : t.type === 12 ? f64(t.at + i * 8) : b[t.at + i]!));
  };
  const one = (tag: number, or: number): number => nums(tag)[0] ?? or;
  const w = one(256, 0);
  const h = one(257, 0);
  const compression = one(259, 1);
  if (one(258, 0) !== 16 || one(277, 1) !== 1 || one(317, 1) !== 1 || tags.has(322)) throw new Error('raster: expected one band of 16 bits in strips');
  const offsets = nums(273);
  const counts = nums(279);
  const bytes = Buffer.alloc(w * h * 2);
  let at = 0;
  offsets.forEach((o, i) => {
    const strip = b.subarray(o, o + counts[i]!);
    if (compression === 1) at += strip.copy(bytes, at);
    else if (compression === 8 || compression === 32946) at += inflateSync(strip).copy(bytes, at);
    else if (compression === 32773) {
      // PackBits: a count, then that many bytes as they are, or one byte repeated.
      for (let p = 0; p < strip.length; ) {
        const n = strip.readInt8(p++);
        if (n >= 0) {
          strip.copy(bytes, at, p, p + n + 1);
          at += n + 1;
          p += n + 1;
        } else if (n !== -128) {
          bytes.fill(strip[p++]!, at, at + 1 - n);
          at += 1 - n;
        }
      }
    } else throw new Error(`raster: compression ${compression} is not read`);
  });
  if (at !== bytes.length) throw new Error('raster: unexpected length');
  const data = new Uint16Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = le ? bytes.readUInt16LE(i * 2) : bytes.readUInt16BE(i * 2);
  const scale = nums(33550);
  const tie = nums(33922);
  const t = tags.get(42113);
  const nodata = t ? Number(b.toString('ascii', t.at, t.at + t.count).replace(/\0/g, '')) : 65535;
  if (!scale[0] || tie.length < 5) throw new Error('raster: no position');
  return { w, h, px: scale[0], x0: tie[3]!, y0: tie[4]!, nodata, data };
}


/**
 * Minutes between the place of the raster and a hectare, given by its centre: the slowest cell
 * the hectare touches, since the fastest may be a path that only passes by; where none of them
 * has a way, the nearest cell around that has one, and the walk to it (`offPathMPerMin`: metres
 * a minute across, the detour counted). NaN: no way.
 *
 * With `halfM` 0 it is a point, not a hectare: the one cell it is in.
 */
export function rasterMinutes(r: Raster, lat: number, lon: number, offPathMPerMin: number, halfM = 50): number {
  const mLon = 111_320 * Math.cos((lat * Math.PI) / 180);
  const halfLon = halfM / mLon;
  const halfLat = halfM / 111_320;
  const c0 = Math.floor((lon - halfLon - r.x0) / r.px);
  const c1 = Math.floor((lon + halfLon - r.x0) / r.px);
  const r0 = Math.floor((r.y0 - lat - halfLat) / r.px);
  const r1 = Math.floor((r.y0 - lat + halfLat) / r.px);
  let slowest = -1;
  for (let y = Math.max(0, r0); y <= Math.min(r.h - 1, r1); y++)
    for (let x = Math.max(0, c0); x <= Math.min(r.w - 1, c1); x++) {
      const v = r.data[y * r.w + x]!;
      if (v !== r.nodata && v > slowest) slowest = v;
    }
  if (slowest >= 0) return slowest / 60;
  let best = NaN;
  for (let y = Math.max(0, r0 - 1); y <= Math.min(r.h - 1, r1 + 1); y++)
    for (let x = Math.max(0, c0 - 1); x <= Math.min(r.w - 1, c1 + 1); x++) {
      const v = r.data[y * r.w + x]!;
      if (v === r.nodata) continue;
      const dy = (r.y0 - (y + 0.5) * r.px - lat) * 111_320;
      const dx = (r.x0 + (x + 0.5) * r.px - lon) * mLon;
      const m = v / 60 + Math.hypot(dx, dy) / offPathMPerMin;
      if (!(m >= best)) best = m;
    }
  return best;
}
