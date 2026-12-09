import { FREQ_WALK, NO_COMMUNE, UNREACHED as UN, type Field } from '@pareto/reach/types';
import type { View } from '../src/lib/stats.js';

/** Four hectares in a row: on foot, by a direct bus, far with a change, and one only the car reaches. */
export function field(): Field {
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
    commune: u16(0, 0, 1, NO_COMMUNE),
    communes: [{ id: 5586, name: 'Lausanne' }, { id: 5675, name: 'Lucens' }],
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
    zoneId: u16(1, 1, 2, 0),
    zoneId2: u16(0, 0, 1, 0),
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
export const VIEW: View = { D: 45, cap: 3, freq: 0, walk: 15, bike: 20, ebike: 30, bikeOn: true, ebikeOn: true, layer: 'time' };
