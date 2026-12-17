import { readFileSync } from 'node:fs';
import { GOTTHARD, inSeason, mybuxiZone, nearestStop, type MybuxiStop } from '@pareto/osdm/mybuxi';

/**
 * A small dispatcher for mybuxi Gotthard (GTFS-Flex zone odv_31, run from mybuxi's virtual stops): four vans, seat capacity, pooling of rides
 * going the same way at about the same time, the service hours and booking horizon from the feed.
 * Drive times: road minutes between the stops, as Paths plans them; elsewhere the straight line × 1.4 at 45 km/h (no road network in the mock).
 */

export interface Zone {
  id: string; name: string; carrier: { ref: string; name: string };
  polygon: { type: 'Polygon'; coordinates: [number, number][][] };
  hours: { days: string; from: string; to: string }[];
  minNoticeMinutes: number; maxNoticeDays: number; bookingUrl: string; phone: string; source: string;
}

export const ZONE: Zone = JSON.parse(readFileSync(new URL('../../data/mybuxi-gotthard.json', import.meta.url), 'utf8')) as Zone;

export type Stop = MybuxiStop;

/**
 * mybuxi's virtual stops ("Haltepunkte", data/mybuxi/gotthard.json): a ride goes from one to another.
 * A place that is not a stop is taken to the nearest stop served that day, and the traveller walks.
 */
export const STOPS: Stop[] = GOTTHARD.stops;
const stop = (id: string) => STOPS.find((s) => s.id === id)!;
/** The stops of the stations, as the mock and its tests name them. */
export const STATION = {
  andermatt: stop('andermatt-bahnhofplatz-gleis-0-sportgeschaeft'),
  goeschenen: stop('goeschenen-bahnhof'),
  hospental: stop('hospental-bahnhof'),
  realp: stop('realp-bahnhof-mgb-autoverlad'),
  naetschen: stop('naetschen-bahnhof-mgb'),
  andermattDorf: stop('andermatt-gotthardstrasse-76-hotel-sonne-talmuseum-ursern'),
};
/** A walk to the stop longer than this: the place is not served. Metres (some 25 minutes). */
export const MAX_WALK_M = 2000;
/** Walking pace to the stop, m/min (4.5 km/h). */
export const WALK_M_PER_MIN = 75;

export interface Vehicle { id: string; name: string; plate: string; seats: number; depot: Stop }

export const VEHICLES: Vehicle[] = [
  { id: 'v1', name: 'Bus 1', plate: 'UR 12 401', seats: 7, depot: STATION.andermatt },
  { id: 'v2', name: 'Bus 2', plate: 'UR 12 402', seats: 7, depot: STATION.andermatt },
  { id: 'v3', name: 'Bus 3', plate: 'UR 12 403', seats: 7, depot: STATION.goeschenen },
  { id: 'v4', name: 'Bus 4', plate: 'UR 12 404', seats: 7, depot: STATION.realp },
];

export interface Point {
  name: string; lat: number; lon: number; stopId?: string; uic?: string;
  /** The fare zone of the stop. */
  zone?: string;
  /** Where the traveller asked to be picked up or dropped off, when it is not the stop: they walk. */
  asked?: { name: string; lat: number; lon: number; metres: number; minutes: number };
}

/**
 * The stop a place is taken to on the day of `at`: the place itself when it is a stop served then,
 * else the nearest stop served then, within {@link MAX_WALK_M}. Null: no stop that day, or too far.
 */
export function snap(p: Point, at: Date): Point | { refused: string } {
  const own = p.stopId ? STOPS.find((s) => s.id === p.stopId) : undefined;
  if (own) {
    const z = mybuxiZone(own.zone)!;
    if (!inSeason(z, at)) return { refused: `${own.name} is in the summer zone ${z.name}, served from ${dm(GOTTHARD.summerSeason.from)} to ${dm(GOTTHARD.summerSeason.to)}` };
    return stopPoint(own);
  }
  const near = nearestStop(p, at);
  if (!near || near.metres > MAX_WALK_M) return { refused: `${p.name} is too far from a mybuxi stop${near ? ` (${(near.metres / 1000).toFixed(1)} km to ${near.stop.name})` : ''}` };
  // At the stop already (Paths' ends are up to ~200 m off the stop): no walk.
  if (near.metres <= AT_STOP_KM * 1000) return stopPoint(near.stop);
  return { ...stopPoint(near.stop), asked: { name: p.name, lat: p.lat, lon: p.lon, metres: Math.round(near.metres), minutes: Math.max(1, Math.ceil((near.metres * 1.3) / WALK_M_PER_MIN)) } };
}
const dm = (md: string) => `${md.slice(3)}.${md.slice(0, 2)}.`;

export interface Ride {
  id: string;
  from: Point; to: Point;
  seats: number;
  /** Planned pickup and drop-off (ISO). */
  pickup: string; dropoff: string;
  windowStart: string; windowEnd: string;
  vehicleId: string;
  /** held = prebooked, booked = confirmed, background = someone else's seeded ride. */
  kind: 'held' | 'booked' | 'background';
  bookingId?: string;
  basketId?: string;
  /** Rides sharing the van. */
  poolId: string;
}

export const WINDOW_MIN = Number(process.env.ONDEMAND_WINDOW_MIN ?? 15);
const POOL_PICKUP_MIN = 10;

export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(s));
}
/**
 * Road minutes between the stations' stops, as Paths plans them: MOTIS's car time × 1.4 + 2 minutes to
 * pick up and drop off (packages/paths `shuttleRideMs`; MOTIS times of 17.12.2026, PR 274 reviews).
 * Andermatt–Göschenen as MOTIS gives it beside a train (300 s). The shop then shows the times Paths planned.
 * Keys: the places of ROAD_PLACE.
 */
const ROAD_MIN: Record<string, number> = {
  'andermatt|goeschenen': 9,
  'andermatt|realp': 15,
  'goeschenen|realp': 19,
  'goeschenen|hospental': 12,
  'hospental|realp': 11,
  'andermatt|naetschen': 8,
  'goeschenen|naetschen': 14,
  'andermatt-dorf|realp': 13,
  'hospental|naetschen': 12,
  'andermatt|hospental': 8,
};
/** The stops ROAD_MIN knows, by place (Andermatt's station has two stops next to it). */
const ROAD_PLACE: Record<string, string> = {
  'andermatt-bahnhofplatz-gleis-0-sportgeschaeft': 'andermatt',
  'andermatt-bahnhofstrasse': 'andermatt',
  'goeschenen-bahnhof': 'goeschenen',
  'hospental-bahnhof': 'hospental',
  'realp-bahnhof-mgb-autoverlad': 'realp',
  'naetschen-bahnhof-mgb': 'naetschen',
  'andermatt-gotthardstrasse-76-hotel-sonne-talmuseum-ursern': 'andermatt-dorf',
  'andermatt-kirchgasse-10-gemeindehaus-kath-kirche': 'andermatt-dorf',
};
/** A point this close to a stop drives as from the stop (the nearest): Paths' ends are up to ~200 m off. Km. */
export const AT_STOP_KM = 0.3;

/** The stop nearest a point, within {@link AT_STOP_KM}. */
export function stopNear(p: { lat: number; lon: number }): Stop | undefined {
  let best: Stop | undefined;
  for (const s of STOPS) if (haversineKm(s, p) <= AT_STOP_KM && (!best || haversineKm(s, p) < haversineKm(best, p))) best = s;
  return best;
}
const roadPlace = (p: { lat: number; lon: number; stopId?: string }) => {
  const s = (p.stopId ? STOPS.find((x) => x.id === p.stopId) : undefined) ?? stopNear(p);
  return s ? ROAD_PLACE[s.id] : undefined;
};

/**
 * Elsewhere: the straight line × 1.4 at 45 km/h, plus the Schöllenen (the gorge at about this
 * latitude), whose hairpins make the way half as long again as the straight line.
 */
const SCHOELLENEN_LAT = 46.65;
const SCHOELLENEN_EXTRA_MIN = 1;

export function driveMinutes(a: { lat: number; lon: number; stopId?: string }, b: { lat: number; lon: number; stopId?: string }): number {
  const sa = roadPlace(a);
  const sb = roadPlace(b);
  const known = sa && sb ? ROAD_MIN[[sa, sb].sort().join('|')] : undefined;
  if (known) return known;
  const gorge = (a.lat - SCHOELLENEN_LAT) * (b.lat - SCHOELLENEN_LAT) < 0 ? SCHOELLENEN_EXTRA_MIN : 0;
  return Math.max(3, Math.round((haversineKm(a, b) * 1.4 * 60) / 45) + 1 + gorge);
}

export function inZone(p: { lat: number; lon: number }): boolean {
  const ring = ZONE.polygon.coordinates[0]!;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if ((yi > p.lat) !== (yj > p.lat) && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const zurich = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { wd: g('weekday'), min: Number(g('hour')) * 60 + Number(g('minute')) };
};

/** Service hours from the feed: 06:00 to 01:00, Fri/Sat nights to 02:00 (the night belongs to the day before). */
export function inService(d: Date): boolean {
  const { wd, min } = zurich(d);
  if (min >= 6 * 60) return true;
  const prev = ({ Mon: 'Sun', Tue: 'Mon', Wed: 'Tue', Thu: 'Wed', Fri: 'Thu', Sat: 'Fri', Sun: 'Sat' } as Record<string, string>)[wd]!;
  const end = prev === 'Fri' || prev === 'Sat' ? 120 : 60;
  return min < end;
}

export interface Option {
  pickup: Date; dropoff: Date; windowStart: Date; windowEnd: Date;
  vehicle: Vehicle; poolId: string; pooledWith: Ride[];
  /** Minutes later than asked. */
  shiftMin: number;
}

export class Dispatcher {
  rides: Ride[] = [];
  private seq = 0;

  reset(seed = true): void {
    this.rides = [];
    if (seed) this.seed();
  }

  /** Some rides of other people over the next two days, so the vans are not empty. */
  private seed(): void {
    const base = new Date();
    base.setUTCHours(base.getUTCHours() + 1, 0, 0, 0);
    const S = [STATION.goeschenen, STATION.andermatt, STATION.realp, STATION.hospental, STATION.naetschen];
    const plan: [number, number, number, number][] = [
      // hours from now, from stop, to stop (S), seats
      [1, 0, 1, 2], [2, 1, 2, 1], [3, 2, 1, 3], [5, 1, 3, 2], [7, 3, 1, 1], [20, 0, 1, 4], [22, 1, 2, 2], [24, 1, 4, 3], [26, 2, 0, 2], [28, 1, 3, 1],
    ];
    for (const [h, a, b, seats] of plan) {
      const t = new Date(base.getTime() + h * 3600_000 + (h % 3) * 17 * 60_000);
      if (!inService(t)) continue;
      const o = this.options(stopPoint(S[a]!), stopPoint(S[b]!), t, seats, { allowSoon: true })[0];
      if (o) this.place(o, stopPoint(S[a]!), stopPoint(S[b]!), seats, 'background');
    }
  }

  private busy(v: Vehicle, ride: Pick<Ride, 'pickup' | 'dropoff' | 'from' | 'to'>): [number, number] {
    const start = Date.parse(ride.pickup) - driveMinutes(v.depot, ride.from) * 60_000;
    return [start, Date.parse(ride.dropoff) + 5 * 60_000];
  }

  /**
   * Feasible pickups at or after `t`: the asked time first, then the next runs 12 minutes apart.
   * full = the asked time counts as full (fault switch), so the next run is proposed.
   */
  options(from: Point, to: Point, t: Date, seats: number, o: { full?: boolean; max?: number; allowSoon?: boolean; ignoreRide?: string } = {}): Option[] {
    const out: Option[] = [];
    const now = Date.now();
    const drive = driveMinutes(from, to);
    for (let k = 0; k < 16 && out.length < (o.max ?? 3); k++) {
      const pickup = new Date(t.getTime() + k * 12 * 60_000);
      if (!o.allowSoon && pickup.getTime() < now + ZONE.minNoticeMinutes * 60_000) continue;
      if (pickup.getTime() > now + ZONE.maxNoticeDays * 86400_000) break;
      if (!inService(pickup)) continue;
      if (o.full && k === 0) continue;
      if (out.length && pickup.getTime() - out[out.length - 1]!.pickup.getTime() < 12 * 60_000) continue;
      const dropoff = new Date(pickup.getTime() + drive * 60_000);
      // Never before the time asked: after a train, the van cannot come before the traveller is there.
      const ws = new Date(Math.max(t.getTime(), pickup.getTime() - WINDOW_MIN * 60_000));
      const we = new Date(pickup.getTime() + WINDOW_MIN * 60_000);
      const found = this.fit(from, to, pickup, dropoff, seats, o.ignoreRide);
      if (found) out.push({ pickup, dropoff, windowStart: ws, windowEnd: we, vehicle: found.vehicle, poolId: found.poolId, pooledWith: found.pooledWith, shiftMin: Math.round((pickup.getTime() - t.getTime()) / 60_000) });
    }
    return out;
  }

  private fit(from: Point, to: Point, pickup: Date, dropoff: Date, seats: number, ignore?: string): { vehicle: Vehicle; poolId: string; pooledWith: Ride[] } | null {
    const live = this.rides.filter((r) => r.id !== ignore);
    // Pool with a ride going the same way at about the same time.
    const pools = new Map<string, Ride[]>();
    for (const r of live) pools.set(r.poolId, [...(pools.get(r.poolId) ?? []), r]);
    for (const [poolId, group] of pools) {
      const r0 = group[0]!;
      const v = VEHICLES.find((x) => x.id === r0.vehicleId)!;
      const used = group.reduce((s, r) => s + r.seats, 0);
      if (used + seats > v.seats) continue;
      if (Math.abs(Date.parse(r0.pickup) - pickup.getTime()) > POOL_PICKUP_MIN * 60_000) continue;
      if (haversineKm(r0.from, from) > 1.5 || haversineKm(r0.to, to) > 2.5) continue;
      return { vehicle: v, poolId, pooledWith: group };
    }
    // Else a van that is free for the whole ride.
    for (const v of VEHICLES) {
      const [s, e] = this.busy(v, { pickup: pickup.toISOString(), dropoff: dropoff.toISOString(), from, to });
      const clash = live.some((r) => r.vehicleId === v.id && (() => { const [a, b] = this.busy(v, r); return a < e && s < b; })());
      if (!clash) return { vehicle: v, poolId: `pool_${++this.seq}`, pooledWith: [] };
    }
    return null;
  }

  place(o: Option, from: Point, to: Point, seats: number, kind: Ride['kind'], extra: Partial<Ride> = {}): Ride {
    const r: Ride = {
      id: `ride_${++this.seq}`, from, to, seats, pickup: o.pickup.toISOString(), dropoff: o.dropoff.toISOString(),
      windowStart: o.windowStart.toISOString(), windowEnd: o.windowEnd.toISOString(), vehicleId: o.vehicle.id, kind, poolId: o.poolId, ...extra,
    };
    this.rides.push(r);
    return r;
  }

  remove(id: string): void { this.rides = this.rides.filter((r) => r.id !== id); }

  /** Where each van is now: on a ride being played, else at its depot or its last drop-off. */
  vehiclePositions(override: Map<string, { lat: number; lon: number }>): { vehicle: Vehicle; lat: number; lon: number; rides: number }[] {
    const now = Date.now();
    return VEHICLES.map((v) => {
      const pos = override.get(v.id);
      const last = this.rides.filter((r) => r.vehicleId === v.id && Date.parse(r.dropoff) <= now).sort((a, b) => Date.parse(b.dropoff) - Date.parse(a.dropoff))[0];
      const p = pos ?? (last ? last.to : v.depot);
      return { vehicle: v, lat: p.lat, lon: p.lon, rides: this.rides.filter((r) => r.vehicleId === v.id).length };
    });
  }
}

export function stopPoint(s: Stop): Point {
  return { name: s.name, lat: s.lat, lon: s.lon, stopId: s.id, zone: s.zone, ...(s.uic ? { uic: s.uic } : {}) };
}
