/**
 * The parking domain's processes: signatures only, written by the allocation engine workstream
 * (W2). Pure functions; the clock is passed in; no I/O. Each throws until it is written, so a
 * caller can stub around it (the parking API and the mock do).
 *
 * Spec sections: "Eligibility and exclusivity", "Allocation processes and calendar",
 * "Tiered rounds", "Calendar", "Finance and reports".
 */
import type { CommuteRecord } from './fixtures.js';
import type {
  Booking,
  CarPark,
  CompanySettings,
  Condition,
  DayPart,
  Employee,
  EmployeeId,
  ExclusivityGroup,
  Grant,
  IsoDate,
  IsoDateTime,
  IsoMonth,
  LedgerLine,
  Localized,
  Offer,
  OccupancyCell,
  ParkingRequest,
  PayrollRow,
  Placement,
  Release,
  Round,
  RoundDiff,
  RoundResult,
  RuleField,
  SpacePool,
} from './types.js';

export class NotImplementedError extends Error {
  constructor(what: string) {
    super(`${what}: not written yet (W2, allocation engine)`);
    this.name = 'NotImplementedError';
  }
}

/** Everything a rule can read about one employee at one site. */
export interface RuleSubject {
  employee: Employee;
  commute: CommuteRecord | null;
  /** Active grants (holdsPermit and friends). */
  grants: Grant[];
  /** Declared fields the desk has checked; unchecked ones do not count. */
  checked: Partial<Record<RuleField, boolean>>;
}

export interface RuleOutcome {
  pass: boolean;
  /** One sentence per failing rule, for the employee ("your home is 2.1 km from the site"). */
  failing: Localized[];
  /** Fields the outcome depends on that are declared and not checked yet: goes to the desk. */
  needsCheck: RuleField[];
}

// --- Eligibility and exclusivity ---------------------------------------------------------------

/** TODO(W2) spec "Eligibility and exclusivity": evaluate a condition tree for one employee. */
export function evaluate(_condition: Condition | null, _subject: RuleSubject): RuleOutcome {
  throw new NotImplementedError('evaluate');
}

/** The value of one rule field for a subject (number, string, boolean, or null when unknown). */
export function fieldValue(_field: RuleField, _subject: RuleSubject): number | string | boolean | null {
  throw new NotImplementedError('fieldValue');
}

/** A rule or condition as a sentence ("PT/car ratio at least 2.0"). */
export function describe(_condition: Condition): Localized {
  throw new NotImplementedError('describe');
}

/**
 * TODO(W2) spec "Eligibility and exclusivity": what asking for `offer` gives up, given what the
 * employee holds and asked for ("one of" and "not together in the same month").
 */
export function exclusivityConflicts(
  _offer: Offer,
  _groups: ExclusivityGroup[],
  _grants: Grant[],
  _requests: ParkingRequest[],
  _period: { from: IsoDate; to: IsoDate },
): { offerId: string; grantId?: string; requestId?: string; sentence: Localized }[] {
  throw new NotImplementedError('exclusivityConflicts');
}

// --- Processes ----------------------------------------------------------------------------------

export interface ProcessContext {
  now: IsoDateTime;
  settings: CompanySettings;
  offers: Offer[];
  carParks: CarPark[];
  pools: SpacePool[];
  grants: Grant[];
  bookings: Booking[];
  releases: Release[];
  subject(employeeId: EmployeeId): RuleSubject;
}

export interface ProcessResult {
  request: ParkingRequest;
  grants: Grant[];
  bookings: Booking[];
}

/** TODO(W2) spec "Allocation processes": instant on eligibility (subsidies, release, carpool when partners confirm). */
export function runInstant(_request: ParkingRequest, _ctx: ProcessContext): ProcessResult {
  throw new NotImplementedError('runInstant');
}

/** TODO(W2) first come first served until the pool is full, then waitlist. */
export function runFirstCome(_request: ParkingRequest, _ctx: ProcessContext): ProcessResult {
  throw new NotImplementedError('runFirstCome');
}

/** TODO(W2) desk review: puts the request in the inbox with its reasons (needsCheck). */
export function runDeskReview(_request: ParkingRequest, _ctx: ProcessContext): ProcessResult {
  throw new NotImplementedError('runDeskReview');
}

// --- Tiered rounds -----------------------------------------------------------------------------

/**
 * TODO(W2) spec "Tiered rounds": an employee sits in the first tier they qualify for, falls
 * through to the next, final waitlist; per-tier cap and pools; ranked by one criterion, then
 * tie-breakers, then a seeded lottery (logged); optional weighted score, renewal tier and
 * department floor; overrides (pin in, pin out, move car park).
 */
export function runTieredRound(_round: Round, _requests: ParkingRequest[], _ctx: ProcessContext): RoundResult {
  throw new NotImplementedError('runTieredRound');
}

/** The employee's sentence for a placement ("you are in tier 4, rank 191, the cut-off was rank 184"). */
export function placementSentence(_placement: Placement, _round: Round, _commute: CommuteRecord | null): Localized {
  throw new NotImplementedError('placementSentence');
}

/** TODO(W2) publish: grants for the granted, waitlist statuses, decision sentences. */
export function publishRound(_round: Round, _requests: ParkingRequest[], _ctx: ProcessContext): ProcessResult[] {
  throw new NotImplementedError('publishRound');
}

/** TODO(W2) spec "What if": diff two results ("moving carpool above shift workers changes 9 people"). */
export function diffResults(_before: RoundResult, _after: RoundResult): RoundDiff {
  throw new NotImplementedError('diffResults');
}

/**
 * TODO(W2) spec "Calendar": the daily round at 15:00 for the next working day, released days
 * counted as capacity, half days; leftovers first come first served until 09:00.
 */
export function runDailyRound(_date: IsoDate, _round: Round, _requests: ParkingRequest[], _ctx: ProcessContext): RoundResult {
  throw new NotImplementedError('runDailyRound');
}

/** TODO(W2) waitlist promotion when a permit is returned or a day released. */
export function promoteWaitlist(
  _freed: { carParkId: string; poolId?: string; date?: IsoDate; part?: DayPart },
  _requests: ParkingRequest[],
  _ctx: ProcessContext,
): ProcessResult | null {
  throw new NotImplementedError('promoteWaitlist');
}

// --- Ledger, occupancy ----------------------------------------------------------------------

/** TODO(W2) spec "Finance and reports": ledger lines of a month (fees, credits only when rebooked as set, subsidies). */
export function ledgerForMonth(_month: IsoMonth, _ctx: ProcessContext, _employees: Employee[]): LedgerLine[] {
  throw new NotImplementedError('ledgerForMonth');
}

/** TODO(W2) payroll CSV rows: net per employee and month. */
export function payrollRows(_lines: LedgerLine[]): PayrollRow[] {
  throw new NotImplementedError('payrollRows');
}

/** TODO(W2) occupancy per car park, pool, day and half day: granted, booked, released, free. */
export function occupancy(_carParkId: string, _from: IsoDate, _to: IsoDate, _ctx: ProcessContext): OccupancyCell[] {
  throw new NotImplementedError('occupancy');
}
