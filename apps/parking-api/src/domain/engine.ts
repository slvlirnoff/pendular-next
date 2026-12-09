/**
 * The domain functions the API calls: the allocation engine (W2) and the insights compute (W7)
 * in packages/parking, plus two small helpers on top of them.
 */
import * as W2 from '@pareto/parking';
import { freeIn, releasedSlots, type ProcessContext } from '@pareto/parking';
import type { Grant, IsoDate } from '@pareto/parking/types';

export const engine = {
  evaluate: W2.evaluate,
  fieldValue: W2.fieldValue,
  describe: W2.describe,
  subjectFor: W2.subjectFor,
  exclusivityConflicts: W2.exclusivityConflicts,
  runInstant: W2.runInstant,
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
  placementSentence: W2.placementSentence,
  publishRound: W2.publishRound,
  diffResults: W2.diffResults,
  runDailyRound: W2.runDailyRound,
  promoteWaitlist: W2.promoteWaitlist,
  ledgerForMonth: W2.ledgerForMonth,
  payrollRows: W2.payrollRows,
  occupancy: W2.occupancy,
};

/** A grant running on a date: `endedOn` is the last day it runs, as in the engine. */
export const activeOn = (g: Grant, d: IsoDate) => g.from <= d && d <= (g.endedOn ?? g.to);

/** Occasional spaces nobody booked on a day at these car parks (both halves free). */
export function occasionalFree(date: IsoDate, carParkIds: string[], ctx: ProcessContext): number {
  let n = 0;
  for (const cp of carParkIds) {
    const cells = W2.occupancy(cp, date, date, ctx);
    for (const p of ctx.pools.filter((x) => x.carParkId === cp && x.category === 'occasional')) n += freeIn(cells, p.id, date, ['am', 'pm']);
  }
  return n;
}

/** What a daily round can hand out: occasional spaces left plus days released and not rebooked. */
export function dailyCapacity(date: IsoDate, carParkIds: string[], ctx: ProcessContext): number {
  const rel = releasedSlots(ctx, carParkIds, date);
  return occasionalFree(date, carParkIds, ctx) + Math.min(rel.am, rel.pm);
}
