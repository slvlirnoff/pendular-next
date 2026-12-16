import { existsSync, readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import type { LatLon } from '@pareto/engine';
import { BadField, MotisValhallaRouting, callJson, checkRequest, computeField, encodeEvent, fieldKey, loadCommuting, loadGrid, loadParkSites, loadStopWalks, loadZoning, type FieldEvent, type FieldRequest, type ReachDeps } from '@pareto/reach';

export interface PrismeConfig {
  motisUrl: string;
  /** Valhalla with the rush-hour speeds and the slopes (data/scripts/build-valhalla.sh). */
  valhallaUrl: string;
  parkingPath: string;
  /** The drives to the car parks (data/scripts/build-prisme-drives.ts). */
  drivesPath: string;
  /** The walks to the stops (data/scripts/build-prisme-walks.ts). */
  walksPath: string;
}

/** Everything a computation reads, loaded at the first request: the grid alone is 370,000 hectares. */
export function loadReachDeps(cfg: PrismeConfig, parkingMinutes: (at: LatLon) => number): ReachDeps {
  const drives = existsSync(cfg.drivesPath) ? (JSON.parse(readFileSync(cfg.drivesPath, 'utf8')) as ReachDeps['drives']) : {};
  if (Object.keys(drives).length === 0) console.warn(`prisme: no drives to the car parks at ${cfg.drivesPath}: P+Rail and P+Ride stay empty (data/scripts/build-prisme-drives.ts)`);
  const grid = loadGrid();
  const walks = loadStopWalks(cfg.walksPath, grid.count);
  if (!walks) console.warn(`prisme: no walks to the stops at ${cfg.walksPath}: a stop is reached in a straight line (data/scripts/build-prisme-walks.ts)`);
  return { grid, walks, commuting: loadCommuting(grid), routing: new MotisValhallaRouting({ motisUrl: cfg.motisUrl, valhallaUrl: cfg.valhallaUrl }), ...loadParkSites(cfg.parkingPath), drives, parkingMinutes, zoning: loadZoning() };
}

/** A computation under way or done: what it said so far, and who listens. */
interface Job {
  lines: string[];
  done: boolean;
  listeners: Set<(line: string | null) => void>;
}

const KEEP = 12; // fields kept, a few megabytes each
const LOCATE_MAX_SCORE = 15;
const AT_ONCE = 2; // computations at once: each asks the timetable about a hundred times

/**
 * Prism (apps/prisme): the field of a site, computed while the page waits and sent as it comes.
 *
 * POST /field   {lat, lon, dir, day, from, to} → lines of JSON (see @pareto/reach/wire): start,
 *               progress, cells (hectares as their time is known), then field, or error.
 *               The same request again is answered from memory; two at once share one computation.
 * POST /locate  {rows: string[]} → for each address of a list, where it is (or null), and how well
 *                it matched (`quality`: exact = house number, street, locality = a town or stop). Nothing is kept.
 */
export function prismeRoutes(cfg: Pick<PrismeConfig, 'motisUrl'>, load: () => ReachDeps): Hono {
  const app = new Hono();
  let deps: ReachDeps | null = null;
  const jobs = new Map<string, Job>();
  let running = 0;
  const waiting: (() => void)[] = [];

  const start = (req: FieldRequest): Job => {
    const job: Job = { lines: [], done: false, listeners: new Set() };
    const say = (line: string): void => {
      job.lines.push(line);
      for (const l of job.listeners) l(line);
    };
    const finish = (): void => {
      job.done = true;
      for (const l of job.listeners) l(null);
      job.listeners.clear();
    };
    void (async () => {
      if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
      running++;
      try {
        deps ??= load();
        await computeField(req, deps, (e: FieldEvent) => say(encodeEvent(e)));
        // Done: only the start and the field are kept.
        job.lines = [job.lines[0]!, job.lines.at(-1)!];
        for (const k of [...jobs.keys()].slice(0, Math.max(0, jobs.size - KEEP))) if (jobs.get(k)!.done) jobs.delete(k);
      } catch (e) {
        console.error('prisme field', e);
        say(JSON.stringify({ t: 'error', message: 'routing' }));
        jobs.delete(fieldKey(req));
      } finally {
        running--;
        waiting.shift()?.();
        finish();
      }
    })();
    return job;
  };

  app.post('/field', async (c) => {
    let req: FieldRequest;
    try {
      req = checkRequest((await c.req.json()) as FieldRequest);
    } catch (e) {
      return c.json({ error: e instanceof BadField ? e.message : 'malformed request' }, 400);
    }
    const key = fieldKey(req);
    let job = jobs.get(key);
    if (job) {
      // Used again: last to be dropped.
      jobs.delete(key);
      jobs.set(key, job);
    } else {
      job = start(req);
      jobs.set(key, job);
    }
    const j = job;
    c.header('content-type', 'application/x-ndjson; charset=utf-8');
    c.header('cache-control', 'no-store');
    // Sent as it comes, not held back by a proxy.
    c.header('x-accel-buffering', 'no');
    return stream(c, async (out) => {
      const queue: (string | null)[] = [...j.lines];
      if (j.done) queue.push(null);
      let wake: (() => void) | null = null;
      const listen = (line: string | null): void => {
        queue.push(line);
        wake?.();
      };
      if (!j.done) j.listeners.add(listen);
      out.onAbort(() => {
        j.listeners.delete(listen);
        queue.push(null);
        wake?.();
      });
      for (;;) {
        const line = queue.shift();
        if (line === undefined) {
          await new Promise<void>((r) => (wake = r));
          wake = null;
          continue;
        }
        if (line === null) break;
        await out.write(`${line}\n`);
      }
    });
  });

  app.post('/locate', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { rows?: unknown } | null;
    const rows = Array.isArray(body?.rows) ? body.rows : null;
    if (!rows || rows.length > 200 || rows.some((r) => typeof r !== 'string' || r.length > 200)) return c.json({ error: 'rows: at most 200 addresses' }, 400);
    const out: (LatLon | null)[] = new Array<LatLon | null>(rows.length).fill(null);
    const quality: ('exact' | 'street' | 'locality' | null)[] = new Array(rows.length).fill(null);
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const i = next++;
        if (i >= rows.length) return;
        const text = (rows[i] as string).trim();
        if (text.length < 3) continue;
        const url = new URL('/api/v1/geocode', cfg.motisUrl);
        url.searchParams.set('text', text);
        const hits = await callJson<{ type: string; lat: number; lon: number; score?: number; houseNumber?: string }[]>('GET', url, undefined, 10_000).catch(() => []);
        // The geocoder always answers something: a match is kept when its score says the text
        // was found (the lower the better; a street and number score under 0, a guess over 50).
        const good = hits.filter((h) => (h.score ?? 0) <= LOCATE_MAX_SCORE);
        // An address before a stop of the same name.
        const hit = good.find((h) => h.type === 'ADDRESS') ?? good[0];
        if (hit) {
          out[i] = { lat: Number(hit.lat.toFixed(5)), lon: Number(hit.lon.toFixed(5)) };
          // Parking B2 (Y16): a house number match is exact; a street without its number, street.
          quality[i] = hit.type === 'ADDRESS' ? (hit.houseNumber ? 'exact' : 'street') : 'locality';
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    return c.json({ places: out, quality });
  });

  return app;
}
