/**
 * Saved Paths, Pareto and commute data (T9): what the screens show, fetched when missing, and
 * fetched again on demand.
 *
 * Where an answer comes from, first found wins:
 *   1. the store (savedTrips, savedPareto, commutes): what an earlier live fetch kept, still
 *      marked source "live" with its fetchedAt (the UI says "Fetched live <date>");
 *   2. the recorded fixtures (data/demo/trips, pareto: the six personas);
 *   3. the commute source, live when the API runs with PARKING_LIVE_API_URL; what it answers is
 *      kept in the store with fetchedAt.
 * Offline (recorded source only) a missing answer stays null; refresh() says why.
 *
 * Paths names the ends of a trip asked from a point "START" and "END": every trip answer leaves
 * here with the home and the site instead.
 */
import type { RefreshBody, RefreshResult, RefreshWhat } from '@pareto/parking/contract';
import type { CommuteRecord } from '@pareto/parking/fixtures';
import type { Employee, IsoDate, IsoDateTime } from '@pareto/parking/types';
import type { CompareResult } from '@pareto/engine/types';
import type { TripsAnswer } from '@pareto/paths/types';
import { homeLabel, nameTripEnds, withTripSpans } from '@pareto/parking';
import type { Service } from './service.js';
import type { Saver } from './routes/router.js';
import { SourceUnavailable } from './sources.js';
import { nextWorkingDay, isWorkingDay } from './util.js';

export type FreshTrips = TripsAnswer & { fetchedAt?: IsoDateTime; source: 'saved' | 'live' };
export type FreshPareto = CompareResult & { fetchedAt?: IsoDateTime; source: 'saved' | 'live' };

const ALL: RefreshWhat[] = ['commute', 'pareto', 'trips'];
/** Wall-clock time of a fetch: when the data was really asked, not the demo's frozen clock. */
const stamp = (): IsoDateTime => new Date().toISOString();

/** Outside the API's request loop (tests, scripts): write at once. */
const direct: Saver = async (writes) => writes();

/** Same data, whatever key order or fetch stamp (R5: a list refresh counts "unchanged"). */
export function sameData(a: unknown, b: unknown): boolean {
  const norm = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(norm) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x as object).filter((k) => k !== 'fetchedAt' && k !== 'source').sort().map((k) => [k, norm((x as Record<string, unknown>)[k])])) : x;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** Filled by a fetch: whether the answer differs from what was saved before (nothing saved = changed). */
type Compare = { changed?: boolean };

const ends = (svc: Service, e: Employee) => ({ from: homeLabel(e.home), to: svc.site(e.siteId).name });

/** Saved for this site and this home (any move of the pin, by any route, makes it stale). */
const fits = (s: { siteId: string; from?: { lat: number; lon: number } }, e: Employee): boolean =>
  s.siteId === e.siteId && (!s.from || (!!e.home.location && s.from.lat === e.home.location.lat && s.from.lon === e.home.location.lon));

/** Persona fixtures belong to the recorded home: once the pin moves they are someone else's trip. */
function recordedHomeHolds(svc: Service, e: Employee): boolean {
  const was = svc.fx.employees.employees.find((x) => x.id === e.id);
  const a = was?.home.location;
  const b = e.home.location;
  return !!a && !!b && a.lat === b.lat && a.lon === b.lon && was?.siteId === e.siteId;
}

async function fetchTrips(svc: Service, e: Employee, date: IsoDate, save: Saver, cmp?: Compare): Promise<FreshTrips | null> {
  const answer = await svc.opts.commutes.trips(e, svc.site(e.siteId), date);
  if (!answer) return null;
  if (cmp) {
    const was = svc.db.get('savedTrips', `${e.id}@${date}`);
    cmp.changed = !(was && fits(was, e) && sameData(was.answer, answer));
  }
  const fetchedAt = stamp();
  await save(() => svc.db.put('savedTrips', { id: `${e.id}@${date}`, employeeId: e.id, siteId: e.siteId, date, answer, fetchedAt, ...(e.home.location ? { from: e.home.location } : {}) }));
  return { ...nameTripEnds(answer, ends(svc, e)), fetchedAt, source: 'live' };
}

async function fetchPareto(svc: Service, e: Employee, save: Saver, cmp?: Compare): Promise<FreshPareto | null> {
  const result = await svc.opts.commutes.pareto(e, svc.site(e.siteId));
  if (!result) return null;
  if (cmp) {
    const was = svc.db.get('savedPareto', e.id);
    cmp.changed = !(was && fits(was, e) && sameData(was.result, result));
  }
  const fetchedAt = stamp();
  await save(() => svc.db.put('savedPareto', { id: e.id, employeeId: e.id, siteId: e.siteId, result, fetchedAt, ...(e.home.location ? { from: e.home.location } : {}) }));
  return { ...withTripSpans(result), fetchedAt, source: 'live' };
}

async function fetchCommute(svc: Service, e: Employee, save: Saver, cmp?: Compare): Promise<CommuteRecord | null> {
  const rec = await svc.opts.commutes.forEmployee(e, svc.site(e.siteId));
  if (!rec) return null;
  if (cmp) {
    const was = svc.commuteOf(e);
    cmp.changed = !(was && sameData(was, rec));
  }
  const out: CommuteRecord = { ...rec, fetchedAt: stamp(), source: svc.opts.commutes.kind === 'live' ? 'live' : 'saved' };
  await save(() => svc.db.put('commutes', out));
  return out;
}

/** Trips home to site on a date: saved, else recorded, else fetched live (and saved); null when none. */
export async function tripsFor(svc: Service, e: Employee, date: IsoDate, save: Saver = direct): Promise<FreshTrips | null> {
  const saved = svc.db.get('savedTrips', `${e.id}@${date}`);
  if (saved && fits(saved, e)) return { ...nameTripEnds(saved.answer, ends(svc, e)), fetchedAt: saved.fetchedAt, source: 'live' };
  if (e.persona && recordedHomeHolds(svc, e)) {
    const f = await svc.fx.trip(e.persona, date);
    if (f) return { ...nameTripEnds(f.answer, ends(svc, e)), fetchedAt: f.generatedAt, source: 'saved' };
  }
  if (!e.home.location) return null;
  try {
    return await fetchTrips(svc, e, date, save);
  } catch (err) {
    if (err instanceof SourceUnavailable) return null;
    throw err;
  }
}

/** Pareto's comparison: saved, else recorded, else fetched live (and saved); null when none. */
export async function paretoFor(svc: Service, e: Employee, save: Saver = direct): Promise<FreshPareto | null> {
  const saved = svc.db.get('savedPareto', e.id);
  if (saved && fits(saved, e)) return { ...withTripSpans(saved.result), fetchedAt: saved.fetchedAt, source: 'live' };
  if (e.persona && recordedHomeHolds(svc, e)) {
    const f = await svc.fx.pareto(e.persona);
    if (f) return { ...withTripSpans(f.result), fetchedAt: f.generatedAt, source: 'saved' };
  }
  if (!e.home.location) return null;
  try {
    return await fetchPareto(svc, e, save);
  } catch (err) {
    if (err instanceof SourceUnavailable) return null;
    throw err;
  }
}

/** The commute record: saved, else fetched (live, or offline the nearest colleague's); null without a location. */
export async function commuteFor(svc: Service, e: Employee, save: Saver = direct): Promise<CommuteRecord | null> {
  const saved = svc.commuteOf(e);
  if (saved) return saved;
  if (!e.home.location) return null;
  try {
    return await fetchCommute(svc, e, save);
  } catch (err) {
    if (err instanceof SourceUnavailable) return null;
    throw err;
  }
}

/** The dates trips are refreshed for by default: the demo's today (or next working day) and the one after. */
export function defaultTripDates(svc: Service): IsoDate[] {
  const first = isWorkingDay(svc.today(), svc.holidays) ? svc.today() : nextWorkingDay(svc.today(), svc.holidays);
  return [first, nextWorkingDay(first, svc.holidays)];
}

/**
 * Fetches again from the source, whatever is saved; keeps what it gets. Offline, nothing is
 * fetched and each item says "offline". T8 (address change) calls it once the desk approves.
 */
export async function refresh(svc: Service, employeeId: string, body: RefreshBody = {}, save: Saver = direct): Promise<RefreshResult> {
  const e = svc.employee(employeeId);
  const what = body.what?.length ? body.what.filter((w) => ALL.includes(w)) : ALL;
  const dates = body.dates?.length ? body.dates : defaultTripDates(svc);
  const out: RefreshResult = { employeeId: e.id, refreshed: [], unavailable: [] };
  const items: { what: RefreshWhat; date?: IsoDate }[] = what.flatMap((w): { what: RefreshWhat; date?: IsoDate }[] => (w === 'trips' ? dates.map((date) => ({ what: w, date })) : [{ what: w }]));
  // The commute first: the trips and the comparison ask from the same home.
  for (const it of items) {
    const at = it.date ? { date: it.date } : {};
    if (!e.home.location) {
      out.unavailable.push({ what: it.what, ...at, why: 'noAddress' });
      continue;
    }
    if (svc.opts.commutes.kind !== 'live') {
      out.unavailable.push({ what: it.what, ...at, why: 'offline' });
      continue;
    }
    try {
      const cmp: Compare = {};
      const got = it.what === 'commute' ? await fetchCommute(svc, e, save, cmp) : it.what === 'pareto' ? await fetchPareto(svc, e, save, cmp) : await fetchTrips(svc, e, it.date!, save, cmp);
      if (got) out.refreshed.push({ what: it.what, ...at, fetchedAt: got.fetchedAt!, source: 'live', changed: cmp.changed !== false });
      else out.unavailable.push({ what: it.what, ...at, why: 'error', message: it.what === 'trips' ? 'Paths found no trip' : 'No answer' });
    } catch (err) {
      if (!(err instanceof SourceUnavailable)) throw err;
      out.unavailable.push({ what: it.what, ...at, why: err.why, message: err.message });
    }
  }
  if (out.refreshed.length) out.changed = out.refreshed.some((x) => x.changed !== false);
  return out;
}

/** The home moved: saved trips and comparisons were from the old one. */
export function forgetSaved(svc: Service, employeeId: string): void {
  for (const t of svc.db.all('savedTrips').filter((x) => x.employeeId === employeeId)) svc.db.remove('savedTrips', t.id);
  if (svc.db.get('savedPareto', employeeId)) svc.db.remove('savedPareto', employeeId);
}

/** Runs `fn` over `items`, `limit` at a time, answers in the items' order. */
export async function inBatches<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
