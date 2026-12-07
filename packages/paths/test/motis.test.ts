import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MotisPaths, planParams, stopLines, tripId } from '../src/motis.js';
import { DEFAULT_OPTIONS, type TripOptions } from '../src/types.js';

// Answers of MOTIS 2.11 on the Swiss timetable of 2027, cut short (see the README of Paths).
const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const FIXTURES: Record<string, string> = {
  '/api/v1/geocode': 'geocode',
  '/api/v1/reverse-geocode': 'reverse',
  '/api/v6/map/stops': 'stops',
  '/api/v6/stoptimes': 'stoptimes',
  '/api/v6/plan': 'plan',
  '/api/v6/trip': 'trip',
};

function provider(o: { bikeCarriage?: boolean; answers?: Record<string, unknown> } = {}) {
  const asked: URL[] = [];
  const fetch = (async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    asked.push(url);
    const body = o.answers?.[url.pathname] ?? fixture(FIXTURES[url.pathname]!);
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof globalThis.fetch;
  const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-15T07:00:00Z'), ...(o.bikeCarriage ? { bikeCarriage: true } : {}) });
  return { paths, asked, last: () => asked[asked.length - 1]!.searchParams };
}

const options = (o: Partial<TripOptions>): TripOptions => ({ ...DEFAULT_OPTIONS, modes: [...DEFAULT_OPTIONS.modes], ...o });
const FRIBOURG = 'ch_Parentch:1:sloid:4100';

describe('the options of a trip search, as MOTIS takes them', () => {
  it('asks for nothing special by default: on foot, the whole way on foot when short', () => {
    expect(planParams(DEFAULT_OPTIONS)).toEqual({ directModes: 'WALK', maxDirectTime: 2700 });
  });

  it('limits the changes', () => {
    expect(planParams(options({ maxChanges: 0 })).maxTransfers).toBe(0);
    expect(planParams(options({ maxChanges: 2 })).maxTransfers).toBe(2);
  });

  it('gives a slow walker more time to change, and to reach the first stop', () => {
    expect(planParams(options({ walk: 'slow' }))).toMatchObject({ pedestrianSpeed: 0.9, transferTimeFactor: 1.5, maxPreTransitTime: 1500, maxPostTransitTime: 1500 });
    const fast = planParams(options({ walk: 'fast' }));
    expect(fast.pedestrianSpeed).toBe(1.6);
    expect(fast).not.toHaveProperty('transferTimeFactor');
    expect(fast).not.toHaveProperty('maxPreTransitTime');
  });

  it('routes without steps on the wheelchair profile, with more time on the street', () => {
    expect(planParams(options({ stepFree: true }))).toMatchObject({ pedestrianProfile: 'WHEELCHAIR', maxPreTransitTime: 1800, maxPostTransitTime: 1800 });
  });

  it('reaches the first stop by bike or by car, the door on foot or by bike', () => {
    expect(planParams(options({ access: 'car' }))).toMatchObject({ preTransitModes: 'CAR', maxPreTransitTime: 1800, directModes: 'WALK' });
    expect(planParams(options({ access: 'car' }))).not.toHaveProperty('postTransitModes');
    expect(planParams(options({ access: 'bike', egress: 'bike' }))).toMatchObject({ preTransitModes: 'BIKE', postTransitModes: 'BIKE', maxPreTransitTime: 1200, maxPostTransitTime: 1200, directModes: 'BIKE', maxDirectTime: 3600 });
  });

  it('takes the bike along at both ends, and asks for vehicles that carry it only when the timetable knows', () => {
    const p = planParams(options({ bikeAlong: true }));
    expect(p).toMatchObject({ preTransitModes: 'BIKE', postTransitModes: 'BIKE', directModes: 'BIKE' });
    expect(p).not.toHaveProperty('requireBikeTransport');
    expect(planParams(options({ bikeAlong: true }), true).requireBikeTransport).toBe(true);
  });

  it('names the public transport kept, when some is left out', () => {
    expect(planParams(options({ modes: ['rail', 'tram'] })).transitModes).toBe('RAIL,TRAM,SUBWAY');
    expect(planParams(options({ modes: ['bus', 'boat', 'cable'] })).transitModes).toBe('BUS,COACH,FERRY,FUNICULAR,AERIAL_LIFT');
  });
});

describe('the id of a connection', () => {
  it('is its times and its lines', () => {
    const legs = [{ mode: 'walk' as const }, { mode: 'rail' as const, line: { name: 'IR 15', mode: 'rail' as const } }, { mode: 'metro' as const, line: { name: 'M2', mode: 'metro' as const } }];
    expect(tripId(legs, '2026-12-15T07:27:00Z', '2026-12-15T08:25:00Z')).toBe('202612150727-0825-IR15.M2');
    expect(tripId(legs, '2026-12-15T08:27:00+01:00', '2026-12-15T09:25:00+01:00')).toBe('202612150727-0825-IR15.M2');
  });
  it('says "direct" for a trip without public transport', () => {
    expect(tripId([{ mode: 'walk' }], '2026-12-15T07:00:00Z', '2026-12-15T07:20:00Z')).toBe('202612150700-0720-direct');
  });
});

describe('the lines of a stop', () => {
  it('lists each line once with where it goes, trains first, then by number', () => {
    const d = (mode: 'rail' | 'bus' | 'tram', name: string, headsign: string) => ({ line: { name, mode }, headsign });
    const lines = stopLines([d('bus', '10', 'A'), d('bus', '2', 'B'), d('rail', 'S1', 'Thun'), d('bus', '2', 'C'), d('bus', '2', 'B'), d('tram', '9', 'D'), d('bus', '', 'nameless')]);
    expect(lines.map((l) => l.name)).toEqual(['S1', '9', '2', '10']);
    expect(lines[2]!.towards).toEqual(['B', 'C']);
  });
});

describe('Paths on MOTIS', () => {
  it('finds places: stops with their id, addresses with their town, each once', async () => {
    const { paths, last } = provider();
    const places = await paths.places({ text: 'Fribourg', lang: 'fr', near: { lat: 46.8, lon: 7.15 } });
    expect(last().get('text')).toBe('Fribourg');
    expect(last().get('place')).toBe('46.800000,7.150000');
    expect(places[0]).toMatchObject({ name: 'Fribourg/Freiburg', kind: 'stop', stopId: FRIBOURG });
    expect(places[0]!.modes).toContain('rail');
    expect(new Set(places.map((p) => `${p.kind}|${p.name}|${p.detail ?? ''}`)).size).toBe(places.length);
  });

  it('names a point of the map by the nearest address, keeping the point itself', async () => {
    const { paths } = provider();
    const at = { lat: 46.8031, lon: 7.1513 };
    const place = await paths.placeAt({ at, lang: 'fr' });
    expect(place.kind).not.toBe('stop');
    expect(place.name).not.toBe('');
    expect(place).toMatchObject(at);
  });

  it('takes a touch right on a stop for the stop, and one far from anything for a bare point', async () => {
    const stop = { type: 'STOP', name: 'Fribourg, Fries', id: 'ch_Parentch:1:sloid:89155', lat: 46.8, lon: 7.15, modes: ['BUS'] };
    const onStop = provider({ answers: { '/api/v1/reverse-geocode': [{ type: 'ADDRESS', name: 'x', street: 'Rue X', houseNumber: '1', lat: 46.8, lon: 7.15 }, stop] } });
    expect(await onStop.paths.placeAt({ at: { lat: 46.8001, lon: 7.1501 }, lang: 'fr' })).toMatchObject({ kind: 'stop', stopId: stop.id, lat: 46.8, lon: 7.15 });
    const nowhere = provider({ answers: { '/api/v1/reverse-geocode': [stop] } });
    expect(await nowhere.paths.placeAt({ at: { lat: 46.82, lon: 7.2 }, lang: 'fr' })).toEqual({ name: '', kind: 'point', lat: 46.82, lon: 7.2 });
  });

  it('lists the stations of a section of the map, one point each', async () => {
    const { paths, last } = provider();
    const stops = await paths.stopsIn({ min: { lat: 46.8, lon: 7.148 }, max: { lat: 46.805, lon: 7.154 }, lang: 'fr' });
    expect(last().get('grouped')).toBe('true');
    const station = stops.find((s) => s.stopId === FRIBOURG)!;
    expect(station.name).toBe('Fribourg/Freiburg');
    expect(station.modes).toEqual(expect.arrayContaining(['rail', 'bus']));
    expect(new Set(stops.map((s) => s.stopId)).size).toBe(stops.length);
  });

  it('gives the departures of a station with platforms, lines and the clock of the service', async () => {
    const { paths, last } = provider();
    const board = await paths.departures({ stopId: FRIBOURG, n: 6, lang: 'fr' });
    expect(last().get('stopId')).toBe(FRIBOURG);
    expect(last().get('time')).toBe('2026-12-15T07:00:00.000Z');
    expect(board.now).toBe('2026-12-15T07:00:00.000Z');
    expect(board.stop).toMatchObject({ name: 'Fribourg/Freiburg', kind: 'stop', stopId: FRIBOURG });
    const train = board.departures.find((d) => d.line.name === 'S31')!;
    expect(train).toMatchObject({ headsign: 'Yverdon-les-Bains', platform: '4', time: '2026-12-15T07:02:00Z', cancelled: false, stopName: 'Fribourg/Freiburg' });
    expect(train.line.mode).toBe('rail');
    expect(board.departures.find((d) => d.line.name === '182')).toMatchObject({ platform: 'Q', stopName: 'Fribourg/Freiburg, gare rout.' });
    expect(board.lines[0]!.mode).toBe('rail');
    expect(board.lines.map((l) => l.name)).toEqual(expect.arrayContaining(['S31', 'IC1', '1', '5', '182']));
    expect(board.later).toBeTruthy();
  });

  it('asks for departures at a local time of the timetable', async () => {
    const { paths, last } = provider();
    await paths.departures({ stopId: FRIBOURG, time: '2026-12-15T18:30', n: 6, lang: 'fr' });
    expect(last().get('time')).toBe('2026-12-15T17:30:00.000Z');
  });

  it('finds connections: by departure, each with its legs, platforms and a stable id', async () => {
    const { paths, last } = provider();
    const answer = await paths.trips({ from: { lat: 46.8031, lon: 7.151, stopId: FRIBOURG }, to: { lat: 46.5208, lon: 6.6303 }, arriveBy: false, options: DEFAULT_OPTIONS, lang: 'fr' });
    expect(last().get('fromPlace')).toBe(FRIBOURG);
    expect(last().get('toPlace')).toBe('46.520800,6.630300');
    expect(last().get('arriveBy')).toBe('false');
    expect(answer.trips).toHaveLength(2);
    // Both leave at 07:07: the one that arrives first comes first.
    expect(answer.trips.map((t) => t.id)).toEqual(['202612150707-0825-S31.M2', '202612150707-0827-S31']);
    const [viaMetro, onFoot] = answer.trips;
    expect(viaMetro).toMatchObject({ changes: 1, departure: '2026-12-15T07:07:00Z', arrival: '2026-12-15T08:25:00Z', durationMin: 78 });
    expect(onFoot!.changes).toBe(0);
    const train = viaMetro!.legs[0]!;
    expect(train.line).toMatchObject({ name: 'S31', mode: 'rail' });
    expect(train.from).toMatchObject({ name: 'Fribourg/Freiburg', stopId: '8504100', ref: FRIBOURG });
    expect(train.from.platform).toBeTruthy();
    expect(train.intermediateStops!.length).toBeGreaterThan(0);
    expect(train.geometry!.length).toBeGreaterThan(1);
    expect(train).not.toHaveProperty('wheelchair');
    expect(train).not.toHaveProperty('bikes');
    expect(viaMetro!.legs.map((l) => l.mode)).toEqual(['rail', 'walk', 'metro', 'walk']);
    expect(answer.earlier).toBeTruthy();
    expect(answer.later).toBeTruthy();
    expect(answer).not.toHaveProperty('notes');
  });

  it('falls back on the position of a stop the timetable no longer knows', async () => {
    const asked: string[] = [];
    const fetch = (async (input: URL | RequestInfo) => {
      const from = new URL(String(input)).searchParams.get('fromPlace')!;
      asked.push(from);
      return from === 'old-id' ? new Response('unknown stop', { status: 400 }) : new Response(JSON.stringify(fixture('plan')), { status: 200 });
    }) as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch });
    const answer = await paths.trips({ from: { lat: 46.8031, lon: 7.151, stopId: 'old-id' }, to: { lat: 46.5208, lon: 6.6303 }, arriveBy: false, options: DEFAULT_OPTIONS, lang: 'fr' });
    expect(asked).toEqual(['old-id', '46.803100,7.151000']);
    expect(answer.trips).toHaveLength(2);
  });

  it('says so when a bike comes along and the timetable does not know which vehicles carry one', async () => {
    const q = { from: { lat: 46.8031, lon: 7.151 }, to: { lat: 46.5208, lon: 6.6303 }, arriveBy: false, options: options({ bikeAlong: true }), lang: 'fr' };
    const unknown = provider();
    expect((await unknown.paths.trips(q)).notes).toEqual(['bikeCarriageUnknown']);
    expect(unknown.last().has('requireBikeTransport')).toBe(false);
    const known = provider({ bikeCarriage: true });
    expect(await known.paths.trips(q)).not.toHaveProperty('notes');
    expect(known.last().get('requireBikeTransport')).toBe('true');
  });

  it('shows the whole way on foot or by bike once, as the traveller chose it', async () => {
    const walk = { startTime: '2026-12-15T07:00:00Z', endTime: '2026-12-15T07:20:00Z', duration: 1200, transfers: 0, legs: [{ mode: 'BIKE', from: { name: 'START', lat: 46.8, lon: 7.15 }, to: { name: 'END', lat: 46.81, lon: 7.16 }, startTime: '2026-12-15T07:00:00Z', endTime: '2026-12-15T07:20:00Z', duration: 1200, distance: 4000 }] };
    const { paths } = provider({ answers: { '/api/v6/plan': { direct: [walk, walk], itineraries: [] } } });
    const answer = await paths.trips({ from: { lat: 46.8, lon: 7.15 }, to: { lat: 46.81, lon: 7.16 }, arriveBy: false, options: options({ access: 'bike' }), lang: 'fr' });
    expect(answer.trips).toEqual([]);
    expect(answer.direct).toHaveLength(1);
    expect(answer.direct[0]).toMatchObject({ id: '202612150700-0720-direct', durationMin: 20, changes: 0 });
    expect(answer.direct[0]!.legs[0]).toMatchObject({ mode: 'bike', distanceM: 4000 });
  });

  it('gives the run of a vehicle: every stop in order, and its way on the map', async () => {
    const { paths, last } = provider();
    const run = (await paths.run({ tripId: 'some-trip', lang: 'fr' }))!;
    expect(last().get('tripId')).toBe('some-trip');
    expect(run.line).toMatchObject({ name: '182', mode: 'bus' });
    expect(run.headsign).toBe('Heitenried, Dorf');
    expect(run.stops).toHaveLength(16);
    expect(run.stops[0]!.name).toBe('Fribourg/Freiburg, gare rout.');
    expect(run.stops[15]!.name).toBe('Heitenried, Dorf');
    expect(run.geometry.length).toBeGreaterThan(1);
  });

  it('has no run for a vehicle the timetable does not know', async () => {
    const fetch = (async () => new Response('not found', { status: 404 })) as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch });
    expect(await paths.run({ tripId: 'gone', lang: 'fr' })).toBeNull();
    await expect(paths.departures({ stopId: 'gone', n: 5, lang: 'fr' })).rejects.toThrow(/MOTIS/);
  });
});
