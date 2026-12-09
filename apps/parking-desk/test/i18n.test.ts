import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { placeholders } from '@pareto/parking-ui';
import { DE } from '../src/i18n/w4-de.js';
import { EN } from '../src/i18n/w4-en.js';
import { FR } from '../src/i18n/w4-fr.js';
import { IT } from '../src/i18n/w4-it.js';
import { DICTS } from '../src/i18n.js';

const SRC = join(import.meta.dirname, '../src');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith('.tsx') ? [join(dir, d.name)] : []));
const W4 = ['App.tsx', 'screens', 'components'];
const code = files(SRC)
  .filter((f) => W4.some((w) => f.includes(`/src/${w}`)))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
const params = placeholders;

describe('desk words A1 to A6', () => {
  it('has the same keys in the four languages', () => {
    const en = Object.keys(EN).sort();
    for (const d of [FR, DE, IT]) expect(Object.keys(d).sort()).toEqual(en);
  });

  it('keeps the same placeholders in every language', () => {
    for (const [k, v] of Object.entries(EN)) for (const d of [FR, DE, IT]) expect(params(d[k]!), k).toEqual(params(v));
  });

  it('has every fixed key the screens use', () => {
    const used = [...code.matchAll(/\bt\(\s*'(d\.[\w.]+)'/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(100);
    for (const k of new Set(used)) {
      expect(DICTS.en[k], k).toBeTruthy();
      expect(DICTS.fr[k], k).toBeTruthy();
    }
  });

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
      'd.grant': ['permit', 'booking', 'subsidy', 'budget', 'carpoolPermit'],
      'd.role': ['mobilityManager', 'hr', 'finance'],
      'd.wd': ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      'd.doc': ['disabilityCard', 'ptReceipt', 'bikeInvoice', 'shiftSchedule', 'other'],
      'd.col': ['id', 'firstName', 'lastName', 'email', 'site', 'department', 'costCentre', 'address', 'postcode', 'town', 'contractPct', 'grade', 'hiredOn', 'shift', 'ignore'],
    };
    for (const [g, vs] of Object.entries(groups)) for (const v of vs) for (const d of [EN, FR, DE, IT]) expect(d[`${g}.${v}`], `${g}.${v}`).toBeTruthy();
  });
});
