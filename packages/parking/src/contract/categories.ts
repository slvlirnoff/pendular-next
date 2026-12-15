/**
 * JM task 2 (Cyprien 15 Dec 2026): offers in three categories. Plan and decisions O1-O11:
 * https://claude.ai/artifact/Cij4PG24V2mNeKkFRZEM6i
 *
 * - `commute`: what an employee gets for themselves (spaces, days, subsidies, the budget). Screens: "Offers",
 *   the desk's Commute group, the employee's Benefits. Paid by salary or by the company as a benefit.
 * - `business`: for the job (a work day at a car park, a new company place, other work requests). Screens:
 *   "Request types", the desk's Business group, the employee's Work. A cost centre pays; never on payroll,
 *   never in the monthly days.
 * - `operations`: done for someone else (visitor spaces, taxis, other bookings). Screens: "Request types",
 *   the desk's Operations group, the employee's Visitors and services. The host's cost centre pays.
 *
 * Business trips, claims and fleet bookings stay module features (O2), set up in the desk's Business setup.
 * Pure: no I/O; the API and the fixture API both read it.
 */
import type { CompanyModule, CompanyModules, DeskRole, Offer, OfferCategory, OfferType, ParkingRequest, RequestField } from '../types.js';

export const OFFER_CATEGORIES: OfferCategory[] = ['commute', 'business', 'operations'];

/** The category of each type when the offer says none. A generic request defaults to business. */
export const CATEGORY_OF_TYPE: Record<OfferType, OfferCategory> = {
  yearlyPermit: 'commute',
  monthlyPermit: 'commute',
  temporaryPermit: 'commute',
  occasional: 'commute',
  carpool: 'commute',
  motorbike: 'commute',
  release: 'commute',
  ptSubsidy: 'commute',
  bikeSubsidy: 'commute',
  mobilityBudget: 'commute',
  workDay: 'business',
  placeRequest: 'business',
  visitor: 'operations',
  taxi: 'operations',
  genericRequest: 'business',
};

/** Types whose category is fixed by the type; only a generic request may be business or operations. */
export const CATEGORY_FIXED = (t: OfferType): boolean => t !== 'genericRequest';

/** The types the desk can make in each category's setup screen. */
export const TYPES_OF_CATEGORY: Record<OfferCategory, OfferType[]> = {
  commute: ['yearlyPermit', 'monthlyPermit', 'temporaryPermit', 'occasional', 'carpool', 'motorbike', 'release', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget'],
  business: ['workDay', 'placeRequest', 'genericRequest'],
  operations: ['visitor', 'taxi', 'genericRequest'],
};

/** The offer's category: its own for a generic request, else the type's. */
export function categoryOf(o: Pick<Offer, 'type' | 'category'>): OfferCategory {
  if (o.category && !CATEGORY_FIXED(o.type)) return o.category;
  return CATEGORY_OF_TYPE[o.type];
}

/** A request's category: a work day is booked on the car park's day offer but is business (O4). */
export function categoryOfRequest(r: Pick<ParkingRequest, 'work'>, o: Pick<Offer, 'type' | 'category'>): OfferCategory {
  return r.work ? 'business' : categoryOf(o);
}

/** Whether amounts of the offer can go on payroll (salary deductions, subsidies paid). Only commute offers do. */
export const onPayroll = (o: Pick<Offer, 'type' | 'category'>): boolean => categoryOf(o) === 'commute';

/** Whether its days count in the person's monthly days quota. A work day never does (O4). */
export const countsInQuota = (o: Pick<Offer, 'type' | 'category'>, r?: { work?: unknown } | null): boolean => categoryOf(o) === 'commute' && !r?.work;

/** The new request types (JM task 2): asked with their own details, decided by the desk or reception. */
export const REQUEST_TYPES: OfferType[] = ['workDay', 'placeRequest', 'taxi', 'genericRequest'];

/** Types that take a car park space (pools, never over capacity). */
export const SPACE_TYPES: OfferType[] = ['yearlyPermit', 'monthlyPermit', 'temporaryPermit', 'occasional', 'carpool', 'motorbike', 'release', 'visitor', 'workDay'];

/**
 * The modules an offer of this type needs; all must be on to ask for it (O7). Commute offers stay with
 * parking as before (subsidies included); a visitor space needs parking and operations; a taxi and an
 * operations request need operations; a new place and a business request need none (a travel-only
 * company asks for them).
 */
export function modulesOfOffer(o: Pick<Offer, 'type' | 'category'>): CompanyModule[] {
  if (o.type === 'carpool') return ['parking', 'carpool'];
  if (o.type === 'visitor') return ['parking', 'operations'];
  if (o.type === 'workDay') return ['parking'];
  if (o.type === 'taxi') return ['operations'];
  if (o.type === 'placeRequest') return [];
  if (o.type === 'genericRequest') return categoryOf(o) === 'operations' ? ['operations'] : [];
  return ['parking'];
}

/** The first module the offer needs that is off, else null. */
export function offerModuleOff(o: Pick<Offer, 'type' | 'category'>, modules: CompanyModules): CompanyModule | null {
  return modulesOfOffer(o).find((m) => !modules[m]) ?? null;
}

/** Whether a category has anything to show for the company's modules (a travel-only company has no commute offers to make). */
export function categoryOn(c: OfferCategory, modules: CompanyModules): boolean {
  return TYPES_OF_CATEGORY[c].some((t) => !offerModuleOff({ type: t, category: c }, modules));
}

/**
 * O8: desk roles that see and decide the category's requests. The mobility manager decides all;
 * reception also books taxis and handles visitors. Line managers stay out (10 Dec).
 */
export function handlersOf(o: Pick<Offer, 'type' | 'category'>): DeskRole[] {
  if (o.type === 'taxi' || o.type === 'visitor') return ['mobilityManager', 'reception'];
  return ['mobilityManager'];
}

/** O9: the fields a generic request can switch on, in form order, and the default set. */
export const REQUEST_FIELDS: RequestField[] = ['dates', 'place', 'estimatedCost', 'costCentre', 'file', 'note'];
export const DEFAULT_REQUEST_FIELDS: RequestField[] = ['dates', 'costCentre', 'note'];

/** The generic request's fields: the offer's own, in the fixed order, else the default set. */
export function requestFieldsOf(o: Pick<Offer, 'requestFields'>): RequestField[] {
  const own = o.requestFields?.length ? o.requestFields : DEFAULT_REQUEST_FIELDS;
  return REQUEST_FIELDS.filter((f) => own.includes(f));
}

/** A taxi request's state, from its details and status. */
export type TaxiState = 'asked' | 'booked' | 'done' | 'cancelled';

export function taxiStateOf(r: { status: string; taxi?: { booking?: unknown; doneAt?: string } }): TaxiState {
  if (r.status === 'cancelled' || r.status === 'refused' || r.status === 'expired') return 'cancelled';
  if (r.taxi?.doneAt) return 'done';
  if (r.taxi?.booking) return 'booked';
  return 'asked';
}
