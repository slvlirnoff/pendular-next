/**
 * The live sources (T9): the PathWorks API that runs Pareto, Paths and Prism (apps/api, on
 * Cyprien's machine at http://127.0.0.1:8787, MOTIS behind it). Asked the way data/demo/record.ts
 * asks it, so a live answer has the shape of a recorded one:
 *
 *   Pareto  POST /api/compare          the yearly comparison, and the commute figures from it
 *   Paths   GET  /api/paths/trips      trips home to site on a date, arriving by the start
 *   Prism   POST /api/prisme/locate    where an address is (the live geocoder)
 *
 * Only fetch here (no Node API), so mock mode could use it too. Turned on in server.ts by
 * PARKING_LIVE_API_URL. What Pareto does not give (bike climb, first PT arrival, the PT last leg)
 * comes from the fallback source (recorded: the person's own record, else the nearest colleague's).
 */
import type { CompareResult } from '@pareto/engine/types';
import type { PathsPlace, TripFare, TripsAnswer } from '@pareto/paths/types';
import { fareTrip } from '@pareto/paths/fares';
import type { EstimateInput, PlaceSuggestion } from '@pareto/parking/contract';
import type { BusinessTripFile } from '@pareto/parking/fixtures';
import type { CommuteMode, CommuteRecord, ModeFigures, PtAt, RoutingFile } from '@pareto/parking/fixtures';
import type { Employee, GeocodeQuality, LatLon, Site } from '@pareto/parking/types';
import { toMin } from '@pareto/parking/dates';
import { parkRailsOf, ptPassOf, ptWindowOf, type ParetoOptionLike } from '@pareto/parking';
import { type CommuteSource, type Geocoder, type GeocodeResult, SourceUnavailable, FAR_FROM_TOWN_KM, km } from './sources.js';
import { inBatches } from './saved.js';

export type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export interface LiveOptions {
  /** The PathWorks API, e.g. http://127.0.0.1:8787 */
  apiUrl: string;
  fetch?: FetchFn;
  /** Per call; Pareto takes a few seconds. Default 30 s. */
  timeoutMs?: number;
}

/** Pareto adds a search for a space near the site; a driver here parks in the company car park. */
export const OWN_SPACE_MIN = 3;

const hhmm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;
const r1 = (x: number): number => Math.round(x * 10) / 10;

/** The 30 minutes before the person starts (shift staff 15 minutes earlier), as record.ts. */
export function arrivalOf(e: Employee): { from: string; to: string } {
  const s = toMin(e.workPattern.start);
  const by = e.workPattern.shiftId ? s - 15 : s;
  return { from: hhmm(by - 30), to: hhmm(by) };
}

/** Vaud residents get the canton's fares; by postcode, roughly (as record.ts). */
const vaud = (pc: string): boolean => {
  const n = Number(pc);
  return (n >= 1000 && n < 1200) || (n >= 1260 && n < 1300) || (n >= 1300 && n < 1470) || (n >= 1510 && n < 1530) || (n >= 1580 && n < 1600) || (n >= 1800 && n < 1870);
};

export function compareRequest(e: Employee, site: Site): unknown {
  return {
    home: { ...e.home.location!, label: `${e.home.address}, ${e.home.town}` },
    work: { ...site.location, label: site.name ?? site.id },
    arrival: arrivalOf(e),
    pattern: { weekdays: e.workPattern.weekdays },
    traveller: { ageGroup: 'adult', vaudResident: vaud(e.home.postcode) },
    car: { costPerKm: 0.74, parkingAtWorkPerMonth: 0 },
  };
}

interface Opt {
  id: string;
  kind: string;
  durationMin: number;
  changes: number;
  kmByMode: Record<string, number>;
  cost: { yearly: number };
  co2KgPerYear: number;
  itinerary: { durationMin?: number; legs: { mode: string; to: { name: string; lat: number; lon: number }; durationMin: number; geometry?: [number, number][] }[] };
}

const figures = (o: Opt): ModeFigures => ({
  minutes: o.durationMin,
  changes: o.changes,
  km: r1(Object.values(o.kmByMode).reduce((s, x) => s + x, 0)),
  yearlyChf: Math.round(o.cost.yearly),
  co2KgPerYear: Math.round(o.co2KgPerYear),
});
const best = (opts: Opt[], kind: string): Opt | undefined => opts.filter((o) => o.kind === kind).sort((a, b) => a.durationMin - b.durationMin)[0];

/** The car options with the company car park instead of Pareto's search for a space. */
export function ownSpace(result: CompareResult): CompareResult {
  const search = (result.stamp as { car?: { parkingMin?: number } }).car?.parkingMin ?? 0;
  const out = structuredClone(result);
  for (const o of out.options as unknown as Opt[]) {
    if (o.kind !== 'car') continue;
    o.durationMin = Math.max(1, o.durationMin - search + OWN_SPACE_MIN);
    o.itinerary.durationMin = o.durationMin;
  }
  // Hours a year from the minutes shown (Pareto's formula, as withConsistentHours for recorded files).
  const trips = (out.stamp as { tripsPerYear?: number }).tripsPerYear;
  if (trips) for (const o of out.options as unknown as (Opt & { hoursPerYear: number })[]) o.hoursPerYear = Math.round((o.durationMin * trips) / 60);
  return out;
}

/** Every nth point, at most `max`, ends kept: enough for carpool matching. */
function thin(pts: [number, number][], max = 28): [number, number][] {
  const step = (pts.length - 1) / (max - 1);
  const kept = pts.length <= max ? pts : Array.from({ length: max }, (_, i) => pts[Math.round(i * step)]!);
  return kept.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
}

/** A commute record from Pareto's comparison (car already in the company car park). */
export function recordFromCompare(e: Employee, site: Site, cmp: CompareResult, rest: CommuteRecord | null): CommuteRecord {
  const opts = cmp.options as unknown as Opt[];
  const home = e.home.location!;
  const pt = best(opts, 'transit');
  const car = best(opts, 'car');
  const modes: Record<CommuteMode, ModeFigures | null> = {
    pt: pt ? figures(pt) : null,
    car: car ? figures(car) : null,
    bike: best(opts, 'bike') ? figures(best(opts, 'bike')!) : null,
    ebike: best(opts, 'ebike') ? figures(best(opts, 'ebike')!) : null,
    parkRail: best(opts, 'parkRail') ? figures(best(opts, 'parkRail')!) : null,
    walk: best(opts, 'walk') ? figures(best(opts, 'walk')!) : null,
  };
  const pr = best(opts, 'parkRail');
  const drive = pr?.itinerary.legs.find((l) => l.mode === 'car');
  const ptMin = modes.pt?.minutes ?? null;
  const carMin = modes.car?.minutes ?? null;
  // No PT: 9.99, as record.ts and the engine's rules expect ("PT much slower").
  const ptCarRatio = ptMin != null && carMin ? Math.round((ptMin / carMin) * 100) / 100 : 9.99;
  const up = rest?.bikeClimbM ?? 0;
  const bikeKm = modes.bike?.km ?? modes.ebike?.km ?? modes.car?.km ?? km(home, site.location);
  const carLine = (car?.itinerary.legs.flatMap((l) => l.geometry ?? []) ?? []) as [number, number][];
  return {
    employeeId: e.id,
    siteId: site.id,
    arrivalWindow: arrivalOf(e),
    homeKm: r1(km(home, site.location)),
    modes,
    ptCarRatio,
    segment: ptCarRatio < 1.6 && ptMin != null && ptMin <= 50 ? 'goodPt' : bikeKm <= 8 && up < 200 ? 'cycling' : 'noAlternative',
    firstPtArrival: pt ? (rest?.firstPtArrival ?? null) : null,
    bikeClimbM: up,
    bikeClimbHomeM: rest?.bikeClimbHomeM ?? 0,
    parkRail: drive ? { station: drive.to.name, driveMin: drive.durationMin, location: { lat: drive.to.lat, lon: drive.to.lon } } : null,
    parkRails: parkRailsOf(opts as unknown as ParetoOptionLike[]),
    ptPass: ptPassOf(opts as unknown as ParetoOptionLike[]),
    carRoute: { coordinates: carLine.length ? thin(carLine) : (rest?.carRoute.coordinates ?? []), km: modes.car?.km ?? 0, minutes: carMin ?? 0 },
    ...(rest?.hectare !== undefined ? { hectare: rest.hectare } : {}),
    ...(rest?.ptLastLeg !== undefined && pt ? { ptLastLeg: rest.ptLastLeg } : {}),
  };
}

/** The Zurich wall-clock time of an instant, "07:44". */
export function zurichClock(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

/**
 * An "arrive by" answer holds the few trips nearest the time. The recorded count (C2) is over the
 * whole counting window (07:00 to 08:00 for an 07:30 to 08:00 arrival), so ask for earlier trips
 * until the earliest reaches the window's start: the live list and its count then cover the same
 * window as the record (Cyprien, 10 Dec: "5 PT connections" against 4 trips listed). At most 3 pages.
 */
export async function coverWindow(first: TripsAnswer, w: { from: string; to: string; minutes: number }, earlier: (cursor: string) => Promise<TripsAnswer>): Promise<TripsAnswer> {
  let out = first;
  const start = toMin(w.to) - w.minutes;
  const covered = (a: TripsAnswer) => a.trips.some((t) => {
    let m = toMin(zurichClock(t.arrival));
    if (m > toMin(w.to)) m -= 1440;
    return m <= start;
  });
  for (let page = 0; page < 3 && out.earlier && out.trips.length && !covered(out); page++) {
    const more = await earlier(out.earlier);
    const seen = new Set(out.trips.map((t) => t.id));
    const trips = [...more.trips.filter((t) => !seen.has(t.id)), ...out.trips].sort((a, b) => a.arrival.localeCompare(b.arrival));
    if (trips.length === out.trips.length) break;
    out = { ...out, trips, ...(more.earlier ? { earlier: more.earlier } : { earlier: undefined }) };
  }
  return out;
}

/** Midnight in Zurich on a date, as epoch ms (CET or CEST, whichever applies). */
export function zurichMidnight(date: string): number {
  const utc = Date.parse(`${date}T00:00:00Z`);
  // The Zurich wall clock at UTC midnight is ahead by the offset of that day (1 or 2 hours).
  const wall = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' }).format(new Date(utc));
  return utc - Number(wall) * 3_600_000;
}

function client(opts: LiveOptions) {
  const f: FetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
  const base = opts.apiUrl.replace(/\/$/, '');
  const call = async <T>(path: string, init?: { method: string; body: unknown }): Promise<T> => {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), opts.timeoutMs ?? 30_000) : null;
    try {
      const r = await f(`${base}${path}`, init ? { method: init.method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body), ...(ctl ? { signal: ctl.signal } : {}) } : ctl ? { signal: ctl.signal } : undefined);
      if (!r.ok) throw new SourceUnavailable('error', `${path.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      return (await r.json()) as T;
    } catch (err) {
      if (err instanceof SourceUnavailable) throw err;
      throw new SourceUnavailable('error', `${path.split('?')[0]}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  return call;
}

/** Commutes, trips and comparisons from the live API; `fallback` fills what Pareto does not give. */
export function liveCommutes(opts: LiveOptions, fallback: CommuteSource): CommuteSource {
  const call = client(opts);
  const compare = async (e: Employee, site: Site) => ownSpace(await call<CompareResult>('/api/compare', { method: 'POST', body: compareRequest(e, site) }));
  return {
    kind: 'live',
    async forEmployee(e, site) {
      if (!e.home.location) return null;
      const [cmp, rest] = await Promise.all([compare(e, site), fallback.forEmployee(e, site).catch(() => null)]);
      return recordFromCompare(e, site, cmp, rest);
    },
    async pareto(e, site) {
      if (!e.home.location) return null;
      return compare(e, site);
    },
    async trips(e, site, date) {
      const from = e.home.location;
      if (!from) return null;
      const ask = (time: string, arriveBy: boolean, cursor?: string) =>
        call<TripsAnswer>(`/api/paths/trips?${new URLSearchParams({ from: `${from.lat},${from.lon}`, to: `${site.location.lat},${site.location.lon}`, time: `${date}T${time}`, lang: e.language, ...(arriveBy ? { arr: '1' } : {}), ...(cursor ? { cursor } : {}) })}`);
      const got = await coverWindow(await ask(arrivalOf(e).to, true), ptWindowOf({ arrivalWindow: arrivalOf(e) }), (cursor) => ask(arrivalOf(e).to, true, cursor));
      // No PT arrives in time (an early shift): the first trips of the morning, as record.ts.
      const sameDay = got.trips.filter((t) => new Date(t.departure).getTime() >= zurichMidnight(date));
      return sameDay.length || got.direct.length ? got : ask('04:00', false);
    },
    async ptAt(e, site, date) {
      const from = e.home.location;
      if (!from) return {};
      const shift = e.workPattern.shiftId ? site.shifts.find((x) => x.id === e.workPattern.shiftId) : undefined;
      const start = toMin(shift?.start ?? e.workPattern.start);
      const by = async (m: number): Promise<PtAt | null> => {
        const time = hhmm(m);
        const got = await call<TripsAnswer>(`/api/paths/trips?${new URLSearchParams({ from: `${from.lat},${from.lon}`, to: `${site.location.lat},${site.location.lon}`, time: `${date}T${time}`, lang: e.language, arr: '1' })}`);
        return ptArrivingBy(got, date, time);
      };
      const out: RoutingFile['ptAt'][string] = { early: await by(start - 30), late: await by(start + 30) };
      if (start < toMin('07:30') || start > toMin('08:30')) out.at0800 = await by(toMin('08:00'));
      return out;
    },
  };
}

/**
 * R7: the PT trip of a Paths answer arriving in the 30 minutes before `by` (local): the shortest
 * of them; null when none does (as record.ts routing reads MOTIS).
 */
export function ptArrivingBy(a: TripsAnswer, date: string, by: string): PtAt | null {
  const t = zurichMidnight(date) + toMin(by) * 60_000;
  const trips = a.trips
    .map((x) => ({ end: new Date(x.arrival).getTime(), min: x.durationMin, changes: x.changes }))
    .filter((x) => x.end <= t && t - x.end <= 30 * 60_000)
    .sort((p, q) => p.min - q.min);
  const x = trips[0];
  return x ? { minutes: Math.round(x.min), changes: x.changes, arrival: zurichClock(new Date(x.end).toISOString()) } : null;
}

/** Prism's /locate: a point for an address, or failed. */
type Located = { places: (LatLon | null)[]; quality?: (GeocodeQuality | null)[] };

/**
 * B2 (Y16): the quality /locate gives (house number = exact) when it says, else street; and a
 * match far from the centre of its postcode's town is flagged (`farFromTownKm`).
 */
function resultOf(q: { address: string }, p: LatLon, quality: GeocodeQuality | null | undefined, text: string, town: LatLon | null | undefined): GeocodeResult {
  const qual: GeocodeQuality = q.address ? (quality === 'exact' || quality === 'street' ? quality : quality === 'locality' ? 'locality' : 'street') : 'locality';
  const far = town && qual !== 'locality' ? km(p, town) : 0;
  return { location: p, quality: qual, matched: text, geocoder: 'motis', ...(far > FAR_FROM_TOWN_KM ? { farFromTownKm: Math.round(far * 10) / 10 } : {}) };
}

export function liveGeocoder(opts: LiveOptions, fallback?: Geocoder): Geocoder {
  const call = client(opts);
  const townText = (q: { postcode: string; town: string }) => `${q.postcode} ${q.town}`.trim();
  return {
    kind: 'live',
    async geocode(q) {
      const text = [q.address, townText(q)].filter(Boolean).join(', ');
      try {
        const rows = q.address && townText(q) ? [text, townText(q)] : [text];
        const r = await call<Located>('/api/prisme/locate', { method: 'POST', body: { rows } });
        const p = r.places[0];
        if (p) return resultOf(q, p, r.quality?.[0], text, rows.length > 1 ? r.places[1] : null);
      } catch (err) {
        if (!fallback) throw err;
      }
      return fallback ? fallback.geocode(q) : { quality: 'failed', matched: null, geocoder: 'motis' };
    },
    // An upload: 100 rows a call (as Prism's own list upload), two calls at a time; rows /locate
    // does not place, or a call that fails, go to the fallback one by one. The towns of the list
    // are located once each, to flag addresses found far from their town.
    async geocodeMany(qs, tick) {
      const texts = qs.map((q) => [q.address, townText(q)].filter(Boolean).join(', '));
      const towns = [...new Set(qs.filter((q) => q.address && townText(q)).map(townText))];
      const townAt = new Map<string, LatLon | null>();
      await inBatches(
        Array.from({ length: Math.ceil(towns.length / LOCATE_BATCH) }, (_, i) => i * LOCATE_BATCH),
        2,
        async (at) => {
          const rows = towns.slice(at, at + LOCATE_BATCH);
          const r = await call<Located>('/api/prisme/locate', { method: 'POST', body: { rows } }).catch(() => null);
          rows.forEach((t, k) => townAt.set(t, r?.places[k] ?? null));
        },
      );
      const out = new Array<GeocodeResult>(qs.length);
      const starts = Array.from({ length: Math.ceil(qs.length / LOCATE_BATCH) }, (_, i) => i * LOCATE_BATCH);
      let done = 0;
      await inBatches(starts, 2, async (at) => {
        const rows = texts.slice(at, at + LOCATE_BATCH);
        let got: Located = { places: [] };
        try {
          got = await call<Located>('/api/prisme/locate', { method: 'POST', body: { rows } });
        } catch (err) {
          if (!fallback) throw err;
        }
        for (let k = 0; k < rows.length; k++) {
          const q = qs[at + k]!;
          const p = got.places[k];
          out[at + k] = p ? resultOf(q, p, got.quality?.[k], rows[k]!, townAt.get(townText(q))) : fallback ? await fallback.geocode(q) : { quality: 'failed', matched: null, geocoder: 'motis' };
        }
        done += rows.length;
        tick?.(done);
      });
      return out;
    },
  };
}

const LOCATE_BATCH = 100;

/**
 * F6: a trip for work from the live Paths (trips out by the arrival time and back from the return
 * time, with car and bike, then NOVA fares half-fare and full per connection), in the shape of a
 * recorded `business-trips/*.json` file. Whole-trip prices only: no per-ride zones, so the pass
 * coverage is not worked out on live answers (the recording or the estimate give rides).
 */
export function liveBusinessTrips(opts: LiveOptions): (q: EstimateInput) => Promise<BusinessTripFile | null> {
  const call = client(opts);
  return async (q) => {
    const ask = (from: LatLon, to: LatLon, time: string, arriveBy: boolean) =>
      call<TripsAnswer>(`/api/paths/trips?${new URLSearchParams({ from: `${from.lat},${from.lon}`, to: `${to.lat},${to.lon}`, time: `${q.date}T${time}`, lang: 'fr', ...(arriveBy ? { arr: '1' } : {}) })}`);
    const out = await ask(q.from.location, q.to.location, q.time, q.arriveBy);
    const back = q.returnAt ? await ask(q.to.location, q.from.location, q.returnAt, false).catch(() => undefined) : undefined;
    const all = [...out.trips, ...(back?.trips ?? [])];
    const asked = all.map((t) => ({ trip: t, fare: fareTrip(t) })).filter((x): x is { trip: (typeof all)[number]; fare: NonNullable<ReturnType<typeof fareTrip>> } => !!x.fare);
    const price = async (halfFare: boolean) => {
      const out: Record<string, TripFare | null> = {};
      for (let i = 0; i < asked.length; i += 12) Object.assign(out, await call<Record<string, TripFare | null>>('/api/paths/fares', { method: 'POST', body: { trips: asked.slice(i, i + 12).map((x) => x.fare), halfFare } }).catch(() => ({})));
      return out;
    };
    const [half, full] = await Promise.all([price(true), price(false)]);
    const fares: BusinessTripFile['fares'] = {};
    for (const { trip, fare } of asked) {
      const h = half[fare.id];
      const f = full[fare.id];
      if (h || f) fares[trip.id] = { ...(h ? { halfFare: h } : {}), ...(f ? { full: f } : {}) };
    }
    return {
      source: 'recorded',
      generatedAt: new Date().toISOString(),
      generator: 'apps/parking-api/src/live.ts liveBusinessTrips',
      fromId: q.fromId,
      placeId: q.to.id,
      date: q.date,
      query: { from: q.from.location, to: q.to.location, time: q.time, arriveBy: q.arriveBy, ...(q.returnAt ? { returnAt: q.returnAt } : {}) },
      out,
      ...(back ? { back } : {}),
      fares,
    };
  };
}

/**
 * Place search as you type from the live Paths (MOTIS geocoder, as the Paths planner asks it):
 * stops with what calls there, addresses and named places, nearest to `near` first.
 */
export function livePlaces(opts: LiveOptions): (q: string, near: LatLon | null, lang?: string) => Promise<PlaceSuggestion[]> {
  const call = client(opts);
  return async (q, near, lang) => {
    const got = await call<PathsPlace[]>(`/api/paths/places?${new URLSearchParams({ q, lang: lang && ['fr', 'en', 'de', 'it'].includes(lang) ? lang : 'fr', ...(near ? { near: `${near.lat},${near.lon}` } : {}) })}`);
    return got.map((p) => suggestionOf(p));
  };
}

/** A Paths place as the parking place search shows it. */
export function suggestionOf(p: PathsPlace): PlaceSuggestion {
  const kind = p.kind === 'point' ? 'place' : p.kind;
  // "1003 Lausanne" -> "Lausanne"; a stop's detail is often its town already.
  const town = (p.detail ?? '').split(',').pop()?.trim().replace(/^\d{4}\s*/, '') ?? '';
  const label = p.kind === 'address' && p.detail ? `${p.name}, ${p.detail}` : p.name;
  return { label, town, location: { lat: p.lat, lon: p.lon }, kind, ...(p.detail ? { detail: p.detail } : {}), ...(p.modes?.length ? { modes: p.modes } : {}) };
}
