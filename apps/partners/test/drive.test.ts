import { describe, expect, it } from 'vitest';
import { STOPS, driveMinutes, stopNear } from '../src/ondemand/dispatcher.js';

const at = (id: string) => STOPS.find((s) => s.id === id)!;

describe('myBuxi drive times', () => {
  it('drives between the stops in the minutes Paths plans (MOTIS × 1.4 + 2)', () => {
    expect(driveMinutes(at('andermatt'), at('goeschenen'))).toBe(9);
    expect(driveMinutes(at('goeschenen'), at('andermatt'))).toBe(9);
    expect(driveMinutes(at('realp'), at('goeschenen'))).toBe(19);
    expect(driveMinutes(at('realp'), at('andermatt'))).toBe(15);
    expect(driveMinutes(at('andermatt'), at('naetschen'))).toBe(8);
    expect(driveMinutes(at('andermatt-dorf'), at('realp'))).toBe(13);
    // Elsewhere: the straight line, the Schöllenen a minute slower.
    expect(driveMinutes(at('andermatt'), at('andermatt-dorf'))).toBe(3);
  });

  it('takes the ends Paths sends as the stops (up to ~200 m off)', () => {
    // Paths' Göschenen end and Andermatt's stop of the timetable (PR 274 review 2).
    const goeschenen = { lat: 46.66632, lon: 8.58874 };
    const andermatt = { lat: 46.6368722, lon: 8.5939573 };
    expect(stopNear(goeschenen)?.id).toBe('goeschenen');
    expect(stopNear(andermatt)?.id).toBe('andermatt');
    expect(driveMinutes(andermatt, goeschenen)).toBe(9);
    // The nearest stop wins: Gotthardstrasse is 410 m from the station.
    expect(stopNear({ lat: 46.6334, lon: 8.5941 })?.id).toBe('andermatt-dorf');
  });
});
