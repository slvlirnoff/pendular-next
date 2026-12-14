/**
 * T-006 (Claire): a published round's request count includes requests made after publication;
 * the round page names how many, since its tiers do not rank them.
 */
import { describe, expect, it } from 'vitest';
import { afterPublishOf } from '../src/contract/prepublish.js';
import type { Placement, Round, RoundResult } from '../src/types.js';

const p = (requestId: string): Placement => ({ employeeId: `E-${requestId}`, requestId, tierId: null, rank: 1, key: 0, granted: false }) as unknown as Placement;
const result = {
  tiers: [{ tierId: 't1', candidates: 2, granted: 1, cutOffRank: 1, placements: [p('R-1'), p('R-2')] }],
  waitlist: [p('R-2')],
  late: [p('R-3')],
} as unknown as RoundResult;
const asked = ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'].map((id) => ({ id }));

describe('afterPublishOf', () => {
  it('lists the requests of a published round its result does not rank', () => {
    expect(afterPublishOf({ status: 'published', result } as Round, asked).map((x) => x.id)).toEqual(['R-4', 'R-5']);
  });

  it('is empty before publication (late requests are ranked at the end then)', () => {
    expect(afterPublishOf({ status: 'simulated', result } as Round, asked)).toEqual([]);
    expect(afterPublishOf({ status: 'open' } as Round, asked)).toEqual([]);
  });
});
