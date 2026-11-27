import { describe, expect, it } from 'vitest';
import { answer } from '../src/lib/verdict.js';
import { option, result } from './fixtures.js';

// Lucens → Lausanne as the engine gives it: a cheap bus and metro, a train that is a little
// faster for a little more, and the car.
const bus = option({ id: 'bus', cost: 2052, minutes: 59, co2: 1680, changes: 1 });
const train = option({ id: 'train', cost: 2376, minutes: 51, co2: 160 });
const car = option({ id: 'car', kind: 'car', cost: 13334, minutes: 57, co2: 4117 });

describe('the answer of the page', () => {
  it('names the cheapest way and what it saves against driving', () => {
    const a = answer(result([train, car, bus]))!;
    expect(a.option.id).toBe('bus');
    expect(a.wins).toBe('cheapest');
    expect(a.car).toEqual({ saving: 11282, time: 'same', minutes: 2 });
    expect(a.lastHome).toBeUndefined();
  });

  it('points to the faster way that costs little per hour saved', () => {
    const a = answer(result([train, car, bus]))!;
    // CHF 324 more a year for 8 minutes on each of 460 trips: about CHF 5 an hour.
    expect(a.upgrade?.option.id).toBe('train');
    expect(a.upgrade?.minutes).toBe(8);
    expect(a.upgrade?.chfPerMonth).toBe(27);
    expect(a.upgrade?.chfPerHour).toBeCloseTo(5.3, 1);
    expect(a.upgrade?.until).toBeUndefined();
    expect(a.fastest).toBeUndefined();
  });

  it('does not sell an expensive hour: it only says which way is the fastest', () => {
    const express = option({ id: 'express', cost: 6000, minutes: 45 });
    const a = answer(result([bus, express]))!;
    expect(a.upgrade).toBeUndefined();
    expect(a.fastest).toMatchObject({ minutes: 14, chfPerYear: 3948 });
  });

  it('leaves the fastest way unsaid when it is the car and the sentence on driving has said it', () => {
    const slow = option({ id: 'slow', cost: 2052, minutes: 101 });
    const a = answer(result([slow, option({ id: 'car', kind: 'car', cost: 16930, minutes: 60 })]))!;
    expect(a.car).toMatchObject({ time: 'slower', minutes: 41 });
    expect(a.upgrade).toBeUndefined();
    expect(a.fastest).toBeUndefined();
  });

  it('warns about an early last trip home, and says when the faster way mends it', () => {
    const early = option({ id: 'early', cost: 2052, minutes: 101, lastHome: '17:55' });
    const bike = option({ id: 'bike', kind: 'bikeRide', access: 'Lucens', cost: 2365, minutes: 85, lastHome: '22:58' });
    const a = answer(result([early, bike]))!;
    expect(a.lastHome).toBe('17:55');
    expect(a.upgrade).toMatchObject({ minutes: 16, until: '22:58' });
    expect(a.upgrade?.chfPerMonth).toBeCloseTo(26.1, 1);
  });

  it('says so when no trip home was found', () => {
    expect(answer(result([option({ id: 'none', cost: 1000, minutes: 40, lastHome: null })]))!.lastHome).toBeNull();
  });

  it('knows when one way wins everything', () => {
    const best = option({ id: 'best', cost: 1305, minutes: 33, co2: 55 });
    const a = answer(result([best, option({ id: 'car', kind: 'car', cost: 8518, minutes: 44, co2: 2176 })]))!;
    expect(a.wins).toBe('all');
    expect(a.car).toEqual({ saving: 7213, time: 'faster', minutes: 11 });
    expect(a.upgrade).toBeUndefined();
    expect(a.fastest).toBeUndefined();
  });

  it('has nothing to say without options', () => {
    expect(answer(result([]))).toBeNull();
  });
});
