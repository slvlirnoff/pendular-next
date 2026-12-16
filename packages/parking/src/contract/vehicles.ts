/**
 * Declared vehicles and request wishes (K3), one implementation for the parking API and the
 * fixture API (`?mock=1`), so both refuse and store the same.
 *
 * - `PUT /api/me/vehicles` replaces the employee's list. A vehicle whose plate and kind did not
 *   change keeps the desk's check (`checkedAt`); a new or changed one is unchecked again.
 * - A request's needs and wishes (K0) are cleaned against the offer and the vehicles: the EV wish
 *   only counts with an EV or PHEV declared, car parks only from the offer.
 */
import type { CreateRequestBody, VehiclesBody } from './dto.js';
import type { Employee, IsoDate, Offer, OfferType, ParkingRequest, RequestNeeds, RequestStatus, RequestWishes, Vehicle, VehicleKind } from '../types.js';

export const VEHICLE_KINDS: VehicleKind[] = ['car', 'ev', 'phev', 'motorbike'];
/**
 * At most one car (car, EV or plug-in hybrid) and one motorbike per person (Cyprien, 10 Dec): the
 * gate list holds one plate per permit, so it must be clear which car that is.
 */
export const MAX_VEHICLES = 2;

/** "vd  482117" → "VD 482117": the canton, a space, the rest as typed with single spaces. */
export const normalPlate = (p: string): string => p.trim().toUpperCase().replace(/^([A-Z]{2})\s*/, '$1 ').replace(/\s+/g, ' ');

/** A Swiss plate: canton (2 letters) and 1 to 6 digits, spaces ignored. */
export const isPlate = (p: string): boolean => /^[A-Z]{2}\d{1,6}$/.test(p.replace(/\s+/g, '').toUpperCase());

/** Default seats including the driver. */
export const seatsOf = (v: Pick<Vehicle, 'kind' | 'seats'>): number => v.seats ?? (v.kind === 'motorbike' ? 2 : 5);

/** Whether the person drives an EV or a plug-in hybrid (the EV wish is shown only then). */
export const hasEv = (e: Pick<Employee, 'vehicles'>): boolean => (e.vehicles ?? []).some((v) => v.kind === 'ev' || v.kind === 'phev');

/** Offers that park a car (a carpool permit is the driver's car). */
export const CAR_OFFER_TYPES: OfferType[] = ['yearlyPermit', 'monthlyPermit', 'temporaryPermit', 'occasional', 'carpool'];
/** A request still being decided. */
export const PENDING_STATUSES: RequestStatus[] = ['submitted', 'needsCheck', 'waitlisted'];
/** A car, EV or plug-in hybrid: anything but a motorbike. */
export const isCar = (v: Pick<Vehicle, 'kind'>): boolean => v.kind !== 'motorbike';

/** B3 (QW3): a car for some days only (`from`–`until`), e.g. a partner's car this week. */
export const isTemporary = (v: Pick<Vehicle, 'from' | 'until'>): boolean => !!(v.from || v.until);

/** B3 (QW3): at most this many temporary cars on the list at once. */
export const MAX_TEMPORARY = 3;

/** B3 (QW3): the person's usual car (not a temporary one). */
export const usualCar = (vs: readonly Vehicle[] | undefined): Vehicle | undefined => (vs ?? []).find((v) => isCar(v) && !isTemporary(v));

/** B3 (QW3): the temporary car that runs on a day, if any. */
export const temporaryCarOn = (vs: readonly Vehicle[] | undefined, date: IsoDate): Vehicle | undefined =>
  (vs ?? []).find((v) => isCar(v) && isTemporary(v) && (v.from ?? date) <= date && date <= (v.until ?? date));

/** B3 (QW3): the car a person comes with on a day (one car a day): a temporary one that day, else the usual one. */
export const carPlateOn = (e: Pick<Employee, 'vehicles'>, date: IsoDate): string | undefined => (temporaryCarOn(e.vehicles, date) ?? usualCar(e.vehicles))?.plate;

/**
 * Whether the person has a car parking request still being decided: then their last car cannot
 * be deleted (Cyprien, 10 Dec), the round or the desk would have no plate to work with.
 */
export function pendingCarRequest(requests: Pick<ParkingRequest, 'employeeId' | 'offerId' | 'status'>[], offers: Pick<Offer, 'id' | 'type'>[], employeeId: string): boolean {
  const car = new Set(offers.filter((o) => CAR_OFFER_TYPES.includes(o.type)).map((o) => o.id));
  return requests.some((r) => r.employeeId === employeeId && car.has(r.offerId) && PENDING_STATUSES.includes(r.status));
}

/** What is wrong with a vehicles list, in English (the API's 400 message); empty when it can be saved. */
export function vehiclesProblems(e: Employee, body: VehiclesBody | undefined, pendingCar = false, today?: IsoDate): string[] {
  const list = body?.vehicles;
  if (!Array.isArray(list)) return ['vehicles is a list'];
  const out: string[] = [];
  // B3 (QW3): one usual car; temporary cars have dates, never overlap (one car a day at the gate).
  if (list.filter((v) => v && v.kind !== 'motorbike' && !isTemporary(v)).length > 1) out.push('One car at most: the gate knows one plate per person (add a second car with From and Until dates)');
  const temp = list.filter((v) => v && isTemporary(v));
  if (temp.length > MAX_TEMPORARY) out.push(`${MAX_TEMPORARY} temporary cars at most`);
  for (const v of temp) {
    const p = typeof v.plate === 'string' ? v.plate : '(empty)';
    if (v.kind === 'motorbike') out.push(`A temporary vehicle is a car (${p})`);
    if (!v.from || !v.until || !/^\d{4}-\d{2}-\d{2}$/.test(v.from) || !/^\d{4}-\d{2}-\d{2}$/.test(v.until)) out.push(`A temporary car needs From and Until dates (${p})`);
    else if (v.until < v.from) out.push(`Until is before From (${p})`);
    else if (today && v.until < today) out.push(`Until is in the past (${p})`);
  }
  for (const [i, a] of temp.entries())
    for (const b of temp.slice(i + 1)) if (a.from && a.until && b.from && b.until && a.from <= b.until && b.from <= a.until) out.push(`Two temporary cars on the same days (${a.plate}, ${b.plate}): one car a day`);
  if (list.filter((v) => v && v.kind === 'motorbike').length > 1) out.push('One motorbike at most');
  const seen = new Set<string>();
  for (const v of list) {
    if (!v || typeof v.plate !== 'string' || !isPlate(v.plate)) {
      out.push(`${v?.plate || '(empty)'} is not a plate (canton and digits, e.g. VD 123456)`);
      continue;
    }
    const p = normalPlate(v.plate);
    if (seen.has(p)) out.push(`${p} is listed twice`);
    seen.add(p);
    if (!VEHICLE_KINDS.includes(v.kind)) out.push(`kind is car, ev, phev or motorbike (${p})`);
    if (v.seats !== undefined && (!Number.isInteger(v.seats) || v.seats < 1 || v.seats > 9)) out.push(`seats is 1 to 9 (${p})`);
  }
  // The last car cannot go while a car parking request is being decided.
  if (pendingCar && (e.vehicles ?? []).some(isCar) && !list.some((v) => v && VEHICLE_KINDS.includes(v.kind) && isCar(v) && !isTemporary(v))) out.push('Keep at least one car while a parking request is being decided');
  // The car a carpool driver drives cannot go while they are opted in with it.
  const cp = e.carpool;
  if (cp?.optedIn && cp.plate && cp.role !== 'passenger' && !seen.has(normalPlate(cp.plate))) out.push(`${cp.plate} is the car of your carpool profile: pick another car there first`);
  return out;
}

/**
 * The plate of a motorbike day ticket: the one typed in the form (added to the vehicles as a
 * motorbike when it is new, as the parking and carpool forms offer), else the declared motorbike.
 */
export function motorbikePlate(e: Pick<Employee, 'vehicles'>, typed: string | undefined): { plate: string; vehicles?: Vehicle[] } | 'noMotorbike' | 'notAPlate' | 'isCar' {
  const vs = e.vehicles ?? [];
  if (!typed?.trim()) {
    const bike = vs.find((v) => v.kind === 'motorbike');
    return bike ? { plate: bike.plate } : 'noMotorbike';
  }
  if (!isPlate(typed)) return 'notAPlate';
  const plate = normalPlate(typed);
  const same = vs.find((v) => normalPlate(v.plate) === plate);
  if (same) return same.kind === 'motorbike' ? { plate } : 'isCar';
  // One motorbike per person: a new plate replaces the one declared.
  return { plate, vehicles: [...vs.filter((v) => v.kind !== 'motorbike'), { plate, kind: 'motorbike' }] };
}

/** The new list: plates written one way, the desk's check kept where nothing changed. */
export function vehiclesAfter(e: Employee, body: VehiclesBody): Vehicle[] {
  const before = new Map((e.vehicles ?? []).map((v) => [normalPlate(v.plate), v]));
  return body.vehicles.map((v) => {
    const plate = normalPlate(v.plate);
    const old = before.get(plate);
    const keepCheck = old?.checkedAt && old.kind === v.kind;
    return { plate, kind: v.kind, ...(v.seats !== undefined ? { seats: v.seats } : {}), ...(keepCheck ? { checkedAt: old.checkedAt } : {}), ...(v.from ? { from: v.from } : {}), ...(v.until ? { until: v.until } : {}) };
  });
}

/**
 * The needs and wishes stored on a new request. Reduced mobility counts whether it comes from the
 * form's declared field or from `needs`; the EV wish needs an EV or PHEV; car parks keep the
 * offer's only, in the order given, each once.
 */
export function needsAndWishesOf(e: Pick<Employee, 'vehicles'>, offer: Pick<Offer, 'carParkIds'>, b: Pick<CreateRequestBody, 'needs' | 'wishes' | 'declared'>): { needs?: RequestNeeds; wishes?: RequestWishes } {
  const needs: RequestNeeds = {};
  if (b.needs?.reducedMobility === true || b.declared?.reducedMobility === true) needs.reducedMobility = true;
  if (b.needs?.motorbike === true && (e.vehicles ?? []).some((v) => v.kind === 'motorbike')) needs.motorbike = true;
  const wishes: RequestWishes = {};
  if (b.wishes?.ev === true && hasEv(e)) wishes.ev = true;
  const prefs = [...new Set((b.wishes?.carParkPrefs ?? []).filter((id) => offer.carParkIds.includes(id)))];
  if (prefs.length) wishes.carParkPrefs = prefs;
  return { ...(Object.keys(needs).length ? { needs } : {}), ...(Object.keys(wishes).length ? { wishes } : {}) };
}
