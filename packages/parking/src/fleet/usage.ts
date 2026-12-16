/**
 * F2: what a pool vehicle booking costs the cost centre, and how much of the working hours a vehicle
 * was booked (the fleet calendar's and the report's "booked %").
 */
import type { Chf, FleetBooking, FleetVehicle, FleetVehicleKind, FleetVehicleShape, IsoDate, TravelPolicy } from '../types.js';
import { clockOf, dateOf, eachDate, isWeekend, toMin } from '../engine/dates.js';
import { holds, MIN, ms } from './availability.js';

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Km driven on a returned booking (odometer at return minus at check-out); null before. */
export function kmDriven(b: FleetBooking): number | null {
  if (!b.checkOut || !b.returned) return null;
  return Math.max(0, b.returned.odometerKm - b.checkOut.odometerKm);
}

/** Internal charge of a booking: km x per km + hours booked x per hour. `km`: estimate before return. */
export function internalCharge(b: FleetBooking, v: Pick<FleetVehicle, 'internalPrice'>, km?: number): Chf {
  const driven = kmDriven(b) ?? km ?? 0;
  const hours = (ms(b.to) - ms(b.from)) / (60 * MIN);
  return round2(driven * v.internalPrice.perKmChf + hours * (v.internalPrice.perHourChf ?? 0));
}

/** Local minutes since midnight and the local date of an ISO date-time with offset. */
const localOf = (t: string) => ({ date: dateOf(t), min: toMin(clockOf(t)) });

/**
 * Share of working hours (weekdays, `policy.fleet.dayFrom`-`dayTo`) the vehicle was booked between
 * two dates, inclusive, %. `isWorkingDay` overrides the weekday rule (holidays).
 */
export function bookedPct(vehicleId: string, bookings: readonly FleetBooking[], from: IsoDate, to: IsoDate, policy: TravelPolicy, isWorkingDay: (d: IsoDate) => boolean = (d) => !isWeekend(d)): number {
  const dayFrom = toMin(policy.fleet.dayFrom);
  const dayTo = toMin(policy.fleet.dayTo);
  const days = eachDate(from, to).filter(isWorkingDay);
  if (!days.length || dayTo <= dayFrom) return 0;
  const set = new Set(days);
  let booked = 0;
  for (const b of bookings) {
    if (b.vehicleId !== vehicleId || !holds(b)) continue;
    const s = localOf(b.from);
    const e = localOf(b.returned?.at ?? b.to);
    for (const d of eachDate(s.date, e.date)) {
      if (!set.has(d)) continue;
      const a = d === s.date ? Math.max(s.min, dayFrom) : dayFrom;
      const z = d === e.date ? Math.min(e.min, dayTo) : dayTo;
      if (z > a) booked += z - a;
    }
  }
  return Math.min(100, Math.round((booked / (days.length * (dayTo - dayFrom))) * 100));
}

/** Fleet screens: the shape of a vehicle (an electric car is a car). */
export function shapeOf(kind: FleetVehicleKind): FleetVehicleShape {
  return kind === 'ev' ? 'car' : kind;
}

/** Fleet screens: the EV tag. Cars and vans only (every e-bike is electric, the tag would say nothing). */
export function isElectric(v: Pick<FleetVehicle, 'kind' | 'energy'>): boolean {
  if (v.kind === 'ebike' || v.kind === 'cargoBike') return false;
  return v.energy ? v.energy === 'electric' : v.kind === 'ev';
}

/** Bikes are measured in trips a working day, cars and vans in share of working hours. */
export const measureOf = (shape: FleetVehicleShape): 'hours' | 'trips' => (shape === 'ebike' || shape === 'cargoBike' ? 'trips' : 'hours');

/** One vehicle's use over a period, against its shape's target. */
export interface VehicleUse {
  measure: 'hours' | 'trips';
  /** % of working hours (hours) or trips a working day (trips, 2 decimals). */
  value: number;
  /** The shape's target in the same unit; absent when the company sets none. */
  target?: number;
  /** Under the target. */
  low: boolean;
  /** Bookings that held the vehicle, started in the period. */
  trips: number;
  bookedPct: number;
}

/** Working days between two dates, inclusive. */
export function workingDays(from: IsoDate, to: IsoDate, isWorkingDay: (d: IsoDate) => boolean = (d) => !isWeekend(d)): number {
  return to < from ? 0 : eachDate(from, to).filter(isWorkingDay).length;
}

/** Use of a vehicle between two dates (inclusive), against `policy.fleet.usageTarget`. */
export function usageOf(v: Pick<FleetVehicle, 'id' | 'kind'>, bookings: readonly FleetBooking[], from: IsoDate, to: IsoDate, policy: TravelPolicy, isWorkingDay: (d: IsoDate) => boolean = (d) => !isWeekend(d)): VehicleUse {
  const shape = shapeOf(v.kind);
  const measure = measureOf(shape);
  const trips = bookings.filter((b) => b.vehicleId === v.id && holds(b) && dateOf(b.from) >= from && dateOf(b.from) <= to).length;
  const pct = bookedPct(v.id, bookings, from, to, policy, isWorkingDay);
  const days = workingDays(from, to, isWorkingDay);
  const value = measure === 'hours' ? pct : days ? round2(trips / days) : 0;
  const target = policy.fleet.usageTarget?.[shape];
  return { measure, value, ...(target !== undefined ? { target } : {}), low: target !== undefined && value < target, trips, bookedPct: pct };
}
