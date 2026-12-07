import { describe, expect, it } from 'vitest';
import { changedOptions, decodeOptions, encodeOptions } from '../src/options.js';
import { DEFAULT_OPTIONS, TRANSIT_GROUPS, type TripOptions } from '../src/types.js';

const options = (o: Partial<TripOptions>): TripOptions => ({ ...DEFAULT_OPTIONS, modes: [...DEFAULT_OPTIONS.modes], ...o });

describe('the options word of an address', () => {
  it('is empty for a plain search', () => {
    expect(encodeOptions(DEFAULT_OPTIONS)).toBe('');
    expect(decodeOptions('')).toEqual(DEFAULT_OPTIONS);
    expect(decodeOptions(null)).toEqual(DEFAULT_OPTIONS);
    expect(changedOptions(DEFAULT_OPTIONS)).toBe(0);
  });

  it('writes only what differs, in a fixed order', () => {
    const o = options({ maxChanges: 1, walk: 'slow', stepFree: true, bikeAlong: true, access: 'car', egress: 'bike', modes: ['rail', 'tram', 'bus', 'cable'] });
    expect(encodeOptions(o)).toBe('c1.slow.stepfree.bike.by-car.to-bike.no-boat');
    expect(changedOptions(o)).toBe(7);
  });

  it('reads back what it wrote', () => {
    const cases: TripOptions[] = [
      options({ maxChanges: 0 }),
      options({ maxChanges: 2, walk: 'fast' }),
      options({ access: 'bike', egress: 'bike' }),
      options({ modes: ['rail'] }),
      options({ stepFree: true, modes: ['bus', 'tram'] }),
    ];
    for (const o of cases) {
      const back = decodeOptions(encodeOptions(o));
      expect({ ...back, modes: [...back.modes].sort() }).toEqual({ ...o, modes: [...o.modes].sort() });
    }
  });

  it('ignores words it does not know', () => {
    expect(decodeOptions('c9.sprint.by-plane.no-rocket.<script>')).toEqual(DEFAULT_OPTIONS);
  });

  it('searches all public transport again when everything was left out', () => {
    expect(decodeOptions(TRANSIT_GROUPS.map((g) => `no-${g}`).join('.')).modes).toEqual([...TRANSIT_GROUPS]);
  });

  it('never hands out the default list of modes itself', () => {
    decodeOptions('').modes.pop();
    expect(DEFAULT_OPTIONS.modes).toHaveLength(TRANSIT_GROUPS.length);
  });
});
