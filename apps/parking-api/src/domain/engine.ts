/**
 * The domain functions the API calls. Each one is the allocation engine's (W2, packages/parking)
 * and falls back to the stand-in in this folder while W2's still throws NotImplementedError, so
 * the API works today and picks up W2's logic the day it merges, with no change here.
 */
import * as W2 from '@pareto/parking';
import { NotImplementedError } from '@pareto/parking';
import { localDescribe, localEvaluate, localFieldValue } from './rules.js';
import { localDiffResults, localPlacementSentence, localPromoteWaitlist, localPublishRound, localRunDailyRound, localRunTieredRound } from './rounds.js';
import { localExclusivityConflicts, localRunDeskReview, localRunFirstCome, localRunInstant } from './processes.js';
import { localLedgerForMonth, localPayrollRows } from './ledger.js';
import { localOccupancy } from './occupancy.js';

/** Which functions answered from the stand-in the last time they ran, for /api/health and tests. */
export const usingFallback = new Set<string>();

function pick<A extends unknown[], R>(name: string, real: (...a: A) => R, local: (...a: A) => R): (...a: A) => R {
  return (...a: A) => {
    try {
      const r = real(...a);
      usingFallback.delete(name);
      return r;
    } catch (err) {
      if (!(err instanceof NotImplementedError)) throw err;
      usingFallback.add(name);
      return local(...a);
    }
  };
}

export const engine = {
  evaluate: pick('evaluate', W2.evaluate, localEvaluate),
  fieldValue: pick('fieldValue', W2.fieldValue, localFieldValue),
  describe: pick('describe', W2.describe, localDescribe),
  exclusivityConflicts: pick('exclusivityConflicts', W2.exclusivityConflicts, localExclusivityConflicts),
  runInstant: pick('runInstant', W2.runInstant, localRunInstant),
  runFirstCome: pick('runFirstCome', W2.runFirstCome, localRunFirstCome),
  runDeskReview: pick('runDeskReview', W2.runDeskReview, localRunDeskReview),
  runTieredRound: pick('runTieredRound', W2.runTieredRound, localRunTieredRound),
  placementSentence: pick('placementSentence', W2.placementSentence, localPlacementSentence),
  publishRound: pick('publishRound', W2.publishRound, localPublishRound),
  diffResults: pick('diffResults', W2.diffResults, localDiffResults),
  runDailyRound: pick('runDailyRound', W2.runDailyRound, localRunDailyRound),
  promoteWaitlist: pick('promoteWaitlist', W2.promoteWaitlist, localPromoteWaitlist),
  ledgerForMonth: pick('ledgerForMonth', W2.ledgerForMonth, localLedgerForMonth),
  payrollRows: pick('payrollRows', W2.payrollRows, localPayrollRows),
  occupancy: pick('occupancy', W2.occupancy, localOccupancy),
};
