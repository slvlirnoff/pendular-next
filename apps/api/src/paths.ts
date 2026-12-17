import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Hono, type Context } from 'hono';
import { PARETO_RULES, localToUtc, type EngineDeps } from '@pareto/engine';
import { AREA, BadRequest, FlexCatalogue, GatewayExtras, MotisPaths, OsdmFares, OsdmSeats, ShopFareExtras, box, departuresQuery, lang, point, token, tripsQuery, type FareTrip, type FlexFeed, type PathsExtras, type PathsProvider } from '@pareto/paths';
import { httpGet } from './httpGet.js';

/**
 * The clock of Paths. PATHS_CLOCK ("2026-12-15T08:00", local time) starts it at that time
 * instead of now: for a demonstration, or to try a timetable before its first day. It runs on
 * from there like a real clock.
 *
 * PATHS_BIKE_CARRIAGE=1: the timetable says which vehicles carry bikes; "I take my bike along"
 * then leaves the others out. Off by default: the Swiss GTFS does not say, and everything would go.
 */
export function pathsClock(env = process.env): () => Date {
  const at = env.PATHS_CLOCK;
  if (!at || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) return () => new Date();
  const [date, time] = at.split('T') as [string, string];
  const offset = localToUtc(date, time, PARETO_RULES.timezone).getTime() - Date.now();
  return () => new Date(Date.now() + offset);
}

/**
 * The on-demand zones (data/build/flex.json, built by data/scripts/build-flex.py from the
 * national GTFS-Flex feed). FLEX_PATH=off, or no file: Paths plans no shuttle.
 */
export function loadFlex(env = process.env): FlexCatalogue | undefined {
  if (env.FLEX_PATH === 'off') return undefined;
  const path = env.FLEX_PATH ?? resolve(import.meta.dirname, '../../../data/build/flex.json');
  if (!existsSync(path)) return undefined;
  try {
    return new FlexCatalogue(JSON.parse(readFileSync(path, 'utf8')) as FlexFeed, PARETO_RULES.timezone);
  } catch (e) {
    console.error(`flex: ${path} unreadable`, e);
    return undefined;
  }
}

/**
 * Seats in the vans of the operators that say (FLEX_SEATS_OSDM="odv_31=http://plaza-partners:8804",
 * zones separated by spaces or commas; their OSDM on-demand API, with FLEX_SEATS_CLIENT_ID and
 * FLEX_SEATS_CLIENT_SECRET). Unset: Paths plans from the zones and their hours only.
 */
export function loadSeats(env = process.env): OsdmSeats | undefined {
  const zones = Object.fromEntries(
    (env.FLEX_SEATS_OSDM ?? '')
      .split(/[\s,]+/)
      .map((x) => /^([\w:.-]+)=(https?:\/\/\S+)$/.exec(x))
      .flatMap((m) => (m ? [[m[1]!, m[2]!.replace(/\/$/, '')] as const] : [])),
  );
  if (!Object.keys(zones).length) return undefined;
  return new OsdmSeats({ zones, ...(env.FLEX_SEATS_CLIENT_ID ? { clientId: env.FLEX_SEATS_CLIENT_ID, clientSecret: env.FLEX_SEATS_CLIENT_SECRET ?? '' } : {}) });
}

/**
 * Train prices from the shop's seller instead of the national fares (FARES_OSDM="http://plaza-partners:8803",
 * its OSDM API, with FARES_CLIENT_ID and FARES_CLIENT_SECRET; FARES_TOKEN_URL, FARES_SCOPE if it needs them):
 * Paths then shows what the shop will charge. Unset: the national fares through the otd gateway.
 */
export function loadFares(env = process.env): OsdmFares | undefined {
  const base = (env.FARES_OSDM ?? '').trim().replace(/\/$/, '');
  if (!/^https?:\/\/\S+$/.test(base)) return undefined;
  return new OsdmFares({
    base,
    ...(env.FARES_CLIENT_ID ? { clientId: env.FARES_CLIENT_ID, clientSecret: env.FARES_CLIENT_SECRET ?? '' } : {}),
    ...(env.FARES_TOKEN_URL ? { tokenUrl: env.FARES_TOKEN_URL } : {}),
    ...(env.FARES_SCOPE ? { scope: env.FARES_SCOPE } : {}),
  });
}

/**
 * What a request asks: in its address or, sent by POST, in its body, written the same way.
 * The site posts what says where someone is or goes (a position, the ends of a trip, what is
 * typed in the search), so that it stays out of the access logs of the servers on the way.
 */
async function asked(c: Context): Promise<URLSearchParams> {
  if (c.req.method !== 'POST') return new URL(c.req.url).searchParams;
  const body = await c.req.text();
  if (body.length > 4000) throw new BadRequest('the request is too long');
  return new URLSearchParams(body);
}

/**
 * Paths, the trip planner (apps/paths): places, stops, departures, trips, and what
 * opentransportdata.swiss adds to them through apps/otd-gateway (OTD_URL): occupancy (in the
 * departures and trips), the formation of a train, the price of trips. Nothing is kept.
 */
export function pathsRoutes(cfg: { motisUrl: string; otdUrl?: string }, engine?: Pick<EngineDeps, 'routing' | 'rules' | 'parkRail' | 'trafficFactor'>, provider?: PathsProvider, extrasIn?: PathsExtras): Hono {
  const gateway: PathsExtras | undefined = extrasIn ?? (cfg.otdUrl ? new GatewayExtras(cfg.otdUrl) : undefined);
  const seller = extrasIn ? undefined : loadFares();
  const extras: PathsExtras | undefined = seller ? new ShopFareExtras(gateway, seller) : gateway;
  const flex = provider ? undefined : loadFlex();
  const seats = flex ? loadSeats() : undefined;
  const paths: PathsProvider =
    provider ??
    new MotisPaths({
      baseUrl: cfg.motisUrl,
      timezone: PARETO_RULES.timezone,
      fetch: httpGet,
      now: pathsClock(),
      bikeCarriage: process.env.PATHS_BIKE_CARRIAGE === '1',
      ...(extras ? { extras } : {}),
      ...(flex ? { flex } : {}),
      ...(seats ? { seats } : {}),
      // "By car to the first stop" is Pareto's park and rail: its car parks, its rules, its routing.
      ...(engine?.parkRail.length ? { parkRail: { sites: engine.parkRail, routing: engine.routing, rules: engine.rules, ...(engine.trafficFactor ? { trafficFactor: engine.trafficFactor } : {}) } } : {}),
    });
  const app = new Hono();
  const READ = ['GET', 'POST'];

  app.on(READ, '/places', async (c) => {
    const q = await asked(c);
    const text = (q.get('q') ?? '').trim().slice(0, 120);
    if (text.length < 2) return c.json([]);
    const near = q.get('near');
    return c.json(await paths.places({ text, lang: lang(q), ...(near ? { near: point(near, 'near') } : {}) }));
  });
  app.on(READ, '/at', async (c) => {
    const q = await asked(c);
    return c.json(await paths.placeAt({ at: point(q.get('ll'), 'll'), lang: lang(q) }));
  });
  app.on(READ, '/stops', async (c) => {
    const q = await asked(c);
    return c.json(await paths.stopsIn({ ...box(q), lang: lang(q) }));
  });
  // The on-demand zones in a section of the map, and one zone in full (hours, booking, pick-ups).
  app.get('/zones', async (c) => {
    const q = new URL(c.req.url).searchParams;
    c.header('cache-control', 'public, max-age=3600');
    // Any size, and clamped to the area served: there are a dozen zones in the whole country.
    const ll = (v: string | null, name: string) => {
      const m = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(v ?? '');
      if (!m) throw new BadRequest(`${name} must be "lat,lon"`);
      return { lat: Math.min(AREA.maxLat, Math.max(AREA.minLat, Number(m[1]))), lon: Math.min(AREA.maxLon, Math.max(AREA.minLon, Number(m[2]))) };
    };
    return c.json((await paths.zonesIn?.({ min: ll(q.get('min'), 'min'), max: ll(q.get('max'), 'max') })) ?? []);
  });
  app.get('/zone', async (c) => {
    const q = new URL(c.req.url).searchParams;
    const z = await paths.zone?.({ id: token(q.get('id'), 'id'), lang: lang(q) });
    return z ? c.json(z) : c.json({ error: 'no such zone' }, 404);
  });
  app.on(READ, '/departures', async (c) => c.json(await paths.departures(departuresQuery(await asked(c)))));
  app.on(READ, '/trips', async (c) => c.json(await paths.trips(tripsQuery(await asked(c)))));
  app.on(READ, '/run', async (c) => {
    const q = await asked(c);
    const run = await paths.run({ tripId: token(q.get('id'), 'id'), lang: lang(q) });
    return run ? c.json(run) : c.json({ error: 'no such run' }, 404);
  });

  // The train at the platform where one boards it: asked when a connection is opened, not with
  // every search (the source answers train by train, 50 a minute).
  app.get('/formation', async (c) => {
    const q = new URL(c.req.url).searchParams;
    const day = q.get('day') ?? '';
    const id = (k: string, v = q.get(k)) => (v && /^[\w:-]{1,12}$/.test(v) ? v : (() => { throw new BadRequest(`${k}: missing or malformed`); })());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new BadRequest('day: YYYY-MM-DD');
    const to = q.get('to');
    const f = extras ? await extras.formation({ journey: { operator: id('op'), number: id('train'), day, category: '' }, from: id('from'), ...(to ? { to: id('to') } : {}) }) : null;
    c.header('cache-control', 'private, max-age=120');
    return f ? c.json(f) : c.json({ error: 'no formation' }, 404);
  });
  // Prices of the trips of an answer, built by the site with fareTrip() (@pareto/paths/fares).
  app.post('/fares', async (c) => {
    const text = await c.req.text();
    if (text.length > 60_000) throw new BadRequest('the request is too long');
    let body: { trips?: unknown; halfFare?: unknown };
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      throw new BadRequest('not JSON');
    }
    if (!Array.isArray(body.trips) || body.trips.length > 12) throw new BadRequest('trips: a list of at most 12');
    return c.json(extras ? await extras.fares(body.trips as FareTrip[], body.halfFare === true) : {});
  });

  app.onError((e, c) => {
    if (e instanceof BadRequest) return c.json({ error: e.message }, 400);
    console.error(e);
    return c.json({ error: 'timetable unavailable' }, 502);
  });
  return app;
}
