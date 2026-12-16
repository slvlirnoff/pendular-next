/**
 * G0: the climate report (A10, `GET /api/reports/climate`): Scope 3 category 7 (commuting) and
 * category 6 (business travel) in one view, with pool vehicles beside them as Scope 1 and 2.
 * Commuting splits, the survey and the cat. 7 rows stay on `GET /api/modal-split` and
 * `GET /api/exports/scope3`; this view adds the totals, business travel and the travel policy.
 *
 * Boundary (Cyprien, 10 Dec 2026): business travel covers the trips made through Pendular (trip
 * search, pool vehicles, claims). Flights, hotels and trains booked elsewhere are out, and said so;
 * an import comes later. Every CO2 figure uses mobitool v3.1, life cycle and direct only.
 */
import type { Chf, ClaimKind, EmployeeId, FleetVehicleKind, IsoDate, SiteId, TripMode } from '../types.js';

/** Factor kinds of a business trip or pool vehicle km. `none`: held by video. */
export type TravelFactor = 'pt' | 'ev' | 'car' | 'van' | 'ebike' | 'none';

/** Business travel modes reported in cat. 6 (pool vehicles are Scope 1/2, not here). */
export type Cat6Mode = Extract<TripMode, 'pt' | 'ownCar' | 'partner' | 'video'>;
export const CAT6_MODES: Cat6Mode[] = ['pt', 'ownCar', 'partner', 'video'];

/** Pool vehicle modes: Scope 1 (fuel) or Scope 2 (charging). */
export type FleetMode = Extract<TripMode, 'fleetCar' | 'fleetBike'>;

/** One category's emissions, life cycle (headline) and direct only, in t CO2e. */
export interface Emissions {
  tCo2e: number;
  tCo2eDirect: number;
  pkm: number;
}

/** One line of business travel or pool vehicle use. */
export interface TravelLine extends Emissions {
  mode: TripMode;
  trips: number;
}

/** Pool vehicles by kind: Scope 1 for fuel cars and vans, Scope 2 for electric cars and bikes. */
export interface FleetScopeLine extends Emissions {
  kind: FleetVehicleKind;
  scope: 1 | 2;
  /** t CO2e of its scope: Scope 1 = direct (fuel), Scope 2 = energy chain (electricity). The headline for pool vehicles. */
  tScope: number;
  trips: number;
  /** Vehicle km (odometer where returned, else the trip's estimate). */
  km: number;
}

/** "Observed per pool": pool vehicle bookings in the year, per pool of spaces (bikes per site). */
export interface PoolUseLine {
  /** The car park pool the vehicles stand in; absent for bikes at a rack (`siteId` then). */
  poolId?: string;
  siteId: SiteId;
  label: string;
  kinds: FleetVehicleKind[];
  bookings: number;
  km: number;
}

/** "Expensed": claims refunded in the year, per kind. */
export interface ExpensedLine {
  kind: ClaimKind;
  claims: number;
  chf: Chf;
  /** Own car: km claimed. */
  km: number;
}

/** "Searched": trips planned in the trip search, by the way chosen (video included). */
export interface SearchedLine {
  mode: TripMode;
  trips: number;
  /** Of them, the policy's own pick. */
  policyPick: number;
}

/** Travel policy: trips and claims inside and outside it. */
export interface PolicyCounts {
  trips: number;
  /** No approval needed. */
  within: number;
  /** Outside the policy, approved by the desk. */
  approvedOutside: number;
  refusedOutside: number;
  pendingOutside: number;
  /** Car trips where PT was the policy's pick (allowed with a reason, or approved). */
  carOverPt: number;
  /** Held by video instead of travelling. */
  video: number;
  claims: {
    sent: number;
    /** Within the reference: approved on sending. */
    auto: number;
    /** Stopped for the desk (above the reference, 1st class, late...). */
    checked: number;
    refused: number;
    /** Sent and not decided yet (with the desk). */
    waiting: number;
  };
}

/** GET /api/reports/climate?year=&siteId=&department= */
export interface ClimateView {
  /** When these figures were computed (app clock, with offset): the API shows the last ones at once and computes again after a change (`?refresh=1` waits for new ones). */
  computedAt?: string;
  year: number;
  siteId: SiteId | 'all';
  department: string | 'all';
  /** Staff in the filter (the per-person figure divides by it). */
  staff: number;
  factors: { lifecycle: string; direct: string };
  /** Scope 3 cat. 7, from the same rows as `GET /api/exports/scope3`. */
  commuting: Emissions;
  /** Scope 3 cat. 6: trips through Pendular, without pool vehicles. */
  travel: Emissions & { trips: number; byMode: TravelLine[] };
  /** Pool vehicles, Scope 1 and 2, shown beside cat. 6 so the travel total reads whole. */
  fleet: Emissions & { trips: number; byKind: FleetScopeLine[]; scope1T: number; scope2T: number };
  /** kg CO2e per person in the filter: commuting, business travel and pool vehicles, all over the life cycle (one basis). */
  perPersonKg: number;
  /** Change against the year before, in %, when that year has data. */
  change: { commutingPct: number | null; travelPct: number | null };
  /** Business travel modal split, four sources. */
  travelSplits: {
    observedPerPool: PoolUseLine[];
    expensed: ExpensedLine[];
    searched: SearchedLine[];
    /** Later: SBB Business report, travel agency file (flights, hotels). Empty until an import exists. */
    imported: { source: string; mode: string; pkm: number }[];
  };
  policy: PolicyCounts;
  /** What the report leaves out, with the reason (stable keys the screens translate). */
  boundary: { out: ('flights' | 'hotels' | 'bookedElsewhere' | 'telework')[] };
  /** Who took a car where PT was the policy's pick (the viewer role gets the list empty, `forViewer`). */
  carOverPtPeople: { employeeIds: EmployeeId[] };
  /** The period the travel figures cover (trip data may start later than 1 January). */
  travelFrom: IsoDate | null;
  travelTo: IsoDate | null;
}

/** G0: commuting splits added to `ModalSplitView` (observed from grants, reported). */
export interface ObservedSplitInfo {
  /** Working days counted, from and to. */
  from: IsoDate;
  to: IsoDate;
  days: number;
}
