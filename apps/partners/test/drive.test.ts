import { describe, expect, it } from 'vitest';
import { STOPS, driveMinutes } from '../src/ondemand/dispatcher.js';

const at = (id: string) => STOPS.find((s) => s.id === id)!;

describe('myBuxi drive times', () => {
  it('drives between the stops in the minutes Paths plans (MOTIS × 1.4 + 1)', () => {
    expect(driveMinutes(at('andermatt'), at('goeschenen'))).toBe(9);
    expect(driveMinutes(at('goeschenen'), at('andermatt'))).toBe(9);
    expect(driveMinutes(at('realp'), at('goeschenen'))).toBe(18);
    expect(driveMinutes(at('realp'), at('andermatt'))).toBe(14);
    expect(driveMinutes(at('andermatt'), at('naetschen'))).toBe(7);
    // Near a stop: as from the stop.
    expect(driveMinutes({ lat: 46.6366, lon: 8.594 }, at('goeschenen'))).toBe(9);
    // Elsewhere: the straight line, the Schöllenen a minute slower.
    expect(driveMinutes(at('andermatt'), at('andermatt-dorf'))).toBe(3);
    expect(driveMinutes(at('andermatt-dorf'), at('goeschenen'))).toBe(9);
  });
});
