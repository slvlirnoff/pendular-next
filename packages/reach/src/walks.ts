import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * The walk between every hectare and the stops around it, along the paths, with the slopes: to
 * the stop and back are two times. Prepared with each data release
 * (data/scripts/build-prisme-walks.ts), it does not depend on the site analysed.
 *
 * A walk goes to a place, not to a stop: the platforms of one stop that fall in the same square
 * of 50 m share it. The stops of a timetable are then found by where they are, so a new stop at
 * a known place needs no new file.
 */
export interface StopWalks {
  /** The longest walk prepared, in minutes. */
  maxMin: number;
  /** Number of places. */
  places: number;
  /** The place of a stop at these LV95 coordinates; -1 where no walk was prepared. */
  placeAt(e: number, n: number): number;
  /** The walks of hectare c (in the order of the grid): entries start[c] to start[c + 1]. */
  start: Uint32Array;
  place: Uint32Array;
  /** Tenths of a minute from the hectare to the stop and from the stop to the hectare; 255: further than maxMin. */
  toStop: Uint8Array;
  fromStop: Uint8Array;
  /**
   * The walks of the points that are not hectares, the car parks, by their name: place, tenths
   * of a minute to the stop, tenths from it, and so on. A hectare is too coarse for them: that of
   * a station also holds the far side of the tracks.
   */
  points: Record<string, number[]>;
}

export const WALK_PLACE_M = 50;
export const WALK_BEYOND = 255;
/** The square of 50 m of a place, as one number (LV95, within Switzerland). */
export const walkPlaceKey = (e: number, n: number): number => Math.floor((e - 2_000_000) / WALK_PLACE_M) * 65536 + Math.floor((n - 1_000_000) / WALK_PLACE_M);

export interface StopWalksData {
  maxMin: number;
  keys: Uint32Array;
  start: Uint32Array;
  place: Uint32Array;
  toStop: Uint8Array;
  fromStop: Uint8Array;
  points?: Record<string, number[]>;
}

export function createStopWalks(d: StopWalksData): StopWalks {
  const index = new Map<number, number>();
  d.keys.forEach((k, i) => index.set(k, i));
  return { maxMin: d.maxMin, places: d.keys.length, placeAt: (e, n) => index.get(walkPlaceKey(e, n)) ?? -1, start: d.start, place: d.place, toStop: d.toStop, fromStop: d.fromStop, points: d.points ?? {} };
}

const MAGIC = 'PWK1';
interface Header {
  cells: number;
  places: number;
  pairs: number;
  maxMin: number;
  points?: Record<string, number[]>;
}

/** One file: "PWK1", the length of a JSON header, the header, then the columns (little-endian). */
export function writeStopWalks(path: string, d: StopWalksData): void {
  const header: Header = { cells: d.start.length - 1, places: d.keys.length, pairs: d.place.length, maxMin: d.maxMin, points: d.points ?? {} };
  let json = JSON.stringify(header);
  while ((8 + Buffer.byteLength(json)) % 4 !== 0) json += ' ';
  const head = Buffer.alloc(8);
  head.write(MAGIC, 0, 'ascii');
  head.writeUInt32LE(Buffer.byteLength(json), 4);
  const raw = (a: Uint32Array | Uint8Array): Buffer => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  writeFileSync(path, Buffer.concat([head, Buffer.from(json, 'utf8'), raw(d.keys), raw(d.start), raw(d.place), raw(d.toStop), raw(d.fromStop)]));
}

/** Reads the walks prepared for a grid of `cells` hectares; null when the file is not there. */
export function loadStopWalks(path: string, cells: number): StopWalks | null {
  if (!existsSync(path)) return null;
  const b = readFileSync(path);
  if (b.toString('ascii', 0, 4) !== MAGIC) throw new Error(`${path}: not a file of walks to the stops`);
  const len = b.readUInt32LE(4);
  const h = JSON.parse(b.toString('utf8', 8, 8 + len)) as Header;
  if (h.cells !== cells) throw new Error(`${path} does not match the density grid: build it again (data/scripts/build-prisme-walks.ts)`);
  let at = 8 + len;
  // Copies, so that the columns start where their numbers need them to.
  const u32 = (n: number): Uint32Array => {
    const a = new Uint32Array(n);
    Buffer.from(a.buffer).set(b.subarray(at, at + n * 4));
    at += n * 4;
    return a;
  };
  const u8 = (n: number): Uint8Array => {
    const a = new Uint8Array(b.subarray(at, at + n));
    at += n;
    return a;
  };
  const keys = u32(h.places);
  const start = u32(h.cells + 1);
  const place = u32(h.pairs);
  const toStop = u8(h.pairs);
  const fromStop = u8(h.pairs);
  if (at !== b.length) throw new Error(`${path}: unexpected length`);
  return createStopWalks({ maxMin: h.maxMin, keys, start, place, toStop, fromStop, points: h.points });
}
