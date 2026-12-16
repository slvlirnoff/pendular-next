import { describe, expect, it } from 'vitest';
import { appealStillOpen, upholdOutcomeOf, upholdSentence } from '../src/contract/deskTask.js';
import { arrivalsIn, ptConnectionsOf, ptWindowOf } from '../src/ptFrequency.js';
import { finderCondition, matches } from '../src/insights/finders.js';
import { optionsForConfig } from '../src/insights/options.js';
import type { CommuteRecord } from '../src/fixtures.js';

describe('C2 upheld appeal outcome', () => {
  const permit = { type: 'yearlyPermit' as const };
  it('defaults by type: space = reserve space else top of the waitlist, subsidy = subsidy', () => {
    expect(upholdOutcomeOf(permit, { reserveFree: 2, carParkId: 'lhq' })).toBe('reserve');
    expect(upholdOutcomeOf(permit, { reserveFree: 0, carParkId: 'lhq' })).toBe('waitlistTop');
    expect(upholdOutcomeOf({ type: 'ptSubsidy' }, { reserveFree: 0 })).toBe('subsidy');
    expect(upholdOutcomeOf({ type: 'bikeSubsidy' })).toBe('subsidy');
  });
  it('follows offer.appeal.onUphold', () => {
    expect(upholdOutcomeOf({ ...permit, appeal: { allowed: true, onUphold: 'topOfWaitlist' } }, { reserveFree: 5, carParkId: 'lhq' })).toBe('waitlistTop');
    expect(upholdOutcomeOf({ ...permit, appeal: { allowed: true, onUphold: 'grant' } }, { reserveFree: 0 })).toBe('grant');
    // A permit has no subsidy of its own: "subsidy" grants it.
    expect(upholdOutcomeOf({ ...permit, appeal: { allowed: true, onUphold: 'subsidy' } })).toBe('grant');
    expect(upholdOutcomeOf({ type: 'occasional', appeal: { allowed: true, onUphold: 'grant' } })).toBe('grant');
  });
  it('says "no reserve space free" only when a reserve space is what the offer gives', () => {
    expect(upholdSentence('waitlistTop', permit).en).toMatch(/no reserve space/);
    expect(upholdSentence('waitlistTop', { ...permit, appeal: { allowed: true, onUphold: 'topOfWaitlist' } }).en).toBe('Appeal upheld: you are first on the waitlist.');
    expect(upholdSentence('subsidy', { type: 'ptSubsidy' }).en).toBe('Appeal upheld: the subsidy is attributed.');
  });
  it('closes appeals withinDays after the decision', () => {
    const r = { decision: { at: '2026-12-01T10:00:00+01:00', by: 'desk', outcome: 'refused' as const, sentence: { fr: '', en: '' } }, history: [] };
    const o = { type: 'ptSubsidy' as const, appeal: { allowed: true, onUphold: 'subsidy' as const, withinDays: 10 } };
    expect(appealStillOpen(o, r, '2026-12-11')).toBe(true);
    expect(appealStillOpen(o, r, '2026-12-12')).toBe(false);
    // Q3 (process flows): an offer that names no window gets the default, 14 days.
    expect(appealStillOpen({ type: 'ptSubsidy' }, r, '2026-12-15')).toBe(true);
    expect(appealStillOpen({ type: 'ptSubsidy' }, r, '2026-12-16')).toBe(false);
  });
});

describe('C2 PT connections in the arrival window', () => {
  const rec = (x: Partial<CommuteRecord>): CommuteRecord =>
    ({ employeeId: 'E', siteId: 's', arrivalWindow: { from: '07:30', to: '08:00' }, homeKm: 10, modes: { pt: { minutes: 30, changes: 0 } }, ptCarRatio: 1.2, segment: 'goodPt', firstPtArrival: '06:10', bikeClimbM: 0, carRoute: { coordinates: [], km: 0, minutes: 0 }, ...x }) as unknown as CommuteRecord;
  it('widens a 30-min window to an hour ending at its end', () => {
    expect(ptWindowOf(rec({}))).toEqual({ from: '07:00', to: '08:00', minutes: 60 });
    expect(ptWindowOf(rec({ arrivalWindow: { from: '06:30', to: '08:00' } }))).toEqual({ from: '06:30', to: '08:00', minutes: 90 });
  });
  it('counts recorded arrivals in the window', () => {
    expect(ptConnectionsOf(rec({ ptArrivals: ['06:52', '07:21', '07:51', '08:21'] }))).toEqual({ count: 2, from: '07:00', to: '08:00', estimated: false });
  });
  it('counts the same hourly line the same way, recorded or estimated (half-open window)', () => {
    expect(ptConnectionsOf(rec({ ptArrivals: ['07:00', '08:00'] }))?.count).toBe(1);
    expect(ptConnectionsOf(rec({ ptLastLeg: { from: 'X', mode: 'bus', minutes: 8, headwayMin: 60 } }))?.count).toBe(1);
    // Every 25 min: at most 3 arrive in (07:00, 08:00]; the estimate is a true upper bound.
    expect(ptConnectionsOf(rec({ ptArrivals: ['07:01', '07:26', '07:51'] }))?.count).toBe(3);
    expect(ptConnectionsOf(rec({ ptLastLeg: { from: 'X', mode: 'bus', minutes: 8, headwayMin: 25 } }))?.count).toBe(3);
  });
  it('estimates from the last vehicle headway, null when it cannot', () => {
    expect(ptConnectionsOf(rec({ ptLastLeg: { from: 'Renens', mode: 'bus', minutes: 8, headwayMin: 15 } }))).toMatchObject({ count: 4, estimated: true });
    expect(ptConnectionsOf(rec({ ptLastLeg: { from: 'Renens', mode: 'bus', minutes: 8, headwayMin: 90 } }))?.count).toBe(1);
    expect(ptConnectionsOf(rec({ ptLastLeg: { from: 'Lausanne', mode: 'walk', minutes: 6 } }))).toBeNull();
    expect(ptConnectionsOf(rec({ modes: { pt: null } as never }))).toBeNull();
  });
  it('bad PT when connections are under the company minimum, even with a fine ratio', () => {
    const p = (r: CommuteRecord) => ({ commute: r, employee: { workPattern: {}, hr: {}, declared: {} }, start: '08:00' }) as never;
    const o = optionsForConfig({ badPt: { minDeparturesInWindow: 2 } });
    const c = finderCondition('badPt', o);
    expect(matches(c, p(rec({ ptArrivals: ['07:30'], firstPtArrival: '06:00' })), o)).toBe(true);
    expect(matches(c, p(rec({ ptArrivals: ['07:15', '07:45'], firstPtArrival: '06:00' })), o)).toBe(false);
    const o3 = optionsForConfig({ badPt: { minDeparturesInWindow: 3 } });
    expect(matches(finderCondition('badPt', o3), p(rec({ ptArrivals: ['07:15', '07:45'], firstPtArrival: '06:00' })), o3)).toBe(true);
  });

  it('counts live arrivals with the same rule as the record: distinct, half-open window', () => {
    expect(arrivalsIn(['07:00', '07:44', '07:50', '07:50', '07:51', '07:58', '08:02'], { to: '08:00', minutes: 60 })).toEqual(['07:44', '07:50', '07:51', '07:58']);
  });
});
