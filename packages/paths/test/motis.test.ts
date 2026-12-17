import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PARETO_RULES, type AccessCandidate } from '@pareto/engine';
import { BadRequest } from '../src/http.js';
import { fareTrip } from '../src/fares.js';
import type { ClassOccupancy, OccupancyAsk, PathsExtras } from '../src/extras.js';
import { plainText, MotisPaths, planParams, stopLines, tripId } from '../src/motis.js';
import type { ParkRailDeps } from '../src/parkRail.js';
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

function provider(o: { bikeCarriage?: boolean; answers?: Record<string, unknown>; extras?: PathsExtras } = {}) {
  const asked: URL[] = [];
  const fetch = (async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    asked.push(url);
    const body = o.answers?.[url.pathname] ?? fixture(FIXTURES[url.pathname]!);
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof globalThis.fetch;
  const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-15T07:00:00Z'), ...(o.bikeCarriage ? { bikeCarriage: true } : {}), ...(o.extras ? { extras: o.extras } : {}) });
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

  it('places a street without a number at its houses, not anywhere along it', async () => {
    const areas = [{ name: 'Hospental', adminLevel: 8, default: true }];
    const street = { type: 'ADDRESS', name: 'Gotthardstrasse', street: 'Gotthardstrasse', zip: '6493', areas, id: 's', lat: 46.595219, lon: 8.5623818 };
    const house = (n: string, lat: number, lon: number, zip = '6493') => ({ type: 'ADDRESS', name: 'Gotthardstrasse', street: 'Gotthardstrasse', houseNumber: n, zip, areas, id: n, lat, lon });
    const asked: URL[] = [];
    const fetch = (async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      asked.push(url);
      const text = url.searchParams.get('text') ?? '';
      // MOTIS: the street as one point up the pass road; its houses in the village; a namesake elsewhere.
      const body = text.includes(' 1 ') ? [house('1', 46.6204637, 8.571118), house('19', 46.6192329, 8.5685226), house('12', 46.6196541, 8.5692364), house('3', 46.64, 8.59, '6490')] : [street];
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch });
    const [p] = await paths.places({ text: 'Gotthardstrasse Hospental', lang: 'de' });
    expect(p).toMatchObject({ name: 'Gotthardstrasse', kind: 'address', detail: '6493 Hospental', lat: 46.6196541, lon: 8.5692364 });
    expect(asked.map((u) => u.searchParams.get('text'))).toContain('Gotthardstrasse 1 Hospental');
    // No house known: the point MOTIS gave.
    const bare = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch: (async () => new Response(JSON.stringify([street]))) as typeof globalThis.fetch });
    expect(await bare.places({ text: 'Gotthardstrasse', lang: 'de' })).toMatchObject([{ lat: 46.595219, lon: 8.5623818 }]);
  });

  it('places a street at its house nearest the town, not among houses up a pass road', async () => {
    // Furkastrasse, Realp (MOTIS 17.12): the street at the summit, houses from the village to the pass hotels.
    const areas = [{ name: 'Realp', adminLevel: 8, default: true }];
    const street = { type: 'ADDRESS', name: 'Furkastrasse', street: 'Furkastrasse', zip: '6491', areas, id: 's', lat: 46.5727, lon: 8.4152 };
    const house = (n: string, lat: number, lon: number) => ({ type: 'ADDRESS', name: 'Furkastrasse', street: 'Furkastrasse', houseNumber: n, zip: '6491', areas, id: n, lat, lon });
    const houses = [house('1', 46.5731, 8.4160), house('140', 46.5745, 8.4210), house('147', 46.5931, 8.4605), house('160', 46.5760, 8.4300), house('100', 46.5905, 8.4925)];
    const realp = { type: 'PLACE', name: 'Realp', id: 'r', lat: 46.5988, lon: 8.5021, areas };
    const fetch = (async (input: URL | RequestInfo) => {
      const text = new URL(String(input)).searchParams.get('text') ?? '';
      const body = text === 'Realp' ? [realp] : text.includes(' 1 ') ? houses : [street];
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch });
    expect(await paths.places({ text: 'Furkastrasse Realp', lang: 'de' })).toMatchObject([{ name: 'Furkastrasse', lat: 46.5905, lon: 8.4925 }]);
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

  it('gives a departure the notices that apply when it leaves, not those of other days', async () => {
    const stoptimes = fixture('stoptimes') as { stopTimes: { place: Record<string, unknown> }[]; place: Record<string, unknown> };
    const alert = (headerText: string, start: string, end: string) => ({ headerText, descriptionText: '', impactPeriod: [{ start, end }], communicationPeriod: [{ start: '2026-12-01T00:00:00Z', end: '2027-01-31T00:00:00Z' }] });
    const now = alert('Travaux ce matin', '2026-12-15T06:00:00Z', '2026-12-15T09:00:00Z');
    const later = alert('Travaux la semaine prochaine', '2026-12-21T20:00:00Z', '2026-12-24T05:00:00Z');
    const answer = {
      ...stoptimes,
      place: { ...stoptimes.place, alerts: [now, later] },
      stopTimes: stoptimes.stopTimes.map((s) => ({ ...s, place: { ...s.place, alerts: [now, later, { headerText: 'Sans dates', descriptionText: '' }] } })),
    };
    const { paths } = provider({ answers: { '/api/v6/stoptimes': answer } });
    const board = await paths.departures({ stopId: FRIBOURG, n: 6, lang: 'fr' });
    expect(board.departures[0]!.notices?.map((n) => n.title)).toEqual(['Travaux ce matin', 'Sans dates']);
    expect(board.notices?.map((n) => n.title)).toEqual(['Travaux ce matin']);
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

describe('by car on MOTIS, with the P+Rail car parks', () => {
  // A village, the car park of Romont ten minutes' drive away, and Lausanne.
  const HOME = { lat: 46.69, lon: 6.86 };
  const DEST = { lat: 46.52, lon: 6.63 };
  const ROMONT: AccessCandidate = { id: 'romont', name: 'Romont', kind: 'parkRail', lat: 46.693, lon: 6.912, prices: { day: 8, month: null, year: null } };
  const T = '2026-12-15T10:'; // late morning: the drive takes what the router says
  const place = (name: string, p = DEST) => ({ name, lat: p.lat, lon: p.lon });
  const mleg = (mode: string, from: string, to: string, dep: string, arr: string, line?: string) => ({
    mode,
    from: place(from),
    to: place(to),
    startTime: `${T}${dep}:00Z`,
    endTime: `${T}${arr}:00Z`,
    scheduledStartTime: `${T}${dep}:00Z`,
    scheduledEndTime: `${T}${arr}:00Z`,
    realTime: false,
    duration: (Number(arr) - Number(dep)) * 60,
    ...(line ? { displayName: line, tripId: `${line}@${dep}` } : { distance: 300 }),
  });
  const itinerary = (legs: ReturnType<typeof mleg>[], transfers = 0) => ({ startTime: legs[0]!.startTime, endTime: legs[legs.length - 1]!.endTime, duration: (Date.parse(legs[legs.length - 1]!.endTime) - Date.parse(legs[0]!.startTime)) / 1000, transfers, legs });
  const fromDoor = [itinerary([mleg('BUS', 'Village', 'Gare', '02', '12', '475'), mleg('REGIONAL_RAIL', 'Gare', 'Lausanne', '15', '55', 'R9')], 1), itinerary([mleg('BUS', 'Village', 'Gare', '12', '20', '475'), mleg('REGIONAL_RAIL', 'Gare', 'Lausanne', '22', '59', 'S5')], 1)];
  const fromRomont = [itinerary([mleg('WALK', 'START', 'Romont', '21', '25'), mleg('LONG_DISTANCE', 'Romont', 'Lausanne', '25', '50', 'IR 15')])];

  function byCar(o: { romont?: unknown[]; sites?: AccessCandidate[] } = {}) {
    const asked: URLSearchParams[] = [];
    const fetch = (async (input: URL | RequestInfo) => {
      const q = new URL(String(input)).searchParams;
      asked.push(q);
      const itineraries = q.get('fromPlace') === '46.690000,6.860000' ? fromDoor : (o.romont ?? fromRomont);
      return new Response(JSON.stringify({ direct: [], itineraries, previousPageCursor: 'motis-earlier', nextPageCursor: 'motis-later' }), { status: 200 });
    }) as typeof globalThis.fetch;
    const routing: ParkRailDeps['routing'] = {
      street: async ({ to }) => (to.lat === DEST.lat ? { durationMin: 45, distanceM: 40000 } : { durationMin: 10, distanceM: 6000, geometry: [[6.86, 46.69], [6.9, 46.7], [6.912, 46.693]] }),
      streetMatrix: async ({ points }) => points.map(() => ({ durationMin: 10, distanceM: 6000 })),
    };
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date(`${T}00:00Z`), parkRail: { sites: o.sites ?? [ROMONT], routing, rules: PARETO_RULES } });
    const trips = (more: { cursor?: string; arriveBy?: boolean; options?: TripOptions } = {}) => paths.trips({ from: HOME, to: DEST, arriveBy: false, options: options({ access: 'car' }), lang: 'fr', ...more });
    return { trips, asked };
  }

  it('searches on foot from the door and from the car park, and puts the drive in front', async () => {
    const { trips, asked } = byCar();
    const answer = await trips();
    // Two searches, neither by car: MOTIS would leave the car at any stop.
    expect(asked.map((q) => [q.get('fromPlace'), q.get('time'), q.get('preTransitModes'), q.get('searchWindow')])).toEqual([
      ['46.690000,6.860000', `${T}00:00.000Z`, null, null],
      // From the car park once the car can be there, over the stretch the first search covers (12 minutes) and ten more.
      ['46.693000,6.912000', `${T}10:00.000Z`, null, String(12 * 60 + 600)],
    ]);
    expect(answer.trips.map((t) => t.id)).toEqual(['202612151002-1055-475.R9', '202612151010-1050-car.IR15', '202612151012-1059-475.S5']);
    const driven = answer.trips[1]!;
    expect(driven).toMatchObject({ departure: `${T}10:00Z`, arrival: `${T}50:00Z`, durationMin: 40, changes: 0 });
    expect(driven.legs.map((l) => l.mode)).toEqual(['car', 'walk', 'rail']);
    expect(driven.legs[0]).toMatchObject({ durationMin: 10, distanceM: 6000, parking: { name: 'Romont', pricePerDay: 8 }, geometry: [[6.86, 46.69], [6.9, 46.7], [6.912, 46.693]] });
    expect(answer).not.toHaveProperty('notes');
  });

  it('goes on later and earlier by times of its own, not by the cursors of one search', async () => {
    const { trips, asked } = byCar();
    const answer = await trips();
    const minute = (iso: string) => Date.parse(iso) / 60000;
    // Complete up to the last departure from the door; before the first arrival.
    expect(answer.later).toBe(`pr.l.${minute(`${T}12:00Z`) + 1}`);
    expect(answer.earlier).toBe(`pr.e.${minute(`${T}50:00Z`) - 1}`);
    await trips({ cursor: answer.later! });
    expect(asked[2]!.get('time')).toBe(`${T}13:00.000Z`);
    expect(asked[2]!.get('arriveBy')).toBe('false');
    expect(asked[2]!.has('pageCursor')).toBe(false);
    // Earlier: arriving by that minute, whatever the search was.
    await trips({ cursor: answer.earlier! });
    expect(asked[4]!.get('time')).toBe(`${T}49:00.000Z`);
    expect(asked[4]!.get('arriveBy')).toBe('true');
    expect(asked[5]!.get('arriveBy')).toBe('true');
  });

  it('refuses a cursor that is not one of its own', async () => {
    const { trips } = byCar();
    await expect(trips({ cursor: 'motis-later' })).rejects.toBeInstanceOf(BadRequest);
  });

  it('says so when no car park helps, and shows public transport from the door', async () => {
    const none = byCar({ romont: [] });
    const answer = await none.trips();
    expect(answer.trips.map((t) => t.id)).toEqual(['202612151002-1055-475.R9', '202612151012-1059-475.S5']);
    expect(answer.notes).toEqual(['parkRailNone']);
    expect(answer.later).toBeTruthy();
    // Without a car park around, one search only.
    const far = byCar({ sites: [] });
    expect((await far.trips()).notes).toEqual(['parkRailNone']);
    expect(far.asked).toHaveLength(1);
  });

  it('leaves the car out when a bike comes along: MOTIS plans that', async () => {
    const { trips, asked } = byCar();
    const answer = await trips({ options: options({ access: 'car', bikeAlong: true }) });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.get('preTransitModes')).toBe('BIKE');
    expect(answer.later).toBe('motis-later');
  });
});

describe('by car on MOTIS, without the car parks', () => {
  it('lets MOTIS drive to a stop', async () => {
    const { paths, last } = provider();
    await paths.trips({ from: { lat: 46.8031, lon: 7.151 }, to: { lat: 46.5208, lon: 6.6303 }, arriveBy: false, options: options({ access: 'car' }), lang: 'fr' });
    expect(last().get('preTransitModes')).toBe('CAR');
  });
});

describe('what opentransportdata.swiss adds (occupancy, formation, prices)', () => {
  const extras = (levels: (ClassOccupancy | null)[] = []) => {
    const asked: OccupancyAsk[][] = [];
    const x: PathsExtras = {
      occupancy: async (a) => (asked.push([...a]), a.map((_, i) => levels[i] ?? null)),
      formation: async () => null,
      fares: async () => ({}),
    };
    return { x, asked };
  };
  const q = { from: { lat: 46.8, lon: 7.15, stopId: 'ch_Parentch:1:sloid:4100' }, to: { lat: 46.52, lon: 6.63 }, arriveBy: false, options: DEFAULT_OPTIONS, lang: 'fr' };

  it('names each ride as operators do: operator, train number, operating day, fare category', async () => {
    const { paths } = provider();
    const ride = (await paths.trips(q)).trips[0]!.legs.find((l) => l.line)!;
    expect(ride.journey).toEqual({ operator: '11', number: '24516', day: '2026-12-15', category: 'S' });
  });

  it('asks the occupancy of the trains of a search, from stop to stop, and fills both classes', async () => {
    const { x, asked } = extras([{ first: 'low', second: 'high' }]);
    const { paths } = provider({ extras: x });
    const ride = (await paths.trips(q)).trips[0]!.legs.find((l) => l.line)!;
    expect(asked[0]![0]).toEqual({ date: '2026-12-15', operator: '11', train: '24516', from: ride.from.stopId, to: ride.to.stopId });
    expect(ride.occupancy).toBe('high');
    expect(ride.occupancyFirst).toBe('low');
  });

  it('plans as before when the occupancy is not known', async () => {
    const { x } = extras([]);
    const { paths } = provider({ extras: x });
    const ride = (await paths.trips(q)).trips[0]!.legs.find((l) => l.line)!;
    expect(ride.occupancy).toBeUndefined();
  });

  it('builds the trip the fare service prices: rides only, stops by number, timetable times', async () => {
    const { paths } = provider();
    const trip = (await paths.trips(q)).trips[0]!;
    const f = fareTrip(trip)!;
    const ride = trip.legs.find((l) => l.line)!;
    expect(f.id).toMatch(/^t[0-9a-z]+$/);
    expect(f.legs).toHaveLength(trip.legs.filter((l) => l.line).length);
    expect(f.legs[0]).toMatchObject({ from: ride.from.stopId, to: ride.to.stopId, departure: ride.scheduledDeparture, operator: '11', number: '24516', category: 'S', mode: 'rail', date: '2026-12-15' });
    expect(f.legs[0]!.via?.every((v) => /^\d{7}$/.test(v))).toBe(true);
  });
});

describe('plainText', () => {
  it('keeps the words of a link and returns its address (PostAuto writes HTML in its alerts)', () => {
    expect(plainText('Des retards sont à prévoir. Informations de <a href="https://www.CarPostal.ch">CarPostal.ch</a>.')).toEqual({
      text: 'Des retards sont à prévoir. Informations de CarPostal.ch.',
      link: 'https://www.CarPostal.ch',
    });
  });

  it('drops other tags, reads entities, leaves plain text alone', () => {
    expect(plainText('Ligne&nbsp;1<br/>déviée <b>ce soir</b> &amp; demain')).toEqual({ text: 'Ligne 1 déviée ce soir & demain' });
    expect(plainText('Lausanne – Bern : 2 < 3')).toEqual({ text: 'Lausanne – Bern : 2 < 3' });
    expect(plainText('<a href="javascript:alert(1)">ici</a>')).toEqual({ text: 'ici' });
  });
});
