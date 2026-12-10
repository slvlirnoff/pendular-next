import { describe, expect, it } from 'vitest';
import type { DensityFile } from '../../engine/src/density.js';
import { createCommuting } from '../src/commuters.js';
import { checkRequest, computeField, dateOf, fieldKey, type ParkSite, type ReachDeps } from '../src/field.js';
import { lv95ToWgs84, wgs84ToLv95 } from '../src/geo.js';
import { gridFrom } from '../src/grid.js';
import type { ReachRouting } from '../src/routing.js';
import { BadField, FREQ_WALK, NO_COMMUNE, UNREACHED, type FieldEvent, type FieldRequest } from '../src/types.js';
import { createStopWalks, walkPlaceKey } from '../src/walks.js';
import { decodeEvent, encodeEvent } from '../src/wire.js';

// A strip of country east of the site: hectares at 200 m, 1 km, 12 km and 30 km, a stop beside
// the second and the third, a station car park at the third; a faster stop at 6 km, with no one
// living near, for a second car park.
const E0 = 2_500_000;
const N0 = 1_150_000;
const WIDTH = 1000;
const SITE = { e: E0 + 10_050, n: N0 + 2_050 };
const at = (dE: number) => ({ e: SITE.e + dE, n: SITE.n });
const HECTARES = [200, 1000, 12_000, 30_000].map(at);

function grid() {
  const ids = HECTARES.map((h) => Math.floor((h.n - N0) / 100) * WIDTH + Math.floor((h.e - E0) / 100)).sort((a, b) => a - b);
  const f: DensityFile = {
    format: 'pareto-density/1', cellM: 100, e0: E0, n0: N0, width: WIDTH, radiusM: 1000,
    sources: { residents: { name: 'test', year: 2024 }, jobs: null },
    key: ids.map((id, i) => id - (ids[i - 1] ?? 0)),
    res: ids.map(() => 100),
  };
  return gridFrom(f, { working: ids.map(() => 60), young: ids.map(() => 10), senior: ids.map(() => 20) });
}

const ll = (p: { e: number; n: number }) => lv95ToWgs84(p.e, p.n);
const STOPS = [
  { key: 'near', name: 'Near', ...ll(at(1000)), ride: 10, changes: 0 },
  { key: 'far', name: 'Far', ...ll(at(12_000)), ride: 25, changes: 1 },
  { key: 'mid', name: 'Mid', ...ll(at(6_000)), ride: 12, changes: 0 },
];

/** Trains every 30 minutes: towards the site they arrive at :00 and :30, from it they leave then. */
const routing: ReachRouting = {
  async transit(q) {
    const t = new Date(q.timeIso);
    const minute = t.getUTCHours() * 60 + t.getUTCMinutes();
    const wait = q.towards ? minute % 30 : (30 - (minute % 30)) % 30;
    return STOPS.filter((s) => q.maxTransfers === undefined || s.changes <= q.maxTransfers).map((s) => ({ key: s.key, name: s.name, lat: s.lat, lon: s.lon, minutes: s.ride + wait }));
  },
  // On foot 1.3 times the straight line at 75 m a minute; 250 m a minute by bike, 340 by e-bike.
  async street(mode, one, many) {
    const o = wgs84ToLv95(one.lat, one.lon);
    return many.map((p) => {
      const q = wgs84ToLv95(p.lat, p.lon);
      const d = Math.hypot(q.e - o.e, q.n - o.n);
      return mode === 'walk' ? (d * 1.3) / 75 : d / (mode === 'bike' ? 250 : 340);
    });
  },
  async car(one, many) {
    const o = wgs84ToLv95(one.lat, one.lon);
    return many.map((p) => {
      const q = wgs84ToLv95(p.lat, p.lon);
      return Math.hypot(q.e - o.e, q.n - o.n) / 1000; // a kilometre a minute
    });
  },
};

const PARK: ParkSite = { id: 'rail:far', name: 'Far station', ...ll(at(12_050)), capacity: 80 };
const MID: ParkSite = { id: 'rail:mid', name: 'Mid station', ...ll(at(6_050)), capacity: 40 };

/** `drives`: the minutes from the hectare at 30 km to the station car parks, and with 'rail:mid' that car park too. */
function deps(drives: Record<string, number> = { 'rail:far': 12, 'rail:slow': 15 }): ReachDeps {
  const g = grid();
  const home = g.km.find((q) => Math.abs(q.e - at(30_000).e) < 100)!;
  // The two nearest hectares are the town of the site, the others a village: 30 and 12 work in town.
  const commuting = createCommuting({ source: 'test', year: 2020, ids: [1, 2], names: ['Town', 'Village'], cells: [0, 2, 1, 2], flows: [[0, 30, 1, 12], []], other: [3, 0] }, g);
  const parkRail = [PARK, { ...PARK, id: 'rail:unprepared', name: 'Unprepared' }, { ...PARK, id: 'rail:slow', name: 'Slow access' }, ...('rail:mid' in drives ? [MID] : [])];
  return { grid: g, commuting, routing, parkRail, cityParkRide: [], drives: Object.fromEntries(Object.entries(drives).map(([id, min]) => [id, { [home.key]: min }])), parkingMinutes: () => 10 };
}

const REQ: FieldRequest = { ...ll(SITE), dir: 'to', day: 'weekday', from: '07:00', to: '08:00' };

async function run(req: FieldRequest = REQ, d: ReachDeps = deps()) {
  const events: FieldEvent[] = [];
  const field = await computeField(req, d, (e) => events.push(e));
  const byDist = (dE: number) => {
    const x = Math.floor((at(dE).e - E0) / 100);
    const i = Array.from(field.x).indexOf(x);
    expect(i).toBeGreaterThanOrEqual(0);
    return i;
  };
  return { field, events, byDist };
}

describe('computeField', () => {
  it('walks to the site where that is fastest', async () => {
    const { field, byDist } = await run();
    const i = byDist(200);
    expect(field.pt[i]).toBe(Math.round((200 * 1.3) / 75));
    expect(field.pt0[i]).toBe(field.pt[i]);
    expect(field.freq[i]).toBe(FREQ_WALK);
  });

  it('joins a hectare to its stop, by number of changes', async () => {
    const { field, byDist } = await run();
    const near = byDist(1000);
    expect(field.pt[near]).toBe(10); // the stop is in the hectare
    expect(field.pt0[near]).toBe(10);
    const far = byDist(12_000);
    expect(field.pt[far]).toBe(25);
    expect(field.pt0[far]).toBe(UNREACHED); // one change needed
    expect(field.pt1[far]).toBe(25);
  });

  it('walks to a stop along the prepared paths, there and back, and in a straight line to a stop they do not know', async () => {
    const d = deps();
    // The hectare at 1 km (the second of the grid) is 4 minutes from the place of its stop, 2 on the way back.
    const stop = wgs84ToLv95(STOPS[0]!.lat, STOPS[0]!.lon);
    d.walks = createStopWalks({ maxMin: 25, keys: Uint32Array.of(walkPlaceKey(stop.e, stop.n)), start: Uint32Array.of(0, 0, 1, 1, 1), place: Uint32Array.of(0), toStop: Uint8Array.of(40), fromStop: Uint8Array.of(20) });
    const to = await run(REQ, d);
    expect(to.field.pt[to.byDist(1000)]).toBe(14);
    expect(to.field.pt[to.byDist(12_000)]).toBe(25); // its stop is not among the prepared walks
    const from = await run({ ...REQ, dir: 'from' }, d);
    expect(from.field.pt[from.byDist(1000)]).toBe(12);
  });

  it('walks from a car park to its stop along the path prepared for the car park', async () => {
    const onward = (f: Awaited<ReturnType<typeof run>>) => f.field.railParks.find((p) => p.name === 'Far station')!.onward;
    const d = deps();
    // The car park is 3 minutes from the place of its stop, 5 on the way back; in a straight line 50 m, under a minute.
    const stop = wgs84ToLv95(STOPS[1]!.lat, STOPS[1]!.lon);
    d.walks = createStopWalks({ maxMin: 25, keys: Uint32Array.of(walkPlaceKey(stop.e, stop.n)), start: new Uint32Array(5), place: new Uint32Array(0), toStop: new Uint8Array(0), fromStop: new Uint8Array(0), points: { 'rail:far': [0, 30, 50] } });
    expect(onward(await run(REQ, d))).toBe(onward(await run()) + 2);
    const back = { ...REQ, dir: 'from' as const };
    expect(onward(await run(back, d))).toBe(onward(await run(back)) + 4);
  });

  it('asks the walk, the bike, the e-bike and the car along the streets, hectare by hectare', async () => {
    const asked: Record<string, number> = {};
    const d = deps();
    d.routing = {
      ...routing,
      street: (mode, one, many, towards, maxMin) => ((asked[mode] = many.length), routing.street(mode, one, many, towards, maxMin)),
      car: (one, many, towards, maxMin) => ((asked[`car up to ${maxMin} min`] = many.length), routing.car(one, many, towards, maxMin)),
    };
    const { field, byDist } = await run(REQ, d);
    // On foot the two hectares within an hour's walk; by bike those within 25 km; by car all four.
    expect(asked).toEqual({ walk: 2, bike: 3, ebike: 3, 'car up to 120 min': 4 });
    expect(field.walk[byDist(1000)]).toBe(17);
    expect(field.walk[byDist(12_000)]).toBe(UNREACHED);
    expect(field.bike[byDist(12_000)]).toBe(48);
    expect(field.ebike[byDist(12_000)]).toBe(35);
  });

  it('counts the connections of the window, not the times tried', async () => {
    const { field, byDist } = await run();
    // Trains at 07:00, 07:30 and 08:00 in a window of one hour: three an hour, stored times two.
    expect(field.freq[byDist(12_000)]).toBe(6);
  });

  it('adds the time to park to the car and leaves the bike beyond its range out', async () => {
    const { field, byDist } = await run();
    expect(field.meta.parkMin).toBe(10);
    expect(field.car[byDist(12_000)]).toBe(22);
    expect(field.bike[byDist(1000)]).toBe(4);
    expect(field.bike[byDist(30_000)]).toBe(UNREACHED);
  });

  it('takes the minutes to park from the request when the company gives them (its own car park)', async () => {
    const { field, byDist } = await run({ ...REQ, parkMin: 3 });
    expect(field.meta.parkMin).toBe(3);
    expect(field.car[byDist(12_000)]).toBe(15);
  });

  it('sends the far hectare through the station car park', async () => {
    const { field, byDist } = await run();
    const i = byDist(30_000);
    expect(field.pt[i]).toBe(UNREACHED);
    expect(field.railParks.map((p) => p.name)).toEqual(['Far station', 'Slow access']);
    expect(field.meta.missingDrives).toBe(1);
    // 12 minutes of drive, 5 to park and change, 25 by train and a short walk to the platform.
    expect(field.rail[i]).toBe(12 + 5 + field.railParks[0]!.onward);
    expect(field.railAt[i]).toBe(0);
    // The other car park is three minutes further and no faster: not one of the hectare's.
    expect(field.rail2[i]).toBe(UNREACHED);
    // The hectare beside the car park has it too, slower than its train: for the page to leave out.
    expect(field.rail[byDist(12_000)]).toBeGreaterThan(field.pt[byDist(12_000)]!);
  });

  it('keeps a car park further from home only where it is clearly faster', async () => {
    // Two minutes more at the wheel for a ride 13 minutes shorter: the further one first, the nearer second.
    const a = await run(REQ, deps({ 'rail:far': 12, 'rail:mid': 14 }));
    const i = a.byDist(30_000);
    expect(a.field.railParks.map((p) => p.name)).toEqual(['Mid station', 'Far station']);
    expect(a.field.rail[i]).toBe(Math.round(14 + 5 + a.field.railParks[0]!.onward));
    expect(a.field.railAt[i]).toBe(0);
    expect(a.field.rail2[i]).toBe(Math.round(12 + 5 + a.field.railParks[1]!.onward));
    expect(a.field.railAt2[i]).toBe(1);
    expect(a.field.rail3[i]).toBe(UNREACHED);
    // Eight minutes more at the wheel to arrive five minutes sooner: the nearer one only.
    const b = await run(REQ, deps({ 'rail:far': 6, 'rail:mid': 14 }));
    expect(b.field.rail[i]).toBe(Math.round(6 + 5 + b.field.railParks[1]!.onward));
    expect(b.field.railAt[i]).toBe(1);
    expect(b.field.rail2[i]).toBe(UNREACHED);
    // Three minutes more for three minutes less: not enough either.
    const c = await run(REQ, deps({ 'rail:far': 4, 'rail:mid': 14 }));
    expect(c.field.railAt[i]).toBe(1);
    expect(c.field.rail2[i]).toBe(UNREACHED);
  });

  it('goes home from the site too', async () => {
    const { field, byDist } = await run({ ...REQ, dir: 'from', from: '17:00', to: '18:00' });
    expect(field.pt[byDist(1000)]).toBe(10);
    expect(field.freq[byDist(12_000)]).toBe(6);
  });

  it('reports its progress, previews, then the field, and the field survives the wire', async () => {
    const { field, events } = await run();
    expect(events[0]!.t).toBe('start');
    expect(events.at(-1)!.t).toBe('field');
    const cells = events.filter((e) => e.t === 'cells');
    expect(cells.reduce((s, e) => s + (e.t === 'cells' ? e.x.length : 0), 0)).toBe(3); // the three hectares public transport reaches
    expect(events.some((e) => e.t === 'progress' && e.stage === 'transit' && e.done === e.total)).toBe(true);
    const back = decodeEvent(encodeEvent({ t: 'field', field }));
    expect(back.t).toBe('field');
    if (back.t === 'field') {
      expect(Array.from(back.field.pt)).toEqual(Array.from(field.pt));
      expect(Array.from(back.field.x)).toEqual(Array.from(field.x));
      expect(back.field.railParks).toEqual(field.railParks);
      expect(Array.from(back.field.commuters)).toEqual(Array.from(field.commuters));
      expect(Array.from(back.field.rail2)).toEqual(Array.from(field.rail2));
      expect(Array.from(back.field.commune)).toEqual(Array.from(field.commune));
      expect(back.field.communes).toEqual(field.communes);
    }
  });

  it('names the municipality of each hectare', async () => {
    const { field, byDist } = await run();
    const name = (d: number) => field.communes[field.commune[byDist(d)]!]?.name;
    expect([200, 1000, 12_000, 30_000].map(name)).toEqual(['Town', 'Town', 'Village', 'Village']);
    expect(field.communes).toEqual([{ id: 1, name: 'Town' }, { id: 2, name: 'Village' }]);
    // Without the municipalities, none.
    const bare = (await run(REQ, { ...deps(), commuting: null })).field;
    expect(bare.communes).toEqual([]);
    expect(Array.from(bare.commune).every((c) => c === NO_COMMUNE)).toBe(true);
  });

  it('counts the people who work in the municipality of the site where they live', async () => {
    const { field, byDist } = await run();
    expect(field.meta.commuters).toEqual({ commune: 1, name: 'Town', year: 2020, total: 45, placed: 42 });
    expect([200, 1000, 12_000, 30_000].map((d) => field.commuters[byDist(d)])).toEqual([15, 15, 6, 6]);
  });
});

describe('checkRequest', () => {
  it('refuses what it cannot compute', () => {
    expect(() => checkRequest({ ...REQ, lat: 48.86, lon: 2.35 })).toThrow(BadField);
    expect(() => checkRequest({ ...REQ, from: '08:00', to: '07:00' })).toThrow(BadField);
    expect(() => checkRequest({ ...REQ, from: '06:00', to: '12:00' })).toThrow(BadField);
    expect(() => checkRequest({ ...REQ, from: '7:00' })).toThrow(BadField);
    expect(() => checkRequest({ ...REQ, parkMin: -1 })).toThrow(BadField);
    expect(() => checkRequest({ ...REQ, parkMin: 2.5 })).toThrow(BadField);
  });
  it('keeps the minutes to park in the request and in its key', () => {
    expect(checkRequest({ ...REQ, parkMin: 3 }).parkMin).toBe(3);
    expect('parkMin' in checkRequest(REQ)).toBe(false);
    expect(fieldKey(checkRequest({ ...REQ, parkMin: 3 }))).not.toBe(fieldKey(checkRequest(REQ)));
  });
  it('computes the reference week', () => {
    expect(new Date(`${dateOf('weekday')}T12:00:00Z`).getUTCDay()).toBe(2);
    expect(new Date(`${dateOf('saturday')}T12:00:00Z`).getUTCDay()).toBe(6);
    expect(new Date(`${dateOf('sunday')}T12:00:00Z`).getUTCDay()).toBe(0);
  });
});
