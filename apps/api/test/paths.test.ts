import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_OPTIONS, type PathsProvider } from '@pareto/paths';
import { loadFares, pathsClock, pathsRoutes } from '../src/paths.js';

const station = { name: 'Fribourg/Freiburg', kind: 'stop' as const, lat: 46.80315, lon: 7.15105, stopId: 's1' };

function routes(over: Partial<PathsProvider> = {}) {
  const calls: unknown[] = [];
  const note = <T>(answer: T) => async (q: unknown) => (calls.push(q), answer);
  const provider: PathsProvider = {
    places: note([station]),
    placeAt: note(station),
    stopsIn: note([]),
    departures: note({ stop: station, now: '2026-12-15T07:00:00Z', departures: [], lines: [] }),
    trips: note({ now: '2026-12-15T07:00:00Z', trips: [], direct: [] }),
    run: note(null),
    ...over,
  };
  const app = pathsRoutes({ motisUrl: 'http://motis.test' }, undefined, provider);
  const post = (path: string, body: string) => app.request(path, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  return { get: (path: string) => app.request(path), post, calls };
}

describe('the API of Paths', () => {
  afterEach(() => vi.restoreAllMocks());

  it('searches places once two letters are typed', async () => {
    const { get, calls } = routes();
    expect(await (await get('/places?q=f')).json()).toEqual([]);
    expect(calls).toEqual([]);
    const res = await get('/places?q=%20Fribourg%20&lang=de&near=46.8,7.15');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([station]);
    expect(calls).toEqual([{ text: 'Fribourg', lang: 'de', near: { lat: 46.8, lon: 7.15 } }]);
  });

  it('hands a trip search to the timetable as read from the address', async () => {
    const { get, calls } = routes();
    const res = await get('/trips?from=46.80315,7.15105&fromStop=s1&to=46.5208,6.6303&time=2026-12-15T08:00&o=c1');
    expect(res.status).toBe(200);
    expect(calls).toEqual([
      { from: { lat: 46.80315, lon: 7.15105, stopId: 's1' }, to: { lat: 46.5208, lon: 6.6303 }, time: '2026-12-15T08:00', arriveBy: false, options: { ...DEFAULT_OPTIONS, maxChanges: 1 }, lang: 'fr' },
    ]);
  });

  it('reads the same request from the body of a POST, where no log keeps it', async () => {
    const { post, calls } = routes();
    expect((await post('/trips', 'from=46.80315%2C7.15105&to=46.5208%2C6.6303&arr=1&lang=en')).status).toBe(200);
    expect((await post('/at', 'll=46.8,7.15')).status).toBe(200);
    expect((await post('/places', 'q=Rue+de+Bourg+12&near=46.52,6.63')).status).toBe(200);
    expect(calls).toEqual([
      { from: { lat: 46.80315, lon: 7.15105 }, to: { lat: 46.5208, lon: 6.6303 }, arriveBy: true, options: DEFAULT_OPTIONS, lang: 'en' },
      { at: { lat: 46.8, lon: 7.15 }, lang: 'fr' },
      { text: 'Rue de Bourg 12', lang: 'fr', near: { lat: 46.52, lon: 6.63 } },
    ]);
    expect((await post('/trips', 'from=46.8,7.15')).status).toBe(400);
    expect((await post('/places', `q=${'x'.repeat(5000)}`)).status).toBe(400);
  });

  it('refuses what it cannot read, with the reason, without asking the timetable', async () => {
    const { get, calls } = routes();
    for (const path of ['/at', '/at?ll=1,2', '/stops?min=46,6&max=47,7', '/departures', '/departures?stop=s1&time=noon', '/trips?from=46.8,7.15', '/run', '/places?q=ab&near=x']) {
      const res = await get(path);
      expect(res.status, path).toBe(400);
      expect((await res.json()).error, path).toBeTruthy();
    }
    expect(calls).toEqual([]);
  });

  it('answers 404 for a vehicle the timetable does not know', async () => {
    const res = await routes().get('/run?id=gone');
    expect(res.status).toBe(404);
  });

  it('answers 502 without details when the timetable fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { get } = routes({ departures: async () => Promise.reject(new Error('MOTIS http://internal:8080 500')) });
    const res = await get('/departures?stop=s1');
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'timetable unavailable' });
  });
});

describe('the clock of Paths', () => {
  it('is the real one by default, and for a time it cannot read', () => {
    for (const env of [{}, { PATHS_CLOCK: 'tomorrow' }]) expect(Math.abs(pathsClock(env)().getTime() - Date.now())).toBeLessThan(1000);
  });

  it('starts at a local time when asked, and runs on from there', () => {
    vi.useFakeTimers({ now: new Date('2026-12-07T10:00:00Z') });
    try {
      const clock = pathsClock({ PATHS_CLOCK: '2026-12-15T08:00' });
      expect(clock().toISOString()).toBe('2026-12-15T07:00:00.000Z');
      vi.advanceTimersByTime(90_000);
      expect(clock().toISOString()).toBe('2026-12-15T07:01:30.000Z');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('train prices from the shop (FARES_OSDM)', () => {
  it('asks the seller only when an address is set', () => {
    expect(loadFares({})).toBeUndefined();
    expect(loadFares({ FARES_OSDM: 'off' })).toBeUndefined();
    expect(loadFares({ FARES_OSDM: 'http://plaza-partners:8803/', FARES_CLIENT_ID: 'paths', FARES_CLIENT_SECRET: 's' })).toBeDefined();
  });
});
