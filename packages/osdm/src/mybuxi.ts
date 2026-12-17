import { readFileSync } from 'node:fs';

/**
 * mybuxi Gotthardregion as mybuxi publishes it (mybuxi.ch/gotthardregion): 16 fare zones, of which
 * 10 are summer zones, and its virtual stops ("Haltepunkte"). Built by data/scripts/build-mybuxi.py
 * into data/mybuxi/gotthard.json; read by the mybuxi mock (apps/partners) and Plaza (apps/plaza-api).
 * Paths gets the same file through data/build/flex.json (data/scripts/build-flex.py).
 *
 * A ride is booked from one stop to another: a place that is not a stop is taken to the nearest stop
 * (the traveller walks there). Its fare counts the zones the road goes through: CHF 8 for one zone,
 * CHF 5 for each further one (mybuxi does not say how zones are counted; this is the demo's reading).
 */

export interface MybuxiZone {
  id: string;
  name: string;
  /** Served only outside the winter closure ("Sommerzone"). */
  summer: boolean;
  polygon: { type: 'Polygon'; coordinates: [number, number][][] };
  /** Zones next to it by road. */
  next: string[];
}

export interface MybuxiStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  zone: string;
  /** The station's number, for a stop at a station. */
  uic?: string;
  station?: string;
}

export interface MybuxiTariff {
  source: string;
  /** Centimes for the first zone and each further one. */
  single: { first: number; further: number };
  week: { first: number; further: number };
  month: { first: number; further: number };
  tenRides: { price: number; fieldsPerZone: number };
  freeUnder: number;
  halfUnder: number;
  counting: string;
}

export interface MybuxiRegion {
  source: string;
  fetched: string;
  tariff: MybuxiTariff;
  /** Summer zones run from..to, "MM-DD", Europe/Zurich. */
  summerSeason: { from: string; to: string };
  zones: MybuxiZone[];
  stops: MybuxiStop[];
}

export const GOTTHARD: MybuxiRegion = JSON.parse(readFileSync(new URL('../../../data/mybuxi/gotthard.json', import.meta.url), 'utf8')) as MybuxiRegion;

const zoneById = new Map(GOTTHARD.zones.map((z) => [z.id, z]));
const stopById = new Map(GOTTHARD.stops.map((s) => [s.id, s]));

export const mybuxiZone = (id: string): MybuxiZone | undefined => zoneById.get(id);
export const mybuxiStop = (id: string): MybuxiStop | undefined => stopById.get(id);

/** Flat metres between two points (good enough over a few km). */
export function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180));
}

function inRing(p: { lat: number; lon: number }, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p.lat !== yj > p.lat && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The fare zone a point is in, if any. */
export function zoneAt(p: { lat: number; lon: number }): MybuxiZone | undefined {
  return GOTTHARD.zones.find((z) => inRing(p, z.polygon.coordinates[0]!));
}

/** Whether a summer zone runs on this day (local date of the instant, Europe/Zurich). */
export function inSeason(zone: MybuxiZone, at: Date): boolean {
  if (!zone.summer) return true;
  const md = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', month: '2-digit', day: '2-digit' }).format(at);
  const { from, to } = GOTTHARD.summerSeason;
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}

/** The stop a traveller walks to: the nearest stop served on that day. */
export function nearestStop(p: { lat: number; lon: number }, at?: Date): { stop: MybuxiStop; metres: number } | undefined {
  let best: { stop: MybuxiStop; metres: number } | undefined;
  for (const s of GOTTHARD.stops) {
    if (at && !inSeason(zoneById.get(s.zone)!, at)) continue;
    const m = metres(s, p);
    if (!best || m < best.metres) best = { stop: s, metres: m };
  }
  return best;
}

/** The zones a ride from one zone to another goes through, both ends included (by road). */
export function zonesBetween(from: string, to: string): MybuxiZone[] {
  if (from === to) return zoneById.has(from) ? [zoneById.get(from)!] : [];
  const prev = new Map<string, string>([[from, '']]);
  const queue = [from];
  while (queue.length) {
    const z = queue.shift()!;
    if (z === to) break;
    for (const n of zoneById.get(z)?.next ?? []) if (!prev.has(n)) (prev.set(n, z), queue.push(n));
  }
  if (!prev.has(to)) return [];
  const path: MybuxiZone[] = [];
  for (let z = to; z; z = prev.get(z)!) path.unshift(zoneById.get(z)!);
  return path;
}

/** Centimes for one adult over `zones` zones: the first zone, then each further one. */
export function zonePrice(price: { first: number; further: number }, zones: number): number {
  return zones <= 0 ? 0 : price.first + price.further * (zones - 1);
}

/** The single-ride fare of one adult between two stops, and the zones it counts. */
export function rideFare(from: MybuxiStop, to: MybuxiStop): { centimes: number; zones: MybuxiZone[] } {
  const zones = zonesBetween(from.zone, to.zone);
  return { centimes: zonePrice(GOTTHARD.tariff.single, Math.max(1, zones.length)), zones };
}
