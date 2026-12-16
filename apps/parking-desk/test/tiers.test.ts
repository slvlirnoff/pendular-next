import { describe, expect, it } from 'vitest';
import type { RoundPolicy } from '@pareto/parking';
import { addTier, capSentence, moveTier, newTier, removeTier, replaceTier, setCap, setRank, tierSentences, updateTier, visibleRanks } from '../src/lib/tiers.js';

const policy: RoundPolicy = {
  id: 'p',
  name: { fr: 'P' },
  tiers: [
    { id: 't1', name: { fr: 'Mobilité réduite', en: 'Reduced mobility' }, who: { field: 'reducedMobility', op: 'isTrue' }, rankedBy: [{ field: 'requestedAt', dir: 'asc' }], poolIds: ['rm', 'gen'], ifNotGranted: 'nextTier', grantAll: true },
    { id: 't2', name: { fr: 'Pas de TP', en: 'No PT' }, who: { field: 'ptCarRatio', op: 'gte', value: 2 }, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }], poolIds: ['gen'], ifNotGranted: 'waitlist', cap: { pct: 50 } },
  ],
  waitlistRankedBy: [{ field: 'ptCarRatio', dir: 'desc' }],
  renewalTier: false,
  departmentFloorPct: null,
  lotterySeed: 1,
};

describe('tier editor steps', () => {
  it('adds a tier with a fresh id on the general pool', () => {
    const t = newTier(policy, 'New tier', 'gen');
    expect(t.id).toBe('tier-3');
    expect(t.poolIds).toEqual(['gen']);
    expect(t.who).toEqual({ all: [] });
    expect(t.rankedBy).toEqual([]);
    expect(addTier(policy, t).tiers.map((x) => x.id)).toEqual(['t1', 't2', 'tier-3']);
  });

  it('reorders, removes and updates tiers without touching the input', () => {
    expect(moveTier(policy, 1, -1).tiers.map((x) => x.id)).toEqual(['t2', 't1']);
    expect(removeTier(policy, 0).tiers.map((x) => x.id)).toEqual(['t2']);
    expect(updateTier(policy, 1, { ifNotGranted: 'nextTier' }).tiers[1]!.ifNotGranted).toBe('nextTier');
    expect(policy.tiers[1]!.ifNotGranted).toBe('waitlist');
  });

  it('sets and clears a cap', () => {
    expect(setCap(policy.tiers[1]!, 'crews', 20).cap).toEqual({ crews: 20 });
    expect('cap' in setCap(policy.tiers[1]!, 'none', 0)).toBe(false);
    expect(capSentence(policy.tiers[1]!, 'en')).toBe('at most 50% of the spaces');
    expect('cap' in replaceTier(policy, 1, setCap(policy.tiers[1]!, 'none', 0)).tiers[1]!).toBe(false);
  });

  it('edits the ranking keys', () => {
    const keys = policy.tiers[1]!.rankedBy;
    expect(setRank(keys, 1, { field: 'seniorityYears', dir: 'desc' })).toHaveLength(2);
    expect(setRank(keys, 0, { field: 'ptMin', dir: 'asc' })).toEqual([{ field: 'ptMin', dir: 'asc' }]);
    expect(setRank(keys, 0, null)).toEqual([]);
  });

  it('says a tier in plain sentences', () => {
    const pool = (id: string) => ({ rm: 'reduced mobility pool', gen: 'general' })[id] ?? id;
    expect(tierSentences(policy.tiers[0]!, 'en', pool)).toEqual([
      'Who: reduced mobility card checked by the desk.',
      'Everyone in it is attributed, not ranked.',
      'Takes spaces from reduced mobility pool, then general, no cap.',
      'If not attributed: falls to the next tier they qualify for.',
    ]);
    expect(tierSentences(policy.tiers[1]!, 'fr', pool)[1]).toBe('Classé par rapport de temps TP/voiture, le plus haut d’abord; puis un tirage au sort journalisé.');
  });
});

describe('ranked list rows', () => {
  it('shows short lists whole', () => {
    expect(visibleRanks(10, 4, false)).toHaveLength(10);
  });
  it('shows the top, the cut-off and the end of long lists', () => {
    const rows = visibleRanks(247, 223, false);
    expect(rows.slice(0, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(rows).toContain(222);
    expect(rows).toContain(223);
    expect(rows.at(-1)).toBe(246);
    expect(rows.length).toBeLessThan(30);
    expect(visibleRanks(247, 223, true)).toHaveLength(247);
  });
});

describe('saved rules in a tier', () => {
  it('adds a saved rule to what the tier already asks', async () => {
    const { withRule } = await import('../src/components/TierEditor.js');
    const a = { field: 'ptCarRatio', op: 'gte', value: 2 } as const;
    const b = { field: 'dependants', op: 'gt', value: 0 } as const;
    expect(withRule({ all: [] }, a)).toEqual({ all: [a] });
    expect(withRule(a, { all: [b] })).toEqual({ all: [a, b] });
  });
});
