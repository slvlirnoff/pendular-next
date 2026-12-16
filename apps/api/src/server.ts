import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compare, connections, type CommuteRequest, type ConnectionsRequest } from '@pareto/engine';
import { caching } from './caching.js';
import { Budget, dropPrefix, embedAccess, ownOrigins, parseSites } from './embed.js';
import { buildDeps, readConfig } from './deps.js';
import { healthRoutes } from './health.js';
import { httpGet } from './httpGet.js';
import { pathsRoutes } from './paths.js';
import { loadReachDeps, prismeRoutes } from './prisme.js';
import { parseConnections, parseRequest } from './validate.js';

const cfg = readConfig();
const deps = buildDeps(cfg);
const app = new Hono();
// Pages asked again at every load, built files kept (caching.ts): an update shows without a forced refresh.
app.use('*', caching);

// How the installation is doing, one address per question (health.ts): the app itself here,
// then /services, /data, /realtime and /sources.
app.route('/api/health', healthRoutes(cfg, deps));

/** Place search: stops, addresses and places from the routing engine's own geocoder. */
app.get('/api/places', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  if (q.length < 2) return c.json([]);
  const url = new URL('/api/v1/geocode', cfg.motisUrl);
  url.searchParams.set('text', q);
  url.searchParams.set('language', c.req.query('lang') ?? 'fr');
  const res = await httpGet(url).catch(() => null);
  if (!res?.ok) return c.json({ error: 'geocoder unavailable' }, 502);
  const matches = (await res.json()) as {
    type: string; name: string; id: string; lat: number; lon: number; street?: string; houseNumber?: string; zip?: string;
    areas?: { name: string; adminLevel: number; default?: boolean }[];
  }[];
  return c.json(
    matches.slice(0, 8).map((m) => {
      const town = m.areas?.find((a) => a.default)?.name ?? m.areas?.[0]?.name;
      const street = m.type === 'ADDRESS' ? [m.street ?? m.name, m.houseNumber].filter(Boolean).join(' ') : m.name;
      return {
        label: [street, m.type !== 'STOP' && town && town !== street ? [m.zip, town].filter(Boolean).join(' ') : null].filter(Boolean).join(', '),
        type: m.type === 'STOP' ? 'stop' : m.type === 'ADDRESS' ? 'address' : 'place',
        lat: m.lat,
        lon: m.lon,
        stopId: m.type === 'STOP' ? m.id : undefined,
      };
    }),
  );
});

app.post('/api/compare', async (c) => {
  let req: CommuteRequest;
  try {
    req = parseRequest(await c.req.json());
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  try {
    return c.json(await compare(req, deps));
  } catch (e) {
    console.error(e);
    return c.json({ error: 'comparison failed' }, 500);
  }
});

/** Every connection one ticket allows, there or back, in a period of the day. */
app.post('/api/connections', async (c) => {
  let req: ConnectionsRequest;
  try {
    req = parseConnections(await c.req.json());
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  try {
    return c.json(await connections(req, deps));
  } catch (e) {
    console.error(e);
    return c.json({ error: 'search failed' }, 502);
  }
});

// Paths, the trip planner on a map (apps/paths): its API, and the built site under /paths/.
// Other sites' pages may ask it too, with a site key (<paths-planner>, embed.ts).
const embedSites = parseSites(process.env.PATHS_EMBED_SITES);
app.use(
  '/api/paths/*',
  embedAccess(embedSites, new Budget(Number(process.env.PATHS_EMBED_PER_MINUTE) || 600), ownOrigins, new Budget(Number(process.env.PATHS_EMBED_PER_CLIENT) || 40)),
);
app.route('/api/paths', pathsRoutes(cfg, deps));
// The widget itself (apps/paths-embed): the script any site loads, with CORS (a module script
// from another site needs it), its chunks, the configurator at /embed/ and the example sites.
app.use('/embed/*', async (c, next) => {
  await next();
  if (c.res.status !== 200 || !/\.(js|css)$/.test(c.req.path)) return;
  c.res = new Response(c.res.body, c.res);
  c.res.headers.set('access-control-allow-origin', '*');
  // The entry keeps its name (sites link to it): kept five minutes. Chunks are named by their content.
  if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', /-[A-Za-z0-9_-]{8}\.js$/.test(c.req.path) ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
});
// The map style (the site's /map/): read by the widget on other sites' pages too.
app.use('/map/*', async (c, next) => {
  await next();
  if (c.res.status !== 200) return;
  c.res = new Response(c.res.body, c.res);
  c.res.headers.set('access-control-allow-origin', '*');
});
const embedSite = { root: '../paths-embed/dist/site', rewriteRequestPath: (path: string) => path.replace(/^\/embed/, '') };
app.use('/embed/*', serveStatic(embedSite));
app.use('/embed/*', serveStatic({ root: '../paths-embed/dist', rewriteRequestPath: (path) => path.replace(/^\/embed/, '') }));
app.get('/embed', (c) => c.redirect('/embed/'));
// …and at the root of a host of its own (PATHS_HOST, e.g. paths.example.ch): the build made for
// it (dist-root). Its API stays /api/paths on that host too.
/** Serves a site's root build (dist-root) to every request for `host` outside /api/. */
function ownHost(host: string | undefined, dir: string, prefix?: string): void {
  if (!host) return;
  const own = new Hono();
  const root = { root: dir };
  if (prefix) own.use('*', dropPrefix(prefix));
  own.use('/*', serveStatic(root));
  own.get('/:lang{fr|de|it|en}/*', serveStatic({ ...root, path: 'index.html' }));
  own.get('/:lang{fr|de|it|en}', serveStatic({ ...root, path: 'index.html' }));
  own.get('/', (c) => c.redirect('/fr/'));
  app.use('*', async (c, next) => {
    const asked = (c.req.header('host') ?? '').toLowerCase().replace(/:\d+$/, '');
    if (asked !== host || c.req.path.startsWith('/api/')) return next();
    return own.fetch(c.req.raw);
  });
}
ownHost(process.env.PATHS_HOST?.toLowerCase(), '../paths/dist-root', '/paths');
const pathsSite = { root: '../paths/dist' };
app.use('/paths/*', serveStatic({ ...pathsSite, rewriteRequestPath: (path) => path.replace(/^\/paths/, '') }));
app.get('/paths/:lang{fr|de|it|en}/*', serveStatic({ ...pathsSite, path: 'index.html' }));
app.get('/paths/:lang{fr|de|it|en}', serveStatic({ ...pathsSite, path: 'index.html' }));
app.get('/paths', (c) => c.redirect('/paths/'));

// Prism, the reach of a site (apps/prisme): its API, and the built site under /prisme/. Its
// data is read at the first computation. It needs Valhalla for the car: without one
// (VALHALLA_URL=off) there is no Prism.
const valhallaUrl = cfg.valhallaUrl;
if (valhallaUrl) {
  app.route(
    '/api/prisme',
    prismeRoutes(cfg, () => loadReachDeps({ ...cfg, valhallaUrl, drivesPath: cfg.prismeDrivesPath, walksPath: cfg.prismeWalksPath }, (at) => deps.parkingAt?.(at).minutes ?? 5)),
  );
  const prismeSite = { root: '../prisme/dist' };
  app.use('/prisme/*', serveStatic({ ...prismeSite, rewriteRequestPath: (path) => path.replace(/^\/prisme/, '') }));
  app.get('/prisme/:lang{fr|de|it|en}/*', serveStatic({ ...prismeSite, path: 'index.html' }));
  app.get('/prisme/:lang{fr|de|it|en}', serveStatic({ ...prismeSite, path: 'index.html' }));
  app.get('/prisme', (c) => c.redirect('/prisme/'));
  // …and at the root of a host of its own (PRISME_HOST, e.g. prisme.example.ch), like Paths.
  ownHost(process.env.PRISME_HOST?.toLowerCase(), '../prisme/dist-root');
}

// The redesigned site (apps/web-next), when built, beside the current one: /next/fr/… It takes
// its pictograms, fonts and map style from the current site at the root.
const next = { root: '../web-next/dist' };
app.use('/next/*', serveStatic({ ...next, rewriteRequestPath: (path) => path.replace(/^\/next/, '') }));
app.get('/next/:lang{fr|de|it|en}/*', serveStatic({ ...next, path: 'index.html' }));
app.get('/next/:lang{fr|de|it|en}', serveStatic({ ...next, path: 'index.html' }));
app.get('/next', (c) => c.redirect('/next/'));

// The built site, when present (production).
app.use('/*', serveStatic({ root: '../web/dist' }));
// Pages of the single-page site (/fr/, /de/method…) all load the same shell.
app.get('/:lang{fr|de|it|en}/*', serveStatic({ root: '../web/dist', path: 'index.html' }));
app.get('/:lang{fr|de|it|en}', serveStatic({ root: '../web/dist', path: 'index.html' }));

// A failed call to the routing engine must never take the server down.
process.on('unhandledRejection', (e) => console.error('unhandled rejection', e));

serve({ fetch: app.fetch, port: cfg.port }, (info) => console.log(`pareto api on :${info.port}, motis ${cfg.motisUrl}`));
