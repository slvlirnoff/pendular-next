/**
 * F2: when a pool vehicle is free. A vehicle is busy during each live booking plus the buffer after
 * it (charging, cleaning: `TravelPolicy.fleet.bufferMin` per kind), and during each applied block.
 * Times are ISO date-times with an offset; they are compared as instants (`Date.parse`), never stored
 * as Date objects. Pure: the API and the fixture API pass the same `FleetState`.
 */
import type { DamageReport, FleetBooking, FleetBookingId, FleetCategoryId, FleetVehicle, FleetVehicleKind, IsoDateTime, TravelPolicy, VehicleBlock, VehicleBlockId } from '../types.js';

/** What the fleet rules read. */
export interface FleetState {
  vehicles: readonly FleetVehicle[];
  bookings: readonly FleetBooking[];
  blocks: readonly VehicleBlock[];
  policy: TravelPolicy;
  /**
   * Fleet screens (Q9): damage reports. An open report that blocks the car and has no applied block
   * yet holds the vehicle from when it was reported: no new booking until the desk decides.
   */
  damage?: readonly Pick<DamageReport, 'vehicleId' | 'at' | 'severity' | 'status' | 'blockId' | 'id'>[];
}

export interface Window {
  from: IsoDateTime;
  to: IsoDateTime;
}

/** One busy span of a vehicle. `until` includes the buffer after a booking. */
export interface Busy {
  kind: 'booking' | 'block' | 'damage';
  id: string;
  from: number;
  until: number;
}

export const MIN = 60_000;
export const ms = (t: IsoDateTime): number => {
  const v = Date.parse(t);
  if (Number.isNaN(v)) throw new Error(`not a date-time: ${t}`);
  return v;
};

/** Bookings that hold the vehicle: not cancelled and not a no-show. A returned booking held it until its return. */
export function holds(b: FleetBooking): boolean {
  return b.status === 'confirmed' || b.status === 'out' || b.status === 'returned';
}

/**
 * Bookings nobody took out by their end: they can no longer be picked up, so they close as no-shows
 * ("Not picked up" for the person, counted on the vehicle page). Runs when the clock moves.
 */
export function noShowsDue(bookings: readonly FleetBooking[], now: IsoDateTime): FleetBooking[] {
  const t = ms(now);
  return bookings.filter((b) => b.status === 'confirmed' && ms(b.to) < t);
}

/** Minutes blocked after a booking of this kind. */
export function bufferMin(kind: FleetVehicleKind, policy: TravelPolicy): number {
  return policy.fleet.bufferMin[kind] ?? 0;
}

/** When a booking really ends: its return when returned (early or late), else its planned end. */
export function bookingEnd(b: FleetBooking): number {
  return b.returned ? ms(b.returned.at) : ms(b.to);
}

/** Every busy span of a vehicle, sorted. A block with no end runs forever. */
export function busyOf(v: FleetVehicle, s: FleetState, skip: { bookingId?: FleetBookingId; blockId?: VehicleBlockId } = {}): Busy[] {
  const buf = bufferMin(v.kind, s.policy) * MIN;
  const out: Busy[] = [];
  for (const b of s.bookings) {
    if (b.vehicleId !== v.id || !holds(b) || b.id === skip.bookingId) continue;
    out.push({ kind: 'booking', id: b.id, from: ms(b.from), until: bookingEnd(b) + buf });
  }
  for (const k of s.blocks) {
    if (k.vehicleId !== v.id || k.status !== 'applied' || k.id === skip.blockId) continue;
    out.push({ kind: 'block', id: k.id, from: ms(k.from), until: k.to ? ms(k.to) : Number.POSITIVE_INFINITY });
  }
  for (const d of s.damage ?? []) {
    if (d.vehicleId !== v.id || !stopsBookings(d, s.blocks)) continue;
    out.push({ kind: 'damage', id: d.id, from: ms(d.at), until: Number.POSITIVE_INFINITY });
  }
  return out.sort((a, b) => a.from - b.from || a.until - b.until);
}

/** Q9: an open damage report that blocks the car stops new bookings until a block is applied (or it is closed). */
export function stopsBookings(d: Pick<DamageReport, 'severity' | 'status' | 'blockId'>, blocks: readonly Pick<VehicleBlock, 'id' | 'status'>[]): boolean {
  if (d.severity !== 'blocks' || d.status !== 'open') return false;
  return !d.blockId || !blocks.some((b) => b.id === d.blockId && b.status === 'applied');
}

/** The spans that overlap a window (the window also needs the vehicle's buffer after it). */
export function clashesOf(v: FleetVehicle, w: Window, s: FleetState, skip: { bookingId?: FleetBookingId; blockId?: VehicleBlockId } = {}): Busy[] {
  const from = ms(w.from);
  const until = ms(w.to) + bufferMin(v.kind, s.policy) * MIN;
  return busyOf(v, s, skip).filter((x) => x.from < until && x.until > from);
}

export function isFree(v: FleetVehicle, w: Window, s: FleetState, skip: { bookingId?: FleetBookingId; blockId?: VehicleBlockId } = {}): boolean {
  return v.status === 'active' && clashesOf(v, w, s, skip).length === 0;
}

/** Why a window cannot be booked for this kind (shortest booking, longest, order); null when fine. */
export function windowProblem(w: Window, kind: FleetVehicleKind, policy: TravelPolicy): string | null {
  const from = ms(w.from);
  const to = ms(w.to);
  if (to <= from) return 'The end must be after the start';
  const min = policy.fleet.minBookingMin[kind] ?? 0;
  if (to - from < min * MIN) return `A booking of this vehicle is at least ${min} min`;
  if (to - from > policy.fleet.maxBookingDays * 24 * 60 * MIN) return `A booking is at most ${policy.fleet.maxBookingDays} days`;
  return null;
}

/** Pick-up and return around a trip: the trip's times plus the handover each side. */
export function aroundTrip(w: Window, policy: TravelPolicy): Window {
  const h = policy.fleet.handoverMin * MIN;
  return { from: shift(w.from, -h), to: shift(w.to, h) };
}

/** Moves an ISO date-time by `delta` ms, keeping its offset. */
export function shift(t: IsoDateTime, delta: number): IsoDateTime {
  const m = /([+-]\d{2}:\d{2}|Z)$/.exec(t);
  const off = m ? m[1]! : 'Z';
  const offMin = off === 'Z' ? 0 : (off[0] === '-' ? -1 : 1) * (Number(off.slice(1, 3)) * 60 + Number(off.slice(4, 6)));
  const local = new Date(ms(t) + delta + offMin * MIN);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${local.getUTCFullYear()}-${p(local.getUTCMonth() + 1)}-${p(local.getUTCDate())}T${p(local.getUTCHours())}:${p(local.getUTCMinutes())}:00${off}`;
}

export interface Preference {
  carParkId?: string;
  siteId?: string;
  vehicleId?: string;
}

/**
 * Free vehicles of a category for a window, best first: the one asked for, then the same car park,
 * then the same site, then the fullest battery or tank, then the lowest odometer (spread the km).
 */
export function freeVehicles(categoryId: FleetCategoryId, w: Window, s: FleetState, pref: Preference = {}, skip: { bookingId?: FleetBookingId; blockId?: VehicleBlockId } = {}): FleetVehicle[] {
  const score = (v: FleetVehicle) => [v.id === pref.vehicleId ? 0 : 1, v.carParkId === pref.carParkId ? 0 : 1, v.siteId === pref.siteId ? 0 : 1, -(v.energyPct ?? 0), v.odometerKm];
  return s.vehicles
    .filter((v) => v.categoryId === categoryId && isFree(v, w, s, skip))
    .sort((a, b) => {
      const x = score(a);
      const y = score(b);
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
      return a.id.localeCompare(b.id);
    });
}

/** The vehicle the system assigns for a booking of a category, or null when none is free. */
export function assignVehicle(categoryId: FleetCategoryId, w: Window, s: FleetState, pref: Preference = {}): FleetVehicle | null {
  return freeVehicles(categoryId, w, s, pref)[0] ?? null;
}

/** Free count per category for a window (the trip search shows "2 of 3 cars free"). */
export function freeByCategory(w: Window, s: FleetState, pref: Preference = {}): Map<FleetCategoryId, { free: number; of: number }> {
  const out = new Map<FleetCategoryId, { free: number; of: number }>();
  for (const v of s.vehicles) {
    if (v.status !== 'active') continue;
    if (pref.siteId && v.siteId !== pref.siteId) continue;
    const c = out.get(v.categoryId) ?? { free: 0, of: 0 };
    c.of++;
    if (isFree(v, w, s)) c.free++;
    out.set(v.categoryId, c);
  }
  return out;
}

/**
 * The latest end a booking can be extended to on the same vehicle: just before the next busy span
 * (minus this booking's buffer), capped by the longest booking. Null when it cannot be extended.
 */
export function extendUntil(b: FleetBooking, s: FleetState): IsoDateTime | null {
  const v = s.vehicles.find((x) => x.id === b.vehicleId);
  if (!v || !holds(b) || b.status === 'returned') return null;
  const end = ms(b.to);
  const buf = bufferMin(v.kind, s.policy) * MIN;
  const next = busyOf(v, s, { bookingId: b.id }).find((x) => x.until > end);
  const cap = ms(b.from) + s.policy.fleet.maxBookingDays * 24 * 60 * MIN;
  const until = Math.min(next ? next.from - buf : Number.POSITIVE_INFINITY, cap);
  if (until <= end) return null;
  return shift(b.to, until - end);
}

/** Whole minutes between two date-times. */
export function minutesBetween(a: IsoDateTime, b: IsoDateTime): number {
  return Math.round((ms(b) - ms(a)) / MIN);
}
