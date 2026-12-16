import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { FareLog, type FareFailureKind } from './fareLog.js';
import { Fares, type FareTrip } from './fares.js';
import { Feed, feedsFromEnv } from './feeds.js';
import { Formations, legFormation } from './formation.js';
import { Occupancy, type OccupancyAsk } from './occupancy.js';
import { TripIds } from './tripIds.js';

/**
 * The opentransportdata.swiss gateway: what Pareto takes from opentransportdata.swiss beyond the
 * timetable, with the keys of the environment, repaired, cached and kept under the rate limits.
 * Nothing else holds those keys.
 *
 * For MOTIS (data/motis/config.yml names this service):
 *   GET /gtfs-rt  GET /gtfs-sa   real time (protobuf), repaired (src/gtfsrt.ts)
 *   GET /gtfs-rt/j26 …           the part of a feed for one timetable year (one MOTIS dataset)
 * For the planner (packages/paths, through apps/api):
 *   POST /occupancy  {asks}      how full trains are expected to be (src/occupancy.ts, no key)
 *   GET  /formation?operator&train&date&from&to   the train at the platform (src/formation.ts)
 *   POST /fares      {trips, halfFare}            prices (src/fares.ts)
 * And, to look into the prices not given:
 *   GET /fares/failures?limit=20&kind=error|unpriced|partial   the latest requests that gave no
 *                                price (or part of one): what was sent and answered (src/fareLog.ts),
 *                                also kept a line each in FARES_FAILURES_DIR/<day>.jsonl
 * And:
 *   GET /status                  what was fetched when and asked by whom, how the calls to each
 *                                service went (src/calls.ts), the budgets, as JSON
 *
 * Journey ids of the alerts are looked up in TRIP_IDS_PATH (data/build/trip-ids.tsv by default,
 * written by data/scripts/build-trip-ids.py).
 */
const env = process.env;
const port = Number(env.OTD_PORT || env.RT_FEEDS_PORT || 8090);
const host = env.OTD_HOST || env.RT_FEEDS_HOST || '127.0.0.1';
const opts = { minIntervalS: Number(env.RT_FEEDS_MIN_INTERVAL || 30), maxStaleS: Number(env.RT_FEEDS_MAX_STALE || 300) };
const build = (name: string) => fileURLToPath(new URL(`../../../data/build/${name}`, import.meta.url));
const tripIds = new TripIds(env.TRIP_IDS_PATH || build('trip-ids.tsv'));
const feeds = new Map(feedsFromEnv(env).map((s) => [s.name, new Feed(s, { ...opts, tripIds })]));
const TIMEZONE = 'Europe/Zurich';
const startedAt = new Date().toISOString();

const occupancy = new Occupancy(env.OCCUPANCY_PATH || build('occupancy-forecast.zip'), {
  url: env.OCCUPANCY_URL || 'https://data.opentransportdata.swiss/en/dataset/occupancy-forecast-json-dataset/permalink',
  maxAgeH: Number(env.OCCUPANCY_MAX_AGE_H || 20),
  keepDays: 4,
});
const formations = new Formations({
  ...(env.FORMATION_SERVICE_TOKEN ? { token: env.FORMATION_SERVICE_TOKEN } : {}),
  url: env.FORMATION_URL || 'https://api.opentransportdata.swiss/formation/v2/formations_stop_based',
  freshS: Number(env.FORMATION_FRESH_S || 600),
  missingS: 1800,
  // The key allows 50 a minute and 20 000 a day; some room is left for other use of it.
  perMinute: Number(env.FORMATION_PER_MINUTE || 40),
  perDay: Number(env.FORMATION_PER_DAY || 18_000),
  timezone: TIMEZONE,
});
// FARES_FAILURES_DIR=off keeps them in memory only.
const failuresDir = env.FARES_FAILURES_DIR || build('fare-failures');
const fareFailures = new FareLog({
  ...(failuresDir !== 'off' ? { dir: failuresDir } : {}),
  keepDays: Number(env.FARES_FAILURES_KEEP_DAYS || 14),
  maxBytesPerDay: Number(env.FARES_FAILURES_MAX_MB_PER_DAY || 50) * 1_000_000,
});
const fares = new Fares({
  failures: fareFailures,
  ...(env.OJP_FARE_TOKEN ? { token: env.OJP_FARE_TOKEN } : {}),
  url: env.OJP_FARE_URL || 'https://api.opentransportdata.swiss/ojpfare/',
  keepS: Number(env.FARES_KEEP_S || 6 * 3600),
  parallel: 4,
  perMinute: Number(env.FARES_PER_MINUTE || 40),
  perDay: Number(env.FARES_PER_DAY || 18_000),
});

for (const f of feeds.values()) {
  if (!f.state.hasToken) console.log(`${f.state.name}: no key in the environment, an empty feed is served`);
}
if (!env.FORMATION_SERVICE_TOKEN) console.log('formation: no key (FORMATION_SERVICE_TOKEN), none is given');
if (!env.OJP_FARE_TOKEN) console.log('fares: no key (OJP_FARE_TOKEN), no price is given');
// The forecast: now, then every hour (downloaded again when older than OCCUPANCY_MAX_AGE_H).
const keepFresh = () => void occupancy.refresh().catch((e: unknown) => console.log(`occupancy: ${(e as Error).message}`));
keepFresh();
setInterval(keepFresh, 3_600_000).unref();

class Bad extends Error {}
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[\w:.-]{1,40}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const want = (ok: boolean, what: string) => {
  if (!ok) throw new Bad(what);
};

async function body(req: IncomingMessage, max: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > max) throw new Bad('request too large');
    chunks.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Bad('not JSON');
  }
}

function asks(v: unknown): OccupancyAsk[] {
  const list = (v as { asks?: unknown })?.asks;
  want(Array.isArray(list) && list.length <= 300, 'asks: a list of at most 300');
  return (list as Record<string, unknown>[]).map((a) => {
    want(typeof a?.date === 'string' && DATE.test(a.date) && [a.operator, a.train, a.from].every((x) => typeof x === 'string' && ID.test(x)) && (a.to === undefined || (typeof a.to === 'string' && ID.test(a.to))), 'asks: date, operator, train, from, to');
    return { date: a.date as string, operator: a.operator as string, train: a.train as string, from: a.from as string, ...(a.to ? { to: a.to as string } : {}) };
  });
}

function fareTrips(v: unknown): { trips: FareTrip[]; halfFare: boolean } {
  const { trips, halfFare } = (v ?? {}) as { trips?: unknown; halfFare?: unknown };
  want(Array.isArray(trips) && trips.length <= 12, 'trips: a list of at most 12');
  const out = (trips as Record<string, unknown>[]).map((t) => {
    want(typeof t?.id === 'string' && ID.test(t.id) && Array.isArray(t.legs) && t.legs.length >= 1 && t.legs.length <= 12, 'trip: id and 1 to 12 legs');
    const legs = (t.legs as Record<string, unknown>[]).map((l) => {
      want(
        [l.from, l.to, l.operator, l.number, l.category, l.mode].every((x) => typeof x === 'string' && ID.test(x)) &&
          typeof l.date === 'string' && DATE.test(l.date) &&
          [l.departure, l.arrival].every((x) => typeof x === 'string' && INSTANT.test(x)) &&
          (l.via === undefined || (Array.isArray(l.via) && l.via.length <= 120 && l.via.every((x) => typeof x === 'string' && ID.test(x)))) &&
          (l.line === undefined || (typeof l.line === 'string' && l.line.length <= 40)),
        'leg: from, to, via, departure, arrival, date, operator, category, number, mode',
      );
      return l as unknown as FareTrip['legs'][number];
    });
    return { id: t.id as string, legs };
  });
  return { trips: out, halfFare: halfFare === true };
}

const json = (res: ServerResponse, status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const path = url.pathname.replace(/^\/+/, '');
  try {
    if (req.method === 'POST' && path === 'occupancy') {
      json(res, 200, { levels: await occupancy.lookup(asks(await body(req, 200_000))) });
      return;
    }
    if (req.method === 'POST' && path === 'fares') {
      const q = fareTrips(await body(req, 400_000));
      const got = await fares.price(q.trips, q.halfFare);
      json(res, 200, { fares: Object.fromEntries(got) });
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    if (path === 'fares/failures') {
      const kind = url.searchParams.get('kind') ?? undefined;
      want(!kind || ['error', 'unpriced', 'partial'].includes(kind), 'kind: error, unpriced or partial');
      const asked = Number(url.searchParams.get('limit') ?? 20);
      const limit = Number.isFinite(asked) ? Math.min(100, Math.max(0, Math.floor(asked))) : 20;
      json(res, 200, fareFailures.recent(limit, kind as FareFailureKind | undefined));
      return;
    }
    if (path === 'formation') {
      const p = Object.fromEntries(url.searchParams);
      want(!!p.date && DATE.test(p.date) && [p.operator, p.train, p.from].every((x) => !!x && ID.test(x)) && (!p.to || ID.test(p.to)), 'operator, train, date, from, to');
      const f = await formations.get(p.operator!, p.train!, p.date!);
      const leg = f && legFormation(f, p.from!, p.to);
      json(res, leg ? 200 : 404, leg ?? { error: 'no formation' });
      return;
    }
    if (path === 'status' || path === 'health') {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ now: new Date().toISOString(), startedAt, feeds: [...feeds.values()].map((f) => f.state), occupancy: occupancy.state, formation: formations.status(), fares: fares.status() }, null, 2));
      return;
    }
    const [name, year, ...rest] = path.split('/');
    const feed = feeds.get(name ?? '');
    if (!feed || rest.length || (year !== undefined && !/^j\d{2}$/.test(year))) {
      res.writeHead(404).end();
      return;
    }
    const s = await feed.get(year);
    res
      .writeHead(s.status, {
        'content-type': s.status === 200 ? 'application/x-protobuf' : 'text/plain',
        'content-length': s.body.length,
        ...(s.fetchedAt ? { 'last-modified': s.fetchedAt.toUTCString() } : {}),
      })
      .end(s.body);
  } catch (e) {
    if (e instanceof Bad) json(res, 400, { error: e.message });
    else {
      console.error(e);
      json(res, 500, { error: 'failed' });
    }
  }
}).listen(port, host, () => console.log(`otd-gateway on http://${host}:${port} (${[...feeds.keys()].map((k) => '/' + k).join(' ')} /occupancy /formation /fares /fares/failures /status)`));
