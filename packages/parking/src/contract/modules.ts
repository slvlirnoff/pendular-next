/**
 * Company modules (Cyprien, 10 Dec 2026; parking 14 Dec): parking, fleet management, travel expenses and carpooling can be
 * switched off per company (`CompanyConfig.modules`, read with `modulesOf`). Planning a work trip
 * always stays. A route that only makes sense with a module is refused while it is off (409
 * `moduleOff`), in the API and the fixture API alike; screens hide what belongs to it.
 */
import type { CompanyConfig, CompanyModule, CompanyModules, LedgerKind, Offer, OfferType } from '../types.js';
import { offerModuleOff } from './categories.js';
import type { RouteKey } from './routes.js';
import type { DeskArea } from './daily.js';
import type { DeskRole } from '../types.js';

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
  // POST /api/me/requests: by the offer's modules (JM task 2, `modulesOfOffer`), see `moduleRefusal`.
  'POST /api/me/bookings': 'parking',
  'POST /api/me/releases': 'parking',
  'POST /api/me/quota-increase': 'parking',
  'POST /api/rounds': 'parking',
  'POST /api/rounds/:id/run': 'parking',
  'POST /api/rounds/:id/publish': 'parking',
  'POST /api/carparks': 'parking',
  // POST /api/offers: by the new offer's modules (JM task 2: a travel-only company makes business request types).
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
  fleet: 'The company does not run fleet vehicles in this tool',
  travelExpense: 'The company does not take travel expense claims in this tool',
  carpool: 'The company does not run carpooling in this tool',
  survey: 'The company does not run the commute survey in this tool',
  operations: 'The company does not run visitor spaces, taxis or other operations requests in this tool',
};

/** The module a call needs and is off, else null. Cancelling, returning, leaving and deciding stay allowed. */
export function moduleOffFor(key: RouteKey, modules: CompanyModules): CompanyModule | null {
  const m = MODULE_ROUTES[key];
  return m && !modules[m] ? m : null;
}

/**
 * The refusal for one call, or null: its route's module, and for POST /api/me/requests the modules the
 * asked offer needs (JM task 2, `modulesOfOffer`: commute offers parking, a carpool space carpool too, a
 * visitor space parking and operations, a taxi operations, a new place or a business request none).
 * Used by the API and the fixture API before the handler runs. `offerOf` may answer a bare type (older callers).
 */
export function moduleRefusal(key: RouteKey, body: unknown, modules: CompanyModules, offerOf: (offerId: string) => OfferType | Pick<Offer, 'type' | 'category'> | undefined): { status: 409; code: 'moduleOff'; message: string } | null {
  let m = moduleOffFor(key, modules);
  if (!m && key === 'POST /api/offers') {
    const b = body && typeof body === 'object' ? (body as Partial<Pick<Offer, 'type' | 'category'>>) : {};
    m = typeof b.type === 'string' ? offerModuleOff({ type: b.type, ...(b.category ? { category: b.category } : {}) }, modules) : modules.parking ? null : 'parking';
  }
  if (!m && key === 'POST /api/me/requests') {
    const id = body && typeof body === 'object' ? (body as { offerId?: unknown }).offerId : undefined;
    const o = typeof id === 'string' ? offerOf(id) : undefined;
    // An unknown offer: the handler answers 404; with parking off nothing of the old kind may start.
    m = o ? offerModuleOff(typeof o === 'string' ? { type: o } : o, modules) : modules.parking ? null : 'parking';
  }
  return m ? { status: 409, code: 'moduleOff', message: MODULE_OFF_TEXT[m] } : null;
}

/**
 * Modules (14 Dec 2026): the module each ledger kind belongs to. A screen leaves out a line whose
 * module is off when it holds nothing (a travel-only company has no permit revenue line); a line with
 * amounts from before the switch stays, as history.
 */
export const LEDGER_MODULE: Record<LedgerKind, CompanyModule> = {
  permitFee: 'parking',
  occasionalFee: 'parking',
  visitorCharge: 'parking',
  releaseCredit: 'parking',
  closureCredit: 'parking',
  // Subsidies and the mobility budget are offers, asked and decided with the parking offers.
  ptSubsidy: 'parking',
  bikeSubsidy: 'parking',
  mobilityBudget: 'parking',
  rentedSpaces: 'parking',
  travelRefund: 'travelExpense',
  fleetUsage: 'fleet',
  // Work days, taxis and other requests: shown with operations on, or when the month holds one.
  requestCost: 'operations',
};

/** Whether a ledger kind shows: its module is on, or it holds an amount (history). */
export function ledgerKindShown(kind: LedgerKind, modules: CompanyModules, hasAmount = false): boolean {
  return modules[LEDGER_MODULE[kind]] || hasAmount;
}

/** Company configuration values that only serve one module (hidden in Company configuration while it is off). */
export const CONFIG_MODULE: Partial<Record<keyof CompanyConfig, CompanyModule>> = {
  exclusionZone: 'parking',
  trustedDeclarations: 'parking',
  shiftArrivalBufferMin: 'parking',
  spaceYearlyChf: 'parking',
  releaseCredit: 'parking',
  visitor: 'parking',
  closureCompensation: 'parking',
  quotaGroups: 'parking',
  slotTypes: 'parking',
  release: 'parking',
  shiftSlotsOpenToAll: 'parking',
  reducedMobility: 'parking',
  carpool: 'carpool',
};

/** Whether a configuration value serves a module that is on (values of no module always do). */
export function configKeyOn(k: keyof CompanyConfig, modules: CompanyModules): boolean {
  const m = CONFIG_MODULE[k];
  return !m || modules[m];
}

/** Desk areas that serve modules: shown while one of them is on (role descriptions, menus). */
export const AREA_MODULES: Partial<Record<DeskArea, CompanyModule[]>> = {
  rounds: ['parking'],
  occupancy: ['parking'],
  offers: ['parking'],
  reception: ['parking', 'operations'],
  setup: ['parking', 'fleet'],
  fleet: ['fleet'],
  travel: ['travelExpense', 'fleet'],
  survey: ['survey'],
};

export function areaOn(a: DeskArea, modules: CompanyModules): boolean {
  const m = AREA_MODULES[a];
  return !m || m.some((x) => modules[x]);
}

/** Desk roles that only make sense with a module: reception runs the gate (parking), the fleet manager the pool vehicles. */
export const ROLE_MODULE: Partial<Record<DeskRole, CompanyModule>> = { reception: 'parking', fleetManager: 'fleet' };
