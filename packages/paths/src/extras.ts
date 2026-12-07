import type { FareTrip } from './fares.js';
import type { Formation, Journey, Occupancy, TripFare } from './types.js';

/** A ride to look up in the occupancy forecast: a train, from a stop (national number) to another. */
export interface OccupancyAsk {
  date: string;
  operator: string;
  train: string;
  from: string;
  to?: string;
}
export type ClassOccupancy = { first?: Occupancy; second?: Occupancy };

/**
 * What the planner adds to the timetable's answers, from opentransportdata.swiss through
 * apps/otd-gateway (which holds the keys, caches and keeps to the rate limits): how full trains
 * are expected to be, the formation of a train, the price of a trip. Each answers "don't know"
 * (null, nothing) rather than fail: a search never fails for lack of them.
 */
export interface PathsExtras {
  occupancy(asks: readonly OccupancyAsk[]): Promise<(ClassOccupancy | null)[]>;
  formation(q: { journey: Journey; from: string; to?: string }): Promise<Formation | null>;
  fares(trips: readonly FareTrip[], halfFare: boolean): Promise<Record<string, TripFare | null>>;
}

/** The gateway over HTTP (OTD_URL, http://127.0.0.1:8090 by default). */
export class GatewayExtras implements PathsExtras {
  constructor(
    private readonly baseUrl: string,
    private readonly opts: { fetch?: typeof fetch; log?: (line: string) => void } = {},
  ) {}

  private async call<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T | null> {
    try {
      const res = await (this.opts.fetch ?? fetch)(`${this.baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (e) {
      (this.opts.log ?? console.warn)(`otd-gateway ${path.split('?')[0]}: ${(e as Error).message}`);
      return null;
    }
  }

  async occupancy(asks: readonly OccupancyAsk[]): Promise<(ClassOccupancy | null)[]> {
    if (!asks.length) return [];
    // Quick or not at all: a search does not wait for it.
    const r = await this.call<{ levels: (ClassOccupancy | null)[] }>('/occupancy', { method: 'POST', body: JSON.stringify({ asks }), headers: { 'content-type': 'application/json' } }, 2500);
    return r?.levels ?? asks.map(() => null);
  }

  async formation(q: { journey: Journey; from: string; to?: string }): Promise<Formation | null> {
    if (!q.journey.number) return null;
    const p = new URLSearchParams({ operator: q.journey.operator, train: q.journey.number, date: q.journey.day, from: q.from, ...(q.to ? { to: q.to } : {}) });
    const r = await this.call<{ stops: { name: string; track?: string; vehicles: Formation['stops'][number]['coaches'] }[]; updated?: string }>(`/formation?${p}`, {}, 15_000);
    return r?.stops?.length ? { stops: r.stops.map((s) => ({ name: s.name, ...(s.track ? { track: s.track } : {}), coaches: s.vehicles })), ...(r.updated ? { updated: r.updated } : {}) } : null;
  }

  async fares(trips: readonly FareTrip[], halfFare: boolean): Promise<Record<string, TripFare | null>> {
    if (!trips.length) return {};
    const r = await this.call<{ fares: Record<string, TripFare | null> }>('/fares', { method: 'POST', body: JSON.stringify({ trips, halfFare }), headers: { 'content-type': 'application/json' } }, 25_000);
    return r?.fares ?? {};
  }
}
