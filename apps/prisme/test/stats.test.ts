import { describe, expect, it } from 'vitest';
import { FREQ_WALK, UNREACHED as UN, type Field } from '@pareto/reach/types';
import { cellIndex, placeOnField, readRows } from '../src/lib/dataset.js';
import { FAINT, OTHER, SEL, bestWay, changesOf, count, layerSwatches, perHour, type View } from '../src/lib/stats.js';

/** Four hectares in a row: on foot, by a direct bus, far with a change, and one only the car reaches. */
function field(): Field {
  const u8 = (...v: number[]) => Uint8Array.from(v);
  const u16 = (...v: number[]) => Uint16Array.from(v);
  return {
    meta: { site: { lat: 46.52, lon: 6.63, e: 2538000, n: 1152000 }, dir: 'to', day: 'weekday', date: '2027-01-19', from: '07:00', to: '09:00', stepMin: 5, parkMin: 10, e0: 2480000, n0: 1070000, cellM: 100, missingDrives: 0, computedMs: 0, timingsMs: {}, zones: { network: 'mobilis', label: 'Mobilis', yearly: [null, 500, 700, 900, 1100] }, zones2: { network: 'frimobil', label: 'Frimobil', yearly: [null, 450, 650, 850] }, commuters: { commune: 5586, name: 'Lausanne', year: 2020, total: 500, placed: 480 } },
    n: 4,
    x: u16(580, 590, 700, 900),
    y: u16(820, 820, 820, 820),
    res: u16(100, 200, 300, 400),
    wa: u16(60, 120, 180, 0),
    young: u16(10, 20, 30, 0),
    senior: u16(20, 40, 60, 80),
    commuters: u16(40, 60, 20, 5),
    jobs: u16(10, 0, 0, 0),
    pt0: u8(5, 20, UN, UN),
    pt1: u8(5, 20, 50, UN),
    pt2: u8(5, 20, 50, UN),
    pt: u8(5, 20, 50, UN),
    freq: u8(FREQ_WALK, 12, 2, 0),
    car: u8(12, 18, 40, 70),
    walk: u8(6, 40, UN, UN),
    bike: u8(4, 15, UN, UN),
    ebike: u8(3, 11, UN, UN),
    zones: u8(2, 2, 4, UN),
    // A second network (a site on the edge of two): only the far hectare is in it.
    zones2: u8(0, 0, 3, UN),
    rail: u8(UN, UN, 44, 80),
    railAt: u8(UN, UN, 0, 0),
    rail2: u8(UN, UN, 45, UN),
    railAt2: u8(UN, UN, 1, UN),
    rail3: u8(UN, UN, UN, UN),
    railAt3: u8(UN, UN, UN, UN),
    ride: u8(UN, 22, 36, UN),
    rideAt: u8(UN, 0, 1, UN),
    rideEach: [u8(UN, 22, 45, UN), u8(UN, UN, 36, UN)],
    railParks: [
      { name: 'P+Rail Far', lat: 46.6, lon: 6.8, capacity: 50, onward: 30 },
      { name: 'P+Rail Further', lat: 46.62, lon: 6.85, capacity: 80, onward: 33 },
    ],
    rideParks: [
      { name: 'P+R North', lat: 46.54, lon: 6.66, capacity: 1000, onward: 10 },
      { name: 'P+R West', lat: 46.52, lon: 6.58, capacity: null, onward: 14 },
    ],
  };
}
const VIEW: View = { D: 45, cap: 3, freq: 0, walk: 15, bike: 20, ebike: 30, bikeOn: true, ebikeOn: true, layer: 'time' };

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

  it('counts a car park where it is five minutes faster than public transport, in two classes', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    const r = count(f, f.res, { ...VIEW, layer: 'ride' }, cls);
    // P+Rail: the far hectare, 44 against 50 by public transport, but slower than the car (40).
    expect(r.rail).toBe(300);
    expect(r.railBeatsCar).toBe(0);
    expect(Array.from(r.railParks)).toEqual([300, 0]);
    // The second station car park is not the fastest anywhere, yet it serves the far hectare in 45.
    expect(Array.from(r.railAlone)).toEqual([300, 300]);
    expect(Array.from(r.railAloneCar)).toEqual([0, 0]);
    // P+Ride: the far hectare by the second car park, 36: faster than the car too. The bus hectare
    // gains nothing (22 against 20).
    expect(r.ride).toBe(300);
    expect(r.rideBeatsCar).toBe(300);
    expect(Array.from(r.rideParks)).toEqual([0, 300]);
    // Each car park on its own: the first would also serve the far hectare, in 45 minutes.
    expect(Array.from(r.rideAlone)).toEqual([300, 300]);
    expect(Array.from(r.rideAloneCar)).toEqual([0, 300]);
    expect(Array.from(cls)).toEqual([0, 0, 1, 0]);
    // The hectare only the car reaches is beyond 45 minutes by car: not counted at 45, counted at 90.
    expect(count(f, f.res, { ...VIEW, D: 90 }, cls).rail).toBe(700);
  });

  it('keeps the hectares of the car parks selected, with the class of the trip through them', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    // Station car parks: every one among the three of the hectare, five minutes faster than public
    // transport (44 and 45 against 50); with a bus in 49, only the first still gains.
    count(f, f.res, { ...VIEW, layer: 'rail' }, cls, { railPark: [0] });
    expect(Array.from(cls)).toEqual([FAINT, FAINT, 2, FAINT]);
    const one = count(f, f.res, { ...VIEW, layer: 'rail' }, cls, { railPark: [1] });
    expect(Array.from(cls)).toEqual([FAINT, FAINT, 2, FAINT]);
    // Only the people it serves are counted; the list of car parks stays whole.
    expect(one.total).toBe(300);
    expect(one.all).toBe(1000);
    expect(Array.from(one.railAlone)).toEqual([300, 300]);
    f.pt.set([49], 2);
    f.pt1.set([49], 2);
    f.pt2.set([49], 2);
    expect(count(f, f.res, { ...VIEW, D: 60, layer: 'rail' }, cls, { railPark: [1] }).total).toBe(0);
    expect(Array.from(cls)).toEqual([FAINT, FAINT, FAINT, FAINT]);
    expect(count(f, f.res, { ...VIEW, D: 60, layer: 'rail' }, cls, { railPark: [1, 0] }).total).toBe(300);
    f.pt.set([50], 2);
    f.pt1.set([50], 2);
    f.pt2.set([50], 2);
    // City car parks, each on its own. Without a bus often enough, the bus hectare gains through the
    // first car park only (22, slower than the car); the far one through both, 45 or 36 against 40.
    f.freq[1] = 6; // three buses an hour
    const view: View = { ...VIEW, layer: 'ride', freq: 4 };
    count(f, f.res, view, cls, { ridePark: [0] });
    expect(Array.from(cls)).toEqual([FAINT, 2, 2, FAINT]);
    count(f, f.res, view, cls, { ridePark: [1] });
    expect(Array.from(cls)).toEqual([FAINT, FAINT, 1, FAINT]);
    // Both: the far hectare by the faster of the two.
    count(f, f.res, view, cls, { ridePark: [0, 1] });
    expect(Array.from(cls)).toEqual([FAINT, 2, 1, FAINT]);
  });

  it('counts the selection only, and lets each chart keep what the others leave', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    const view: View = { ...VIEW, D: 60 };
    // One bar: those who need one change. The chart of the changes stays whole, the others narrow.
    const a = count(f, f.res, view, cls, { chg: [1] });
    expect(a.all).toBe(1000);
    expect(a.total).toBe(300);
    expect(a.pt).toBe(300);
    expect(a.chg).toEqual([300, 300, 0, 0]);
    expect(a.best).toEqual([0, 0, 0, 300, 0, 0, 0]);
    expect(a.cumCar[90]).toBe(300);
    expect(Array.from(cls)).toEqual([FAINT, FAINT, 4, FAINT]);
    // Two bars of one chart add up.
    expect(count(f, f.res, view, cls, { chg: [0, 1] }).total).toBe(600);
    // Two charts narrow each other: nobody walks and changes once. Each chart shows what the other leaves.
    const b = count(f, f.res, view, cls, { chg: [1], best: [0] });
    expect(b.total).toBe(0);
    expect(b.chg).toEqual([100, 0, 0, 0]);
    expect(b.best).toEqual([0, 0, 0, 300, 0, 0, 0]);
    expect(b.dur.reduce((x, y) => x + y, 0)).toBe(0);
    // Selected but beyond what the layer counts (50 minutes with 45 allowed): still on the map.
    const c = count(f, f.res, VIEW, cls, { dur: [10] });
    expect(c.total).toBe(300);
    expect(Array.from(cls)).toEqual([FAINT, FAINT, SEL, FAINT]);
    // Fare zones: the last bar holds that many or more, 0 is outside the network.
    expect(count(f, f.res, view, cls, { zones: [2] }).total).toBe(300);
    expect(count(f, f.res, view, cls, { zones: [4, 9] }).total).toBe(300);
    // The second network of the site counts on its own, and its selection narrows like any other.
    const z2 = count(f, f.res, view, cls, {});
    expect(z2.zone2[0]).toBe(300);
    expect(z2.zone2[3]).toBe(300);
    expect(count(f, f.res, view, cls, { zones2: [3] }).total).toBe(300);
    expect(count(f, f.res, view, cls, { zones2: [0] }).total).toBe(300);
    expect(count(f, f.res, view, cls, { zones: [2], zones2: [3] }).total).toBe(0);
    // The classes of a kind of car park: the far hectare gains by P+Rail, slower than the car.
    expect(count(f, f.res, view, cls, { railCls: [1] }).total).toBe(300);
    expect(count(f, f.res, view, cls, { railCls: [0] }).total).toBe(0);
    expect(count(f, f.res, view, cls, { railCls: [0] }).railPool).toBe(600);
  });

  it('counts on foot, by bike and by e-bike within their own minutes', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    const r = count(f, f.res, { ...VIEW, layer: 'walk' }, cls);
    expect(r.walk).toBe(100);
    expect(r.bike).toBe(300);
    expect(r.ebike).toBe(300); // 4 and 15 minutes by bike are 3 and 11 by e-bike
    expect(r.cumEbike[11]).toBe(300);
    expect(Array.from(cls)).toEqual([1, 0, 0, 0]);
    // The bus hectare is 40 minutes on foot.
    expect(count(f, f.res, { ...VIEW, walk: 40, bike: 10, layer: 'walk' }, cls).walk).toBe(300);
    expect(Array.from(cls)).toEqual([1, 3, 0, 0]);
    expect(count(f, f.res, { ...VIEW, bike: 10, ebike: 10 }, cls).bike).toBe(100);
    expect(count(f, f.res, { ...VIEW, bike: 10, ebike: 10 }, cls).ebike).toBe(100);
    // Never more than the minutes allowed door to door.
    expect(count(f, f.res, { ...VIEW, D: 10, bike: 60, ebike: 60 }, cls).bike).toBe(100);
    expect(count(f, f.res, { ...VIEW, D: 10, bike: 60, ebike: 60 }, cls).ebike).toBe(100);
  });

  it('gives every hectare the first way possible, and counts who has one', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    // On foot; by bike; through the faster of two car parks (36 against 44, public transport
    // takes 50); the last one is 70 minutes by car.
    const r = count(f, f.res, { ...VIEW, layer: 'best' }, cls);
    expect(Array.from(cls)).toEqual([1, 2, 6, 0]);
    expect(r.best).toEqual([100, 200, 0, 0, 0, 300, 0]);
    expect(r.any).toBe(600);
    expect(r.parkRide).toBe(300);
    // Less accepted by bike: the e-bike, then the bus.
    expect(bestWay(f, 1, { ...VIEW, bike: 10 })).toBe(2);
    expect(bestWay(f, 1, { ...VIEW, bike: 10, ebike: 10 })).toBe(3);
    // The bike and the e-bike only where they count: without them, the bus. Who has a way stays.
    const off = count(f, f.res, { ...VIEW, bikeOn: false, ebikeOn: false, layer: 'best' }, cls);
    expect(Array.from(cls)).toEqual([1, 4, 6, 0]);
    expect(off.best).toEqual([100, 0, 0, 200, 0, 300, 0]);
    expect(off.any).toBe(600);
    expect(bestWay(f, 1, { ...VIEW, bikeOn: false })).toBe(2);
    // More minutes allowed: public transport before a car park, a car park before the car.
    const far = count(f, f.res, { ...VIEW, D: 90, layer: 'best' }, cls);
    expect(Array.from(cls)).toEqual([1, 2, 4, 5]);
    expect(far.any).toBe(1000);
    // Without the car parks, the car.
    f.rail.fill(UN);
    f.ride.fill(UN);
    expect(bestWay(f, 3, { ...VIEW, D: 90 })).toBe(6);
    expect(bestWay(f, 3, VIEW)).toBe(-1);
  });

  it('counts those within the minutes allowed by public transport by fare zones', () => {
    const f = field();
    const cls = new Uint8Array(f.n);
    const r = count(f, f.res, { ...VIEW, D: 60, layer: 'zones' }, cls);
    expect(r.zone[2]).toBe(300);
    expect(r.zone[4]).toBe(300);
    expect(r.zone.reduce((a, b) => a + b)).toBe(r.pt);
    expect(Array.from(cls)).toEqual([1, 1, 3, 0]);
    // Outside the network of the site: counted apart. Beyond the minutes allowed: not at all.
    f.zones[1] = 0;
    const out = count(f, f.res, { ...VIEW, layer: 'zones' }, cls);
    expect(out.zone[0]).toBe(200);
    expect(out.zone[4]).toBe(0);
    expect(Array.from(cls)).toEqual([1, OTHER, 0, 0]);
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

  it('goes as far as two hours by car and by public transport', () => {
    const f = field();
    // The far hectare 100 minutes away by public transport, the last one 110 by car.
    f.pt.set([100], 2);
    f.pt1.set([100], 2);
    f.pt2.set([100], 2);
    f.car.set([55, 110], 2);
    const cls = new Uint8Array(f.n);
    const r = count(f, f.res, { ...VIEW, D: 120 }, cls);
    expect(r.pt).toBe(600);
    expect(r.car).toBe(1000);
    expect(r.cumPt[90]).toBe(300);
    expect(r.cumPt[120]).toBe(600);
    expect(r.cumCar[120]).toBe(1000);
    // The bar of 100 to 105 minutes, and the sixth band on the maps.
    expect(r.dur).toHaveLength(24);
    expect(r.dur[20]).toBe(300);
    expect(Array.from(cls)).toEqual([1, 2, 6, 0]);
    count(f, f.res, { ...VIEW, D: 120, layer: 'car' }, cls);
    expect(Array.from(cls)).toEqual([1, 2, 4, 6]);
    // 100 minutes against 55 by car: up to twice, no longer "none".
    expect(count(f, f.res, { ...VIEW, layer: 'ratio' }, cls).ratio).toEqual([100, 200, 300, 0, 0]);
    expect(layerSwatches('time')).toHaveLength(7);
    expect(layerSwatches('bike')).toHaveLength(6);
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
