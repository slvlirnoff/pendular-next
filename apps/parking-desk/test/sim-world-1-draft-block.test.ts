/** Sim world 1 (T-004, Marc): a draft off-service period opens again in the form, filled in, to change or apply it. */
import { describe, expect, it } from 'vitest';
import { blockFormValues } from '../src/screens/fleet/Vehicles.js';

describe('a draft block fills the Take off service form', () => {
  it('keeps the wall-clock times, reason and note', () => {
    expect(blockFormValues({ from: '2026-12-16T07:30:00+01:00', to: '2026-12-16T17:00:00+01:00', reason: 'service', note: 'Renault Prilly' })).toEqual({
      from: '2026-12-16T07:30',
      to: '2026-12-16T17:00',
      open: false,
      reason: 'service',
      note: 'Renault Prilly',
    });
  });
  it('an open-ended draft ticks "until further notice"', () => {
    expect(blockFormValues({ from: '2026-12-16T07:30:00+01:00', to: null, reason: 'damage' })).toMatchObject({ open: true, note: '' });
  });
});
