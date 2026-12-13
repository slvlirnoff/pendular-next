import { describe, expect, it } from 'vitest';
import { ptPassCheck } from '../src/proofs.js';

const offer = { type: 'ptSubsidy' as const, subsidy: { pct: 50, capChf: 600, per: 'year' as const } };

describe('PT subsidy spot check (Demo SA policy: 50% of the commute fare, cap 600)', () => {
  it('the subsidy is a share of the commute fare, whatever the receipt says', () => {
    expect(ptPassCheck(offer, 2890, 730)).toEqual({ fareChf: 730, subsidyChf: 365, covers: true });
    expect(ptPassCheck(offer, 3860, 2400)).toEqual({ fareChf: 2400, subsidyChf: 600, covers: true });
  });
  it('a pass cheaper than the commute fare does not cover it', () => {
    expect(ptPassCheck(offer, 500, 730)?.covers).toBe(false);
    expect(ptPassCheck(offer, 730, 730)?.covers).toBe(true);
  });
  it('waits for an amount; no answer without a fare or for other offers', () => {
    expect(ptPassCheck(offer, null, 730)?.covers).toBeNull();
    expect(ptPassCheck(offer, 800, undefined)).toBeNull();
    expect(ptPassCheck({ type: 'bikeSubsidy', subsidy: { pct: 50, per: 'purchase' } }, 800, 730)).toBeNull();
    expect(ptPassCheck({ type: 'ptSubsidy', subsidy: { fixedChf: 300, per: 'year' } }, 800, 730)).toBeNull();
  });
});
