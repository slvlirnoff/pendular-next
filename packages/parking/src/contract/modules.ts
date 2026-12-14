/**
 * Company modules (Cyprien, 10 Dec 2026; parking 14 Dec): parking, fleet management, travel expenses and carpooling can be
 * switched off per company (`CompanyConfig.modules`, read with `modulesOf`). Planning a work trip
 * always stays. A route that only makes sense with a module is refused while it is off (409
 * `moduleOff`), in the API and the fixture API alike; screens hide what belongs to it.
 */
import type { CompanyModule, CompanyModules, OfferType } from '../types.js';
import type { RouteKey } from './routes.js';

/** Write routes that belong to one module. GETs stay readable (history, reports of past use). */
export const MODULE_ROUTES: Partial<Record<RouteKey, CompanyModule>> = {
  'POST /api/me/fleet-bookings/:id/checkout': 'fleet',
  'PUT /api/me/fleet-bookings/:id': 'fleet',
  'POST /api/fleet/vehicles': 'fleet',
  'POST /api/fleet/vehicles/:id/damage': 'fleet',
  'PUT /api/fleet/damage/:id': 'fleet',
  'POST /api/fleet/blocks': 'fleet',
  'POST /api/fleet/bookings': 'fleet',
  'PUT /api/fleet/bookings/:id': 'fleet',
  'PUT /api/fleet/licences/:employeeId': 'fleet',
  'POST /api/me/claims': 'travelExpense',
  'PUT /api/me/carpool/profile': 'carpool',
  'POST /api/me/carpool/crew/invite': 'carpool',
  'POST /api/me/carpool/ask': 'carpool',
  'POST /api/me/carpool/ask/withdraw': 'carpool',
  'POST /api/me/carpool/crew/answer': 'carpool',
  'POST /api/me/requests/:id/confirm-carpool': 'carpool',
  'POST /api/desk/carpool/nudge': 'carpool',
  // Parking (14 Dec 2026): nothing new starts; cancelling, appeals and deciding what is open stay.
  'POST /api/me/requests': 'parking',
  'POST /api/me/bookings': 'parking',
  'POST /api/me/releases': 'parking',
  'POST /api/me/quota-increase': 'parking',
  'POST /api/rounds': 'parking',
  'POST /api/rounds/:id/run': 'parking',
  'POST /api/rounds/:id/publish': 'parking',
  'POST /api/carparks': 'parking',
  'POST /api/offers': 'parking',
  'POST /api/closures': 'parking',
  'POST /api/reception/access': 'parking',
  'POST /api/reception/let-in': 'parking',
  // Survey (14 Dec 2026): answers already given stay readable in the reports.
  'PUT /api/me/survey': 'survey',
  'PUT /api/me/week-check': 'survey',
  'PUT /api/surveys/:year': 'survey',
  'PUT /api/surveys/required': 'survey',
  'POST /api/surveys/:year/launch': 'survey',
  'POST /api/surveys/:year/close': 'survey',
  'POST /api/surveys/:year/draw': 'survey',
};

/** The sentence a refused call carries (the error mapping turns `moduleOff` into each language). */
export const MODULE_OFF_TEXT: Record<CompanyModule, string> = {
  parking: 'The company does not run parking in this tool',
  fleet: 'The company does not run pool vehicles in this tool',
  travelExpense: 'The company does not take travel expense claims in this tool',
  carpool: 'The company does not run carpooling in this tool',
  survey: 'The company does not run the commute survey in this tool',
};

/** The module a call needs and is off, else null. Cancelling, returning, leaving and deciding stay allowed. */
export function moduleOffFor(key: RouteKey, modules: CompanyModules): CompanyModule | null {
  const m = MODULE_ROUTES[key];
  return m && !modules[m] ? m : null;
}

/**
 * The refusal for one call, or null: its route's module, and asking for the carpool permit
 * (POST /api/me/requests on a carpool offer) while carpooling is off. Used by the API and the
 * fixture API before the handler runs.
 */
export function moduleRefusal(key: RouteKey, body: unknown, modules: CompanyModules, offerTypeOf: (offerId: string) => OfferType | undefined): { status: 409; code: 'moduleOff'; message: string } | null {
  let m = moduleOffFor(key, modules);
  if (!m && key === 'POST /api/me/requests' && !modules.carpool) {
    const id = body && typeof body === 'object' ? (body as { offerId?: unknown }).offerId : undefined;
    if (typeof id === 'string' && offerTypeOf(id) === 'carpool') m = 'carpool';
  }
  return m ? { status: 409, code: 'moduleOff', message: MODULE_OFF_TEXT[m] } : null;
}
