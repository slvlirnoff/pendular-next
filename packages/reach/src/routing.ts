import http from 'node:http';
import https from 'node:https';
import type { LatLon } from '../../engine/src/types.js';

/** A stop reached by a one-to-all search, with the minutes between it and the place. */
export interface StopTime {
  /** The stop's id in the timetable (or its coordinates when it has none). */
  key: string;
  name: string;
  lat: number;
  lon: number;
  minutes: number;
}

/** What the reach engine asks of the routing engines. `towards`: from the many places to the one, else from the one to the many. */
export interface ReachRouting {
  /** Public transport between one place and every stop: arriving at `timeIso` (towards) or leaving then. */
  transit(q: { one: LatLon; timeIso: string; towards: boolean; maxMin: number; maxTransfers?: number }): Promise<StopTime[]>;
  /** Minutes by bike; null where there is no way within `maxMin`. */
  bike(one: LatLon, many: LatLon[], towards: boolean, maxMin: number): Promise<(number | null)[]>;
  /** Minutes by car at rush hour (the road speeds carry the slow-down); null where the search did not reach. */
  car(one: LatLon, many: LatLon[], towards: boolean): Promise<(number | null)[]>;
}

const agents = { 'http:': new http.Agent({ keepAlive: true, maxSockets: 16 }), 'https:': new https.Agent({ keepAlive: true, maxSockets: 16 }) };

/**
 * One JSON call on Node's classic HTTP client: its built-in fetch stops the process on MOTIS's
 * large one-to-all answers (see apps/api/src/httpGet.ts).
 */
export function callJson<T>(method: 'GET' | 'POST', url: URL, body?: string, timeoutMs = 90_000): Promise<T> {
  return new Promise<T>((ok, fail) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(
      url,
      { method, agent: agents[url.protocol as 'http:' | 'https:'], timeout: timeoutMs, headers: body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {} },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('error', fail);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode ?? 0) >= 300) return fail(new Error(`${url.host}${url.pathname}: ${res.statusCode} ${text.slice(0, 200)}`));
          try {
            ok(JSON.parse(text) as T);
          } catch (e) {
            fail(e as Error);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`timeout: ${url.host}${url.pathname}`)));
    req.on('error', fail);
    if (body) req.write(body);
    req.end();
  });
}

const ll = (p: LatLon) => ({ lat: Number(p.lat.toFixed(6)), lon: Number(p.lon.toFixed(6)) });

/**
 * MOTIS for public transport and the bike, Valhalla for the car.
 *
 * MOTIS must allow many destinations in one street search (limits.onetomany_max_many, 128 by
 * default). Valhalla's tiles must carry the rush-hour speeds (data/scripts/valhalla-jam.py) and
 * its matrix must be the single search with a distance limit (see data/scripts/build-valhalla.sh).
 */
export class MotisValhallaRouting implements ReachRouting {
  constructor(private readonly cfg: { motisUrl: string; valhallaUrl: string; bikeChunk?: number }) {}

  async transit(q: { one: LatLon; timeIso: string; towards: boolean; maxMin: number; maxTransfers?: number }): Promise<StopTime[]> {
    const u = new URL('/api/v6/one-to-all', this.cfg.motisUrl);
    u.searchParams.set('one', `${q.one.lat.toFixed(6)},${q.one.lon.toFixed(6)}`);
    u.searchParams.set('time', q.timeIso);
    u.searchParams.set('arriveBy', String(q.towards));
    u.searchParams.set('maxTravelTime', String(q.maxMin));
    if (q.maxTransfers !== undefined) u.searchParams.set('maxTransfers', String(q.maxTransfers));
    const r = await callJson<{ all?: { place?: { stopId?: string; name: string; lat: number; lon: number }; duration?: number }[] }>('GET', u);
    const out: StopTime[] = [];
    for (const a of r.all ?? []) {
      if (!a.place || typeof a.duration !== 'number') continue;
      out.push({ key: a.place.stopId ?? `${a.place.lat},${a.place.lon}`, name: a.place.name, lat: a.place.lat, lon: a.place.lon, minutes: a.duration });
    }
    return out;
  }

  async bike(one: LatLon, many: LatLon[], towards: boolean, maxMin: number): Promise<(number | null)[]> {
    const chunk = this.cfg.bikeChunk ?? 5000;
    const out: (number | null)[] = [];
    for (let i = 0; i < many.length; i += chunk) {
      const part = many.slice(i, i + chunk);
      const res = await callJson<{ duration?: number | null }[]>(
        'POST',
        new URL('/api/v1/one-to-many', this.cfg.motisUrl),
        JSON.stringify({
          one: `${one.lat.toFixed(6)};${one.lon.toFixed(6)}`,
          many: part.map((p) => `${p.lat.toFixed(6)};${p.lon.toFixed(6)}`),
          mode: 'BIKE',
          max: Math.round(maxMin * 60),
          maxMatchingDistance: 250,
          arriveBy: towards,
        }),
      );
      for (const d of res) out.push(typeof d.duration === 'number' ? d.duration / 60 : null);
    }
    return out;
  }

  async car(one: LatLon, many: LatLon[], towards: boolean): Promise<(number | null)[]> {
    return valhallaMatrix(this.cfg.valhallaUrl, one, many, towards);
  }
}

/** One Valhalla matrix between one place and many, at rush hour ("constrained" speeds), in minutes. */
export async function valhallaMatrix(baseUrl: string, one: LatLon, many: LatLon[], towards: boolean): Promise<(number | null)[]> {
  if (many.length === 0) return [];
  const places = many.map(ll);
  const r = await callJson<{ sources_to_targets: { durations: (number | null)[][] } }>(
    'POST',
    new URL('/sources_to_targets', baseUrl),
    JSON.stringify({
      sources: towards ? places : [ll(one)],
      targets: towards ? [ll(one)] : places,
      costing: 'auto',
      costing_options: { auto: { speed_types: ['constrained'] } },
      verbose: false,
    }),
  );
  const d = r.sources_to_targets.durations;
  const seconds = towards ? d.map((row) => row[0]) : (d[0] ?? []);
  return seconds.map((s) => (typeof s === 'number' ? s / 60 : null));
}
