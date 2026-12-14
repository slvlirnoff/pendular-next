/** K4: pool features, assignment summary, tier purposes and crew helpers of the desk (pure). */
import { describe, expect, it } from 'vitest';
import type { DeskCrewRow } from '@pareto/parking/contract';
import type { RoundResult, SpacePool } from '@pareto/parking';
import { assignmentParts, carParkFeatures, dailySwitchApplies, drawnIn, featureProblems, NEW_POOL_KINDS, openToDailyOf, purposesOf, setFeature, spaceText, togglePurpose, unusedRules } from '../src/lib/spaces.js';
import { summariseAssignment } from '../src/components/AssignmentCard.js';
import { crewsOfPerson, seatsOf } from '../src/components/CrewCard.js';
import { crewTotals, filterCrews } from '../src/screens/Crews.js';

const t = (k: string, v?: Record<string, string | number>) => `${k}${v ? JSON.stringify(v) : ''}`;

describe('pool features', () => {
  const pools: SpacePool[] = [
    { id: 'y', carParkId: 'g', category: 'yearly', spaces: 240, purpose: 'yearly', features: [{ feature: 'wide', spaces: 6 }] },
    { id: 'ev', carParkId: 'g', category: 'ev', spaces: 12, purpose: 'yearly', features: [{ feature: 'ev', spaces: 12, kw: 11 }], unusedGoesTo: { ev: 'daily' } },
    { id: 'occ', carParkId: 'g', category: 'occasional', spaces: 50, features: [{ feature: 'ev', spaces: 4, kw: 22 }] },
    { id: 'rm', carParkId: 'g', category: 'reducedMobility', spaces: 8 },
  ];
  it('sums a car park’s featured spaces, older pools read as features', () => {
    expect(carParkFeatures(pools)).toEqual([
      { feature: 'accessible', spaces: 8, kw: [] },
      { feature: 'ev', spaces: 16, kw: [22, 11] },
      { feature: 'wide', spaces: 6, kw: [] },
    ]);
  });
  it('says where unused featured spaces go, and whether that is the default', () => {
    expect(unusedRules(pools[1]!)).toEqual([{ feature: 'ev', spaces: 12, goesTo: 'daily', isDefault: false }]);
    expect(unusedRules(pools[3]!)).toEqual([{ feature: 'accessible', spaces: 8, goesTo: 'keep', isDefault: true }]);
    // 10 Dec: EV spaces are ordinary spaces of the pool by default.
    expect(unusedRules(pools[2]!)).toEqual([{ feature: 'ev', spaces: 4, goesTo: 'general', isDefault: true }]);
    expect(unusedRules(pools[0]!)).toEqual([]);
  });
  it('no new reduced-mobility or EV pools; the whole-pool daily switch follows the purpose', () => {
    expect(NEW_POOL_KINDS).not.toContain('reducedMobility');
    expect(NEW_POOL_KINDS).not.toContain('ev');
    expect(dailySwitchApplies(pools[2]!)).toBe(false);
    const reserve = { category: 'reserve' as const, spaces: 4 };
    expect(dailySwitchApplies(reserve)).toBe(true);
    // I10 (Cyprien 14 Dec): reserve and visitor pools are open by default too.
    expect(openToDailyOf(reserve)).toBe(true);
    expect(openToDailyOf({ ...reserve, openToDaily: false })).toBe(false);
    expect(openToDailyOf({ category: 'yearly', spaces: 10 })).toBe(true);
  });
  it('edits feature counts and kW, and flags counts over the pool', () => {
    let f = setFeature(undefined, 'ev', 4, 22);
    expect(f).toEqual([{ feature: 'ev', spaces: 4, kw: 22 }]);
    f = setFeature(f, 'accessible', 2);
    expect(f!.map((x) => x.feature)).toEqual(['accessible', 'ev']);
    expect(setFeature(f, 'ev', 0)).toEqual([{ feature: 'accessible', spaces: 2 }]);
    expect(setFeature([{ feature: 'ev', spaces: 2, namedSpaces: ['a', 'b'] }], 'ev', 3)).toEqual([{ feature: 'ev', spaces: 3 }]);
    expect(featureProblems({ spaces: 3, features: [{ feature: 'ev', spaces: 4 }] })).toEqual(['ev']);
  });
});

describe('tiers by purpose', () => {
  const pools: SpacePool[] = [
    { id: 'gen', carParkId: 'g', category: 'yearly', spaces: 240 },
    { id: 'rm', carParkId: 'g', category: 'reducedMobility', spaces: 8 },
    { id: 'cp', carParkId: 'g', category: 'carpool', spaces: 16 },
  ];
  it('reads older pool ids as purposes, and keeps the order ticked', () => {
    expect(purposesOf({ poolIds: ['rm', 'gen'] }, 'yearly', pools)).toEqual(['yearly']);
    expect(purposesOf({ poolIds: ['cp', 'gen'] }, 'yearly', pools)).toEqual(['carpool', 'yearly']);
    expect(purposesOf({ poolIds: ['gen'], poolPurposes: ['occasional'] }, 'yearly', pools)).toEqual(['occasional']);
    expect(togglePurpose(['yearly'], 'carpool', true)).toEqual(['yearly', 'carpool']);
    expect(togglePurpose(['carpool', 'yearly'], 'carpool', false)).toEqual(['yearly']);
  });
});

describe('assignment', () => {
  const result = {
    tiers: [
      {
        tierId: 't1', candidates: 3, granted: 2, cutOffRank: 2,
        placements: [
          { employeeId: 'A', requestId: 'RA', tierId: 't1', rank: 1, key: 1, granted: true, sentence: { fr: '' }, assigned: { carParkId: 'g', poolId: 'ev', space: '-2/005', features: ['ev', 'covered'], prefRank: 1, ev: 'met' } },
          { employeeId: 'B', requestId: 'RB', tierId: 't1', rank: 2, key: 1, granted: true, sentence: { fr: '' }, assigned: { carParkId: 'r', poolId: 'y', features: [], prefRank: 2, ev: 'listed', accessibleOverflow: true } },
          { employeeId: 'C', requestId: 'RC', tierId: 't1', rank: 3, key: 1, granted: false, sentence: { fr: '' } },
        ],
      },
    ],
    assignment: { accessibleOverflow: ['B'], evList: ['B'] },
  } as unknown as RoundResult;
  it('counts features given, wishes met and missed', () => {
    expect(summariseAssignment(result)).toMatchObject({ granted: 2, assigned: 2, ev: 1, evMet: 1, prefFirst: 1, prefMissed: 1, accessibleOverflow: ['B'], evList: ['B'], byCarPark: [{ carParkId: 'g', n: 1 }, { carParkId: 'r', n: 1 }] });
  });
  it('words one placement’s space and flags', () => {
    const a = assignmentParts(result.tiers[0]!.placements[0]!.assigned!, (id) => (id === 'g' ? 'HQ garage' : id), t);
    expect(a.space).toBe('HQ garage · d.k4.spaceLevel{"space":"005","level":"-2"}');
    expect(a.flags.map((f) => f.key)).toEqual(['d.k4.evMet']);
    const b = assignmentParts(result.tiers[0]!.placements[1]!.assigned!, (id) => id, t);
    expect(b.flags.map((f) => [f.key, f.tone])).toEqual([['d.k4.accOverflow', 'warn'], ['d.k4.evListed', 'warn'], ['d.k4.prefMissed', 'warn']]);
    expect(spaceText('P12', t)).toBe('P12');
  });
  it('marks people drawn by lot in a tier', () => {
    expect([...drawnIn({ draws: [{ tierId: 't1', employeeIds: ['A', 'B'] }, { tierId: 't2', employeeIds: ['C'] }] }, 't1')]).toEqual(['A', 'B']);
  });
});

describe('crews', () => {
  const row = (id: string, status: DeskCrewRow['crew']['status'], driver: string, passengers: [string, 'invited' | 'confirmed' | 'declined'][], createdAt = '2026-12-01T08:00:00+01:00'): DeskCrewRow => ({
    crew: { id, driverId: driver, siteId: 's', permitRequestId: `R-${id}`, seats: 4, passengers: [], status, createdAt },
    driver: { id: driver, name: driver },
    passengers: passengers.map(([pid, state]) => ({ id: pid, name: pid, state })),
    spacesFreed: passengers.filter((p) => p[1] === 'confirmed').length,
  });
  const rows = [row('C1', 'forming', 'S', [['L', 'invited'], ['M', 'invited']]), row('C2', 'active', 'D', [['S', 'confirmed'], ['X', 'declined']], '2026-12-05T08:00:00+01:00'), row('C3', 'ended', 'Z', []), row('C4', 'standardPrice', 'Y', [])];
  it('finds a person’s crews as driver or passenger, newest first', () => {
    expect(crewsOfPerson(rows, 'S').map((x) => [x.row.crew.id, x.role])).toEqual([['C2', 'passenger'], ['C1', 'driver']]);
    expect(seatsOf(rows[0]!)).toEqual({ confirmed: 0, invited: 2, free: 2 });
  });
  it('filters and counts', () => {
    expect(filterCrews(rows, 'live').map((r) => r.crew.id)).toEqual(['C1', 'C2', 'C4']);
    expect(filterCrews(rows, 'grace').map((r) => r.crew.id)).toEqual(['C4']);
    expect(filterCrews(rows, 'all')).toHaveLength(4);
    expect(crewTotals(rows)).toEqual({ live: 3, forming: 1, grace: 1, riders: 1, invited: 2, freed: 1 });
  });
});
