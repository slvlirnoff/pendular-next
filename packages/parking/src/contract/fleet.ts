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
  FleetVehicleShape,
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
import type { VehicleUse } from '../fleet/usage.js';
import type { ContactDetails } from './dashboard.js';
import type { RouteKey } from './routes.js';
import type { PendingCtx } from './daily.js';

/** A person as the desk sees them on fleet screens (the desk sees everyone). */
export interface FleetWho {
  id: EmployeeId;
  name: string;
  department: string;
  /** Marc (run 3): the person's site, so two people of the same name (two Jonas Weber) are told apart. */
  siteName?: string;
}

// ---------------------------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------------------------

/** GET /api/places?q=: the company's places and the caller's own, then addresses (geocoder). */
export interface PlaceHit {
  place?: Place;
  /** An address the geocoder found (not saved yet). */
  address?: PlaceSuggestion;
}

/**
 * A place Paths (MOTIS) suggests as you type, or the geocoder found: a stop, an address or a named
 * place. Not saved; searching a trip to it keeps its label and point.
 */
export interface PlaceSuggestion {
  label: string;
  town: string;
  location: LatLon;
  /** What it is, as Paths says: a stop (with what calls there), an address, a named place. */
  kind?: 'stop' | 'address' | 'place';
  /** The line under the name: "1003 Lausanne", the stop's town. */
  detail?: string;
  /** What calls at a stop ("rail", "bus", ...). */
  modes?: string[];
}

/** POST /api/places (desk: company place) and POST /api/me/places (my own place). */
export interface PlaceBody {
  name: string;
  kind: Place['kind'];
  address: string;
  town: string;
  location?: LatLon;
  costCentre?: string;
  contact?: { name?: string; phone?: string; email?: string };
}

/** PUT /api/places/:id (desk): the same fields; `archived` takes the place off the search (or puts it back). */
export interface PlaceEditBody extends Partial<PlaceBody> {
  archived?: boolean;
}

/** GET /api/desk/places: a company place with what was made there. */
export interface DeskPlaceRow {
  place: Place;
  /** Trips there, not cancelled: done or planned. */
  trips: number;
  upcoming: number;
  lastTripOn?: IsoDate;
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
  /** "Half-fare prices, 2nd class, from the route planner." */
  basisText: TextRef;
  /**
   * Where the Paths answer came from (`saved`: recorded for the demo, `live`; F6 `estimate`: built
   * from distances when Paths was not asked, the screen says so).
   */
  source: 'saved' | 'live' | 'estimate' | 'none';
  /** F6: what the person should know ("estimated times", "no licence seen: no pool car"). */
  hints?: TextRef[];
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
  /**
   * Licence check at pick-up (Cyprien 14 Dec): the desk must still see the driver's licence. Until it
   * does, no key code and no check-out. `dueBy`: the company's deadline, or pick-up once it has passed (`late`).
   */
  licenceCheck?: { reason: 'none' | 'expired' | 'recheck' | 'category'; need: string; dueBy: IsoDateTime; late: boolean };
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

/** POST /api/fleet/bookings/:id/check (Cyprien 14 Dec): the fleet manager's return check. */
export interface ReturnCheckBody {
  carThere: boolean;
  keyInBox: boolean;
  /** Needed when the car is there. */
  odometerKm?: number;
  energyPct?: number;
  condition: 'ok' | 'dirty' | 'damage';
  note?: string;
  /** With condition 'damage': the report it opens. */
  damage?: { description: string; severity: DamageReport['severity'] };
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
  /** "Claims within 5 % of the route planner price are approved on sending." */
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
  /** A train trip still to come: the ticket can be claimed as soon as it is bought (Cyprien, 10 Dec). */
  beforeTrip?: boolean;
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
  /**
   * J0 (Cyprien 10 Dec): every claim belongs to a trip. Without `tripId`, sending records a past trip
   * first (`BusinessTrip.recordedAfter`) to this place (default: the description), then the claim on it.
   */
  to?: string;
  claimedChf: Chf;
  receipt?: FileId;
  km?: number;
  coveredByPass?: boolean;
  note?: string;
  /** F7: the class on the ticket (1st class on a 2nd class reference goes to the desk). */
  receiptClass?: '1' | '2';
}

/** POST /api/me/claims/:id/answer: the person answers the desk's question, maybe with a new receipt. */
export interface ClaimAnswerBody {
  text: string;
  receipt?: FileId;
}

/** What sending did: approved at once (within the tolerance), or waiting for the desk and why. */
export interface ClaimResult {
  claim: ExpenseClaim;
  /** "Matches the route planner price: approved, paid with the December salary." */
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
  /** R3 (T-46): booking panel facts: the driver's surname (bars too narrow for the label), department, phone, purpose. */
  lastName?: string;
  department?: string;
  phone?: string;
  purpose?: string;
  /** Taken out and brought back (the readings' times). */
  pickedUpAt?: IsoDateTime;
  returnedAt?: IsoDateTime;
  /** Run 5 (T-001): when and how the booking was made: by the person (from a trip for work or not) or by a desk user (name). */
  booked?: { at: IsoDateTime; by: 'self'; fromTrip: boolean } | { at: IsoDateTime; by: 'desk'; deskName: string };
}

export interface FleetCalendarRow {
  vehicle: FleetVehicle;
  category: FleetCategory;
  siteName: string;
  bars: FleetBar[];
  /** Share of working hours booked over the shown days, %. */
  bookedPct: number;
  /** Fleet screens: the row label shared by Week, Day and List. */
  shape?: FleetVehicleShape;
  electric?: boolean;
  now?: FleetNow;
}

/** Fleet screens (11 Dec): a driver with the desk's call and mail links. */
export interface FleetDriver extends FleetWho {
  contact?: ContactDetails;
}

/**
 * Fleet screens: a vehicle's state now, as the row chip says it. `until`: out or booked = planned
 * return; free = start of the next booking (absent = none); off service = end of the block (null =
 * until further notice).
 */
export interface FleetNow {
  state: 'free' | 'out' | 'booked' | 'offService';
  text: TextRef;
  late?: boolean;
  driver?: FleetDriver;
  until?: IsoDateTime | null;
  reason?: BlockReason;
}

/** Fleet screens: one thing the fleet manager decides, with what it takes to decide it. */
export type FleetNeed = {
  id: string;
  vehicleId: FleetVehicleId;
  vehicleName: string;
  shape: FleetVehicleShape;
  electric: boolean;
  siteName: string;
  space?: string;
} & (
  | {
      kind: 'damage';
      damageId: string;
      severity: DamageReport['severity'];
      description: string;
      at: IsoDateTime;
      /** Absent: logged by the desk. */
      reportedBy?: FleetDriver;
      /** The last trip that ended before the report (who to ask). */
      lastTrip?: { bookingId: string; from: IsoDateTime; to: IsoDateTime; driver: FleetDriver; km?: number };
      photoUrls: string[];
      block?: { id: string; from: IsoDateTime; to: IsoDateTime | null; status: VehicleBlock['status'] };
      /** Q9: the car takes no new booking until the desk applies a block or closes the report. */
      stopsBookings: boolean;
      /** Someone has the car now. */
      inUse?: { driver: FleetDriver; until: IsoDateTime };
    }
  | { kind: 'late'; bookingId: string; driver: FleetDriver; since: IsoDateTime }
  /** Cyprien 14 Dec: a return past its time the fleet manager has not checked yet (keys, car, odometer). */
  | { kind: 'returnCheck'; bookingId: string; driver: FleetDriver; due: IsoDateTime; returnedAt?: IsoDateTime; declared?: { odometerKm: number; keyReturned: boolean } }
  /** Licence check at pick-up (Cyprien 14 Dec): a booking whose driver must still show their licence to the desk. */
  | { kind: 'licence'; bookingId: string; driver: FleetDriver; from: IsoDateTime; dueBy: IsoDateTime; late: boolean; reason: 'none' | 'expired' | 'recheck' | 'category'; need: string }
  | { kind: 'due'; due: 'mfk' | 'service'; on?: IsoDate; inKm?: number; by: 'date' | 'km' }
  | { kind: 'draftBlock'; blockId: string; from: IsoDateTime; to: IsoDateTime | null; reason: BlockReason; clashes: number }
);

/** GET /api/fleet/overview?siteId= : the Fleet screen's header (tiles and Needs you), the same in every view. */
export interface FleetOverview {
  vehicles: number;
  byShape: Partial<Record<FleetVehicleShape, number>>;
  out: { count: number; late: number; backBy?: IsoDateTime };
  free: { count: number; noBookingToday: number };
  offService: { count: number; vehicles: { vehicleId: FleetVehicleId; name: string; until: IsoDateTime | null; reason: BlockReason }[] };
  /** Most urgent first: late returns, damage that stops bookings, other damage, due dates, draft blocks. */
  needsYou: FleetNeed[];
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
    bookings: { count: number; movedByDesk: number; /** R5 (N-09): every booking from now on, all vehicles (the modules switch warns with it). */ ahead?: number };
    needsYou: {
      count: number;
      damage: number;
      inspectionDue: number;
      lateReturns: number;
      /** One line per thing to do, with the vehicle it is about ("Toyota Corolla TS: damage to decide"). */
      /** R5 (N-06): `employeeId` = who reported the damage, or who is late back. */
      items?: { vehicleId: string; vehicleName: string; kind: 'damage' | 'due' | 'late'; text: TextRef; employeeId?: string; damageId?: string }[];
    };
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
  now: FleetNow;
  bookedPct90: number;
  /** Fleet screens: row label, next booking, use over the last 90 days against the shape's target. */
  shape?: FleetVehicleShape;
  electric?: boolean;
  next?: { bookingId: string; from: IsoDateTime; to: IsoDateTime; who: FleetWho };
  use90?: VehicleUse;
  due: { kind: 'mfk' | 'service' | 'tyres'; on?: IsoDate; inKm?: number }[];
  openDamage: number;
}

/** POST/PUT /api/fleet/vehicles. */
/**
 * POST/PUT /api/fleet/vehicles. F10: an optional field sent as `null` is cleared (JSON drops
 * `undefined`, so a PUT that leaves a field out keeps its value).
 */
export type FleetVehicleBody = Omit<FleetVehicle, 'id' | 'odometerKm' | 'energyPct' | 'bookableByText' | OptionalVehicleField> & { odometerKm?: number } & { [K in OptionalVehicleField]?: FleetVehicle[K] | null };
type OptionalVehicleField = 'plate' | 'poolId' | 'space' | 'seats' | 'rangeKm' | 'energy' | 'mfkDue' | 'serviceDue' | 'tyres' | 'note' | 'bookableBy';

/** GET /api/fleet/vehicles/:id (A16). */
export interface VehicleDetail {
  vehicle: FleetVehicle;
  category: FleetCategory;
  siteName: string;
  carParkName: string;
  upcoming: (FleetBooking & { who: FleetWho })[];
  blocks: VehicleBlock[];
  /** Last returned trips: day, who, where to, km, damage. */
  lastTrips: {
    bookingId: string;
    day: IsoDate;
    /** Y10: the booking's hours (local date-times). */ from?: IsoDateTime;
    to?: IsoDateTime;
    who: FleetWho;
    toLabel?: string;
    km?: number;
    /** Damage reported on this booking. */
    damage?: string;
    /**
     * Marc (run 3): damage reported on the vehicle (by the desk or on no booking) after this trip
     * ended and before the next one started: the trip is the last one before it was seen.
     */
    damageAfter?: { id: string; description: string; at: IsoDateTime }[];
  }[];
  damage: DamageReport[];
  /**
   * R5 (N-06): per damage id, who reported it, the booking it was reported on, its photos. Marc
   * (run 3): the desk user who entered it, closed it, and its corrections, by name.
   */
  damageFacts?: Record<
    string,
    {
      who?: FleetWho;
      booking?: { id: string; from: IsoDateTime; to: IsoDateTime; vehicleId: string };
      photoUrls: string[];
      enteredBy?: string;
      closedBy?: string;
      corrections?: { at: IsoDateTime; byName: string; description: string }[];
    }
  >;
  /** Marc (run 3): per block id, the desk user who entered the off-service period and when. */
  blockFacts?: Record<string, { byName: string; at: IsoDateTime }>;
  due: FleetVehicleRow['due'];
  /** "Licence B seen by the desk, staff at Lausanne HQ and Renens." */
  bookableByText: TextRef;
  last90: { bookedPct: number; km: number; costPerKmChf: Chf; noShows: number };
  /** Fleet screens: the same Now line and use as the Fleet screen's row. */
  now?: FleetNow;
  shape?: FleetVehicleShape;
  electric?: boolean;
  use90?: VehicleUse;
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
    /** Marc (run 3): the proposed vehicle is at another site than the blocked one (its site's name): the person must go there. */
    proposedOtherSite?: string;
  }[];
  /** "3 bookings clash. Proposed: a free car of the same kind." */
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
  /**
   * Y10: the desk confirmed a vehicle at another site than the person's. Without it, a booking
   * whose only free vehicle is elsewhere is refused (409 `vehicleOtherSite`, the message names the vehicle and place).
   */
  otherSiteOk?: boolean;
}

/** PUT /api/fleet/bookings/:id: the desk moves a booking (drag to another car of the category, other times). */
export interface DeskFleetBookingChange {
  vehicleId?: FleetVehicleId;
  from?: IsoDateTime;
  to?: IsoDateTime;
  /** Tell the person (default yes when the vehicle or the times change). */
  notify?: boolean;
}

/** PUT /api/fleet/damage/:id (Marc, run 2): the desk corrects an open report's text or severity; the old text is kept. */
export interface DamageCorrectBody {
  description?: string;
  severity?: DamageReport['severity'];
}

/** POST /api/fleet/damage/:id/decide. */
export interface DamageDecideBody {
  /** Run 4: `reopen` opens a noted or repaired report again (its block, if cancelled, stays cancelled). */
  action: 'noted' | 'repaired' | 'block' | 'reopen';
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
  /** Where the desk opens the receipt the person sent with their answer to the last question. */
  answerReceiptUrl?: string;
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
  /** "Claims within 5 % of the route planner price are approved automatically." */
  ruleText: TextRef;
}

/** POST /api/travel/claims/:id/decide. `refundAmount` takes `chf`; `refuse` needs a note. */
export interface ClaimDecideBody {
  action: 'refundReference' | 'refundClaimed' | 'refundAmount' | 'refuse' | 'ask';
  chf?: Chf;
  note?: string;
}

/** POST /api/travel/trips/:id/decide. */
export interface TripDecideBody {
  action: 'approve' | 'refuse';
  note?: string;
}

/**
 * J0-J2 (Cyprien 10 Dec): the desk reads trips, a trip is the parent of its claims (cost lines),
 * each decided on its own. No bulk decision: the desk checks every ticket.
 */
/** Where a trip stands: before its day, after it (costs may still come), every cost decided, cancelled. */
export type TripPhase = 'planned' | 'travelled' | 'settled' | 'cancelled';
/** The policy check of the chosen option: inside, a reason given (no decision needed), approval asked, decided. */
export type TripCheck = 'inside' | 'reason' | 'approval' | 'approved' | 'refused';
/** GET /api/travel/trips?view=: `todo` = approval asked or a claim waiting (any month), `upcoming` from today, `travelled` / `all` of `month`. */
export type TripListView = 'todo' | 'upcoming' | 'travelled' | 'all';

/** One row of the desk's Business trips list. */
export interface TripListRow {
  id: string;
  date: IsoDate;
  who: FleetWho;
  /** Absent: a trip recorded after the fact with a claim (nothing chosen in the tool). */
  mode?: TripMode;
  /** The pool vehicle category of the chosen option (`van`, `small-ev`). */
  categoryId?: string;
  fromLabel: string;
  toLabel: string;
  purpose?: string;
  costCentre: string;
  check: TripCheck;
  /** The verdict of the chosen option ("Needs approval: a pool car is free"). */
  rule?: TextRef;
  reason?: { kind: CarReason; note?: string };
  phase: TripPhase;
  /** What the company paid: the pool vehicle at its internal price (an estimate until it is back). */
  companyChf: Chf;
  /** Refunds approved or paid. */
  refundChf: Chf;
  /** Claims waiting for the desk. */
  waiting: number;
  claims: number;
  /** The claim the trip still expects (ticket or km), at its reference, when none was sent. */
  expectedChf?: Chf;
  /** Approval asked, or a claim waiting: the desk acts. */
  needsYou: boolean;
  recordedAfter?: boolean;
}

export interface TripList {
  view: TripListView;
  month: IsoMonth;
  rows: TripListRow[];
  counts: Record<TripListView, number>;
  /** The payroll month a refund approved today is paid with, and its cut-off. */
  payMonth: IsoMonth;
  payrollClosesOn?: IsoDate;
  payOn?: IsoDate;
}

/** One event of a trip, oldest first ("Searched", "Chose the train", "Ticket sent", "Refunded CHF 22.20"). */
export interface TripEvent {
  at: IsoDateTime;
  text: TextRef;
  /** A desk user's name, when the desk did it. */
  by?: string;
}

/** GET /api/travel/trips/:id: the trip with its route, policy check, claims, pool vehicle and history. */
export interface TripDeskView {
  trip: BusinessTrip;
  row: TripListRow;
  /** The option chosen, as it was shown. */
  chosen?: TripOption;
  /** The Paths price of the trip by public transport and what refunded tickets already took from it. */
  budget?: { reference: RefundReference; usedChf: Chf; leftChf: Chf };
  /** Every claim of the trip (waiting ones carry the one-click amounts). */
  claims: ClaimRowDesk[];
  booking?: { id: string; vehicleName: string; plate?: string; from: IsoDateTime; to: IsoDateTime; status: FleetBooking['status']; km?: number; chf: Chf; estimate: boolean; perKmChf: Chf };
  /** Expected cost still to claim (ticket or km), with its words. */
  expected?: { kind: ClaimKind; chf: Chf; line: TextRef };
  approvalBy?: string;
  history: TripEvent[];
  /** Approve (approval asked) or refuse (approval asked, or a reason given before the trip). */
  can: { approve: boolean; refuse: boolean };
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
  /** `vehicleId: null` = a group (the e-bikes, `count` of them). */
  byVehicle: {
    vehicleId: FleetVehicleId | null;
    label: string;
    bookedPct: number;
    kind: FleetVehicleKind;
    count?: number;
    /** Fleet screens (11 Dec): one row per vehicle (e-bikes too), with its shape, site and use against its shape's target. */
    shape?: FleetVehicleShape;
    electric?: boolean;
    siteName?: string;
    use?: VehicleUse;
  }[];
  /** Fleet screens: each shape's total (trips), its average use and target. */
  byShape?: { shape: FleetVehicleShape; count: number; trips: number; measure: VehicleUse['measure']; value: number; target?: number; low: boolean }[];
  /** Fleet screens: damage reported in the period and working days lost off service by reason. */
  damage?: { reports: number; blocking: number; daysLost: { damage: number; service: number; other: number } };
  /** Below this share the report suggests moving or dropping vehicles. */
  idleBelowPct: number;
  idleText?: TextRef;
  destinations: { label: string; location: LatLon; trips: number }[];
  /** Permit holders who often drive to customers in their own car: a pool car case (Employees filter). */
  permitDrivers: { count: number; minTrips: number; employeeIds: EmployeeId[] };
  /** F8: what each cost centre was charged (pool vehicles at the internal price, refunded claims). G7: moved to Finance; the screen no longer shows it. */
  byCostCentre?: FleetCostCentreLine[];
  /** G6: trips outside the policy in the period, and how long the desk took to answer (hours, median). */
  approvals?: { pending: number; approved: number; refused: number; medianHours: number | null };
  /** G6: claims in the period by where they stand. */
  claims?: { sent: number; auto: number; waiting: number; approved: number; refused: number; refundedChf: Chf };
  /** G6: vehicles out of service (applied blocks) in the period, with the days lost. */
  outOfService?: { vehicleId: FleetVehicleId; label: string; days: number; reasons: string[]; shape?: FleetVehicleShape; siteName?: string }[];
}

/** F8: one cost centre in the fleet report and the category 6 workbook. */
export interface FleetCostCentreLine {
  costCentre: string;
  trips: number;
  fleetBookings: number;
  fleetKm: number;
  fleetChf: Chf;
  claims: number;
  claimsChf: Chf;
  co2Kg: number;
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

/**
 * The empty answer of every pending fleet GET. All fleet routes have landed (F5-F8): kept empty
 * for the next pending route.
 */
export const FLEET_PENDING_GETS: Partial<Record<RouteKey, (c: PendingCtx) => unknown>> = {};

/** Who may call each pending fleet GET: desk or employee (the caller is loaded for /api/me routes). */
export const FLEET_PENDING_GET_NEEDS: Partial<Record<RouteKey, { who: 'desk' | 'employee' | 'any'; employee?: 'param' | 'caller' }>> = {};

/** Labels the screens need for categories without loading the policy (fallback English). */
export function categoryLabel(c: FleetCategory | undefined, lang: keyof Localized = 'en'): string {
  return c ? (c.label[lang] ?? c.label.fr) : '';
}
