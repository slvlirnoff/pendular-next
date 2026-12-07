import { Hono, type Context } from 'hono';
import { PARETO_RULES, localToUtc, type EngineDeps } from '@pareto/engine';
import { BadRequest, MotisPaths, box, departuresQuery, lang, point, token, tripsQuery, type PathsProvider } from '@pareto/paths';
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

/** Paths, the trip planner (apps/paths): places, stops, departures, trips. Nothing is kept. */
export function pathsRoutes(cfg: { motisUrl: string }, engine?: Pick<EngineDeps, 'routing' | 'rules' | 'parkRail' | 'trafficFactor'>, provider?: PathsProvider): Hono {
  const paths: PathsProvider =
    provider ??
    new MotisPaths({
      baseUrl: cfg.motisUrl,
      timezone: PARETO_RULES.timezone,
      fetch: httpGet,
      now: pathsClock(),
      bikeCarriage: process.env.PATHS_BIKE_CARRIAGE === '1',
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
  app.on(READ, '/departures', async (c) => c.json(await paths.departures(departuresQuery(await asked(c)))));
  app.on(READ, '/trips', async (c) => c.json(await paths.trips(tripsQuery(await asked(c)))));
  app.on(READ, '/run', async (c) => {
    const q = await asked(c);
    const run = await paths.run({ tripId: token(q.get('id'), 'id'), lang: lang(q) });
    return run ? c.json(run) : c.json({ error: 'no such run' }, 404);
  });

  app.onError((e, c) => {
    if (e instanceof BadRequest) return c.json({ error: e.message }, 400);
    console.error(e);
    return c.json({ error: 'timetable unavailable' }, 502);
  });
  return app;
}
