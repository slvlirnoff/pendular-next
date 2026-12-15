/**
 * What the engine's functions take and give: the subject a rule reads, and the context and
 * result of a process. Pure data; the caller (the parking API, mock mode, tests) builds them.
 */
import type { DailyTimes } from '../policies.js';
import type { DailySource } from './spaces.js';
import type { CommuteRecord } from '../fixtures.js';
import type {
  Booking,
  CarpoolCrew,
  Closure,
  CarPark,
  CompanyConfig,
  Employee,
  EmployeeId,
  ExclusivityGroup,
  ExpenseClaim,
  Grant,
  HoldingField,
  IsoDateTime,
  Localized,
  Offer,
  OfferVersion,
  ParkingRequest,
  Release,
  RuleField,
  SpacePool,
} from '../types.js';

/** Everything a rule can read about one employee at one site. */
export interface RuleSubject {
  employee: Employee;
  commute: CommuteRecord | null;
  /** Active grants (holdsPermit and friends). */
  grants: Grant[];
  /**
   * Declared fields and whether the desk checked them: true counts, false was refused, absent is
   * not checked yet and does not count (it sends the request to the desk). `subjectFor` fills it.
   */
  checked: Partial<Record<RuleField, boolean>>;
  /** The request being decided, when there is one: its declared fields count. */
  request?: ParkingRequest;
  /** The carpool crew of the request being decided (K2): its riding passengers count for `carpoolConfirmed`. */
  crew?: CarpoolCrew;
  /** What the person holds, when the caller knows offer types; otherwise read from grant kinds. */
  holdings?: Partial<Record<HoldingField, boolean>>;
  /**
   * Facts the desk already checked on another request (a disability card marked valid): they
   * count whatever the new request's form says, so an offer card and a submit read the same.
   */
  onFile?: { reducedMobility?: boolean };
  /** C1: the company values rules read (exclusion zone, shift buffer). Required, so a caller that forgets it does not compile. */
  config: Pick<CompanyConfig, 'exclusionZone' | 'shiftArrivalBufferMin'>;
}

export interface RuleOutcome {
  pass: boolean;
  /** One sentence per failing rule, for the employee ("your home is 2.1 km from the site"). */
  failing: Localized[];
  /** Fields the outcome depends on that are declared and not checked yet: goes to the desk. */
  needsCheck: RuleField[];
}

export interface ProcessContext {
  now: IsoDateTime;
  /** The company configuration (C1): `companyConfigOf(company)`. */
  config: CompanyConfig;
  offers: Offer[];
  /** Older (and scheduled) offer versions (T7): a request is decided under its own `offerVersion`. */
  offerVersions?: OfferVersion[];
  /** The offer version of a request (T7): the ledger prices a grant or booking that has none with it. */
  requestVersion?(requestId: string): number | undefined;
  carParks: CarPark[];
  pools: SpacePool[];
  grants: Grant[];
  bookings: Booking[];
  releases: Release[];
  /** Exclusivity groups: when given, a granted offer ends what the employee gives up. */
  groups?: ExclusivityGroup[];
  /** Carpool crews (K2): a carpool request is granted with its crew. */
  crews?: CarpoolCrew[];
  /** Car park closures (P6): applied ones take spaces off capacity and send the people hit elsewhere. */
  closures?: Closure[];
  /** F7: travel claims; approved ones are refunded with the salary of their payroll month (`travelRefund`). */
  claims?: ExpenseClaim[];
  /** JM task 2: requests that may carry a cost for a cost centre (taxis, other requests): the ledger's `requestCost` lines. */
  requestCosts?: ParkingRequest[];
  subject(employeeId: EmployeeId): RuleSubject;
  /**
   * Company configuration review (10 Dec): a car park's daily round time and leftover deadline, from
   * its site's daily policy (`dailyPolicyOf`). Absent = the company values for every car park.
   */
  dailyTimes?(carParkId: string | undefined): DailyTimes;
  /**
   * Cyprien, 11 Dec: the sources a car park's daily policy ticks (`dailySourcesOf`), so the days
   * left after the round are handed out from the same sources. Absent = no policy: released spaces
   * go last as before.
   */
  dailySources?(carParkId: string | undefined): ReadonlySet<DailySource> | undefined;
  /**
   * Cyprien 14 Dec: the person passes the quota-exempt tier of the car park's daily policy, or a
   * tier above it (`quotaExemptOf`): no monthly quota on their day requests. Absent = no exemption.
   */
  quotaExempt?(employeeId: EmployeeId, carParkId: string | undefined): boolean;
}

export interface ProcessResult {
  /** The request with its new status, decision, placement and history. */
  request: ParkingRequest;
  /** New grants. */
  grants: Grant[];
  /** New bookings. */
  bookings: Booking[];
  /** Releases made by a release request. */
  releases?: Release[];
  /** Grants this one ends (the other offer of an exclusivity group), with `endedOn` set. */
  ended?: Grant[];
  /** Carpool crews the result changes (K2). */
  crews?: CarpoolCrew[];
}
