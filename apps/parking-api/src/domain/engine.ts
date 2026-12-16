/**
 * The domain functions the API calls: the allocation engine (W2) and the insights compute (W7)
 * in packages/parking, plus two small helpers on top of them.
 */
import * as W2 from '@pareto/parking';
import { freeSpaces, poolFreeSpaces, type ProcessContext, type SlotRef } from '@pareto/parking';
import type { Grant, IsoDate } from '@pareto/parking/types';

export const engine = {
  evaluate: W2.evaluate,
  freeDaySpace: W2.freeDaySpace,
  permitStartIn: W2.permitStartIn,
  ruleChecksFor: W2.ruleChecksFor,
  scoreWords: W2.scoreWords,
  isDayOffer: W2.isDayOffer,
  anySiteOffer: W2.anySiteOffer,
  hasMotorbike: W2.hasMotorbike,
  offerAtSite: W2.offerAtSite,
  offerForSite: W2.offerForSite,
  offerCarParksAt: W2.offerCarParksAt,
  siteOfCarPark: W2.siteOfCarPark,
  yearlyRoundAt: W2.yearlyRoundAt,
  roundSite: W2.roundSite,
  offerSiteProblems: W2.offerSiteProblems,
  fieldValue: W2.fieldValue,
  describe: W2.describe,
  subjectFor: W2.subjectFor,
  exclusivityConflicts: W2.exclusivityConflicts,
  runInstant: W2.runInstant,
  runCarpool: W2.runCarpool,
  grantCrew: W2.grantCrew,
  aboard: W2.aboard,
  runFirstCome: W2.runFirstCome,
  runDeskReview: W2.runDeskReview,
  runCheckFirst: W2.runCheckFirst,
  runRoute: W2.runRoute,
  routeOf: W2.routeOf,
  backToRound: W2.backToRound,
  lastDayHeld: W2.lastDayHeld,
  oneOffPeriod: W2.oneOffPeriod,
  invoiceOf: W2.invoiceOf,
  runTieredRound: W2.runTieredRound,
  tierOf: W2.tierOf,
  placementSentence: W2.placementSentence,
  publishRound: W2.publishRound,
  diffResults: W2.diffResults,
  runDailyRound: W2.runDailyRound,
  dailySourcesOf: W2.dailySourcesOf,
  seedForRound: W2.seedForRound,
  promoteWaitlist: W2.promoteWaitlist,
  closeWaitlists: W2.closeWaitlists,
  leaverEffects: W2.leaverEffects,
  clampToEmployment: W2.clampToEmployment,
  employedOn: W2.employedOn,
  ledgerForMonth: W2.ledgerForMonth,
  payrollRows: W2.payrollRows,
  occupancy: W2.occupancy,
  // B6 (Y3, Y8)
  isTemporaryOffer: W2.isTemporaryOffer,
  stayProblem: W2.stayProblem,
  stayProblemText: W2.stayProblemText,
  extensionProblem: W2.extensionProblem,
  extensionStart: W2.extensionStart,
  extendedGrant: W2.extendedGrant,
  extensionClash: W2.extensionClash,
  endRemindersDue: W2.endRemindersDue,
  endReminderNews: W2.endReminderNews,
  subsidyPayOf: W2.subsidyPayOf,
  gapBefore: W2.gapBefore,
  ptSubsidyAmount: W2.ptSubsidyAmount,
  coversCommute: W2.coversCommute,
};

/** A grant running on a date: `endedOn` is the last day it runs, as in the engine (a days grant: one of its days). */
export const activeOn = (g: Grant, d: IsoDate) => g.from <= d && d <= (g.endedOn ?? g.to) && (!g.dates || g.dates.includes(d));

/**
 * The occasional pools' own spaces nobody booked on a day at these car parks (the whole day),
 * released spaces left out: a daily round's `capacity` (released spaces are added by the round, last).
 */
export function occasionalFree(date: IsoDate, carParkIds: string[], ctx: ProcessContext): number {
  return poolFreeSpaces(carParkIds, date, {}, ctx);
}

/** Spaces left to book (pools and open releases): the one count the desk and the employee see (R4). */
export function dailyCapacity(date: IsoDate, carParkIds: string[], ctx: ProcessContext, slot: SlotRef = {}): number {
  return freeSpaces(carParkIds, date, slot, ctx);
}
