/**
 * The parking domain's processes (W2, allocation engine). Pure functions; the clock is passed in
 * (`ProcessContext.now`); no I/O. The code lives in ./engine/, one file per spec section; this
 * file keeps the entry points W0 declared, so callers import from one place.
 *
 * Spec sections: "Eligibility and exclusivity", "Allocation processes and calendar",
 * "Tiered rounds", "Calendar", "Finance and reports".
 */

/** Thrown by functions not written yet (the insights compute, W7, still uses it). */
export class NotImplementedError extends Error {
  constructor(what: string) {
    super(`${what}: not written yet`);
    this.name = 'NotImplementedError';
  }
}

export type { ProcessContext, ProcessResult, RuleOutcome, RuleSubject } from './engine/context.js';

// Eligibility and exclusivity
export {
  countPassing,
  DECLARED_ON_TRUST,
  describe,
  evaluate,
  exclusivityConflicts,
  fieldName,
  fieldValue,
  formatValue,
  passes,
  SHIFT_ARRIVAL_BUFFER_MIN,
  ruleChecksFor,
  scoreWords,
  shiftGap,
  homeGap,
  ptCarRatioOf,
  subjectFor,
} from './engine/rules.js';

// Processes
export { DESK_REVIEW_WORKING_DAYS, deskDaySpace, freeDaySpace, permitStartIn, runCarpool, promoteWaitlist, runCheckFirst, runDeskReview, runFirstCome, runInstant, runRoute, ptSubsidyOf } from './engine/processes.js';
export { backToRound, pullIntoRound, invoiceOf, itemCapOf, lastDayHeld, oneOffPeriod, roundOf, routeOf, type ProofTiming, type RouteKind } from './engine/routing.js';

// Carpool (K2): driver-led crews
export {
  aboard,
  carpoolConfigOf,
  closeIfEmpty,
  crewDriverAway,
  daysOffFrom,
  isPendingCrew,
  withDayOff,
  crewGrants,
  grantCrew,
  crewOf,
  leavingCrewOf,
  crewStatusOn,
  deskCrewRow,
  displayNameOf,
  driverRateChf,
  driverVehicle,
  holdingSeat,
  isLiveCrew,
  joinGranted,
  leaveCrew,
  matchesOf,
  matchIdOf,
  matchTarget,
  myCrewView,
  passengerGivesUp,
  passengerSeatsOf,
  CARPOOL_LEAVE,
  isCarpoolLeave,
  liftCarpoolLeave,
  onCarpoolLeave,
  startsOnLeave,
  profileProblems,
  settleCrew,
  spacesFreedOf,
  standardOfferFor,
  type CarpoolConfig,
  type MatchWorld,
} from './engine/carpool.js';

// Tiered rounds, daily round, publish, what-if
export {
  diffResults,
  finalPlacements,
  NOTE,
  noteParts,
  type NotePart,
  placementSentence,
  rankInTier,
  publishRound,
  releasedSlots,
  DESK_TIER_ID,
  RENEWAL_TIER_ID,
  roundRequests,
  runDailyRound,
  runTieredRound,
  tierOf,
  withTieBreak,
} from './engine/round.js';

// Ledger and occupancy
export { ledgerForMonth, payrollCsv, payrollRows } from './engine/ledger.js';
export { applyClosure, closedOn, closedPerPool, closureCompensationOf, closureImpact, closureProblem, closuresOn, closureSentence, closureTitle, compensatedDays, fullReason, lastDayOf, OPEN_END_DAYS, permitFixesOn, type Applied, type ClosureNews, type ClosureShape, type Impact as ClosureImpactOf, type ImpactOptions } from './engine/closures.js';
export { freeBySlot, freeIn, freeSpaces, occupancy, overCapacity, type OverCapacity, openReleases, poolFreeSpaces, slotCell } from './engine/occupancy.js';
export { lotteryNumber } from './engine/lottery.js';
export {
  DEFAULT_UNUSED_GOES_TO,
  dailySources,
  dailySourcesOf,
  dailySourceOfPool,
  type DailySource,
  featuredBookingMark,
  featuredFree,
  featuresOf,
  holdsCars,
  needsOf,
  opensToDaily,
  keptForSameDayOf,
  yearlyRoundSpaces,
  reducedMobilityOf,
  roundCarParkIds,
  seedForRound,
  slotsOf,
  spareFree,
  type SpareFree,
  tierPurposes,
  unusedGoesTo,
  type FeaturedFree,
  type SpaceNeeds,
  type SpaceSlot,
} from './engine/spaces.js';
export { consumeRelease, priceAtCarPark, quotaFor, quotaUsed, withinQuota } from './engine/common.js';
export { closeWaitlists, NO_SPACE_CAME_FREE, waitlistClosed, waitlistClosesAt, type ClosedWaitlists } from './engine/waitlistClose.js';
export { contextFromFixtures, type FixtureState } from './engine/fixtureContext.js';
export { clampToEmployment, employedOn, employmentOf, isSettled, leaverClosedSentence, leaverEffects, leaverEndsSentence, leavesLater, promotedFromSentence, startsLater, startsOnSentence, type Freed, type LeaverEffects } from './engine/employment.js';

// Slots (T6): the company's slot list, segments capacity is counted in, price and weight per slot
export {
  bookableSlots,
  carParkSlots,
  companySlots,
  coverOn,
  fullSlot,
  gridFor,
  gridOf,
  hoursCover,
  overnight,
  partOfSlot,
  priceOf,
  releaseRulesOf,
  segsOf,
  segTimes,
  slotFields,
  slotFor,
  slotIdOf,
  slotListProblems,
  slotsOverlap,
  slotWithin,
  spanOf,
  visibleTo,
  weightOf,
  type Counts,
  type Grid,
  type Seg,
  type SlotRef,
} from './engine/slots.js';
export { GRANT_WORDS, applyGrantAction, revertEnd, carrySuspensions, conditionMessage, conditionsDue, extensionTerms, requestWithTerms, grantActionProblem, grantActionsOf, grantDateRanges, renewalsOf, chainLastDay, type DateRange, grantNews, grantPreviewOf, grantText, grantedChange, grantLastDay, pickSpace, plateOn, poolFor, suspendedDays, suspendedOn, suspensionOn, termsEffects, termsProblem, termsSentence, whereText, withTerms, type ActionEnv, type ActionOutcome, type TermsEnv } from './engine/grantActions.js';
export {
  PAYROLL_KINDS,
  closeMonth,
  closeProblem,
  exportLines,
  freezeSeededMonths,
  grantsAsOf,
  monthsSoFar,
  nextMonth,
  outstandingCorrections,
  paidLines,
  payrollLines,
  payrollMonthOf,
  payrollMonthView,
  payrollYear,
  prevMonth,
  statementOf,
  statementText,
  wageCodeOf,
  wageLinesOf,
  withoutLines,
  type CloseProblem,
  type PayrollInputs,
} from './engine/payroll.js';
export { DAY_GRANT_KINDS, endGrant, grantStateOn, isPeriodGrant, requestGrantId, settleAll, settleRequest, type SettleInput, type Settled } from './engine/grantModel.js';

// Y7: rules in plain words (offers, requests, desk tier text)
export { checkSentence, isBoolField, ruleAsks, type RuleCheck, type RuleReader } from './engine/ruleWords.js';
export * from './engine/subsidyPay.js';
export * from './engine/temporary.js';
