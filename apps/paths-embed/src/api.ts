/**
 * The widget on a Paths server: the same requests as the planner (apps/paths/src/lib/api.ts),
 * across sites. What says where someone goes stays in the body of a POST, never in an address.
 * The site key travels in a header; the server checks it against the page's Origin.
 */
import type { Place, Provider, Trip, TripQuery, Zone } from './types.js';

const ll = (p: { lat: number; lon: number }) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

export function liveProvider(base: string, key: string): Provider {
  const root = base.replace(/\/$/, '');
  const headers: Record<string, string> = key ? { 'x-paths-key': key } : {};
  const post = async <T>(path: string, params: Record<string, string | undefined>): Promise<T> => {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) body.set(k, v);
    const res = await fetch(`${root}/api/paths/${path}`, { method: 'POST', body, headers, credentials: 'omit' });
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    return (await res.json()) as T;
  };
  return {
    places: (text, lang) => post<Place[]>('places', { q: text, lang }),
    async trips(q: TripQuery) {
      const o = [q.options, q.onDemand ? 'flex' : ''].filter(Boolean).join('.');
      const a = await post<{ now: string; trips: Trip[] }>('trips', {
        from: ll(q.from),
        fromStop: q.from.stopId,
        to: ll(q.to),
        toStop: q.to.stopId,
        time: q.at,
        arr: q.arrive ? '1' : undefined,
        o,
        lang: q.lang,
      });
      return { now: a.now, trips: a.trips.slice(0, q.n) };
    },
    async zones() {
      // Proposed: GET /api/paths/zones, the GTFS-Flex areas as simplified polygons. Until the
      // server has it, the map shows none.
      try {
        const res = await fetch(`${root}/api/paths/zones`, { headers, credentials: 'omit' });
        return res.ok ? ((await res.json()) as Zone[]) : [];
      } catch {
        return [];
      }
    },
  };
}
