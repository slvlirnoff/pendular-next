import { describe, expect, it } from 'vitest';
import { FREQ_WALK, UNREACHED as UN, type Field } from '@pareto/reach/types';
import { cellIndex, placeOnField, readRows } from '../src/lib/dataset.js';
import { FAINT, OTHER, changesOf, count, perHour, type View } from '../src/lib/stats.js';

/** Four hectares in a row: on foot, by a direct bus, far with a change, and one only the car reaches. */
function field(): Field {
  const u8 = (...v: number[]) => Uint8Array.from(v);
  const u16 = (...v: number[]) => Uint16Array.from(v);
  return {
    meta: { site: { lat: 46.52, lon: 6.63, e: 2538000, n: 1152000 }, dir: 'to', day: 'weekday', date: '2027-01-19', from: '07:00', to: '09:00', stepMin: 5, parkMin: 10, e0: 2480000, n0: 1070000, cellM: 100, missingDrives: 0, computedMs: 0, timingsMs: {} },
    n: 4,
    x: u16(580, 590, 700, 900),
    y: u16(820, 820, 820, 820),
    res: u16(100, 200, 300, 400),
    wa: u16(60, 120, 180, 0),
    jobs: u16(10, 0, 0, 0),
    pt0: u8(5, 20, UN, UN),
    pt1: u8(5, 20, 50, UN),
    pt2: u8(5, 20, 50, UN),
    pt: u8(5, 20, 50, UN),
    freq: u8(FREQ_WALK, 12, 2, 0),
    car: u8(12, 18, 40, 70),
    bike: u8(4, 15, UN, UN),
    rail: u8(UN, UN, 44, 80),
    railAt: u8(UN, UN, 0, 0),
    ride: u8(UN, 22, 36, UN),
    rideAt: u8(UN, 0, 1, UN),
    rideEach: [u8(UN, 22, 48, UN), u8(UN, UN, 36, UN)],
    railParks: [{ name: 'P+Rail Far', lat: 46.6, lon: 6.8, capacity: 50, onward: 30 }],
    rideParks: [
      { name: 'P+R North', lat: 46.54, lon: 6.66, capacity: 1000, onward: 10 },
      { name: 'P+R West', lat: 46.52, lon: 6.58, capacity: null, onward: 14 },
    ],
  };
}
const VIEW: View = { D: 45, cap: 3, freq: 0, layer: 'time' };

describe('count', () => {
  it('counts who is within the minutes allowed, by each way', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    const r = count(f, f.res, VIEW, cls);
    expect(r.total).toBe(1000);
    expect(r.pt).toBe(300); // 5 and 20 minutes
    expect(r.car).toBe(600);
    expect(r.bike).toBe(300);
    expect(r.cumPt[90]).toBe(600);
    expect(r.cumCar[45]).toBe(600);
    // The far hectare comes within 45 minutes through a car park: 44 by P+Rail, 36 by P+Ride.
    expect(r.withRail).toBe(600);
    expect(r.withRide).toBe(600);
    expect(Array.from(cls)).toEqual([1, 2, 0, 0]);
  });

  it('applies the limits on changes and on frequency to public transport', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    expect(count(f, f.res, { ...VIEW, D: 60 }, cls).pt).toBe(600);
    expect(count(f, f.res, { ...VIEW, D: 60, cap: 0 }, cls).pt).toBe(300);
    // One connection an hour does not make two; on foot always counts.
    expect(count(f, f.res, { ...VIEW, D: 60, freq: 2 }, cls).pt).toBe(300);
    expect(count(f, f.res, { ...VIEW, D: 60 }, cls).chg).toEqual([300, 300, 0, 0]);
  });

  it('counts a car park where it is no slower than public transport, in two classes', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    const r = count(f, f.res, { ...VIEW, layer: 'ride' }, cls);
    // P+Rail: the far hectare, 44 against 50 by public transport, but slower than the car (40).
    expect(r.rail).toBe(300);
    expect(r.railBeatsCar).toBe(0);
    expect(Array.from(r.railParks)).toEqual([300]);
    // P+Ride: the far hectare by the second car park, 36: faster than the car too. The bus hectare
    // gains nothing (22 against 20).
    expect(r.ride).toBe(300);
    expect(r.rideBeatsCar).toBe(300);
    expect(Array.from(r.rideParks)).toEqual([0, 300]);
    // Each car park on its own: the first would also serve the far hectare, in 48 minutes.
    expect(Array.from(r.rideAlone)).toEqual([300, 300]);
    expect(Array.from(r.rideAloneCar)).toEqual([0, 300]);
    expect(Array.from(cls)).toEqual([0, 0, 1, 0]);
    // The hectare only the car reaches is beyond 45 minutes by car: not counted at 45, counted at 90.
    expect(count(f, f.res, { ...VIEW, D: 90 }, cls).rail).toBe(700);
  });

  it('keeps the hectares of a picked car park and greys the rest of the gain', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    // Station car parks: the one that is the fastest for the hectare.
    count(f, f.res, { ...VIEW, layer: 'rail' }, cls, 0);
    expect(Array.from(cls)).toEqual([0, 0, 2, 0]);
    count(f, f.res, { ...VIEW, layer: 'rail' }, cls, 1);
    expect(Array.from(cls)).toEqual([0, 0, OTHER, 0]);
    // City car parks, each on its own. Without a bus often enough, the bus hectare gains through the
    // first car park only (22, slower than the car); the far one through both, 48 or 36 against 40.
    f.freq[1] = 6; // three buses an hour
    const view: View = { ...VIEW, layer: 'ride', freq: 4 };
    count(f, f.res, view, cls, 0);
    expect(Array.from(cls)).toEqual([0, 2, 2, 0]);
    count(f, f.res, view, cls, 1);
    expect(Array.from(cls)).toEqual([0, OTHER, 1, 0]);
  });

  it('leaves hectares with nothing to count faint, whatever their times', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    const r = count(f, f.wa, VIEW, cls);
    expect(r.total).toBe(360);
    expect(cls[3]).toBe(FAINT);
  });

  it('classes public transport against the car within an hour by car', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    const r = count(f, f.res, { ...VIEW, layer: 'ratio' }, cls);
    expect(r.catch).toBe(600);
    // 5 against 12: faster; 20 against 18: up to 1.5 times; 50 against 40: up to 1.5 times.
    expect(r.ratio).toEqual([100, 500, 0, 0, 0]);
    expect(Array.from(cls)).toEqual([1, 2, 2, 0]);
  });

  it('says how a hectare is served', () => {
    const f = field();
    expect([0, 1, 2, 3].map((i) => changesOf(f, i))).toEqual([0, 0, 1, null]);
    expect([0, 1, 2, 3].map((i) => perHour(f, i))).toEqual([null, 6, 1, null]);
  });
});

describe('a list of the reader', () => {
  it('reads coordinates and counts', () => {
    const r = readRows('name;lat;lon;count\nA;46.52;6.63;12\nB;46,54;6,66;\nC;x;y;3\n');
    expect(r.points).toEqual([{ lat: 46.52, lon: 6.63, n: 12 }]);
    expect(r.rows).toBe(3);
  });
  it('reads addresses, whole or in parts, with quotes', () => {
    expect(readRows('address,count\n"Rue du Bugnon 46, 1011 Lausanne",2\n').addresses).toEqual([{ text: 'Rue du Bugnon 46, 1011 Lausanne', n: 2 }]);
    expect(readRows('Rue;NPA;Localité\nGrand-Rue 1;1110;Morges\n').addresses).toEqual([{ text: 'Grand-Rue 1, 1110 Morges', n: 1 }]);
    expect(readRows('Grand-Rue 1, 1110 Morges\nRue du Lac 5, 1800 Vevey').addresses).toHaveLength(2);
  });
  it('refuses an empty file and one that is too long', () => {
    expect(() => readRows('\n\n')).toThrow('empty');
    expect(() => readRows('lat,lon\n')).toThrow('empty');
    expect(() => readRows(`lat,lon\n${'46.5,6.6\n'.repeat(5001)}`)).toThrow('too-many');
  });
  it('puts places on the hectares of the field, or beside them', () => {
    const f = field();
    // LV95 2538050 / 1152050 is column 580, row 820: the first hectare. 46.5197, 6.6323 is close to it.
    const on = placeOnField(f, cellIndex(f), [
      { lat: 46.51965, lon: 6.63275, n: 3 },
      { lat: 47.3769, lon: 8.5417, n: 2 },
    ]);
    expect(on.placed + on.outside).toBe(5);
    expect(on.outside).toBe(2);
    expect(on.points[1]!.cell).toBe(-1);
  });
});
