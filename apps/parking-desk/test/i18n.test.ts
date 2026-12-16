/** Keys the desk builds from data (statuses, reasons, pools, …) exist in the four languages.
 *  Literal keys and key/placeholder parity per language are checked in words.test.ts. */
import { describe, expect, it } from 'vitest';
import { DICTS } from '../src/i18n.js';

describe('desk words built from data', () => {
  it('has every value of the keys built from data', () => {
    const groups: Record<string, string[]> = {
      'd.status': ['draft', 'submitted', 'needsCheck', 'waitlisted', 'granted', 'refused', 'cancelled', 'expired'],
      'd.reason': ['manualProcess', 'proofToCheck', 'tieAtCutOff', 'addressFailed', 'addressChange', 'appeal', 'carpoolPartner', 'quota', 'spotCheck'],
      'd.pool': ['yearly', 'occasional', 'visitor', 'carpool', 'reducedMobility', 'ev', 'motorbike', 'bike', 'reserve'],
      'd.roundStatus': ['open', 'closed', 'simulated', 'published'],
      'd.kind': ['yearly', 'monthly', 'daily'],
      'd.override': ['pinIn', 'pinOut', 'moveCarPark'],
      'd.process': ['instant', 'firstCome', 'tieredRound', 'deskReview'],
      'd.offerType': ['yearlyPermit', 'monthlyPermit', 'occasional', 'carpool', 'visitor', 'release', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget'],
      'd.event': ['created', 'submitted', 'proofAdded', 'statusChanged', 'placed', 'decided', 'appealed', 'partnerConfirmed', 'note', 'cancelled'],
      'd.mode': ['pt', 'car', 'bike', 'ebike', 'parkRail', 'walk'],
      'd.kindOpt': ['transit', 'parkRail', 'cityParkRide', 'bikeRide', 'walk', 'bike', 'ebike', 'car'],
      'd.quality': ['exact', 'street', 'locality', 'failed'],
      'd.qualityLong': ['exact', 'street', 'locality', 'failed'],
      'd.segment': ['goodPt', 'cycling', 'noAlternative'],
      'd.grant': ['permit', 'subsidy', 'budget', 'carpoolPermit', 'days', 'visitor', 'quota'],
      'd.role': ['mobilityManager', 'hr', 'finance'],
      'd.wd': ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      'd.doc': ['disabilityCard', 'ptReceipt', 'bikeInvoice', 'shiftSchedule', 'other'],
      prepublish: ['accessibleOverflow', 'evList'],
      'd.col': ['id', 'firstName', 'lastName', 'email', 'site', 'department', 'costCentre', 'address', 'postcode', 'town', 'contractPct', 'grade', 'hiredOn', 'shift', 'ignore'],
    };
    for (const [g, vs] of Object.entries(groups)) for (const v of vs) for (const l of ['fr', 'en', 'de', 'it'] as const) expect(DICTS[l]![`${g}.${v}`], `${l} ${g}.${v}`).toBeTruthy();
  });
});
