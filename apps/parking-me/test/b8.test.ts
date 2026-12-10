import { describe, expect, it } from 'vitest';
import { dayParts } from '../src/lib/calendar.js';

describe('released days by slot (B8, B3 review)', () => {
  it('only a half weight is a half day; another short slot is named by its slot', () => {
    expect(dayParts([1, 1, 0.5])).toEqual({ days: 2, halves: 1, slots: [] });
    expect(dayParts([{ weight: 0.5, slotId: 'am' }, { weight: 0.6, slotId: 'early' }, { weight: 0.6, slotId: 'early' }, { weight: 1, slotId: 'full' }])).toEqual({ days: 1, halves: 1, slots: [{ slotId: 'early', n: 2 }] });
  });
});
