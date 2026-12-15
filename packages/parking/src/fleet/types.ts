/**
 * Fleet and business trips (F0, 10 Dec 2026): pool vehicles per site, their calendar and blocks,
 * the employee's trip for work (Paths options under the company's travel policy), pool vehicle
 * bookings with check-out and return, damage reports, and refunds of trip mobility costs priced by
 * Paths. Review page: project files reviews/fleet/index.html; mockups specs/fleet-mockups/.
 *
 * Everything hangs off the sites, car parks, pools and employees of ../types.ts. Re-exported from
 * there, so `import type { FleetVehicle } from '@pareto/parking/types'` works.
 *
 * Decisions (Cyprien accepted the review page's suggestions, 10 Dec):
 * - Same desk and employee apps, own folder (`src/fleet`), product name later.
 * - Pass coverage: the pass type and zones are declared and checked against the PT subsidy proof;
 *   the part of a trip outside the pass is priced from the last stop inside it.
 * - Refund basis is company config: half-fare and 2nd class by default, 1st above a trip length.
 * - No approval inside the policy; desk approval outside it; claims within 5 % of the reference
 *   are approved on sending.
 * - Pool cars hold real spaces: a pool with purpose `fleet` in a car park.
 * - Trips from home: refund the shorter of home and site to the place (company option).
 * - Employee pays and claims; a company SBB account is a later integration.
 * - Private use of pool cars: later. Pool e-bikes are booked like cars (short minimum).
 * - Partner car sharing (Mobility) is shown with a link, never booked here.
 */
import type {
  CarParkId,
  Chf,
  ClockTime,
  Condition,
  DeskUserId,
  EmployeeId,
  FileId,
  Id,
  IsoDate,
  IsoDateTime,
  LatLon,
  Localized,
  PoolId,
  SiteId,
  TextRef,
} from '../types.js';

export type FleetVehicleId = Id;
export type FleetCategoryId = Id;
export type FleetBookingId = Id;
export type VehicleBlockId = Id;
export type DamageId = Id;
export type BusinessTripId = Id;
export type ClaimId = Id;
export type PlaceId = Id;

// ---------------------------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------------------------

/** What a pool vehicle is. E-bikes and cargo bikes are booked like cars, in the same calendar. */
export type FleetVehicleKind = 'car' | 'ev' | 'van' | 'ebike' | 'cargoBike';

/**
 * Fleet screens (11 Dec): what a vehicle looks like, apart from its energy. `kind` mixes the two
 * (`ev` = an electric car); `shape` groups and icons, `energy` gives the EV tag.
 */
export type FleetVehicleShape = 'car' | 'van' | 'ebike' | 'cargoBike';
export type VehicleEnergy = 'electric' | 'hybrid' | 'petrol' | 'diesel';

/** Extras people filter on ("tow bar", "winter tyres"). */
export type VehicleFeature = 'towBar' | 'winterTyres' | 'childSeat' | 'roofRack' | 'automatic' | 'fourByFour' | 'chargingCable';

/**
 * What people book: "Small EV", "Van", "E-bike". The system picks the vehicle, so the desk can swap
 * cars of a category without asking anyone (`FleetBooking.vehicleId` may change, the category stays).
 * Company configuration: `TravelPolicy.categories`.
 */
export interface FleetCategory {
  id: FleetCategoryId;
  label: Localized;
  kind: FleetVehicleKind;
  /** Seats the category promises at least (a van for 3). */
  seats?: number;
}

/** Where the key is: at reception, in a key box with a code, or in the phone (keyless, later). */
export interface VehicleKeys {
  kind: 'reception' | 'keyBox' | 'digital';
  /** "Key box at the garage entrance", "Reception, ground floor". */
  where?: Localized;
  /** Key box number. The code itself is made per booking (`FleetBookingView.keyCode`). */
  box?: string;
}

/** A pool vehicle of a site. */
export interface FleetVehicle {
  id: FleetVehicleId;
  /** "VW ID.3", "Flyer #1". */
  name: string;
  /** Absent for bikes. */
  plate?: string;
  kind: FleetVehicleKind;
  categoryId: FleetCategoryId;
  siteId: SiteId;
  /** Where it is picked up and returned (the same place: no one-way trips). */
  carParkId: CarParkId;
  /** The `fleet` pool whose space it holds (cars and vans); absent for bikes at a rack. */
  poolId?: PoolId;
  /** Named space ("F2", "-1/F2") or rack ("rack 1"). */
  space?: string;
  seats?: number;
  /** Electric range when full, km (EV, e-bike). */
  rangeKm?: number;
  /** Fleet screens: electric, hybrid, petrol or diesel (cars and vans). Absent: electric when `kind` is `ev`. */
  energy?: VehicleEnergy;
  features: VehicleFeature[];
  /** Internal price charged to the trip's cost centre. */
  internalPrice: { perKmChf: Chf; perHourChf?: Chf };
  /** Who may book it (licence seen, department, site); absent = every employee of the company. Same rule builder as parking offers. */
  bookableBy?: Condition;
  /** Read-only sentence of `bookableBy` for the employee ("Licence B seen by the desk"). */
  bookableByText?: TextRef;
  status: 'active' | 'retired';
  /** Last known odometer and battery or fuel, from the last return. */
  odometerKm: number;
  energyPct?: number;
  /** Next MFK (Swiss periodic inspection). */
  mfkDue?: IsoDate;
  /** Next service, by date or km, whichever first. */
  serviceDue?: { on?: IsoDate; atKm?: number };
  tyres?: 'summer' | 'winter' | 'allSeason';
  keys: VehicleKeys;
  /**
   * Licence check at pick-up (Cyprien 14 Dec): the licence category a driver needs ("B", "C1" for a van
   * over 3.5 t, "BE" with a trailer). Absent: "B" for cars and vans, none for bikes.
   */
  licenceNeeded?: string;
  /** Internal note for the desk. */
  note?: string;
}

/** Why a vehicle is off service. */
export type BlockReason = 'service' | 'inspection' | 'damage' | 'tyres' | 'other';

/**
 * A vehicle off service between two times. Bookings that clash are moved to a free vehicle of the
 * same category, or cancelled and the person told (`fixes`, worked out by the engine, edited by the
 * desk before applying).
 */
export interface VehicleBlock {
  id: VehicleBlockId;
  vehicleId: FleetVehicleId;
  from: IsoDateTime;
  /** Null = until the desk puts it back. */
  to: IsoDateTime | null;
  reason: BlockReason;
  /** "Rear bumper, garage Emil Frey Crissier". */
  note?: string;
  /** The damage report that blocked it. */
  damageId?: DamageId;
  status: 'draft' | 'applied' | 'ended' | 'cancelled';
  createdAt: IsoDateTime;
  by: DeskUserId;
  appliedAt?: IsoDateTime;
  fixes?: BlockFix[];
}

/** What a block does to one clashing booking. */
export interface BlockFix {
  bookingId: FleetBookingId;
  action: 'move' | 'cancel';
  /** For `move`: the free vehicle of the same category. */
  toVehicleId?: FleetVehicleId;
  /** Set when the person was told (notify()). */
  notifiedAt?: IsoDateTime;
}

// ---------------------------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------------------------

export type FleetBookingStatus = 'confirmed' | 'out' | 'returned' | 'cancelled' | 'noShow';

/** Why someone takes a car when the policy prefers PT (the reason the desk sees). */
export type CarReason = 'equipment' | 'severalStops' | 'noPtBack' | 'other';

/** The odometer and battery or fuel at check-out or return (two fields in the demo). */
export interface VehicleReading {
  at: IsoDateTime;
  odometerKm: number;
  /** Battery (EV, e-bike) or fuel, %. */
  energyPct?: number;
}

/** A pool vehicle booked for a time window. */
export interface FleetBooking {
  id: FleetBookingId;
  /** What was asked for; the vehicle may be swapped within it. */
  categoryId: FleetCategoryId;
  vehicleId: FleetVehicleId;
  employeeId: EmployeeId;
  /** The business trip it serves; absent when booked from the calendar without a trip. */
  tripId?: BusinessTripId;
  from: IsoDateTime;
  to: IsoDateTime;
  /** Pick-up and return (the vehicle's car park). */
  carParkId: CarParkId;
  costCentre: string;
  /** Colleagues coming along (they opted in by being named by the driver; never listed to others). */
  passengers?: EmployeeId[];
  /** "Customer visit Atelier Nord, Yverdon". */
  purpose?: string;
  reason?: { kind: CarReason; note?: string };
  status: FleetBookingStatus;
  createdAt: IsoDateTime;
  /** The desk made it for the person (D0 `MadeByDesk` shape). */
  madeBy?: { deskUserId: DeskUserId; at: IsoDateTime; channel?: 'phone' | 'email' | 'desk' };
  checkOut?: VehicleReading;
  returned?: VehicleReading & { keyReturned: boolean; note?: string };
  damageIds?: DamageId[];
  /** The desk or a block moved it to another vehicle of the category. */
  moved?: { fromVehicleId: FleetVehicleId; at: IsoDateTime; by: DeskUserId; blockId?: VehicleBlockId }[];
  cancelledAt?: IsoDateTime;
  cancelledBy?: EmployeeId | DeskUserId;
  /** Internal charge to the cost centre once returned: km x per km (+ hours x per hour). */
  chargeChf?: Chf;
  /** Cyprien 14 Dec: the fleet manager's check after the return time (keys in the box, the car, the odometer). */
  check?: ReturnCheck;
  /** Why a booking closed as a no-show early: the desk had not seen the driver's licence by the end of the key window. */
  noShowReason?: 'licenceNotChecked';
}

/** The fleet manager's return check of one booking (Cyprien 14 Dec, sim-world-1). */
export interface ReturnCheck {
  at: IsoDateTime;
  by: DeskUserId;
  /** The car is in its bay. */
  carThere: boolean;
  keyInBox: boolean;
  /** Read on the dashboard (when the car is there). */
  odometerKm?: number;
  energyPct?: number;
  condition: 'ok' | 'dirty' | 'damage';
  note?: string;
  /** The damage report the check opened. */
  damageId?: DamageId;
  /** Check reading minus what the driver entered (km), when they differ. */
  odometerGapKm?: number;
  /** The driver had not returned it in the app: the check recorded the return. */
  returnedByCheck?: boolean;
}

/** A damage report from a return or from the desk: a desk task; it may block the vehicle. */
export interface DamageReport {
  id: DamageId;
  vehicleId: FleetVehicleId;
  bookingId?: FleetBookingId;
  /** Who reported it; absent = the desk. */
  employeeId?: EmployeeId;
  at: IsoDateTime;
  description: string;
  photos: FileId[];
  /** `blocks`: the car should not be driven (the desk is asked to take it off at once). */
  severity: 'minor' | 'blocks';
  status: 'open' | 'noted' | 'repaired';
  /** The block it led to. */
  blockId?: VehicleBlockId;
  closedAt?: IsoDateTime;
  closedBy?: DeskUserId;
  /** Marc (run 3): the desk user who entered it at the desk (absent on older records and employee reports). */
  enteredBy?: DeskUserId;
  /** Marc (run 2): the desk corrected the text or severity; what it said before, who and when. */
  corrections?: { at: IsoDateTime; by: DeskUserId; description: string; severity: 'minor' | 'blocks' }[];
  /** Run 4 (Marc, Claire): a report closed by mistake ("Noted, keep driving") opened again; what it was, who and when. */
  reopenings?: { at: IsoDateTime; by: DeskUserId; was: 'noted' | 'repaired'; closedBy?: DeskUserId }[];
}

// ---------------------------------------------------------------------------------------------
// Places and trips
// ---------------------------------------------------------------------------------------------

/** A place people travel to for work: a customer, a supplier, another site. */
export interface Place {
  id: PlaceId;
  name: string;
  kind: 'customer' | 'supplier' | 'site' | 'event' | 'other';
  address: string;
  town: string;
  location: LatLon;
  /** `company`: on everyone's list (desk-made); else saved by this employee only. */
  owner: 'company' | EmployeeId;
  /** Default cost centre or project code for trips there. */
  costCentre?: string;
  /** Who people see or call there (a customer's contact, a supplier's desk). */
  contact?: { name?: string; phone?: string; email?: string };
  /** Archived by the desk: off the search for new trips; past trips keep it. */
  archivedOn?: IsoDate;
  /** JM task 2 (O5): made from an employee's request (`placeRequest` offer) once the desk approved it. */
  requestId?: string;
}

/** How a trip for work is made. `video` = held by video call instead (always an option). */
export type TripMode = 'video' | 'pt' | 'fleetBike' | 'fleetCar' | 'ownCar' | 'partner';

/**
 * What the policy says of one option. `pick`: the first allowed in the company's order; `allowed`;
 * `reason`: allowed with a reason the desk sees; `approval`: the desk approves before the trip;
 * `notRefunded`: possible but the company pays nothing; `notOffered`: shown greyed with why.
 */
export type VerdictLevel = 'pick' | 'allowed' | 'reason' | 'approval' | 'notRefunded' | 'notOffered';

export interface PolicyVerdict {
  level: VerdictLevel;
  /** "Saves 24 min each way", "Over the 15 km limit" (keys `travel.verdict.*`). */
  text: TextRef;
}

/** One leg of a PT trip as priced: which part the pass covers. */
export interface PricedLeg {
  /** Stop names. */
  from: string;
  to: string;
  /** Line name ("IC 51", "2"). */
  line?: string;
  chf: Chf;
  /** Covered by the employee's pass (zones, route, GA). */
  covered: boolean;
  /** "Mobilis zones 11, 12". */
  coveredBy?: string;
}

/**
 * The reference price of a PT trip, from Paths at the time it was planned: what the company would
 * refund. Stored on the trip and on the claim, so the desk compares a receipt with it.
 */
export interface RefundReference {
  source: 'paths' | 'manual';
  at: IsoDateTime;
  fareClass: '1' | '2';
  halfFare: boolean;
  /** Outbound and back, each with its legs. */
  ways: { label: 'out' | 'back'; tripId?: string; legs: PricedLeg[]; chf: Chf }[];
  /** Price of the whole trip at that class and basis. */
  fullChf: Chf;
  /** Part the pass already covers. */
  coveredChf: Chf;
  /** What may be refunded: full - covered (then the from-home rule). */
  refundableChf: Chf;
  /** Some rides could not be priced (abroad, on demand): the refundable price is a floor. */
  partial?: boolean;
  /** Trips from home: what the from-home rule did ("shorter of home and site: from the site"). */
  fromHome?: { rule: TravelPolicy['fromHome']; usedFrom: 'home' | 'site'; homeChf?: Chf; siteChf?: Chf };
  /** "Half-fare, 2nd class, single ticket (Alliance SwissPass)". */
  basisText?: TextRef;
}

/** One option of a trip search, as shown (time, cost, CO2, verdict). Stored on the trip as it was shown. */
export interface TripOption {
  /** Stable within the trip: "pt", "fleetCar:small-ev", "ownCar", "video", "partner:mobility". */
  id: string;
  mode: TripMode;
  /** "Train, bus", "Pool car", "Mobility car sharing". */
  label: TextRef;
  /** One way, door to door; 0 for video. */
  durationMin: number;
  /** Back, when different (PT). */
  backDurationMin?: number;
  /** One way. */
  km?: number;
  /** What the trip costs the company, both ways: refundable ticket, internal fleet price, km allowance. */
  costChf: Chf;
  /** "Half-fare, 2nd class", "CHF 0.70/km", "Charged to CC 4100". */
  costBasis?: TextRef;
  /** Both ways, kg CO2e (Pareto factors). */
  co2Kg: number;
  verdict: PolicyVerdict;
  /** PT: the connections (Paths trip ids) of the policy pick, out and back. */
  ptTripIds?: { out?: string; back?: string };
  /** PT: the reference price at the time of the search. */
  reference?: RefundReference;
  /** Fleet: the category and how many of it are free for the window. */
  categoryId?: FleetCategoryId;
  free?: number;
  /** Partner car sharing: where to book it. */
  link?: string;
  /** Video: what it saves against the policy pick ("2 h 02, CHF 20.00, 0.6 kg CO2e"). */
  saves?: { minutes: number; chf: Chf; co2Kg: number };
}

/** Where a trip starts: home, the employee's site, or an address. */
export interface TripEnd {
  kind: 'home' | 'site' | 'place' | 'address';
  siteId?: SiteId;
  placeId?: PlaceId;
  label: string;
  location: LatLon;
}

/** A trip for work: searched, chosen, maybe approved, then done and maybe claimed. */
export interface BusinessTrip {
  id: BusinessTripId;
  employeeId: EmployeeId;
  createdAt: IsoDateTime;
  purpose?: string;
  from: TripEnd;
  to: TripEnd;
  date: IsoDate;
  /** Arrive by (default) or leave at. */
  time: { arriveBy?: ClockTime; departAt?: ClockTime };
  /** Leave the place at; null = one way. */
  returnAt: ClockTime | null;
  costCentre: string;
  /** Every option as it was shown, so a later policy change does not rewrite history. */
  options: TripOption[];
  /** `draft`: searched, nothing chosen yet. */
  status: 'draft' | 'planned' | 'done' | 'cancelled';
  chosen?: {
    mode: TripMode;
    optionId: string;
    /** PT: the connections taken. */
    ptTripIds?: { out?: string; back?: string };
    reason?: { kind: CarReason; note?: string };
    at: IsoDateTime;
  };
  /** Outside the policy: the desk approves first. `none` inside the policy. */
  approval: 'none' | 'pending' | 'approved' | 'refused';
  approvalDecision?: { by: DeskUserId; at: IsoDateTime; note?: string };
  fleetBookingId?: FleetBookingId;
  claimIds?: ClaimId[];
  /**
   * F9: what the search knew (durations, frequency, free pool vehicles, the PT rides with their
   * fares), so the policy screen can show this trip's options under a policy being edited.
   * Absent on older trips (then no preview).
   */
  facts?: TripFacts;
  /**
   * J0 (Cyprien 10 Dec): every claim belongs to a trip. A cost sent for a trip not planned in the
   * tool records the trip first (no options, nothing chosen, done); reports leave it out.
   */
  recordedAfter?: boolean;
}

// ---------------------------------------------------------------------------------------------
// Trip facts (the input of the policy verdicts, F2; kept on the trip for the F9 preview)
// ---------------------------------------------------------------------------------------------

/** One ride as the fare service priced it (`BusinessTripFile.fares[..].legs`). */
export interface FareLegInput {
  from: string;
  to: string;
  line?: string;
  zones?: string[];
  /** 2nd class price, at `halfFare` basis; NaN or absent = not priced. */
  second?: number;
  first?: number;
  halfFare: boolean;
}

/** One way of the trip: its rides and duration (the class rule reads it). */
export interface WayInput {
  label: 'out' | 'back';
  tripId?: string;
  durationMin: number;
  legs: FareLegInput[];
}

/** A pool vehicle category for the trip's window: how many are free and what it costs. */
export interface FleetFact {
  categoryId: FleetCategoryId;
  kind: FleetVehicleKind;
  label: string;
  free: number;
  perKmChf: Chf;
  perHourChf?: Chf;
}

/** What the caller knows about the trip. Durations and km are one way, door to door. */
export interface TripFacts {
  /** Out and back (false = one way). */
  returns: boolean;
  pt: {
    durationMin: number;
    backDurationMin?: number;
    /** Departures an hour around the asked time (the bad-PT frequency rule). */
    departuresPerHour: number;
    km: number;
    /** Refundable price both ways (after pass coverage), from `refundReference`. */
    refundChf: Chf;
    reference?: RefundReference;
    tripIds?: { out?: string; back?: string };
    /** The priced rides, to price the trip again under another policy (F9). */
    ways?: WayInput[];
  } | null;
  car: { durationMin: number; km: number } | null;
  bike: { durationMin: number; km: number } | null;
  /** Pool car and van categories at the trip's site, in the order to offer them. */
  fleetCars: FleetFact[];
  /** R5 (N-06): why there is no pool car at all ('licence': none on file; 'module': the fleet module is off). */
  noFleetCar?: 'licence' | 'module';
  /** Pool e-bike and cargo bike categories. */
  fleetBikes: FleetFact[];
  /** Hours the pool vehicle would be booked (for a price per hour). */
  bookedHours: number;
  partners: TravelPartner[];
}

// ---------------------------------------------------------------------------------------------
// Claims
// ---------------------------------------------------------------------------------------------

/** Trip mobility costs only (not meals, hotels, per diems: a general expense tool is another product). */
export type ClaimKind = 'ptTicket' | 'kmAllowance' | 'parking' | 'other';

export type ClaimStatus = 'draft' | 'sent' | 'approved' | 'refused' | 'paid';

/** Why a claim stopped for the desk (keys `travel.stop.*`). */
export type ClaimStop = 'overReference' | 'fullFareNoHalfFare' | 'firstClass' | 'late' | 'noReceipt' | 'poolCarFree' | 'noReference' | 'other';

/** B8 (Y12): the parts of a claim title the tool wrote: "Train Lausanne → Fribourg and back". */
export interface ClaimTitle {
  kind: 'train' | 'car' | 'parking';
  from?: string;
  to: string;
  back?: boolean;
  km?: number;
}

/** A refund of a trip's mobility cost, priced against Paths, paid with the salary. */
export interface ExpenseClaim {
  id: ClaimId;
  employeeId: EmployeeId;
  /** J0: always set on new claims (a trip is recorded first when none was planned). */
  tripId?: BusinessTripId;
  kind: ClaimKind;
  /** The trip's date. */
  date: IsoDate;
  /** "Train Lausanne → Fribourg", "Own car Renens → Payerne, 92 km". */
  description: string;
  /**
   * B8 (Y12): what the tool wrote as `description` when the person wrote none, as parts, so each
   * screen says it in its own language (`claimTitle`). Absent = the person's own words.
   */
  title?: ClaimTitle;
  claimedChf: Chf;
  receipt?: FileId;
  /** Own car: km both ways (from Paths, else typed). */
  km?: number;
  /** The Paths reference at the time of the trip (PT), or km x allowance (own car). */
  reference?: RefundReference;
  referenceChf?: Chf;
  /** The person says the pass covered it all: nothing to refund, kept for the record. */
  coveredByPass?: boolean;
  costCentre: string;
  status: ClaimStatus;
  sentAt?: IsoDateTime;
  /** Within `TravelPolicy.claims.autoApproveWithinPct` of the reference: approved on sending. */
  autoApproved?: boolean;
  /** Why it waits for the desk. */
  stops?: ClaimStop[];
  approvedChf?: Chf;
  decision?: { by: DeskUserId; at: IsoDateTime; action: 'refundReference' | 'refundClaimed' | 'refundAmount' | 'refuse'; note?: string };
  /** The payroll month it is paid with (P7 export, wage type of `travelRefund`). */
  payrollMonth?: string;
  /** F7: the class on the ticket, when the person said (a 1st class ticket on a 2nd class reference stops). */
  receiptClass?: '1' | '2';
  /** F7: what the person wrote with it ("bought on board", "the saver ticket was sold out"). */
  note?: string;
  /** F7: questions the desk asked about it (`ask`); the claim waits for the desk again once answered. */
  questions?: {
    by: DeskUserId;
    at: IsoDateTime;
    note: string;
    /** The person's answer (E10, POST /api/me/claims/:id/answer); a new receipt may come with it. */
    answer?: { at: IsoDateTime; text: string; receipt?: FileId };
  }[];
}

// ---------------------------------------------------------------------------------------------
// The employee's PT pass and driving licence
// ---------------------------------------------------------------------------------------------

/**
 * The PT pass the employee holds: what a refund leaves out. Declared by the employee or taken from
 * the PT subsidy proof (`source`), checked by the desk against it.
 */
export interface PtPass {
  kind: 'none' | 'GA' | 'zones' | 'route';
  /** Half-fare travelcard, alone (`kind: 'none'`) or with a zone or route pass. */
  halfFare: boolean;
  gaClass?: '1' | '2';
  /** Zone pass: network and zones ("Mobilis", ["11", "12"]). */
  zones?: { network: string; zones: string[] };
  /** Route pass: the two stops. */
  route?: { from: string; to: string };
  validUntil?: IsoDate;
  source: 'declared' | 'ptSubsidyProof';
  checkedAt?: IsoDateTime;
}

/**
 * Licence check at pick-up (Cyprien 14 Dec 2026). Anyone may book a pool car; the desk sees the
 * driver's licence in person before the first pick-up and again once the last check is older than
 * `recheckMonths`. Until then the key box code is held back. The booking asks the driver to come by
 * `deadline` (working days before pick-up, at a time); a booking made later says "before pick-up".
 */
export interface LicenceCheckPolicy {
  recheckMonths: number;
  deadline: { workingDaysBefore: number; at: ClockTime };
}

/** Driving licence as seen by the desk (no licence verification service in the demo). */
export interface DrivingLicence {
  categories: string[];
  seenAt: IsoDateTime;
  seenBy: DeskUserId;
  expiresOn?: IsoDate;
}

// ---------------------------------------------------------------------------------------------
// Company configuration: travel policy and fleet setup (CompanyConfig.travel)
// ---------------------------------------------------------------------------------------------

/** A car sharing partner shown beside the pool, booked in its own app. */
export interface TravelPartner {
  id: Id;
  name: string;
  kind: 'carSharing' | 'bikeSharing';
  /** Where to book. */
  url: string;
  /** Sites it is shown at; absent = all. */
  siteIds?: SiteId[];
}

/**
 * The company's travel policy (company configuration, edited on the Travel policy screen and in
 * onboarding). Read it with `travelPolicyOf(config)` (config.ts), which fills the tool defaults.
 */
export interface TravelPolicy {
  /** Shown in this order; the first one allowed is the policy pick. */
  modeOrder: TripMode[];
  /** Pool car allowed when it saves this much each way, or PT has fewer departures an hour, or with a reason. */
  fleetCar: { minSavedMin: number; minPtDeparturesPerHour: number; withReason: boolean };
  /** Pool e-bike up to this distance each way. */
  fleetBike: { maxKm: number };
  /** Own car: km allowance; when it is allowed without the desk. */
  ownCar: { kmAllowanceChf: Chf; allowed: 'always' | 'noPoolCarFree' | 'approval' };
  /** PT refund basis; 1st class above this many minutes each way (null = never). */
  ptRefund: { basis: 'halfFare' | 'fullFare'; firstClassAboveMin: number | null };
  /** Leave out what the employee's pass covers. */
  passCoverage: boolean;
  /** Trips from home: refund the shorter of home and site to the place, from home, or from the site only. */
  fromHome: 'shorter' | 'home' | 'site';
  claims: { autoApproveWithinPct: number; withinDays: number };
  fleet: {
    /** Buffer after a booking, per kind (charging, cleaning), min. */
    bufferMin: Partial<Record<FleetVehicleKind, number>>;
    /** Added each side of the trip's times when booking from a trip. */
    handoverMin: number;
    maxBookingDays: number;
    /** Shortest booking, per kind (e-bikes: 60). */
    minBookingMin: Partial<Record<FleetVehicleKind, number>>;
    /** Private use evenings and weekends (later: fringe benefit on the salary statement). */
    privateUse: false;
    /** Days a working day starts and ends for utilisation ("07:00-19:00"). */
    dayFrom: ClockTime;
    dayTo: ClockTime;
    /**
     * Fleet screens: how much each shape of vehicle should be used. Cars and vans: % of working
     * hours booked. Bikes: trips per working day. Under it, a vehicle is "little used".
     */
    usageTarget?: Partial<Record<FleetVehicleShape, number>>;
    /** Licence check at pick-up (Cyprien 14 Dec): read with `travelPolicyOf`, tool defaults in `TRAVEL_DEFAULTS`. */
    licenceCheck?: LicenceCheckPolicy;
  };
  categories: FleetCategory[];
  partners: TravelPartner[];
  /** Where business trip CO2 goes: Scope 3 category 6. Factors per mode, kg CO2e per km (Pareto). */
  /** Ignored since G1 (10 Dec 2026): business travel CO2 uses mobitool v3.1 like commuting. Kept so older saved policies still read. */
  co2KgPerKm?: Partial<Record<'pt' | 'ev' | 'car' | 'van' | 'ebike', number>>;
  /** Applies from (a new policy for the year). Not offered yet: `travelPolicyProblems` refuses it. */
  validFrom?: IsoDate;
}
