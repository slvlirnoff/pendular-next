import { describe, expect, it } from 'vitest';
import { GOTTHARD } from '../src/mybuxi.js';
import { connectZones } from '../src/zoneGraph.js';

describe('the zones of a pass', () => {
  it('adds the zones between those picked', () => {
    expect(connectZones(['goeschenen', 'realp-zumdorf'], GOTTHARD.zones).sort()).toEqual(['andermatt-hospental', 'goeschenen', 'realp-zumdorf']);
    expect(connectZones(['andermatt-hospental', 'gurtnellen'], GOTTHARD.zones).sort()).toEqual(['andermatt-hospental', 'goeschenen', 'gurtnellen', 'wassen']);
  });

  it('keeps zones already next to each other, drops unknown ones', () => {
    expect(connectZones(['andermatt-hospental', 'goeschenen', 'mars'], GOTTHARD.zones).sort()).toEqual(['andermatt-hospental', 'goeschenen']);
    expect(connectZones([], GOTTHARD.zones)).toEqual([]);
  });
});
