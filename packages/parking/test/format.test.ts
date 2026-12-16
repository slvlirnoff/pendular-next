/** R4: one set of formats for every screen, export and report. */
import { describe, expect, it } from 'vitest';
import { dataAge, fmtChf, fmtDate, fmtMinutes, fmtNumber, fmtPct, fmtRatio, setFormatToday } from '../src/format.js';
import { withTripSpans } from '../src/trips.js';

describe('formats (R4)', () => {
  it('money is Swiss in every language: CHF 1’000', () => {
    expect(fmtChf(1000)).toBe('CHF 1’000');
    expect(fmtChf(1305)).toBe('CHF 1’305');
    expect(fmtChf(27.5)).toBe('CHF 27.50');
    expect(fmtChf(-4)).toBe('−CHF 4');
    expect(fmtChf(3717, { sign: true })).toBe('+CHF 3’717');
    expect(fmtChf(1234567.891, { decimals: 0 })).toBe('CHF 1’234’568');
    expect(fmtNumber(1944)).toBe('1’944');
    expect(fmtNumber(-0.2)).toBe('0');
    expect(fmtNumber(-1200.5, 1)).toBe('−1’200.5');
    expect(fmtPct(47.25)).toBe('47.3%');
  });

  it('a PT/car ratio never prints 9.99', () => {
    expect(fmtRatio(2.31, 'en')).toBe('2.3×');
    expect(fmtRatio(9.99, 'en')).toBe('no usable PT');
    expect(fmtRatio(null, 'fr')).toBe('pas de TP utilisable');
    expect(fmtRatio(6.2, 'de')).toBe('kein brauchbarer ÖV');
  });

  it('minutes and dates', () => {
    expect(fmtMinutes(50, 'en')).toBe('50 min');
    expect(fmtMinutes(65, 'en')).toBe('1 h 05');
    setFormatToday('2026-12-09T10:00:00+01:00');
    expect(fmtDate('2026-10-14', 'en')).toBe('14 Oct');
    expect(fmtDate('2025-10-14', 'en')).toBe('14 Oct 2025');
    setFormatToday(null);
  });

  it('data fetched after the demo clock has no time', () => {
    expect(dataAge('2026-12-09T16:50:00Z', 'en', '2026-12-09T10:00:00+01:00').at).toBeNull();
    expect(dataAge('2026-12-09T08:25:00Z', 'en', '2026-12-09T10:00:00+01:00').at).toContain('09:25');
  });

  it('the Pareto trip is re-timed to its minutes (car chip, S-04)', () => {
    const car = { durationMin: 38, hoursPerYear: 305, itinerary: { departure: '2027-01-19T06:01:38Z', arrival: '2027-01-19T06:52:00Z', durationMin: 38, legs: [{ departure: '2027-01-19T06:01:38Z', durationMin: 50 }] } };
    const [o] = withTripSpans({ options: [car] }).options;
    expect(o!.durationMin).toBe(38);
    expect(o!.hoursPerYear).toBe(305);
    expect(o!.itinerary.departure).toBe('2027-01-19T06:14:00.000Z');
    expect(o!.itinerary.legs[0]!.durationMin).toBe(38);
  });
});
