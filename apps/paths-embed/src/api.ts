/**
 * The widget on a Paths server: the same requests as the planner (apps/paths/src/lib/api.ts),
 * across sites. What says where someone goes stays in the body of a POST, never in an address.
 * The site key travels in a header; the server checks it against the page's Origin
 * (apps/api/src/embed.ts).
 */
import { fareTrip } from '@pareto/paths/fares';
import type { Trip as PathsTrip, TripFare } from '@pareto/paths/types';
import type { Place, Price, Provider, Trip, TripQuery } from './types.js';

const ll = (p: { lat: number; lon: number }) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`paths ${status}`);
  }
}

export function liveProvider(base: string, key: string): Provider {
  const root = base.replace(/\/$/, '');
  const headers: Record<string, string> = key ? { 'x-paths-key': key } : {};
  const send = async <T>(path: string, body: BodyInit, type?: string): Promise<T> => {
    const res = await fetch(`${root}/api/paths/${path}`, { method: 'POST', body, headers: type ? { ...headers, 'content-type': type } : headers, credentials: 'omit' });
    if (!res.ok) throw new ApiError(res.status);
    return (await res.json()) as T;
  };
  const form = (params: Record<string, string | undefined>) => {
    const b = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) b.set(k, v);
    return b;
  };
  return {
    places: (text, lang) => send<Place[]>('places', form({ q: text, lang })),
    async trips(q: TripQuery) {
      const a = await send<{ now: string; trips: Trip[] }>(
        'trips',
        form({ from: ll(q.from), fromStop: q.from.stopId, to: ll(q.to), toStop: q.to.stopId, time: q.at, arr: q.arrive ? '1' : undefined, o: q.options, lang: q.lang }),
      );
      // Arriving by a time, the last ones before it are the ones that matter.
      const trips = q.arrive ? a.trips.slice(-q.n) : a.trips.slice(0, q.n);
      return { now: a.now, trips };
    },
    async prices(trips, halfFare) {
      const asked = trips.flatMap((t) => {
        const f = fareTrip(t as unknown as PathsTrip);
        return f ? [{ id: t.id, fare: f }] : [];
      });
      if (!asked.length) return {};
      const got = await send<Record<string, TripFare | null>>('fares', JSON.stringify({ trips: asked.map((a) => a.fare), halfFare }), 'application/json');
      const out: Record<string, Price> = {};
      for (const a of asked) {
        const p = got[a.fare.id]?.second;
        if (p) out[a.id] = { chf: p.chf, ...(p.saver ? { saver: true } : {}), ...(got[a.fare.id]?.partial ? { partial: true } : {}) };
      }
      return out;
    },
  };
}
