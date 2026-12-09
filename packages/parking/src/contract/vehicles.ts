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
import type { Employee, Offer, RequestNeeds, RequestWishes, Vehicle, VehicleKind } from '../types.js';

export const VEHICLE_KINDS: VehicleKind[] = ['car', 'ev', 'phev', 'motorbike'];
/** At most this many vehicles per person. */
export const MAX_VEHICLES = 4;

/** "vd  482117" → "VD 482117": the canton, a space, the rest as typed with single spaces. */
export const normalPlate = (p: string): string => p.trim().toUpperCase().replace(/^([A-Z]{2})\s*/, '$1 ').replace(/\s+/g, ' ');

/** A Swiss plate: canton (2 letters) and 1 to 6 digits, spaces ignored. */
export const isPlate = (p: string): boolean => /^[A-Z]{2}\d{1,6}$/.test(p.replace(/\s+/g, '').toUpperCase());

/** Default seats including the driver. */
export const seatsOf = (v: Pick<Vehicle, 'kind' | 'seats'>): number => v.seats ?? (v.kind === 'motorbike' ? 2 : 5);

/** Whether the person drives an EV or a plug-in hybrid (the EV wish is shown only then). */
export const hasEv = (e: Pick<Employee, 'vehicles'>): boolean => (e.vehicles ?? []).some((v) => v.kind === 'ev' || v.kind === 'phev');

/** What is wrong with a vehicles list, in English (the API's 400 message); empty when it can be saved. */
export function vehiclesProblems(e: Employee, body: VehiclesBody | undefined): string[] {
  const list = body?.vehicles;
  if (!Array.isArray(list)) return ['vehicles is a list'];
  const out: string[] = [];
  if (list.length > MAX_VEHICLES) out.push(`At most ${MAX_VEHICLES} vehicles`);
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
  // The car a carpool driver drives cannot go while they are opted in with it.
  const cp = e.carpool;
  if (cp?.optedIn && cp.plate && cp.role !== 'passenger' && !seen.has(normalPlate(cp.plate))) out.push(`${cp.plate} is the car of your carpool profile: pick another car there first`);
  return out;
}

/** The new list: plates written one way, the desk's check kept where nothing changed. */
export function vehiclesAfter(e: Employee, body: VehiclesBody): Vehicle[] {
  const before = new Map((e.vehicles ?? []).map((v) => [normalPlate(v.plate), v]));
  return body.vehicles.map((v) => {
    const plate = normalPlate(v.plate);
    const old = before.get(plate);
    const keepCheck = old?.checkedAt && old.kind === v.kind;
    return { plate, kind: v.kind, ...(v.seats !== undefined ? { seats: v.seats } : {}), ...(keepCheck ? { checkedAt: old.checkedAt } : {}) };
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
