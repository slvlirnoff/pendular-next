import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Hono } from 'hono';
import { PARETO_RULES, type EngineDeps } from '@pareto/engine';
import type { Config } from './deps.js';

/**
 * How the installation is doing, for a monitor (and a person) to read: one address per question.
 *
 *   GET /api/health            the app answers (cheap: what the container's own check asks)
 *   GET /api/health/services   MOTIS, the otd gateway, Valhalla: up or not, and how fast
 *   GET /api/health/data       the data release, the timetable's days, every file and dataset read
 *   GET /api/health/realtime   the real-time feeds, that MOTIS takes them and shows them, shared mobility
 *   GET /api/health/sources    opentransportdata.swiss services (formation, prices, occupancy):
 *                              how the calls made for travellers went
 *
 * Nothing here calls opentransportdata.swiss: the gateway notes how real requests went
 * (apps/otd-gateway/src/calls.ts) and this reads its notes. MOTIS, the gateway and Valhalla are
 * asked, at most once in a while each (kept for a few seconds), whoever asks.
 *
 * Every answer has `ok`; /services answers 503 when a service the sites need is down, the
 * others always 200 (a stale feed is not an outage). No secret, no address of a person and no
 * path of the machine is given.
 */
type Fetch = typeof fetch;

export interface HealthOptions {
  fetch?: Fetch;
  now?: () => number;
  /** The directory of the repository's data (packages/…): where the datasets of the image are. */
  root?: string;
  env?: NodeJS.ProcessEnv;
}

type Probe<T> = { up: true; ms: number; body: T } | { up: false; ms: number; error: string };

const ROOT = resolve(import.meta.dirname, '../../..');
const iso = (ms: number) => new Date(ms).toISOString();

export function healthRoutes(cfg: Config, deps: Pick<EngineDeps, 'parkRail' | 'bikeParking' | 'cityParkRide' | 'tariffVersion' | 'parkingVersion'>, opts: HealthOptions = {}): Hono {
  const f = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const root = opts.root ?? ROOT;
  const env = opts.env ?? process.env;
  const startedAt = now();
  const app = new Hono();
  // A monitor reads what is true now, not what a browser or a proxy kept.
  app.use('*', async (c, next) => {
    await next();
    c.header('cache-control', 'no-store');
  });

  /** A small JSON (or any) answer of a service of the stack, within a few seconds. */
  async function ask<T = unknown>(url: string | URL, timeoutMs = 4000, read: 'json' | 'text' | 'none' = 'json'): Promise<Probe<T>> {
    const t0 = performance.now();
    try {
      const res = await f(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (read === 'json' ? await res.json() : read === 'text' ? await res.text() : null) as T;
      return { up: true, ms: Math.round(performance.now() - t0), body };
    } catch (e) {
      return { up: false, ms: Math.round(performance.now() - t0), error: ((e as Error).message || 'failed').slice(0, 160) };
    }
  }

  /** One answer kept for `ttlMs`, shared by those who ask meanwhile: a monitor cannot make the stack work. */
  const kept = new Map<string, { at: number; value: Promise<unknown> }>();
  function keep<T>(key: string, ttlMs: number, make: () => Promise<T>): Promise<T> {
    const hit = kept.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = make();
    kept.set(key, { at: now(), value });
    return value;
  }

  const otdStatus = () => (cfg.otdUrl ? keep('otd', 10_000, () => ask<OtdStatus>(new URL('/status', cfg.otdUrl))) : null);

  // ---- /api/health ------------------------------------------------------------------------------
  app.get('/', (c) =>
    c.json({
      ok: true,
      startedAt: iso(startedAt),
      parkRail: deps.parkRail.length,
      bikeParking: deps.bikeParking.length,
      cityParkRide: deps.cityParkRide.length,
      more: ['services', 'data', 'realtime', 'sources'].map((p) => `/api/health/${p}`),
    }),
  );

  // ---- /api/health/services ---------------------------------------------------------------------
  app.get('/services', async (c) => {
    const [motis, otd, valhalla] = await Promise.all([
      keep('motis', 10_000, () => ask(new URL('/api/v1/health', cfg.motisUrl), 4000, 'none')),
      otdStatus(),
      cfg.valhallaUrl ? keep('valhalla', 10_000, () => ask<{ version?: string; tileset_last_modified?: number }>(new URL('/status', cfg.valhallaUrl))) : null,
    ]);
    const line = (p: Probe<unknown> | null, needed: boolean, more: Record<string, unknown> = {}) =>
      p === null ? { status: 'off' as const, needed: false } : p.up ? { status: 'up' as const, needed, ms: p.ms, ...more } : { status: 'down' as const, needed, ms: p.ms, error: p.error };
    const mem = process.memoryUsage();
    const services = {
      app: { status: 'up' as const, needed: true, startedAt: iso(startedAt), uptimeS: Math.round((now() - startedAt) / 1000), memoryMb: Math.round(mem.rss / 1e6), node: process.version },
      // Routing, timetables, places: nothing works without it.
      motis: line(motis, true),
      // Real time, occupancy, formation, prices: the sites work without, on the timetable.
      otd: line(otd, false, otd?.up ? { startedAt: otd.body.startedAt } : {}),
      // The car times of Prism: no Prism without it.
      valhalla: line(valhalla, true, valhalla?.up ? { version: valhalla.body.version, ...(valhalla.body.tileset_last_modified ? { tilesBuiltAt: iso(valhalla.body.tileset_last_modified * 1000) } : {}) } : {}),
    };
    const down = Object.entries(services).filter(([, s]) => s.status === 'down');
    const ok = !down.some(([, s]) => s.needed);
    return c.json({ ok, checkedAt: iso(now()), down: down.map(([name]) => name), services }, ok ? 200 : 503);
  });

  // ---- /api/health/data -------------------------------------------------------------------------
  const release = dirname(cfg.parkingPath);
  const motisData = env.MOTIS_DATA_PATH ?? (existsSync(resolve(release, 'motis')) ? resolve(release, 'motis') : resolve(root, 'data/motis/data'));

  /** A file of the data release: there or not, how old, how big. */
  const file = (path: string) => {
    if (!existsSync(path)) return { present: false as const };
    const st = statSync(path);
    return { present: true as const, modifiedAt: st.mtime.toISOString(), sizeMb: Math.round(st.size / 1e5) / 10 };
  };
  const json = <T>(path: string): T | null => {
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as T;
    } catch {
      return null;
    }
  };

  /**
   * What the MOTIS configuration of the release says of the timetable. Read as text and only for
   * these few values: the file also holds the contact address of the shared-mobility feed.
   */
  function timetable() {
    const path = resolve(motisData, 'config.yml');
    if (!existsSync(path)) return null;
    const text = readFileSync(path, 'utf8');
    const first = /^\s*first_day:\s*(\d{4}-\d{2}-\d{2})/m.exec(text)?.[1];
    const days = Number(/^\s*num_days:\s*(\d+)/m.exec(text)?.[1]);
    const block = /^\s{2}datasets:\n((?:\s{4,}.*\n?|\s*\n)*)/m.exec(text)?.[1] ?? '';
    const datasets = [...block.matchAll(/^\s{4}([\w-]+):\s*$/gm)].map((m) => m[1]!);
    const out: Record<string, unknown> = { datasets, realTimeFeeds: (text.match(/^\s*- url:/gm) ?? []).length, sharedMobility: /^gbfs:/m.test(text) };
    if (first && Number.isFinite(days)) {
      const last = new Date(Date.parse(`${first}T00:00:00Z`) + (days - 1) * 86_400_000);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: PARETO_RULES.timezone }).format(new Date(now()));
      Object.assign(out, { firstDay: first, lastDay: last.toISOString().slice(0, 10), days, daysLeft: Math.round((last.getTime() - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) });
    }
    return out;
  }

  /**
   * What the file of walks to the stops says of itself (packages/reach/src/walks.ts: "PWK1", the
   * length of a JSON header, the header): only that much is read, the file is some 100 MB.
   */
  const walksHeader = (path: string): { cells: number; places: number; maxMin: number; points?: object } | null => {
    try {
      const fd = openSync(path, 'r');
      try {
        const head = Buffer.alloc(8);
        if (readSync(fd, head, 0, 8, 0) !== 8 || head.toString('ascii', 0, 4) !== 'PWK1') return null;
        const body = Buffer.alloc(head.readUInt32LE(4));
        readSync(fd, body, 0, body.length, 8);
        return JSON.parse(body.toString('utf8'));
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
  };

  /** The datasets that come with the image (packages/…): read once, they do not change while it runs. */
  let packaged: Record<string, unknown> | null = null;
  function datasets() {
    if (packaged) return packaged;
    const e = (p: string) => resolve(root, 'packages/engine/data', p);
    const density = json<{ key: unknown[]; sources: Record<string, { name: string; year: number }> }>(e('density/density-1km.json'));
    const mobilis = json<{ generatedAt: string; zones: object; stops: unknown[]; validity: { gtfsFeed?: string } }>(e('zones/mobilis-stops.json'));
    const vaud = json<{ generatedAt: string; count: number }>(e('zones/vaud-stops.json'));
    const nova = json<{ fetched: Record<string, string>; counts: Record<string, number> }>(e('nova/manifest.json'));
    const own = json<{ generated: string; alliances: object }>(e('nova/network-zones.json'));
    const share = json<{ readOn: string; operators: unknown[] }>(e('sharing/bike-share.json'));
    const out: Record<string, unknown> = {
      // Residents and jobs per hectare: parking time and rush-hour factor of Pareto, the people of Prism.
      density: density ? { present: true, hectares: density.key.length, residentsYear: density.sources.residents?.year, jobsYear: density.sources.jobs?.year } : { present: false },
      // Fare zones of the Mobilis network by stop, and the stops of the canton.
      mobilisZones: mobilis ? { present: true, generatedAt: mobilis.generatedAt, zones: Object.keys(mobilis.zones).length, stops: mobilis.stops.length, timetable: mobilis.validity.gtfsFeed } : { present: false },
      vaudStops: vaud ? { present: true, generatedAt: vaud.generatedAt, stops: vaud.count } : { present: false },
      // The official fare data (NOVA, tools/nova-import): zones per hop, tariff kilometres, prices.
      nova: nova ? { present: true, fetched: nova.fetched.prices, stops: nova.counts.stops, zonePrices: nova.counts.zonePrices, distancePrices: nova.counts.distancePrices } : { present: false },
      networkZones: own ? { present: true, generated: own.generated, networks: Object.keys(own.alliances).length } : { present: false },
      // Operators and prices of the bike-share networks.
      bikeShare: share ? { present: true, readOn: share.readOn, operators: share.operators.length } : { present: false },
    };
    if (cfg.valhallaUrl) {
      // Prism only: residents by age and commuters by municipality, on the hectares of the density file.
      const r = (p: string) => resolve(root, 'packages/reach/data', p);
      const ages = json<{ working: unknown[] }>(r('ages.json'));
      const commuters = json<{ year: number; ids: unknown[] }>(r('commuters.json'));
      out.ages = ages ? { present: true, hectares: ages.working.length, matchesDensity: ages.working.length === density?.key.length } : { present: false };
      out.commuters = commuters ? { present: true, year: commuters.year, municipalities: commuters.ids.length } : { present: false };
    }
    return (packaged = out);
  }

  /** Read again at most once a minute: some of these files are a few megabytes. */
  const data = () => keep('data', 60_000, async () => {
    const tt = timetable();
    const parking = json<{ sites?: unknown[] }>(cfg.parkingPath);
    const files: Record<string, Record<string, unknown> & { present: boolean }> = {
      // The timetable and street index MOTIS serves.
      timetable: file(resolve(motisData, 'tt.bin')),
      // Car parks and bike parking at stations (opentransportdata.swiss), built by data/scripts/build-parking.ts.
      parking: { ...file(cfg.parkingPath), ...(parking?.sites ? { sites: parking.sites.length } : {}) },
      // Journey ids of the service alerts, for the otd gateway.
      tripIds: file(resolve(release, 'trip-ids.tsv')),
    };
    if (cfg.valhallaUrl) {
      // Prism: the road tiles with the rush-hour speeds and the slopes, the drives to every car
      // park, and the walks between every hectare and the stops around it.
      files.valhallaTiles = file(resolve(release, 'valhalla/tiles.tar'));
      const drives = json<object>(cfg.prismeDrivesPath);
      files.prismeDrives = { ...file(cfg.prismeDrivesPath), ...(drives ? { carParks: Object.keys(drives).length } : {}) };
      const walks = walksHeader(cfg.prismeWalksPath);
      const hectares = (datasets().ages as { hectares?: number } | undefined)?.hectares;
      // Made for another grid of hectares, Prism refuses the file: it does not start.
      files.prismeWalks = { ...file(cfg.prismeWalksPath), ...(walks ? { places: walks.places, carParks: Object.keys(walks.points ?? {}).length, maxMin: walks.maxMin, hectares: walks.cells, matchesDensity: walks.cells === hectares } : {}) };
    }
    // Without its walks Prism still answers, a stop reached in a straight line: missing all the same.
    const missing = Object.entries(files).filter(([, v]) => !v.present || v.matchesDensity === false).map(([k]) => k);
    const sets = datasets();
    for (const [k, v] of Object.entries(sets)) if (!(v as { present: boolean }).present) missing.push(k);
    const daysLeft = (tt?.daysLeft as number | undefined) ?? null;
    return {
      // Everything there, and the timetable still has days to plan on.
      ok: missing.length === 0 && (daysLeft === null || daysLeft >= 0),
      checkedAt: iso(now()),
      missing,
      // Written by deploy/update-data.sh into each release; none on a workstation.
      release: json<Record<string, unknown>>(resolve(release, 'release.json')),
      timetable: tt,
      files,
      loaded: { parkRail: deps.parkRail.length, bikeParking: deps.bikeParking.length, cityParkRide: deps.cityParkRide.length, tariffs: deps.tariffVersion, parkingFetched: deps.parkingVersion ?? null },
      datasets: sets,
    };
  });
  app.get('/data', async (c) => c.json(await data()));

  // ---- /api/health/realtime ---------------------------------------------------------------------
  const RT_STOP = env.HEALTH_RT_STOP ?? 'Zürich HB';
  let rtStopId: string | null = null;

  /** Does MOTIS show real time? The next departures of a big station, and how many carry it. */
  async function motisRealTime() {
    if (!rtStopId) {
      const url = new URL('/api/v1/geocode', cfg.motisUrl);
      url.searchParams.set('text', RT_STOP);
      const hits = await ask<{ type: string; id: string }[]>(url);
      if (!hits.up) return { status: 'unknown' as const, stop: RT_STOP, error: hits.error };
      rtStopId = hits.body.find((h) => h.type === 'STOP')?.id ?? null;
      if (!rtStopId) return { status: 'unknown' as const, stop: RT_STOP, error: 'no such stop in the timetable' };
    }
    const url = new URL('/api/v6/stoptimes', cfg.motisUrl);
    url.searchParams.set('stopId', rtStopId);
    url.searchParams.set('time', iso(now()));
    url.searchParams.set('n', '40');
    const res = await ask<{ stopTimes?: { realTime?: boolean; cancelled?: boolean; place?: { departure?: string } }[] }>(url, 8000);
    if (!res.up) return { status: 'unknown' as const, stop: RT_STOP, error: res.error };
    const list = res.body.stopTimes ?? [];
    const realTime = list.filter((s) => s.realTime === true).length;
    const until = list.at(-1)?.place?.departure;
    // None is usual at night, when the next departures are hours away: the feeds below say more.
    return { status: realTime > 0 ? ('ok' as const) : ('none' as const), stop: RT_STOP, departures: list.length, realTime, ...(until ? { until } : {}) };
  }

  /** The providers of the shared-mobility feed MOTIS has loaded; none without the feed. */
  async function sharedMobility(configured: boolean) {
    const url = new URL('/api/v1/rentals', cfg.motisUrl);
    for (const k of ['withStations', 'withVehicles', 'withZones']) url.searchParams.set(k, 'false');
    // Not read as JSON: providers without vehicles come with "Infinity" in their bounding box.
    const res = await ask<string>(url, 8000, 'text');
    if (!res.up) return { status: configured ? ('unknown' as const) : ('off' as const), configured, ...(configured ? { error: res.error } : {}) };
    const providers = new Set([...res.body.matchAll(/"id":"([^"]+)","name":"[^"]*","groupId"/g)].map((m) => m[1]!)).size;
    return { status: providers > 0 ? ('ok' as const) : configured ? ('empty' as const) : ('off' as const), configured, providers };
  }

  app.get('/realtime', async (c) => {
    const t = now();
    const ago = (at?: string) => (at ? Math.round((t - Date.parse(at)) / 1000) : null);
    const tt = timetable();
    const [otd, motis, shared] = await Promise.all([otdStatus(), keep('rt', 60_000, motisRealTime), keep('gbfs', 60_000, () => sharedMobility(tt?.sharedMobility === true))]);
    const feeds = (otd?.up ? otd.body.feeds : []).map((s) => {
      const age = ago(s.fetchedAt);
      const taken = Object.values(s.askedAt ?? {}).sort().at(-1);
      return {
        name: s.name,
        // off: no key. ok: a copy of the last five minutes. stale: older (MOTIS has stopped asking,
        // or opentransportdata.swiss refuses). failing: never fetched.
        status: !s.hasToken ? 'off' : age === null ? 'failing' : age <= 300 ? 'ok' : 'stale',
        fetchedAt: s.fetchedAt ?? null,
        ageS: age,
        entities: s.entities ?? null,
        // MOTIS asks the gateway for each timetable year once a minute: true when it did in the
        // last five (a yes or no, for a monitor that reads a missing number as zero).
        takenByMotis: taken !== undefined && t - Date.parse(taken) <= 300_000,
        takenByMotisAt: taken ?? null,
        takenAgoS: ago(taken),
        takenByYear: s.askedAt ?? {},
        fetches: s.fetches,
        errors: s.errors,
        ...(s.lastError ? { lastError: s.lastError.slice(0, 160), lastErrorAt: s.lastErrorAt ?? null } : {}),
      };
    });
    const bad = feeds.filter((x) => x.status === 'stale' || x.status === 'failing').map((x) => x.name);
    return c.json({
      // The feeds that have a key are fresh; without a gateway or without keys there is no real time to check.
      ok: bad.length === 0 && (otd === null || otd.up),
      checkedAt: iso(t),
      gateway: otd === null ? 'off' : otd.up ? 'up' : 'down',
      feeds,
      motis,
      sharedMobility: shared,
    });
  });

  // ---- /api/health/sources ----------------------------------------------------------------------
  /** ok: the last call was answered. unsteady: it failed, others of the last ones did not. failing: the last ones all failed. */
  const verdict = (hasKey: boolean, calls?: CallsState) => {
    if (!hasKey) return 'off';
    const recent = calls?.recent ?? [];
    if (recent.length === 0) return 'idle';
    if (recent.at(-1) !== 'error') return 'ok';
    return recent.slice(-5).some((r) => r !== 'error') ? 'unsteady' : 'failing';
  };
  const called = (s: { hasToken: boolean; overBudget: number; cached: number; budget: unknown; calls?: CallsState }) => {
    const k = s.calls;
    return {
      status: verdict(s.hasToken, k),
      hasKey: s.hasToken,
      calls: k?.calls ?? 0,
      // Answered with what was asked; answered that there is nothing (which also says it works); failed.
      ok: k?.ok ?? 0,
      empty: k?.empty ?? 0,
      errors: k?.errors ?? 0,
      lastAnswerAt: k?.lastAnswerAt ?? null,
      lastOkAt: k?.lastOkAt ?? null,
      lastErrorAt: k?.lastErrorAt ?? null,
      ...(k?.lastError ? { lastError: k.lastError.slice(0, 160) } : {}),
      lastMs: k?.lastMs ?? null,
      recent: k?.recent ?? [],
      // Answers kept and served again without a call; calls not made to stay under the key's limits.
      cached: s.cached,
      refusedOverBudget: s.overBudget,
      budget: s.budget,
    };
  };

  // Requests that gave no price, or part of one, since the gateway started: counts only, the
  // requests themselves stay in the gateway (GET /fares/failures, FARES_FAILURES_DIR).
  const notPriced = (f: FareFailures) => ({ ...f.byKind, notWritten: f.dropped + f.writeErrors });

  app.get('/sources', async (c) => {
    const otd = await otdStatus();
    if (!otd?.up) return c.json({ ok: otd === null, checkedAt: iso(now()), gateway: otd === null ? 'off' : 'down', sources: {} });
    const o = otd.body.occupancy;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: PARETO_RULES.timezone }).format(new Date(now()));
    const sources = {
      // Train formation (opentransportdata.swiss, Formation Service): asked when a connection is opened.
      formation: called(otd.body.formation),
      // Prices of connections (OJP Fare): asked with the results of a search in Paths.
      fares: { ...called(otd.body.fares), ...(otd.body.fares.failures ? { notPriced: notPriced(otd.body.fares.failures) } : {}) },
      // The occupancy forecast: one archive a day, downloaded by the gateway itself, no key.
      occupancy: {
        status: !o.downloadedAt ? 'missing' : o.days?.includes(today) ? 'ok' : 'stale',
        downloadedAt: o.downloadedAt ?? null,
        firstDay: o.days?.[0] ?? null,
        lastDay: o.days?.at(-1) ?? null,
        operators: o.operators?.length ?? 0,
        // Rides asked about since the gateway started, and those the forecast knew.
        asked: o.asked ?? 0,
        known: o.known ?? 0,
        lastAskedAt: o.lastAskedAt ?? null,
        errors: o.errors,
        ...(o.lastError ? { lastError: o.lastError.slice(0, 160), lastErrorAt: o.lastErrorAt ?? null } : {}),
      },
    };
    const bad = Object.entries(sources).filter(([, s]) => s.status === 'failing' || s.status === 'stale' || s.status === 'missing').map(([k]) => k);
    return c.json({ ok: bad.length === 0, checkedAt: iso(now()), gateway: 'up', since: otd.body.startedAt ?? null, failing: bad, sources });
  });

  return app;
}

/** What the gateway says of itself (apps/otd-gateway/src/server.ts, GET /status). */
type CallsState = { calls: number; ok: number; empty: number; errors: number; lastAnswerAt?: string; lastOkAt?: string; lastErrorAt?: string; lastError?: string; lastMs?: number; recent: string[] };
type FareFailures = { logged: number; dropped: number; writeErrors: number; byKind: Record<'error' | 'unpriced' | 'partial', number> };
type Called = { hasToken: boolean; overBudget: number; cached: number; budget: unknown; calls?: CallsState };
interface OtdStatus {
  startedAt?: string;
  feeds: { name: string; hasToken: boolean; fetchedAt?: string; entities?: number; fetches: number; errors: number; lastError?: string; lastErrorAt?: string; askedAt?: Record<string, string> }[];
  occupancy: { downloadedAt?: string; days?: string[]; operators?: string[]; errors: number; lastError?: string; lastErrorAt?: string; asked?: number; known?: number; lastAskedAt?: string };
  formation: Called;
  fares: Called & { failures?: FareFailures };
}
