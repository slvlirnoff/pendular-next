import { describe, expect, it } from 'vitest';
import { STOPS, driveMinutes } from '../src/ondemand/dispatcher.js';

const at = (id: string) => STOPS.find((s) => s.id === id)!;

describe('myBuxi drive times', () => {
  it('takes the Schöllenen hairpins as slow as Paths plans them (Andermatt–Göschenen 10 minutes)', () => {
    expect(driveMinutes(at('andermatt'), at('goeschenen'))).toBe(10);
    expect(driveMinutes(at('goeschenen'), at('andermatt'))).toBe(10);
    // Not through the gorge: as before.
    expect(driveMinutes(at('realp'), at('andermatt'))).toBe(16);
    expect(driveMinutes(at('andermatt'), at('andermatt-dorf'))).toBe(3);
  });
});
