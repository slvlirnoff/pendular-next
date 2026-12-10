/**
 * Fleet and business trips (F0, 10 Dec 2026): request and response types of the fleet mockups
 * (project files specs/fleet-mockups/, review reviews/fleet/index.html). Domain types are in
 * ../fleet/types.ts. Every route here starts in `PENDING_ROUTES` (routes.ts) naming its F task:
 * its GET answers the empty view of `FLEET_PENDING_GETS` below, its writes 501. The task writes the
 * real handler in its own routes file and deletes its entries from `PENDING_ROUTES` and
 * `FLEET_PENDING_GETS`.
 *
 * Screens: employee E8 Trip for work (search, train detail, pool car), E9 My vehicle booking,
 * E10 Claims; desk A15 Fleet calendar, A16 Vehicle detail, A17 Trips and claims, A18 Fleet and
 * travel report, A19 Travel policy.
 */
import type {
  BlockFix,
  BlockReason,
  BusinessTrip,
  CarReason,
  Chf,
  ClaimKind,
  ClaimStatus,
  ClaimStop,
  ClockTime,
  DamageReport,
  EmployeeId,
  ExpenseClaim,
  FileId,
  FleetBooking,
  FleetCategory,
  FleetCategoryId,
  FleetVehicle,
  FleetVehicleId,
  FleetVehicleKind,
  IsoDate,
  IsoDateTime,
  IsoMonth,
  LatLon,
  Localized,
  Place,
  PlaceId,
  PolicyVerdict,
  PtPass,
  RefundReference,
  TextRef,
  TravelPolicy,
  TripMode,
  TripOption,
  VehicleBlock,
  VehicleReading,
} from '../types.js';
import type { Trip } from '@pareto/paths/types';
import type { RouteKey } from './routes.js';
import type { PendingCtx } from './daily.js';

/** A person as the desk sees them on fleet screens (the desk sees everyone). */
export interface FleetWho {
  id: EmployeeId;
  name: string;
  department: string;
}

// ---------------------------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------------------------

/** GET /api/places?q=: the company's places and the caller's own, then addresses (geocoder). */
export interface PlaceHit {
  place?: Place;
  /** An address the geocoder found (not saved yet). */
  address?: { label: string; town: string; location: LatLon };
}

/** POST /api/places (desk: company place) and POST /api/me/places (my own place). */
export interface PlaceBody {
  name: string;
  kind: Place['kind'];
  address: string;
  town: string;
  location?: LatLon;
  costCentre?: string;
}

// ---------------------------------------------------------------------------------------------
// E8: trip for work
// ---------------------------------------------------------------------------------------------

/** POST /api/me/trips/search: makes a `draft` trip and answers its options. */
export interface TripSearchBody {
  to: { placeId: PlaceId } | { label: string; location: LatLon };
  from?: { kind: 'site' | 'home' } | { kind: 'address'; label: string; location: LatLon };
  date: IsoDate;
  arriveBy?: ClockTime;
  departAt?: ClockTime;
  /** Leave the place at; null or absent = one way. */
  returnAt?: ClockTime | null;
  purpose?: string;
  costCentre?: string;
}

/** One PT connection row, as on Paths (line badges, price), with the policy pick marked. */
export interface TripConnection {
  /** The Paths trip (legs, stops, platforms: the train detail screen reads it). */
  trip: Trip;
  /** At the policy's class and basis, after the pass. */
  priceChf: Chf | null;
  /** "Lausanne bus 2 (zones 11, 12) covered by your pass". */
  coveredText?: TextRef;
  policyPick?: boolean;
  /** Minutes early at the place (arrive-by searches). */
  earlyMin?: number;
}

/** POST /api/me/trips/search and GET /api/me/trips/:id: the trip and what to choose from. */
export interface TripView {
  trip: BusinessTrip;
  /** Options in the policy's order: verdict on each, the policy pick first among the allowed. */
  options: TripOption[];
  /** PT connections out and back (earlier/later through `cursor`). */
  pt: { out: TripConnection[]; back: TripConnection[]; earlier?: string; later?: string } | null;
  /** "Policy: PT first; pool car allowed when it saves 20 min or more each way, or PT has under 2 departures an hour." */
  policyText: TextRef;
  /** "Half-fare prices, 2nd class, by Paths." */
  basisText: TextRef;
  /** Where the Paths answer came from (`saved`: recorded for the demo, `live`). */
  source: 'saved' | 'live' | 'none';
}

/** GET /api/me/trips/:id/fleet?categoryId=: the pool vehicles for this trip (E8 "Book a pool car"). */
export interface FleetChoice {
  tripId: string;
  category: FleetCategory;
  /** Other categories the person may book for this trip, with how many are free. */
  categories: { category: FleetCategory; free: number }[];
  /** Free vehicles of the category for the window; the first is proposed. */
  vehicles: { vehicle: FleetVehicle; carParkName: string; whereText: TextRef }[];
  /** Pick up and return: the trip's times plus the handover each side. */
  from: IsoDateTime;
  to: IsoDateTime;
  /** "30 min charging buffer after you." */
  bufferText?: TextRef;
  verdict: PolicyVerdict;
  /** The policy wants a reason (keys `travel.reason.*`). */
  reasonNeeded: boolean;
  reasons: CarReason[];
  /** Approval needed before the trip. */
  approvalNeeded: boolean;
  /** Internal price estimate, both ways. */
  estimateChf: Chf;
  co2Kg: number;
  costCentre: string;
  /** "Or the train: 51 min, CHF 20.00, 0.6 kg CO2e". */
  alternative?: TripOption;
}

/** POST /api/me/trips/:id/choose: the person takes an option. */
export interface ChooseTripBody {
  optionId: string;
  /** PT: the connections taken (else the policy pick). */
  ptTripIds?: { out?: string; back?: string };
  /** Fleet: the vehicle picked (else any of the category); times default to the trip's plus handover. */
  vehicleId?: FleetVehicleId;
  categoryId?: FleetCategoryId;
  from?: IsoDateTime;
  to?: IsoDateTime;
  passengers?: EmployeeId[];
  reason?: { kind: CarReason; note?: string };
}

/** What choosing did: the trip, the booking made, whether the desk must approve first. */
export interface ChooseTripResult {
  trip: BusinessTrip;
  booking?: FleetBooking;
  approval: BusinessTrip['approval'];
  /** "Booked: VW ID.3 from 08:45, key box code tomorrow." (keys `travel.done.*`). */
  done: TextRef;
}

/** GET /api/me/trips: upcoming and past trips, with what is left to claim. */
export interface MyTrips {
  upcoming: TripRowMe[];
  past: TripRowMe[];
}

export interface TripRowMe {
  trip: BusinessTrip;
  toLabel: string;
  mode?: TripMode;
  /** "Waiting for the desk", "Booked: VW ID.3", "Claim the ticket". */
  line: TextRef;
  /** A claim can be made (done, PT or own car, none yet). */
  claimable?: boolean;
}

// ---------------------------------------------------------------------------------------------
// E9: my vehicle booking
// ---------------------------------------------------------------------------------------------

/** GET /api/me/fleet-bookings: mine, upcoming first; today's also rides on `HomeView.fleetToday`. */
export interface MyFleetBookings {
  bookings: FleetBookingView[];
}

/** GET /api/me/fleet-bookings/:id (and the desk's GET /api/fleet/bookings/:id). */
export interface FleetBookingView {
  booking: FleetBooking;
  vehicle: FleetVehicle;
  category: FleetCategory;
  carParkName: string;
  /** "Lausanne HQ garage, level -1, space F2". */
  whereText: TextRef;
  /** "Key box at the garage entrance" + a code valid around pick-up (made per booking). */
  keys: { text: TextRef; code?: string; codeValid?: { from: IsoDateTime; to: IsoDateTime } };
  /** The last return of this vehicle: "18 442 km, 94 %, no damage reported". */
  lastReturn?: VehicleReading & { damage: boolean };
  /** What the person can do now. */
  can: { checkOut: boolean; return: boolean; extend: boolean; cancel: boolean; reportDamage: boolean };
  /** Latest end an extension can reach (next booking or block minus buffer). */
  extendUntil?: IsoDateTime;
  trip?: { id: string; toLabel: string };
  /** "On return: odometer, battery, plug it in, key back in the box." */
  returnText: TextRef;
}

/** POST /api/me/fleet-bookings/:id/checkout. */
export interface CheckOutBody {
  odometerKm: number;
  energyPct?: number;
}

/** POST /api/me/fleet-bookings/:id/return. */
export interface ReturnBody {
  odometerKm: number;
  energyPct?: number;
  keyReturned: boolean;
  note?: string;
}

/** POST /api/me/fleet-bookings/:id/damage (and the desk's POST /api/fleet/vehicles/:id/damage). */
export interface DamageBody {
  description: string;
  /** Uploaded first with POST /api/files. */
  photos?: FileId[];
  severity: DamageReport['severity'];
}

/** PUT /api/me/fleet-bookings/:id: extend or shorten (same vehicle). */
export interface FleetBookingChangeBody {
  from?: IsoDateTime;
  to?: IsoDateTime;
}

// ---------------------------------------------------------------------------------------------
// E10: claims
// ---------------------------------------------------------------------------------------------

/** GET /api/me/claims: trips to claim, claims sent, the pass on file. */
export interface MyClaims {
  /** Done trips by PT or own car with no claim yet, newest first. */
  toClaim: ClaimPrompt[];
  claims: ClaimRowMe[];
  pass: PtPass | null;
  /** "Claims within 5 % of the Paths price are approved on sending." */
  policyText: TextRef;
}

/** A trip waiting for its claim: "Did you buy a ticket?" with the Paths price filled in. */
export interface ClaimPrompt {
  trip: BusinessTrip;
  kind: ClaimKind;
  toLabel: string;
  reference: RefundReference | null;
  /** Own car: km both ways and the allowance. */
  km?: number;
  referenceChf: Chf;
  /** "Refund up to CHF 20.00". */
  line: TextRef;
  /** The pass covers the whole trip: nothing to refund, no receipt asked. */
  coveredByPass: boolean;
  /** Last day to send it (`claims.withinDays`). */
  dueOn: IsoDate;
}

export interface ClaimRowMe {
  claim: ExpenseClaim;
  /** "Paid, Dec salary", "Waiting for the desk", "Covered by pass". */
  line: TextRef;
}

/** POST /api/me/claims. */
export interface ClaimBody {
  tripId?: string;
  kind: ClaimKind;
  /** Required without a trip. */
  date?: IsoDate;
  description?: string;
  claimedChf: Chf;
  receipt?: FileId;
  km?: number;
  coveredByPass?: boolean;
  note?: string;
}

/** What sending did: approved at once (within the tolerance), or waiting for the desk and why. */
export interface ClaimResult {
  claim: ExpenseClaim;
  /** "Matches the Paths price: approved, paid with the December salary." */
  done: TextRef;
}

/** PUT /api/me/pt-pass: the person declares their pass (the desk checks it against the subsidy proof). */
export type PtPassBody = Omit<PtPass, 'source' | 'checkedAt'>;

// ---------------------------------------------------------------------------------------------
// A15: fleet calendar, A16: vehicle detail
// ---------------------------------------------------------------------------------------------

/** One bar of the calendar: a booking or a block. */
export interface FleetBar {
  kind: 'booking' | 'block';
  id: string;
  from: IsoDateTime;
  to: IsoDateTime;
  /** "M. Keller · Bulle", "Service", "Moved: J. Dupuis". */
  label: string;
  /** Booking: new since the desk last looked, moved by the desk, out now, late return. */
  look: 'booking' | 'new' | 'moved' | 'out' | 'late' | 'offService';
  employeeId?: EmployeeId;
  status?: FleetBooking['status'];
  reason?: BlockReason;
}

export interface FleetCalendarRow {
  vehicle: FleetVehicle;
  category: FleetCategory;
  siteName: string;
  bars: FleetBar[];
  /** Share of working hours booked over the shown days, %. */
  bookedPct: number;
}

/** GET /api/fleet/calendar?siteId=&kind=&from=&to= (A15). */
export interface FleetCalendar {
  from: IsoDate;
  to: IsoDate;
  /** Working hours of a day ("07:00"-"19:00"). */
  dayFrom: ClockTime;
  dayTo: ClockTime;
  rows: FleetCalendarRow[];
  tiles: {
    freeNow: { free: number; of: number };
    offService: { count: number; text?: string };
    bookings: { count: number; movedByDesk: number };
    needsYou: { count: number; damage: number; inspectionDue: number; lateReturns: number };
    bookedPct: number;
  };
  /** "Pool cars hold spaces F1 to F4 in the HQ garage and R7, R8 in Renens." */
  spacesText?: TextRef;
}

/** GET /api/fleet/vehicles: the list (A16 list view, setup). */
export interface FleetVehicleRow {
  vehicle: FleetVehicle;
  category: FleetCategory;
  siteName: string;
  carParkName: string;
  /** Now: free, out (with whom), off service (why). */
  now: { state: 'free' | 'out' | 'booked' | 'offService'; text: TextRef };
  bookedPct90: number;
  due: { kind: 'mfk' | 'service' | 'tyres'; on?: IsoDate; inKm?: number }[];
  openDamage: number;
}

/** POST/PUT /api/fleet/vehicles. */
export type FleetVehicleBody = Omit<FleetVehicle, 'id' | 'odometerKm' | 'energyPct' | 'bookableByText'> & { odometerKm?: number };

/** GET /api/fleet/vehicles/:id (A16). */
export interface VehicleDetail {
  vehicle: FleetVehicle;
  category: FleetCategory;
  siteName: string;
  carParkName: string;
  upcoming: (FleetBooking & { who: FleetWho })[];
  blocks: VehicleBlock[];
  /** Last returned trips: day, who, where to, km, damage. */
  lastTrips: { bookingId: string; day: IsoDate; who: FleetWho; toLabel?: string; km?: number; damage?: string }[];
  damage: DamageReport[];
  due: FleetVehicleRow['due'];
  /** "Licence B seen by the desk, staff at Lausanne HQ and Renens." */
  bookableByText: TextRef;
  last90: { bookedPct: number; km: number; costPerKmChf: Chf; noShows: number };
}

/** POST /api/fleet/blocks/impact and POST/PUT /api/fleet/blocks: take a vehicle off service. */
export interface BlockBody {
  vehicleId: FleetVehicleId;
  from: IsoDateTime;
  to: IsoDateTime | null;
  reason: BlockReason;
  note?: string;
  damageId?: string;
  /** The desk's edited fixes; absent = the proposed ones. */
  fixes?: BlockFix[];
  /** Apply now (move or cancel the clashing bookings, tell the people). Else saved as a draft. */
  apply?: boolean;
}

/** What a block does: the clashing bookings and, for each, the free vehicles of the same category. */
export interface BlockImpact {
  vehicleId: FleetVehicleId;
  clashes: {
    booking: FleetBooking;
    who: FleetWho;
    toLabel?: string;
    /** Free vehicles of the same category for that window, best first (same site first). */
    moveTo: { vehicleId: FleetVehicleId; name: string; siteName: string; sameSite: boolean }[];
    proposed: BlockFix;
  }[];
  /** "3 bookings clash. We propose a free car of the same kind." */
  text: TextRef;
}

/** POST /api/fleet/bookings: the desk books for someone (from the calendar). */
export interface DeskFleetBookingBody {
  employeeId: EmployeeId;
  categoryId: FleetCategoryId;
  vehicleId?: FleetVehicleId;
  from: IsoDateTime;
  to: IsoDateTime;
  purpose?: string;
  costCentre?: string;
  channel?: 'phone' | 'email' | 'desk';
}

/** PUT /api/fleet/bookings/:id: the desk moves a booking (drag to another car of the category, other times). */
export interface DeskFleetBookingChange {
  vehicleId?: FleetVehicleId;
  from?: IsoDateTime;
  to?: IsoDateTime;
  /** Tell the person (default yes when the vehicle or the times change). */
  notify?: boolean;
}

/** POST /api/fleet/damage/:id/decide. */
export interface DamageDecideBody {
  action: 'noted' | 'repaired' | 'block';
  /** For `block`: the block to make (dates and reason; the damage id is filled in). */
  block?: Omit<BlockBody, 'vehicleId' | 'damageId'>;
  note?: string;
}

// ---------------------------------------------------------------------------------------------
// A17: trips and claims (desk)
// ---------------------------------------------------------------------------------------------

/** A claim that stopped for the desk, with the reference beside the receipt. */
export interface ClaimRowDesk {
  claim: ExpenseClaim;
  who: FleetWho;
  /** "Thu 10 Dec · Lausanne → Sion and back". */
  title: string;
  receiptUrl?: string;
  /** "Full fare paid: no half-fare travelcard on file." (keys `travel.stop.*`). */
  why: TextRef[];
  /** One-click amounts: refund the reference, as claimed. */
  refundReferenceChf?: Chf;
}

/** A trip outside the policy waiting for (or given) the desk's approval. */
export interface TripRowDesk {
  trip: BusinessTrip;
  who: FleetWho;
  /** "Van to Bulle, Mon 21 Dec". */
  title: string;
  /** "The van is for Facilities; a small EV is free". */
  why: TextRef;
  reason?: { kind: CarReason; note?: string };
  state: 'asksDesk' | 'reasonGiven' | 'approved' | 'refused';
}

export interface DamageRowDesk {
  damage: DamageReport;
  vehicle: FleetVehicle;
  who?: FleetWho;
}

/** GET /api/travel/inbox?month= (A17). */
export interface TravelInbox {
  month: IsoMonth;
  totals: { claims: number; chf: Chf; autoApproved: number };
  /** The payroll file's cut-off for this month (P7 config). */
  payrollClosesOn?: IsoDate;
  claimsOff: ClaimRowDesk[];
  tripsOutside: TripRowDesk[];
  damage: DamageRowDesk[];
  /** "Claims within 5 % of the Paths reference are approved automatically." */
  ruleText: TextRef;
}

/** POST /api/travel/claims/:id/decide. `refundAmount` takes `chf`; `refuse` needs a note. */
export interface ClaimDecideBody {
  action: 'refundReference' | 'refundClaimed' | 'refundAmount' | 'refuse' | 'ask';
  chf?: Chf;
  note?: string;
}

/** POST /api/travel/claims/bulk: approve the ones that match, in one go. */
export interface ClaimBulkBody {
  ids: string[];
  action: 'refundReference' | 'refundClaimed';
}

/** POST /api/travel/trips/:id/decide. */
export interface TripDecideBody {
  action: 'approve' | 'refuse';
  note?: string;
}

/** GET /api/travel/claims?month=&status=&employeeId=: every claim, for HR and finance. */
export interface ClaimList {
  claims: (ExpenseClaim & { who: FleetWho })[];
  totals: { chf: Chf; byStatus: Partial<Record<ClaimStatus, number>> };
}

// ---------------------------------------------------------------------------------------------
// A18: fleet and travel report, A19: travel policy
// ---------------------------------------------------------------------------------------------

/** GET /api/reports/fleet?from=&to=&siteId= (A18). */
export interface FleetReport {
  from: IsoDate;
  to: IsoDate;
  /** "Business trips by train grew to 62 %; three vehicles sit idle most days". */
  headline: TextRef;
  trips: number;
  co2Kg: number;
  co2ChangePct: number | null;
  costChf: { fleet: Chf; claims: Chf };
  bookedPct: number;
  video: { trips: number; savedMin: number; savedChf: Chf };
  byMode: { mode: TripMode; trips: number }[];
  byVehicle: { vehicleId: FleetVehicleId | null; label: string; bookedPct: number; kind: FleetVehicleKind }[];
  /** Below this share the report suggests moving or dropping vehicles. */
  idleBelowPct: number;
  idleText?: TextRef;
  destinations: { label: string; location: LatLon; trips: number }[];
  /** Permit holders who often drive to customers in their own car: a pool car case (Employees filter). */
  permitDrivers: { count: number; minTrips: number; employeeIds: EmployeeId[] };
}

/**
 * POST /api/travel/policy/preview: the options of a trip under a policy being edited (A19 "Preview
 * on a trip"). `tripId` absent = the first sample. Read only: nothing is saved.
 */
export interface PolicyPreviewBody {
  /** The edited policy (CompanyConfig.travel as the form holds it; missing parts = tool defaults). */
  policy: TravelPolicy;
  tripId?: string;
}

export interface PolicyPreview {
  tripId: string;
  /** The trip as the desk reads it (no other employee data: the desk sees everything anyway). */
  trip?: { employeeId: string; employeeName: string; date: string; from: string; to: string; returnAt: string | null; purpose?: string };
  /** Under the edited policy. */
  options: TripOption[];
  /** Under the saved policy. */
  before?: TripOption[];
  /** Options whose verdict or cost changes against the saved policy. */
  changed: string[];
  /** Trips to try the policy on (different places and lengths). */
  samples?: { tripId: string; label: string }[];
  /** Problems with the edited policy (the save would refuse them). */
  problems?: string[];
}

// ---------------------------------------------------------------------------------------------
// Empty answers of the pending fleet GETs (API stubs and fixture API alike)
// ---------------------------------------------------------------------------------------------

const notBuilt = (key: string): TextRef => ({ key, fallback: 'Not built yet' });
const monthOf = (c: PendingCtx) => c.query.get('month') ?? c.today.slice(0, 7);

/**
 * The empty answer of every pending fleet GET. Routes needing a trip, booking or vehicle by id
 * answer 404 until their task lands (`null` here: the stub turns it into a 404).
 */
export const FLEET_PENDING_GETS: Partial<Record<RouteKey, (c: PendingCtx) => unknown>> = {
  'GET /api/places': (): PlaceHit[] => [],
  'GET /api/me/trips': (): MyTrips => ({ upcoming: [], past: [] }),
  'GET /api/me/trips/:id': () => null,
  'GET /api/me/trips/:id/fleet': () => null,
  'GET /api/me/fleet-bookings': (): MyFleetBookings => ({ bookings: [] }),
  'GET /api/me/fleet-bookings/:id': () => null,
  'GET /api/me/claims': (c): MyClaims => ({ toClaim: [], claims: [], pass: c.employee?.ptPass ?? null, policyText: notBuilt('travel.claims.rule') }),
  'GET /api/fleet/calendar': (c): FleetCalendar => ({
    from: c.query.get('from') ?? c.today,
    to: c.query.get('to') ?? c.today,
    dayFrom: '07:00',
    dayTo: '19:00',
    rows: [],
    tiles: { freeNow: { free: 0, of: 0 }, offService: { count: 0 }, bookings: { count: 0, movedByDesk: 0 }, needsYou: { count: 0, damage: 0, inspectionDue: 0, lateReturns: 0 }, bookedPct: 0 },
  }),
  'GET /api/fleet/vehicles': (): FleetVehicleRow[] => [],
  'GET /api/fleet/vehicles/:id': () => null,
  'GET /api/fleet/bookings/:id': () => null,
  'GET /api/fleet/blocks': (): VehicleBlock[] => [],
  'GET /api/travel/inbox': (c): TravelInbox => ({ month: monthOf(c), totals: { claims: 0, chf: 0, autoApproved: 0 }, claimsOff: [], tripsOutside: [], damage: [], ruleText: notBuilt('travel.inbox.rule') }),
  'GET /api/travel/claims': (): ClaimList => ({ claims: [], totals: { chf: 0, byStatus: {} } }),
  'GET /api/exports/scope3-cat6.xlsx': () => null,
  'GET /api/reports/fleet': (c): FleetReport => ({
    from: c.query.get('from') ?? c.today,
    to: c.query.get('to') ?? c.today,
    headline: notBuilt('fleetReport.headline'),
    trips: 0,
    co2Kg: 0,
    co2ChangePct: null,
    costChf: { fleet: 0, claims: 0 },
    bookedPct: 0,
    video: { trips: 0, savedMin: 0, savedChf: 0 },
    byMode: [],
    byVehicle: [],
    idleBelowPct: 30,
    destinations: [],
    permitDrivers: { count: 0, minTrips: 4, employeeIds: [] },
  }),
};

/** Who may call each pending fleet GET: desk or employee (the caller is loaded for /api/me routes). */
export const FLEET_PENDING_GET_NEEDS: Partial<Record<RouteKey, { who: 'desk' | 'employee' | 'any'; employee?: 'param' | 'caller' }>> = {
  'GET /api/places': { who: 'any' },
  'GET /api/me/trips': { who: 'employee', employee: 'caller' },
  'GET /api/me/trips/:id': { who: 'employee', employee: 'caller' },
  'GET /api/me/trips/:id/fleet': { who: 'employee', employee: 'caller' },
  'GET /api/me/fleet-bookings': { who: 'employee', employee: 'caller' },
  'GET /api/me/fleet-bookings/:id': { who: 'employee', employee: 'caller' },
  'GET /api/me/claims': { who: 'employee', employee: 'caller' },
  'GET /api/fleet/calendar': { who: 'desk' },
  'GET /api/fleet/vehicles': { who: 'desk' },
  'GET /api/fleet/vehicles/:id': { who: 'desk' },
  'GET /api/fleet/bookings/:id': { who: 'desk' },
  'GET /api/fleet/blocks': { who: 'desk' },
  'GET /api/travel/inbox': { who: 'desk' },
  'GET /api/travel/claims': { who: 'desk' },
  'GET /api/reports/fleet': { who: 'desk' },
  'GET /api/exports/scope3-cat6.xlsx': { who: 'desk' },
};

/** Labels the screens need for categories without loading the policy (fallback English). */
export function categoryLabel(c: FleetCategory | undefined, lang: keyof Localized = 'en'): string {
  return c ? (c.label[lang] ?? c.label.fr) : '';
}
