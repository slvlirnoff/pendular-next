import { describe, expect, it } from 'vitest';
import { zurichInstant } from '../src/screens/AskRequest.js';
import { visitorDays } from '../src/lib/offers.js';

describe('work and visitor request forms (JM task 2)', () => {
  it('reads a taxi pick-up time as Zurich time, summer and winter', () => {
    expect(zurichInstant('2026-12-15', '17:30')).toBe('2026-12-15T16:30:00.000Z');
    expect(zurichInstant('2026-07-01', '09:00')).toBe('2026-07-01T07:00:00.000Z');
  });
  it('asks a work day range without the weekend (the API refuses non-working days)', () => {
    expect(visitorDays({ date: '2026-12-11', visitorUntil: '2026-12-14' })).toEqual(['2026-12-11', '2026-12-14']);
  });
});
