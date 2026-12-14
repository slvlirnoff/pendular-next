/**
 * F6: one builder for a pool vehicle booking as a screen shows it (E9 "Your pool car", and the
 * desk's GET /api/fleet/bookings/:id). The employee never sees who else booked the vehicle: the
 * last return says only km, battery and whether damage was reported (T14).
 */
import type { CompanyConfig, Employee, FleetBooking, FleetVehicle, IsoDateTime, TextRef } from '../types.js';
import { KEY_WINDOW_AFTER_MIN, licenceCheckDue } from '../fleet/licence.js';
import { travelPolicyOf } from '../config.js';
import { extendUntil, MIN, ms, shift, type FleetState } from '../fleet/availability.js';
import type { FleetBookingView } from './fleet.js';

export interface FleetViewCtx {
  state: FleetState;
  config: Pick<CompanyConfig, 'travel' | 'workdays' | 'holidayCalendar' | 'timezone'>;
  /** The driver, for the licence check at pick-up (absent: no check shown). */
  employee?(id: string): Pick<Employee, 'licence'> | undefined;
  now: IsoDateTime;
  carParkName(id: string): string;
  /** The trip the booking serves: its place label. */
  tripLabel?(tripId: string): string | undefined;
  /** The trip waits for the desk's approval: no check-out yet. */
  approvalPending?(tripId: string): boolean;
  /** The desk sees the key code at any time; the employee from the day before pick-up. */
  forDesk?: boolean;
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** The key box code of a booking: 4 digits, made from the booking (no lock service in the demo). */
export function keyCodeOf(bookingId: string): string {
  return String(1000 + (hash(`key:${bookingId}`) % 9000));
}

/** "Lausanne HQ garage, space F2" (keys `travel.where.*`). */
export function whereTextOf(v: Pick<FleetVehicle, 'space' | 'kind'>, carParkName: string): TextRef {
  if (!v.space) return { key: 'travel.where.carPark', fallback: carParkName, params: { carPark: carParkName } };
  const rack = /^rack/i.test(v.space);
  return rack ? { key: 'travel.where.rack', fallback: `${carParkName}, bike ${v.space}`, params: { carPark: carParkName, space: v.space.replace(/^rack\s*/i, '') } } : { key: 'travel.where.space', fallback: `${carParkName}, space ${v.space}`, params: { carPark: carParkName, space: v.space } };
}

const RETURN_TEXT: Record<FleetVehicle['kind'], string> = {
  ev: 'On return: odometer, battery, plug it in, key back in the box.',
  car: 'On return: odometer, fuel, key back in the box.',
  van: 'On return: odometer, battery or fuel, key back in the box.',
  ebike: 'On return: battery, lock it at the rack, charge it, key back in the box.',
  cargoBike: 'On return: battery, lock it at the rack, charge it, key back in the box.',
};

export function fleetBookingView(b: FleetBooking, c: FleetViewCtx): FleetBookingView | null {
  const vehicle = c.state.vehicles.find((v) => v.id === b.vehicleId);
  if (!vehicle) return null;
  const policy = travelPolicyOf(c.config);
  const category = policy.categories.find((x) => x.id === b.categoryId) ?? policy.categories.find((x) => x.id === vehicle.categoryId) ?? { id: b.categoryId, label: { fr: b.categoryId, en: b.categoryId }, kind: vehicle.kind };
  const carParkName = c.carParkName(b.carParkId);
  const now = ms(c.now);
  const from = ms(b.from);
  const to = ms(b.to);
  const live = b.status === 'confirmed' || b.status === 'out';
  // Licence check at pick-up (Cyprien 14 Dec): until the desk has seen the driver's licence, no code and no check-out.
  const check = b.status === 'confirmed' && c.employee ? licenceCheckDue(c.employee(b.employeeId), vehicle, b, c.config, c.now) : null;
  // The key code: valid 15 min before pick-up to 45 min after; shown to the person from the day before.
  const codeValid = { from: shift(b.from, -15 * MIN), to: shift(b.from, KEY_WINDOW_AFTER_MIN * MIN) };
  const showCode = live && !check && (c.forDesk || now >= from - 24 * 60 * MIN);
  const keyKind = vehicle.keys.kind;
  const keys: FleetBookingView['keys'] = {
    text: { key: `travel.keys.${keyKind}`, fallback: vehicle.keys.where?.en ?? (keyKind === 'reception' ? 'Key at reception' : keyKind === 'digital' ? 'Key in the app' : 'Key box'), ...(vehicle.keys.box ? { params: { box: vehicle.keys.box } } : {}) },
    ...(showCode && keyKind === 'keyBox' ? { code: keyCodeOf(b.id), codeValid } : {}),
  };
  // The vehicle's last return before this booking (no name: T14).
  const prev = c.state.bookings
    .filter((x) => x.vehicleId === b.vehicleId && x.id !== b.id && x.returned && ms(x.returned.at) <= Math.max(from, now))
    .sort((x, y) => ms(y.returned!.at) - ms(x.returned!.at))[0];
  const lastReturn = prev?.returned ? { at: prev.returned.at, odometerKm: prev.returned.odometerKm, ...(prev.returned.energyPct !== undefined ? { energyPct: prev.returned.energyPct } : {}), damage: !!prev.damageIds?.length } : undefined;
  const pending = !!(b.tripId && c.approvalPending?.(b.tripId));
  const until = live ? extendUntil(b, c.state) : null;
  const returnedAt = b.returned ? ms(b.returned.at) : null;
  const can = {
    checkOut: b.status === 'confirmed' && !pending && !check && now >= from - 60 * MIN && now <= to,
    return: b.status === 'out',
    extend: live && !!until && ms(until) > to,
    cancel: b.status === 'confirmed' && now < to,
    reportDamage: live || (b.status === 'returned' && returnedAt !== null && now - returnedAt <= 24 * 60 * MIN),
  };
  const toLabel = b.tripId ? c.tripLabel?.(b.tripId) : undefined;
  return {
    booking: b,
    vehicle,
    category,
    carParkName,
    whereText: whereTextOf(vehicle, carParkName),
    keys,
    ...(check ? { licenceCheck: { reason: check.reason, need: check.need, dueBy: check.dueBy, late: check.late } } : {}),
    ...(lastReturn ? { lastReturn } : {}),
    can,
    ...(until && ms(until) > to ? { extendUntil: until } : {}),
    ...(b.tripId && toLabel ? { trip: { id: b.tripId, toLabel } } : {}),
    returnText: { key: `travel.return.${vehicle.kind}`, fallback: RETURN_TEXT[vehicle.kind] },
  };
}
