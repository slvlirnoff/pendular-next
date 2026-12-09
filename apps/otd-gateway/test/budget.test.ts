import { describe, expect, it } from 'vitest';
import { Budget } from '../src/budget.js';

describe('request budget', () => {
  it('keeps under the limit of a minute, and gives again once the minute has passed', () => {
    let t = Date.parse('2026-12-07T10:00:00Z');
    const b = new Budget(2, 100, () => t);
    expect([b.take(), b.take(), b.take()]).toEqual([true, true, false]);
    t += 60_001;
    expect(b.take()).toBe(true);
  });

  it('keeps under the limit of a day', () => {
    let t = Date.parse('2026-12-07T10:00:00Z');
    const b = new Budget(100, 2, () => t);
    expect([b.take(), b.take(), b.take()]).toEqual([true, true, false]);
    t = Date.parse('2026-12-08T00:00:01Z');
    expect(b.take()).toBe(true);
  });
});
