import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/deps.js';
import { healthRoutes } from '../src/health.js';

const NOW = Date.parse('2026-12-08T08:00:00Z');
const deps = { parkRail: [{}, {}], bikeParking: [{}], cityParkRide: [], tariffVersion: 'T 2027', parkingVersion: '2026-12-07' } as unknown as Parameters<typeof healthRoutes>[1];

/** A data release in a temporary directory, as update-data.sh lays it out. */
function release(): string {
  const dir = mkdtempSync(join(tmpdir(), 'health-'));
  mkdirSync(join(dir, 'motis'));
  writeFileSync(join(dir, 'parking.json'), JSON.stringify({ sites: [1, 2, 3] }));
  writeFileSync(join(dir, 'trip-ids.tsv'), 'a\tb\n');
  writeFileSync(join(dir, 'motis/tt.bin'), 'x');
  writeFileSync(join(dir, 'release.json'), JSON.stringify({ stamp: '20261207-150000', timetables: { ch: { version: '20261205' } } }));
  writeFileSync(
    join(dir, 'motis/config.yml'),
    ['osm: input/switzerland.osm.pbf', 'timetable:', '  first_day: 2026-12-01', '  num_days: 376', '  datasets:', '    ch:', '      path: input/gtfs.zip', '      rt:', '        - url: http://otd:8090/gtfs-rt/j27', '    ch26:', '      path: input/gtfs-2026.zip', 'street_routing: true', 'gbfs:', '  feeds:', '    sharedmobility:', '      headers:', '        Authorization: someone@example.org', ''].join('\n'),
  );
  return dir;
}

const feed = (more: object) => ({ name: 'gtfs-rt', hasToken: true, fetches: 10, errors: 0, askedAt: {}, ...more });
const called = (more: object) => ({ hasToken: true, overBudget: 0, cached: 2, budget: { today: 5 }, ...more });

/** The app with a stack that answers as `answers` says (by the start of the address); anything else is down. */
function setup(answers: Record<string, unknown>, cfgMore: Partial<Config> = {}) {
  const dir = release();
  const asked: string[] = [];
  const fetch = (async (url: URL | string) => {
    const u = String(url);
    asked.push(u);
    const hit = Object.entries(answers).find(([k]) => u.startsWith(k));
    if (!hit) throw new Error('connect ECONNREFUSED');
    return typeof hit[1] === 'string' ? new Response(hit[1]) : Response.json(hit[1]);
  }) as typeof globalThis.fetch;
  const cfg: Config = { motisUrl: 'http://motis', otdUrl: 'http://otd', parkingPath: join(dir, 'parking.json'), zonesPath: '', prismeDrivesPath: join(dir, 'prisme-drives.json'), prismeWalksPath: join(dir, 'prisme-walks.bin'), port: 0, ...cfgMore };
  const app = healthRoutes(cfg, deps, { fetch, now: () => NOW });
  const get = async (path: string) => {
    const res = await app.request(path);
    return { status: res.status, body: (await res.json()) as any, text: '' };
  };
  return { get, asked };
}

describe('health', () => {
  it('answers by itself, without asking anything', async () => {
    const { get, asked } = setup({});
    const r = await get('/');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, parkRail: 2, bikeParking: 1 });
    expect(asked).toEqual([]);
  });

  it('services: 503 when MOTIS is down, not when only the gateway is', async () => {
    const up = setup({ 'http://motis/api/v1/health': 'ok' });
    const a = await up.get('/services');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ ok: true, down: ['otd'], services: { motis: { status: 'up' }, otd: { status: 'down', needed: false }, valhalla: { status: 'off' } } });

    const down = setup({ 'http://otd/status': { feeds: [], occupancy: { errors: 0 }, formation: called({}), fares: called({}) } });
    const b = await down.get('/services');
    expect(b.status).toBe(503);
    expect(b.body).toMatchObject({ ok: false, down: ['motis'] });
  });

  it('services: asks each one once, whoever asks meanwhile', async () => {
    const { get, asked } = setup({ 'http://motis/api/v1/health': 'ok' });
    await Promise.all([get('/services'), get('/services'), get('/services')]);
    expect(asked.filter((u) => u.includes('motis'))).toHaveLength(1);
  });

  it('data: the release, the days of the timetable, the files, and never the contact address', async () => {
    const { get } = setup({});
    const r = await get('/data');
    expect(r.body.ok).toBe(true);
    expect(r.body.release).toMatchObject({ stamp: '20261207-150000' });
    expect(r.body.timetable).toMatchObject({ datasets: ['ch', 'ch26'], firstDay: '2026-12-01', lastDay: '2027-12-11', daysLeft: 368, sharedMobility: true, realTimeFeeds: 1 });
    expect(r.body.files).toMatchObject({ timetable: { present: true }, parking: { present: true, sites: 3 }, tripIds: { present: true } });
    expect(r.body.datasets.nova.present).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/example\.org|\/tmp\//);
  });

  it('data: Prism needs its drives, tiles and walks', async () => {
    const { get } = setup({}, { valhallaUrl: 'http://valhalla' });
    const r = await get('/data');
    expect(r.body.ok).toBe(false);
    expect(r.body.missing).toEqual(['valhallaTiles', 'prismeDrives', 'prismeWalks']);
  });

  it('data: the walks say what they hold, and whether they fit the hectares', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'walks-')), 'prisme-walks.bin');
    const prisme = { valhallaUrl: 'http://valhalla', prismeWalksPath: path };
    const walks = (cells: number) => {
      const json = JSON.stringify({ cells, places: 3, pairs: 0, maxMin: 20, points: { 'P+Rail A': [0, 10, 12] } });
      const head = Buffer.alloc(8);
      head.write('PWK1', 0, 'ascii');
      head.writeUInt32LE(Buffer.byteLength(json), 4);
      writeFileSync(path, Buffer.concat([head, Buffer.from(json)]));
    };
    walks(7);
    const other = await setup({}, prisme).get('/data');
    expect(other.body.files.prismeWalks).toMatchObject({ present: true, places: 3, carParks: 1, maxMin: 20, hectares: 7, matchesDensity: false });
    expect(other.body.missing).toContain('prismeWalks');

    walks(other.body.datasets.ages.hectares);
    const fits = await setup({}, prisme).get('/data');
    expect(fits.body.files.prismeWalks.matchesDensity).toBe(true);
    expect(fits.body.missing).not.toContain('prismeWalks');
  });

  it('realtime: a fresh feed that MOTIS takes and shows; a stale one is not ok', async () => {
    const stack = (fetchedAt: string) => ({
      'http://otd/status': { feeds: [feed({ fetchedAt, entities: 900, askedAt: { j26: '2026-12-08T07:59:10.000Z', j27: '2026-12-08T07:59:40.000Z' } }), feed({ name: 'gtfs-sa', hasToken: false })], occupancy: { errors: 0 }, formation: called({}), fares: called({}) },
      'http://motis/api/v1/geocode': [{ type: 'ADDRESS', id: 'x' }, { type: 'STOP', id: 'ch_8503000' }],
      'http://motis/api/v6/stoptimes': { stopTimes: [{ realTime: true }, { realTime: true }, { realTime: false, place: { departure: '2026-12-08T08:30:00Z' } }] },
      'http://motis/api/v1/rentals': '{"providers":[{"id":"a","name":"A","groupId":"g"},{"id":"b","name":"B","groupId":"g"}]}',
    });
    const fresh = setup(stack('2026-12-08T07:59:30.000Z'));
    const a = await fresh.get('/realtime');
    expect(a.body).toMatchObject({
      ok: true,
      gateway: 'up',
      feeds: [{ name: 'gtfs-rt', status: 'ok', ageS: 30, entities: 900, takenByMotis: true, takenByMotisAt: '2026-12-08T07:59:40.000Z', takenAgoS: 20 }, { name: 'gtfs-sa', status: 'off', takenByMotis: false }],
      motis: { status: 'ok', departures: 3, realTime: 2, until: '2026-12-08T08:30:00Z' },
      sharedMobility: { status: 'ok', configured: true, providers: 2 },
    });
    expect(fresh.asked.find((u) => u.includes('stoptimes'))).toContain('stopId=ch_8503000');

    const stale = await setup(stack('2026-12-08T07:40:00.000Z')).get('/realtime');
    expect(stale.body).toMatchObject({ ok: false, feeds: [{ status: 'stale', ageS: 1200 }, { status: 'off' }] });
  });

  it('sources: says how the calls made for travellers went, and makes none', async () => {
    const { get, asked } = setup({
      'http://otd/status': {
        startedAt: '2026-12-08T06:00:00.000Z',
        feeds: [],
        occupancy: { downloadedAt: '2026-12-08T03:00:00.000Z', days: ['2026-12-08', '2026-12-09'], operators: ['11'], errors: 0, asked: 40, known: 31 },
        formation: called({ calls: { calls: 4, ok: 2, empty: 1, errors: 1, lastOkAt: '2026-12-08T07:50:00.000Z', lastAnswerAt: '2026-12-08T07:55:00.000Z', lastMs: 310, recent: ['ok', 'error', 'ok', 'empty'] } }),
        fares: called({ calls: { calls: 6, ok: 0, empty: 0, errors: 6, lastErrorAt: '2026-12-08T07:58:00.000Z', lastError: 'HTTP 401 Unauthorized', recent: ['error', 'error', 'error', 'error', 'error', 'error'] }, failures: { logged: 6, dropped: 0, writeErrors: 0, byKind: { error: 6, unpriced: 0, partial: 0 } } }),
      },
    });
    const r = await get('/sources');
    expect(r.body).toMatchObject({
      ok: false,
      failing: ['fares'],
      sources: {
        formation: { status: 'ok', calls: 4, ok: 2, empty: 1, errors: 1, lastOkAt: '2026-12-08T07:50:00.000Z', cached: 2 },
        fares: { status: 'failing', errors: 6, lastError: 'HTTP 401 Unauthorized', notPriced: { error: 6, unpriced: 0, partial: 0, notWritten: 0 } },
        occupancy: { status: 'ok', asked: 40, known: 31, lastDay: '2026-12-09' },
      },
    });
    expect(asked).toEqual(['http://otd/status']);
  });

  it('sources: no key is off, no call yet is idle, a gateway of before says less', async () => {
    const { get } = setup({ 'http://otd/status': { feeds: [], occupancy: { errors: 0 }, formation: { hasToken: false, overBudget: 0, cached: 0, budget: {} }, fares: called({}) } });
    const r = await get('/sources');
    expect(r.body).toMatchObject({ ok: false, failing: ['occupancy'], sources: { formation: { status: 'off' }, fares: { status: 'idle', calls: 0 }, occupancy: { status: 'missing' } } });
  });
});
