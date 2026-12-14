/**
 * Where home locations and commute figures come from. The recorded implementations read the
 * demo files (data/demo/employees.json, commutes.json), so upload and "move the pin" work
 * offline. The live ones (live.ts) ask Prism /locate, Pareto /api/compare and Paths on the
 * PathWorks API; saved.ts keeps what they answer, with when and from where (T9).
 */
import type { CommuteRecord, Fixtures, RoutingFile } from '@pareto/parking/fixtures';
import type { CompareResult } from '@pareto/engine/types';
import type { TripsAnswer } from '@pareto/paths/types';
import type { Employee, GeocodeQuality, HomeAddress, IsoDate, LatLon, Site } from '@pareto/parking/types';

export interface GeocodeResult {
  location?: LatLon;
  quality: GeocodeQuality;
  /** What the address was matched to ("Route de Bercher 12, 1040 Villars-le-Terroir", or a town). */
  matched: string | null;
  geocoder: HomeAddress['geocoder'];
  /** AG1: why the match is doubtful (register check, far from the postcode's town). */
  doubts?: HomeAddress['doubts'];
  /** B2 (Y16): km from the centre of the postcode's town, when over `FAR_FROM_TOWN_KM`. */
  farFromTownKm?: number;
}

/** B2 (Y16, S12): a point further than this from its postcode's town is likely a same-named street elsewhere. */
export const FAR_FROM_TOWN_KM = 8;

export interface Geocoder {
  kind: 'recorded' | 'live';
  geocode(q: { address: string; postcode: string; town: string }): Promise<GeocodeResult>;
  /** Many addresses at once (an upload), answers in order; `tick` counts the ones done. Absent: one by one. */
  geocodeMany?(qs: { address: string; postcode: string; town: string }[], tick?: (done: number) => void): Promise<GeocodeResult[]>;
}

export interface CommuteSource {
  kind: 'recorded' | 'live';
  /** The person's commute to their site, or null when the home has no location. */
  forEmployee(e: Employee, site: Site): Promise<CommuteRecord | null>;
  /**
   * Paths trips home to site on a date, arriving by the person's start (T9). Null when Paths
   * finds none. Throws SourceUnavailable when it cannot ask (offline, or the service failed).
   */
  trips(e: Employee, site: Site, date: IsoDate): Promise<TripsAnswer | null>;
  /** Pareto's yearly comparison home to site (T9), car parked in the company car park. */
  pareto(e: Employee, site: Site): Promise<CompareResult | null>;
  /**
   * R7: PT arriving by the person's start - 30, + 30 and 08:00 on `date` (Paths trips), for the
   * flexible-start and long-commute insights. Live only; absent on recorded data.
   */
  ptAt?(e: Employee, site: Site, date: IsoDate): Promise<RoutingFile['ptAt'][string]>;
}

/** The source cannot answer: no network (recorded only) or the live service failed. */
export class SourceUnavailable extends Error {
  constructor(
    readonly why: 'offline' | 'error',
    message: string,
  ) {
    super(message);
  }
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export function km(a: LatLon, b: LatLon): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Addresses of the demo staff list: an exact match gives the recorded point, a known town its centre. */
export function recordedGeocoder(fx: Fixtures): Geocoder {
  const byAddress = new Map<string, { location: LatLon; quality: GeocodeQuality; label: string }>();
  const towns = new Map<string, { lat: number; lon: number; n: number; label: string }>();
  for (const e of fx.employees.employees) {
    const h = e.home;
    if (!h.location) continue;
    const label = `${h.address}, ${h.postcode} ${h.town}`;
    if (h.quality === 'exact' || h.quality === 'street') byAddress.set(norm(`${h.address} ${h.postcode}`), { location: h.location, quality: h.quality, label });
    for (const k of [norm(h.postcode), norm(h.town)]) {
      if (!k) continue;
      const t = towns.get(k) ?? { lat: 0, lon: 0, n: 0, label: `${h.postcode} ${h.town}` };
      t.lat += h.location.lat;
      t.lon += h.location.lon;
      t.n++;
      towns.set(k, t);
    }
  }
  return {
    kind: 'recorded',
    async geocode(q) {
      const hit = byAddress.get(norm(`${q.address} ${q.postcode}`));
      if (hit) return { location: hit.location, quality: hit.quality, matched: hit.label, geocoder: 'swisstopo' };
      const t = towns.get(norm(q.postcode)) ?? towns.get(norm(q.town));
      if (t) return { location: { lat: Math.round((t.lat / t.n) * 1e5) / 1e5, lon: Math.round((t.lon / t.n) * 1e5) / 1e5 }, quality: 'locality', matched: t.label, geocoder: 'motis' };
      return { quality: 'failed', matched: null, geocoder: 'swisstopo' };
    },
  };
}

/**
 * The recorded commute of a person whose home has not moved; otherwise the recorded commute of
 * the nearest colleague going to the same site, with the distance redone (good enough offline;
 * the live source asks Prism and Pareto).
 */
export function recordedCommutes(fx: Fixtures): CommuteSource {
  const recorded = new Map(fx.commutes.records.map((r) => [`${r.employeeId}@${r.siteId}`, r]));
  const origin = new Map(fx.employees.employees.map((e) => [e.id, e.home.location]));
  const homes = fx.employees.employees.filter((e) => e.home.location).map((e) => ({ id: e.id, siteId: e.siteId, loc: e.home.location! }));
  return {
    kind: 'recorded',
    async forEmployee(e, site) {
      const loc = e.home.location;
      if (!loc) return null;
      const own = recorded.get(`${e.id}@${site.id}`);
      const was = origin.get(e.id);
      if (own && was && was.lat === loc.lat && was.lon === loc.lon) return own;
      let best: { id: string; d: number } | null = null;
      for (const h of homes) {
        if (h.siteId !== site.id || h.id === e.id) continue;
        const d = km(h.loc, loc);
        if (!best || d < best.d) best = { id: h.id, d };
      }
      const near = best && recorded.get(`${best.id}@${site.id}`);
      if (!near) return null;
      return { ...structuredClone(near), employeeId: e.id, homeKm: Math.round(km(loc, site.location) * 10) / 10 };
    },
    // Saved Paths and Pareto answers are read from the fixtures by saved.ts; nothing more offline.
    async trips() {
      throw new SourceUnavailable('offline', 'Paths is not reachable: the API runs on recorded data only');
    },
    async pareto() {
      throw new SourceUnavailable('offline', 'Pareto is not reachable: the API runs on recorded data only');
    },
  };
}

/**
 * Production (14 Dec 2026): no recorded fallback. The demo's recordings belong to Demo SA's people and
 * site ids; a real company must never get a demo person's commute. Live answers only, else none.
 */
export function noRecordings(): CommuteSource {
  return {
    kind: 'recorded',
    async forEmployee() {
      return null;
    },
    async trips() {
      throw new SourceUnavailable('offline', 'Paths is not reachable');
    },
    async pareto() {
      throw new SourceUnavailable('offline', 'Pareto is not reachable');
    },
  };
}
