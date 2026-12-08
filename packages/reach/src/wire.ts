import { NO_COMMUNE, type CarPark, type Field, type FieldEvent, type FieldMeta } from './types.js';

/**
 * A field event as one line of JSON, columns in base64 (little-endian), and back. Used by the
 * API to stream a computation and by the site to read it. No Node imports.
 */
type Wire =
  | { t: 'start'; meta: unknown }
  | { t: 'progress'; stage: string; done: number; total: number }
  | { t: 'cells'; x: string; y: string; pt: string }
  | { t: 'field'; meta: FieldMeta; n: number; u16: Record<string, string>; u8: Record<string, string>; rideEach: string[]; railParks: CarPark[]; rideParks: CarPark[]; communes?: Field['communes'] }
  | { t: 'error'; message: string };

const U16 = ['x', 'y', 'res', 'wa', 'young', 'senior', 'jobs', 'commuters', 'commune', 'zoneId', 'zoneId2'] as const;
const U8 = ['pt0', 'pt1', 'pt2', 'pt', 'freq', 'car', 'walk', 'bike', 'ebike', 'zones', 'zones2', 'rail', 'railAt', 'rail2', 'railAt2', 'rail3', 'railAt3', 'ride', 'rideAt'] as const;

function toB64(a: Uint8Array | Uint16Array): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function bytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const u16 = (b64: string): Uint16Array => {
  const b = bytes(b64);
  return new Uint16Array(b.buffer, 0, b.length >> 1);
};

export function encodeEvent(ev: FieldEvent): string {
  if (ev.t === 'cells') return JSON.stringify({ t: 'cells', x: toB64(ev.x), y: toB64(ev.y), pt: toB64(ev.pt) } satisfies Wire);
  if (ev.t !== 'field') return JSON.stringify(ev);
  const f = ev.field;
  return JSON.stringify({
    t: 'field',
    meta: f.meta,
    n: f.n,
    u16: Object.fromEntries(U16.map((k) => [k, toB64(f[k])])),
    u8: Object.fromEntries(U8.map((k) => [k, toB64(f[k])])),
    rideEach: f.rideEach.map(toB64),
    railParks: f.railParks,
    rideParks: f.rideParks,
    communes: f.communes,
  } satisfies Wire);
}

export type ReadEvent = FieldEvent | { t: 'error'; message: string };

export function decodeEvent(line: string): ReadEvent {
  const w = JSON.parse(line) as Wire;
  if (w.t === 'cells') return { t: 'cells', x: u16(w.x), y: u16(w.y), pt: bytes(w.pt) };
  if (w.t !== 'field') return w as ReadEvent;
  const col16 = (k: (typeof U16)[number]) => u16(w.u16[k]!);
  const col8 = (k: (typeof U8)[number]) => bytes(w.u8[k]!);
  const field: Field = {
    meta: w.meta,
    n: w.n,
    x: col16('x'), y: col16('y'), res: col16('res'), wa: col16('wa'), young: col16('young'), senior: col16('senior'), jobs: col16('jobs'), commuters: col16('commuters'),
    // An answer kept from before the municipalities were sent has none.
    commune: w.u16.commune ? col16('commune') : new Uint16Array(w.n).fill(NO_COMMUNE), communes: w.communes ?? [],
    // Older answers have no zones of their own: none then.
    zoneId: w.u16.zoneId ? col16('zoneId') : new Uint16Array(w.n), zoneId2: w.u16.zoneId2 ? col16('zoneId2') : new Uint16Array(w.n),
    pt0: col8('pt0'), pt1: col8('pt1'), pt2: col8('pt2'), pt: col8('pt'), freq: col8('freq'),
    car: col8('car'), walk: col8('walk'), bike: col8('bike'), ebike: col8('ebike'), zones: col8('zones'), zones2: w.u8.zones2 ? col8('zones2') : new Uint8Array(w.n).fill(255), rail: col8('rail'), railAt: col8('railAt'), rail2: col8('rail2'), railAt2: col8('railAt2'), rail3: col8('rail3'), railAt3: col8('railAt3'),
    ride: col8('ride'), rideAt: col8('rideAt'),
    rideEach: w.rideEach.map(bytes),
    railParks: w.railParks,
    rideParks: w.rideParks,
  };
  return { t: 'field', field };
}
