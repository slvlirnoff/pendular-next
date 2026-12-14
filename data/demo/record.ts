/**
 * Records the demo's commute figures from the live stack, in the shapes of
 * packages/parking/src/fixtures.ts, flagged "source": "recorded".
 *
 *   pnpm tsx data/demo/record.ts commutes [--parallel 3] [--only E-0001,E-0002 [--merge]]
 *   pnpm tsx data/demo/record.ts pt-home      # adds the way home after the end of the day to commutes.json
 *   pnpm tsx data/demo/record.ts personas     # after commutes: each persona's story holds
 *   pnpm tsx data/demo/record.ts trips        # Paths trips of the six personas on the demo dates
 *   pnpm tsx data/demo/record.ts pareto       # Pareto comparisons of the six personas
 *   pnpm tsx data/demo/record.ts hectares     # Prism's field of each site [--radius 15]; also the whole field, prism-<site>.json.gz
 *   DEMO_DIR=data/demo/companies/<id>/fixtures pnpm tsx data/demo/record.ts commutes   # another demo company
 *
 * commutes: one Pareto comparison per employee (POST /api/compare on API_URL, default
 * http://127.0.0.1:8787), home to their site, arriving in their own window (the 30 minutes before
 * they start; shift staff 15 minutes earlier, as synth.ts does), on the comparison's reference
 * day. From it: PT (the fastest PT option), car, bike, e-bike, walk and P+Rail, each with
 * minutes, changes, km, yearly cost and CO2. A car parks in the company's car park: Pareto's
 * search for a space near the site is replaced by 3 minutes to the door, and parking at work
 * costs nothing here: what parking costs is what the demo decides. Then from MOTIS (MOTIS_URL, default http://127.0.0.1:8080) the
 * first PT arrival of the morning, and from Valhalla (VALHALLA_URL, default
 * http://127.0.0.1:8002) the climb of the bike route both ways. The car route is cut to under 30
 * points for carpool matching. The last mile of the PT trip (after the last train) goes in
 * ptLastLeg, with how often its bus, tram or metro runs. Employees without a location are left
 * out, as the fix queue has
 * them.
 *
 * Needs the stack of scripts/dev.sh running (MOTIS, Valhalla, the API). About 3 s a person;
 * 1,200 people take about 20 minutes with --parallel 3.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { wgs84ToLv95 } from '../../packages/reach/src/geo.js';
import { decodeEvent, encodeEvent } from '../../packages/reach/src/wire.js';
import { UNREACHED, type Field } from '../../packages/reach/src/types.js';
import type { CommuteMode, CommuteRecord, CommutesFile, CompanyFile, EmployeesFile, HectaresFile, ModeFigures, ParetoFile, PtAt, RoutingFile, TripFile } from '../../packages/parking/src/fixtures.js';
import { pickUp } from '../../packages/parking/src/insights/carpool.js';
import { DEMO_DATES } from '../../packages/parking/src/fixtures.js';
import { siteAccessOf } from '../../packages/parking/src/config.js';
import { toMin } from '../../packages/parking/src/engine/dates.js';
import { withTripSpans } from '../../packages/parking/src/trips.js';
import { PT_WINDOW_MIN, ptWindowOf } from '../../packages/parking/src/ptFrequency.js';
import { parkRailsOf, ptPassOf, type ParetoOptionLike } from '../../packages/parking/src/paretoOptions.js';
import type { Employee, LatLon } from '../../packages/parking/src/types.js';
import { serialize } from './synth.js';

// DEMO_DIR: another demo company's fixtures (data/demo/companies/<id>/fixtures); default Demo SA.
const HERE = process.env.DEMO_DIR ? resolve(process.env.DEMO_DIR) : import.meta.dirname;
const API = process.env.API_URL ?? 'http://127.0.0.1:8787';
const MOTIS = process.env.MOTIS_URL ?? 'http://127.0.0.1:8080';
const VALHALLA = process.env.VALHALLA_URL ?? 'http://127.0.0.1:8002';
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? '');
};
const PARALLEL = Number(arg('parallel') ?? 3);
/** pt-home through the Paths API instead of MOTIS (`--via paths`). */
const VIA_PATHS = arg('via') === 'paths';
const ONLY = arg('only')?.split(',');
const MERGE = process.argv.includes('--merge') && !!ONLY;

const company = JSON.parse(readFileSync(resolve(HERE, 'company.json'), 'utf8')) as CompanyFile;
const staff = JSON.parse(readFileSync(resolve(HERE, 'employees.json'), 'utf8')) as EmployeesFile;
const siteOf = new Map(company.sites.map((s) => [s.id, s]));

const hhmm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;
const r1 = (x: number): number => Math.round(x * 10) / 10;
const km = (a: LatLon, b: LatLon): number => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos((a.lat * Math.PI) / 180));

function arrivalOf(emp: Employee): { from: string; to: string } {
  const s = toMin(emp.workPattern.start);
  const by = emp.workPattern.shiftId ? s - 15 : s;
  return { from: hhmm(by - 30), to: hhmm(by) };
}

/** Vaud residents get the canton's fares; by postcode, roughly. */
const vaud = (pc: string): boolean => {
  const n = Number(pc);
  return (n >= 1000 && n < 1200) || (n >= 1260 && n < 1300) || (n >= 1300 && n < 1470) || (n >= 1510 && n < 1530) || (n >= 1580 && n < 1600) || (n >= 1800 && n < 1870);
};

// --- the comparison, as the API answers it -----------------------------------------------------
interface Leg { mode: string; from: { name: string; lat: number; lon: number; stopId?: string }; to: { name: string; lat: number; lon: number; stopId?: string }; departure: string; arrival: string; durationMin: number; distanceM?: number; line?: { name: string }; geometry?: [number, number][] }
interface Option { kind: string; title: string; durationMin: number; changes: number; kmByMode: Record<string, number>; cost: { yearly: number }; co2KgPerYear: number; itinerary: { legs: Leg[] } }
interface Compare { options: Option[]; leftOut: { kind: string; code: string; durationMin?: number }[]; stamp: { rules: { referenceDate: string }; data: Record<string, string>; car: { parkingMin: number }; tripsPerYear: number } }

async function post<T>(url: string, body: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) return (await r.json()) as T;
    if (attempt >= 2) throw new Error(`${url}: ${r.status} ${await r.text()}`);
    await new Promise((ok) => setTimeout(ok, 2000));
  }
}

const figures = (o: Option): ModeFigures => ({
  minutes: o.durationMin,
  changes: o.changes,
  km: r1(Object.values(o.kmByMode).reduce((s, x) => s + x, 0)),
  yearlyChf: Math.round(o.cost.yearly),
  co2KgPerYear: Math.round(o.co2KgPerYear),
});
/**
 * Pareto adds the time to find a space near the site (15 min in a city centre). A driver in the
 * demo parks in the company's own car park: OWN_SPACE_MIN from the car to the door instead.
 */
const OWN_SPACE_MIN = 3;
const ownSpace = (f: ModeFigures, searchMin: number): ModeFigures => ({ ...f, minutes: Math.max(1, f.minutes - searchMin + OWN_SPACE_MIN) });
const best = (opts: Option[], kind: string): Option | undefined => opts.filter((o) => o.kind === kind).sort((a, b) => a.durationMin - b.durationMin)[0];

/** Douglas-Peucker in degrees, then at most `max` points. */
function simplify(pts: [number, number][], max = 28): [number, number][] {
  if (pts.length <= 2) return pts;
  let tol = 0.0002;
  let out = pts;
  for (let i = 0; i < 12 && (out.length > max || i === 0); i++, tol *= 1.8) out = dp(pts, tol);
  return out.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
}
function dp(pts: [number, number][], tol: number): [number, number][] {
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a]!, [bx, by] = pts[b]!;
    let far = -1, fd = tol;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i]!;
      const d = Math.abs((by - ay) * px - (bx - ax) * py + bx * ay - by * ax) / (Math.hypot(by - ay, bx - ax) || 1e-12);
      if (d > fd) { fd = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Metres climbed along a line, both ways, from Valhalla's heights (sampled every 30 m, steps under 8 m ignored). */
async function climb(line: [number, number][]): Promise<{ up: number; down: number } | null> {
  if (line.length < 2) return null;
  try {
    const shape = simplify(line, 400).map(([lon, lat]) => ({ lat, lon }));
    const r = await post<{ height: (number | null)[] }>(`${VALHALLA}/height`, { shape, resample_distance: 30 });
    // Terrain heights of about 30 m carry metres of noise: a climb counts once it passes 8 m.
    const HYST = 8;
    let up = 0, down = 0, ref: number | null = null;
    for (const h of r.height) {
      if (h == null) continue;
      if (ref == null) { ref = h; continue; }
      if (h - ref >= HYST) { up += h - ref; ref = h; } else if (ref - h >= HYST) { down += ref - h; ref = h; }
    }
    return { up: Math.round(up), down: Math.round(down) };
  } catch { return null; }
}

/** The earliest PT arrival at the site that morning, setting out from 04:00. */
async function firstArrival(from: LatLon, to: LatLon, date: string): Promise<string | null> {
  const t = new Date(`${date}T04:00:00+01:00`).toISOString();
  try {
    const r = await fetch(`${MOTIS}/api/v1/plan?fromPlace=${from.lat},${from.lon}&toPlace=${to.lat},${to.lon}&time=${t}&numItineraries=3&maxPreTransitTime=1500`); // a walk to the stop of up to 25 min, as Pareto allows
    const d = (await r.json()) as { itineraries?: { endTime: string; legs: { mode: string }[] }[] };
    const ends = (d.itineraries ?? []).filter((i) => i.legs.some((l) => l.mode !== 'WALK')).map((i) => new Date(i.endTime).getTime());
    if (!ends.length) return null;
    const local = new Date(Math.min(...ends) + 3600_000); // CET in January
    return `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
  } catch { return null; }
}

type LastLeg = { from: string; mode: 'walk' | 'bus' | 'tram' | 'metro' | 'rail'; minutes: number; headwayMin?: number };
const LAST_MODE: Record<string, LastLeg['mode']> = { bus: 'bus', tram: 'tram', metro: 'metro', funicular: 'metro', cableway: 'bus', boat: 'bus', rail: 'rail' };
const headways = new Map<string, Promise<number>>();
/** Searched: the 90 minutes before the arrival; a line seen once or not at all runs this rarely or less. */
const HEADWAY_WINDOW_MIN = 90;

/** How often a line runs from a stop toward the site around the arrival window: the median gap, minutes. */
function headway(stop: Leg['from'], line: string, to: LatLon, date: string, by: string): Promise<number> {
  const k = `${stop.stopId ?? stop.name}|${line}|${to.lat},${to.lon}|${by}`;
  let h = headways.get(k);
  if (!h) {
    h = (async () => {
      const t = new Date(`${date}T${by}:00+01:00`).toISOString();
      const from = `${stop.lat},${stop.lon}`; // Pareto names stops by their Didok number, MOTIS by its own ids
      try {
        const r = await fetch(`${MOTIS}/api/v1/plan?fromPlace=${encodeURIComponent(from)}&toPlace=${to.lat},${to.lon}&time=${t}&arriveBy=true&numItineraries=6&searchWindow=${HEADWAY_WINDOW_MIN * 60}`);
        const d = (await r.json()) as { itineraries?: { legs: { mode: string; routeShortName?: string; startTime: string }[] }[] };
        const deps = [...new Set((d.itineraries ?? []).flatMap((i) => i.legs.filter((l) => l.routeShortName === line).slice(0, 1).map((l) => new Date(l.startTime).getTime())))].sort((a, b) => a - b);
        if (deps.length < 2) return HEADWAY_WINDOW_MIN;
        const gaps = deps.slice(1).map((x, i) => (x - deps[i]!) / 60_000).sort((a, b) => a - b);
        return Math.round(gaps[gaps.length >> 1]!);
      } catch { return HEADWAY_WINDOW_MIN; }
    })();
    headways.set(k, h);
  }
  return h;
}

/**
 * The last mile of the PT trip (for the last-mile shuttle finder): everything after the last
 * train, from the station it leaves, to the site's door. Its mode is the vehicle taken there
 * (bus, tram, metro), or walk; minutes count the whole stretch, transfers and the final walk
 * included. A trip without a train: from where its last vehicle is boarded.
 */
async function lastLeg(o: Option, to: LatLon, date: string, by: string): Promise<LastLeg | null> {
  const legs = o.itinerary.legs;
  const transit = legs.map((l, i) => (l.mode !== 'walk' ? i : -1)).filter((i) => i >= 0);
  if (!transit.length) return null;
  const lastRail = legs.map((l) => l.mode).lastIndexOf('rail');
  const after = lastRail >= 0 ? legs.slice(lastRail + 1) : legs.slice(transit[transit.length - 1]!);
  const from = lastRail >= 0 ? legs[lastRail]!.to.name : legs[transit[transit.length - 1]!]!.from.name;
  const minutes = Math.round(after.reduce((s, l) => s + l.durationMin, 0));
  const vehicle = after.find((l) => l.mode !== 'walk');
  if (!vehicle) return { from, mode: 'walk', minutes };
  const headwayMin = vehicle.line?.name ? await headway(vehicle.from, vehicle.line.name, to, date, by) : HEADWAY_WINDOW_MIN;
  return { from, mode: LAST_MODE[vehicle.mode] ?? 'bus', minutes, headwayMin };
}

/**
 * PT arrivals at the site around the arrival window (C2): one MOTIS "arrive by" search at the
 * window's end over the counting window (`ptWindowOf`), local clock times of distinct arrivals of
 * trips that use PT (a walk alone does not count).
 */
async function ptArrivals(from: LatLon, to: LatLon, date: string, window: { from: string; to: string }): Promise<string[] | null> {
  const w = ptWindowOf({ arrivalWindow: window });
  const t = new Date(`${date}T${w.to}:00+01:00`).toISOString();
  try {
    const r = await fetch(`${MOTIS}/api/v1/plan?fromPlace=${from.lat},${from.lon}&toPlace=${to.lat},${to.lon}&time=${t}&arriveBy=true&numItineraries=12&searchWindow=${w.minutes * 60}&maxPreTransitTime=1500`);
    const d = (await r.json()) as { itineraries?: { endTime: string; legs: { mode: string }[] }[] };
    const ends = (d.itineraries ?? []).filter((i) => i.legs.some((l) => l.mode !== 'WALK')).map((i) => {
      const local = new Date(new Date(i.endTime).getTime() + 3600_000); // CET in January
      return `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
    });
    // MOTIS fills numItineraries with trips outside the search window (late evening, other days):
    // keep the arrivals in the window only, the ones ptConnectionsOf counts.
    const lo = toMin(w.from) - (toMin(w.from) > toMin(w.to) ? 1440 : 0), hi = toMin(w.to);
    const inWindow = ends.filter((x) => { let m = toMin(x); if (m > hi) m -= 1440; return m >= lo && m <= hi; });
    return [...new Set(inWindow)].sort();
  } catch { return null; }
}

/**
 * The way home (Cyprien 14 Dec): the first PT trip from the site to home leaving at or after the end
 * of the day (`end`, local), door to door. A "trip home" that leaves more than 3 hours after the end
 * or takes over twice the morning trip plus 30 min is not one (MOTIS also offers the next morning's
 * first train): null, no PT home that evening.
 */
async function ptHomeTrip(from: LatLon, to: LatLon, date: string, end: string, morningMin: number | null): Promise<CommuteRecord['ptHome']> {
  const endMs = new Date(`${date}T${end}:00+01:00`).getTime();
  if (VIA_PATHS) return ptHomeByPaths(from, to, date, end, endMs, morningMin);
  try {
    const r = await fetch(`${MOTIS}/api/v1/plan?fromPlace=${from.lat},${from.lon}&toPlace=${to.lat},${to.lon}&time=${new Date(endMs).toISOString()}&numItineraries=3&maxPostTransitTime=1500`);
    const d = (await r.json()) as { itineraries?: { startTime: string; endTime: string; transfers?: number; legs: { mode: string }[] }[] };
    const longest = (morningMin ?? 90) * 2 + 30;
    const trips = (d.itineraries ?? [])
      .filter((i) => i.legs.some((l) => l.mode !== 'WALK'))
      .map((i) => ({ dep: new Date(i.startTime).getTime(), min: Math.round((new Date(i.endTime).getTime() - new Date(i.startTime).getTime()) / 60_000), changes: i.transfers ?? Math.max(0, i.legs.filter((l) => l.mode !== 'WALK').length - 1) }))
      .filter((x) => x.dep >= endMs && x.dep - endMs <= 3 * 3600_000 && x.min <= longest)
      .sort((a, b) => a.dep - b.dep);
    const t = trips[0];
    if (!t) return null;
    const local = new Date(t.dep + 3600_000); // CET in January
    return { departure: `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`, minutes: t.min, changes: t.changes };
  } catch { return undefined; }
}

/**
 * The same search through Paths (`--via paths`): a departure search on `${API}/api/paths/trips`, so
 * the record step needs only the public PathWorks API (e.g. API_URL=https://paths.pathworkstech.ch
 * from a cloud session), not MOTIS itself. Same rules as above.
 */
async function ptHomeByPaths(from: LatLon, to: LatLon, date: string, end: string, endMs: number, morningMin: number | null): Promise<CommuteRecord['ptHome']> {
  try {
    const q = new URLSearchParams({ from: `${from.lat},${from.lon}`, to: `${to.lat},${to.lon}`, time: `${date}T${end}`, lang: 'fr' });
    const r = await fetch(`${API}/api/paths/trips?${q}`);
    if (!r.ok) return undefined;
    const d = (await r.json()) as { trips?: { departure: string; durationMin: number; changes: number }[] };
    const longest = (morningMin ?? 90) * 2 + 30;
    const t = (d.trips ?? [])
      .map((x) => ({ dep: new Date(x.departure).getTime(), min: x.durationMin, changes: x.changes }))
      .filter((x) => x.dep >= endMs && x.dep - endMs <= 3 * 3600_000 && x.min <= longest)
      .sort((a, b) => a.dep - b.dep)[0];
    if (!t) return null;
    const local = new Date(t.dep + 3600_000); // CET in January
    return { departure: `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`, minutes: t.min, changes: t.changes };
  } catch { return undefined; }
}

/** The end of the day: the shift's end for shift staff, else the usual departure. */
function endOfDay(emp: Employee): string {
  const sh = emp.workPattern.shiftId ? siteOf.get(emp.siteId)?.shifts.find((x) => x.id === emp.workPattern.shiftId) : undefined;
  return sh?.end ?? emp.workPattern.end;
}

let refDate = '2027-01-19';
let dataStamp: Record<string, string> = {};

function compareRequest(emp: Employee): unknown {
  const site = siteOf.get(emp.siteId)!;
  return {
    home: { ...emp.home.location!, label: `${emp.home.address}, ${emp.home.town}` },
    work: { ...site.location, label: site.name ?? site.id },
    arrival: arrivalOf(emp),
    pattern: { weekdays: emp.workPattern.weekdays },
    traveller: { ageGroup: 'adult', vaudResident: vaud(emp.home.postcode) },
    car: { costPerKm: 0.74, parkingAtWorkPerMonth: 0 },
  };
}

async function recordOne(emp: Employee): Promise<CommuteRecord> {
  const site = siteOf.get(emp.siteId)!;
  const home = emp.home.location!;
  const arrival = arrivalOf(emp);
  const cmp = await post<Compare>(`${API}/api/compare`, compareRequest(emp));
  refDate = cmp.stamp.rules.referenceDate;
  dataStamp = cmp.stamp.data;

  const pt = best(cmp.options, 'transit');
  const car = best(cmp.options, 'car');
  const bike = best(cmp.options, 'bike');
  const ebike = best(cmp.options, 'ebike');
  const walk = best(cmp.options, 'walk');
  const pr = best(cmp.options, 'parkRail');
  const modes: Record<CommuteMode, ModeFigures | null> = {
    pt: pt ? figures(pt) : null,
    car: car ? ownSpace(figures(car), cmp.stamp.car.parkingMin) : null,
    bike: bike ? figures(bike) : null,
    ebike: ebike ? figures(ebike) : null,
    parkRail: pr ? figures(pr) : null,
    walk: walk ? figures(walk) : null,
  };

  const carLine = (car?.itinerary.legs.flatMap((l) => l.geometry ?? []) ?? []) as [number, number][];
  const cycleOpt = bike ?? ebike;
  const cycleLine = (cycleOpt?.itinerary.legs.flatMap((l) => l.geometry ?? []) ?? (carLine.length ? carLine : [])) as [number, number][];
  const [c, first, ptLastLeg, arrivals, ptHome] = await Promise.all([climb(cycleLine.length ? cycleLine : carLine), firstArrival(home, site.location, refDate), pt ? lastLeg(pt, site.location, refDate, arrival.to) : null, pt ? ptArrivals(home, site.location, refDate, arrival) : null, ptHomeTrip(site.location, home, refDate, endOfDay(emp), pt?.durationMin ?? null)]);

  let parkRail: CommuteRecord['parkRail'] = null;
  if (pr) {
    const drive = pr.itinerary.legs.find((l) => l.mode === 'car');
    if (drive) parkRail = { station: drive.to.name, driveMin: drive.durationMin, location: { lat: drive.to.lat, lon: drive.to.lon } };
  }

  const ptMin = modes.pt?.minutes ?? null;
  const carMin = modes.car?.minutes ?? null;
  const ptCarRatio = ptMin != null && carMin ? Math.round((ptMin / carMin) * 100) / 100 : 9.99;
  const bikeKm = modes.bike?.km ?? modes.ebike?.km ?? modes.car?.km ?? km(home, site.location);
  const up = c?.up ?? 0;
  const segment: CommuteRecord['segment'] = ptCarRatio < 1.6 && ptMin != null && ptMin <= 50 ? 'goodPt' : bikeKm <= 8 && up < 200 ? 'cycling' : 'noAlternative';
  const { e, n } = wgs84ToLv95(home.lat, home.lon);

  return {
    employeeId: emp.id,
    siteId: emp.siteId,
    arrivalWindow: arrival,
    homeKm: r1(km(home, site.location)),
    modes,
    ptCarRatio,
    segment,
    firstPtArrival: first,
    ...(ptHome !== undefined ? { ptHome } : {}),
    bikeClimbM: up,
    bikeClimbHomeM: c?.down ?? 0,
    parkRail,
    parkRails: parkRailsOf(cmp.options as unknown as ParetoOptionLike[]),
    ptPass: ptPassOf(cmp.options as unknown as ParetoOptionLike[]),
    carRoute: { coordinates: simplify(carLine), km: modes.car?.km ?? 0, minutes: carMin ?? 0 },
    hectare: Math.floor(e / 100) * 100000 + Math.floor(n / 100),
    ptLastLeg,
    ...(arrivals ? { ptArrivals: arrivals } : {}),
  } as CommuteRecord;
}

async function commutes(): Promise<void> {
  const people = staff.employees.filter((e) => e.home.location && (!ONLY || ONLY.includes(e.id)));
  const records: (CommuteRecord | null)[] = new Array(people.length).fill(null);
  const failed: string[] = [];
  let next = 0, done = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < people.length) {
      const i = next++;
      try { records[i] = await recordOne(people[i]!); } catch (err) { failed.push(`${people[i]!.id}: ${(err as Error).message.slice(0, 200)}`); }
      if (++done % 50 === 0) console.log(`${done} / ${people.length}, ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  }));
  const file: CommutesFile = {
    source: 'recorded',
    generatedAt: new Date().toISOString(),
    generator: 'data/demo/record.ts commutes',
    notes: `Pareto comparisons from the live stack: ${Object.entries(dataStamp).map(([k, v]) => `${k} ${v}`).join('; ')}. Cars park in the company car park: ${OWN_SPACE_MIN} min to the door instead of Pareto's 15 min search, no parking cost.`,
    timetableYear: Number(refDate.slice(0, 4)),
    referenceDate: refDate,
    records: records.filter((r): r is CommuteRecord => r !== null),
  };
  if (MERGE) {
    // Only the people asked for are recorded again, into the file as it is.
    const old = JSON.parse(readFileSync(resolve(HERE, 'commutes.json'), 'utf8')) as CommutesFile;
    const fresh = new Map(file.records.map((r) => [r.employeeId, r]));
    file.records = old.records.map((r) => fresh.get(r.employeeId) ?? r);
    file.generatedAt = old.generatedAt;
  }
  const path = resolve(HERE, ONLY && !MERGE ? 'commutes.partial.json' : 'commutes.json');
  writeFileSync(path, serialize('commutes.json', file));
  const seg = file.records.reduce<Record<string, number>>((m, r) => ((m[r.segment] = (m[r.segment] ?? 0) + 1), m), {});
  console.log(`${file.records.length} records -> ${path} in ${Math.round((Date.now() - t0) / 1000)} s; segments ${JSON.stringify(seg)}; ${failed.length} failed`);
  for (const f of failed) console.log(`  failed ${f}`);
}

// --- personas: each must tell its story on the recorded figures --------------------------------
type Story = (r: CommuteRecord, e: Employee) => boolean;
const shiftGap = (r: CommuteRecord, e: Employee): number => (r.firstPtArrival ? toMin(r.firstPtArrival) - (toMin(e.workPattern.start) - 15) : 999);
/** What each persona has to show (spec, demo story), against the demo offers of company.json. */
const STORIES: Record<string, { says: string; ok: Story }> = {
  badPt: { says: 'out of town (8 km or more), PT at least 1.6 times the car, car 40 min or less', ok: (r) => r.homeKm >= 8 && r.modes.pt != null && r.ptCarRatio >= 1.6 && (r.modes.car?.minutes ?? 99) <= 40 },
  // Refused a permit (PT under 1.3 times the car), takes the PT subsidy: the finder "could switch" lists her.
  couldSwitch: { says: '5 km or more, PT under 1.3 times the car, 45 min or less, at most one change', ok: (r) => r.homeKm >= 5 && r.ptCarRatio < 1.3 && (r.modes.pt?.minutes ?? 99) <= 45 && (r.modes.pt?.changes ?? 9) <= 1 },
  reducedMobility: { says: 'well outside the permit\'s 3 km zone: 4 to 15 km', ok: (r) => r.homeKm >= 4 && r.homeKm <= 15 },
  earlyShift: { says: 'first PT arrival later than 15 min before the shift, car 45 min or less', ok: (r, e) => shiftGap(r, e) > 0 && (r.modes.car?.minutes ?? 99) <= 45 },
  // Eligible through the carpool offer; with PT this bad they drive, so the crew finder sees them.
  carpool: { says: 'no PT alternative (segment), car 45 min or less', ok: (r) => r.segment === 'noAlternative' && (r.modes.car?.minutes ?? 99) <= 45 },
  cyclist: { says: 'bike 25 min or less, climb under 150 m', ok: (r) => (r.modes.bike?.minutes ?? 99) <= 25 && r.bikeClimbM < 150 },
};

/**
 * A persona whose recorded figures do not tell its story takes the home of a colleague whose
 * figures do (same site, same hours, an exact address), and the colleague takes theirs: nobody
 * changes name, id or job, only where two people live. Both are recorded again.
 */
/** Paths finds PT trips from this home for the person's hours (the employee app shows them). */
async function pathsFinds(home: Employee, as: Employee = home): Promise<boolean> {
  const site = siteOf.get(as.siteId)!;
  const l = home.home.location!;
  const by = arrivalOf(as).to;
  const q = new URLSearchParams({ from: `${l.lat},${l.lon}`, to: `${site.location.lat},${site.location.lon}`, time: `${DEMO_DATES[0]}T${by}`, arr: '1' });
  const r = await fetch(`${API}/api/paths/trips?${q}`);
  const first = await fetch(`${API}/api/paths/trips?${new URLSearchParams({ ...Object.fromEntries(q), time: `${DEMO_DATES[0]}T04:00`, arr: '0' })}`);
  return r.ok && first.ok && ((await r.json()) as { trips: unknown[] }).trips.length + ((await first.json()) as { trips: unknown[] }).trips.length > 0;
}

const far = (a: Employee, b: Employee): number => (a.home.location && b.home.location ? km(a.home.location, b.home.location) : 999);

/**
 * The carpool persona and her declared partner move together: to the homes of two colleagues
 * (same site and hours) who live within 2 km of each other and both tell the story.
 */
async function carpoolPair(emp: Employee, story: { says: string; ok: Story }, rec: Map<string, CommuteRecord>, byId: Map<string, Employee>, taken: Set<string>): Promise<boolean> {
  const partner = byId.get(emp.declared.carpoolPartnerIds?.[0] ?? '');
  const pr = partner && rec.get(partner.id);
  if (partner && pr && story.ok(pr, partner)) { console.log(`carpool ${emp.id}: does NOT hold, her partner does: check by hand`); return false; }
  const same = (x: Employee) => x.siteId === emp.siteId && x.workPattern.start === emp.workPattern.start && !x.workPattern.shiftId;
  const fits = staff.employees.filter((x) => !taken.has(x.id) && x.home.quality === 'exact' && same(x) && rec.has(x.id) && story.ok(rec.get(x.id)!, x));
  let bestPair: [Employee, Employee] | null = null, bestD = Infinity;
  for (const a of fits) for (const b of fits) {
    if (a.id >= b.id || far(a, b) > 2) continue;
    const d = far(a, emp) + far(b, emp);
    if (d < bestD) { bestD = d; bestPair = [a, b]; }
  }
  if (!bestPair || !partner) { console.log(`carpool ${emp.id}: does NOT hold and no pair of colleagues fits (${story.says})`); return false; }
  const [a, b] = bestPair;
  console.log(`carpool ${emp.id} and ${partner.id}: move from ${emp.home.town} to ${a.home.address}, ${a.home.town} and ${b.home.address}, ${b.home.town} (from ${a.id} and ${b.id}, who move the other way)`);
  [emp.home, a.home] = [a.home, emp.home];
  [partner.home, b.home] = [b.home, partner.home];
  for (const x of [emp, partner, a, b]) { taken.add(x.id); rec.set(x.id, await recordOne(x)); }
  return true;
}

async function personas(): Promise<void> {
  const path = resolve(HERE, 'commutes.json');
  const file = JSON.parse(readFileSync(path, 'utf8')) as CommutesFile;
  const rec = new Map(file.records.map((r) => [r.employeeId, r]));
  const byId = new Map(staff.employees.map((e) => [e.id, e]));
  const taken = new Set<string>(Object.values(staff.personas));
  for (const e of staff.employees) for (const p of e.declared.carpoolPartnerIds ?? []) { taken.add(e.id); taken.add(p); }
  let changed = false;
  for (const [persona, id] of Object.entries(staff.personas)) {
    const emp = byId.get(id)!;
    const story = STORIES[persona]!;
    const r = rec.get(id);
    if (r && story.ok(r, emp) && (await pathsFinds(emp))) { console.log(`${persona} ${id}: holds (${story.says})`); continue; }
    if (persona === 'carpool') { changed = (await carpoolPair(emp, story, rec, byId, taken)) || changed; continue; }
    const same = (x: Employee) => x.siteId === emp.siteId && x.workPattern.start === emp.workPattern.start && (x.workPattern.shiftId ?? '') === (emp.workPattern.shiftId ?? '');
    const fits = staff.employees
      .filter((x) => !taken.has(x.id) && x.home.quality === 'exact' && same(x) && rec.has(x.id) && story.ok(rec.get(x.id)!, emp))
      // The nearest such home to the persona's own: the mockups' geography stays.
      .sort((a, b) => far(a, emp) - far(b, emp));
    let cand: Employee | undefined;
    for (const x of fits.slice(0, 60)) if (await pathsFinds(x, emp)) { cand = x; break; }
    if (!cand) { console.log(`${persona} ${id}: does NOT hold and no colleague fits (${story.says})`); continue; }
    console.log(`${persona} ${id}: moves from ${emp.home.address}, ${emp.home.town} to ${cand.home.address}, ${cand.home.town} (from ${cand.id}, who moves the other way)`);
    [emp.home, cand.home] = [cand.home, emp.home];
    taken.add(cand.id);
    for (const x of [emp, cand]) rec.set(x.id, await recordOne(x));
    changed = true;
  }
  if (!changed) return;
  file.records = file.records.map((r) => rec.get(r.employeeId)!);
  writeFileSync(path, serialize('commutes.json', file));
  writeFileSync(resolve(HERE, 'employees.json'), serialize('employees.json', { ...staff, notes: `${staff.notes ?? ''} Persona homes swapped with colleagues by data/demo/record.ts personas so each persona's recorded figures tell its story.`.trim() }));
  console.log('commutes.json and employees.json written');
}

// --- the personas' trips (Paths) and comparisons (Pareto) ----------------------------------------
const header = (generator: string, notes: string) => ({ source: 'recorded' as const, generatedAt: new Date().toISOString(), generator, notes });

/**
 * Paths, home to site, on the demo dates: arriving by the end of the person's window. When no PT
 * gets there in time (the early shift), the first trips of the morning instead, from 04:00: what
 * the person would really see, and the same first arrival as the commute record.
 */
async function trips(): Promise<void> {
  mkdirSync(resolve(HERE, 'trips'), { recursive: true });
  for (const [persona, id] of Object.entries(staff.personas)) {
    const emp = staff.employees.find((e) => e.id === id)!;
    const site = siteOf.get(emp.siteId)!;
    const from = emp.home.location!;
    const by = arrivalOf(emp).to;
    for (const date of DEMO_DATES) {
      const ask = async (time: string, arriveBy: boolean) => {
        const q = new URLSearchParams({ from: `${from.lat},${from.lon}`, to: `${site.location.lat},${site.location.lon}`, time: `${date}T${time}`, lang: emp.language, ...(arriveBy ? { arr: '1' } : {}) });
        const r = await fetch(`${API}/api/paths/trips?${q}`);
        if (!r.ok) throw new Error(`paths ${r.status} ${await r.text()}`);
        return { query: { from, to: site.location, time: `${date}T${time}`, arriveBy }, answer: (await r.json()) as TripFile['answer'] };
      };
      let got = await ask(by, true);
      const sameDay = (got.answer.trips as { departure: string }[]).filter((t) => t.departure.slice(0, 10) === date || new Date(t.departure).getTime() > new Date(`${date}T00:00:00+01:00`).getTime());
      let note = `Paths on the live stack, arriving by ${by}.`;
      if (sameDay.length === 0) {
        got = await ask('04:00', false);
        note = `Paths on the live stack: no PT arrives by ${by}; the first trips of the morning, from 04:00.`;
      }
      const file: TripFile = { ...header('data/demo/record.ts trips', note), persona: persona as TripFile['persona'], employeeId: id, date, ...got };
      writeFileSync(resolve(HERE, `trips/${persona}-${date}.json`), JSON.stringify(file, null, 2) + '\n');
      console.log(`trips/${persona}-${date}.json: ${(got.answer.trips as unknown[]).length} trips; ${note}`);
    }
  }
}

/** Pareto's comparison for each persona, as the commute record was made (car in the company car park). */
async function pareto(): Promise<void> {
  mkdirSync(resolve(HERE, 'pareto'), { recursive: true });
  for (const [persona, id] of Object.entries(staff.personas)) {
    const emp = staff.employees.find((e) => e.id === id)!;
    const result = await post<Compare & { options: (Option & { itinerary: { durationMin: number } })[] }>(`${API}/api/compare`, compareRequest(emp));
    const search = result.stamp.car.parkingMin;
    for (const o of result.options) if (o.kind === 'car') {
      o.durationMin = Math.max(1, o.durationMin - search + OWN_SPACE_MIN);
      o.itinerary.durationMin = o.durationMin;
      // Pareto's hours came from its own minutes: count them again from the new ones.
      (o as Option & { hoursPerYear?: number }).hoursPerYear = Math.round((o.durationMin * result.stamp.tripsPerYear) / 60);
    }
    // The clock times and the drive leg still carry the search: re-time them to the minutes, so
    // the trip shown, the car chip and commutes.json all say the same (R4, S-04).
    result.options = withTripSpans(result as unknown as Parameters<typeof withTripSpans>[0]).options as unknown as typeof result.options;
    const file: ParetoFile = {
      ...header('data/demo/record.ts pareto', `Pareto on the live stack. Car: ${OWN_SPACE_MIN} min from the company car park to the door instead of Pareto's ${search} min search, as in commutes.json.`),
      persona: persona as ParetoFile['persona'],
      employeeId: id,
      result: result as unknown as ParetoFile['result'],
    };
    writeFileSync(resolve(HERE, `pareto/${persona}.json`), JSON.stringify(file, null, 2) + '\n');
    console.log(`pareto/${persona}.json: ${result.options.length} options`);
  }
}

// --- Prism's field of each site, cut to what the insights map shows ---------------------------------
const HECTARE_RADIUS_KM = Number(arg('radius') ?? 15);

/**
 * Prism (POST /api/prisme/field) for each site, weekday, arriving in the site's window: every
 * inhabited hectare within HECTARE_RADIUS_KM with its door-to-door minutes by PT, car, bike, e-bike
 * and P+Rail (-1 = not reached), its fare zones and yearly pass. Car minutes count 3 minutes from
 * the company car park instead of Prism's time to park, as in commutes.json. Parks: the station car
 * parks the field uses, with the minutes they save over PT from the door (median over the hectares
 * that use them).
 */
async function hectares(): Promise<void> {
  for (const site of company.sites) {
    const t0 = Date.now();
    const r = await fetch(`${API}/api/prisme/field`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat: site.location.lat, lon: site.location.lon, dir: 'to', day: 'weekday', from: site.arrivalWindow.from, to: site.arrivalWindow.to, parkMin: siteAccessOf(company.company.config).parkMin }) });
    if (!r.ok) throw new Error(`prisme ${r.status} ${await r.text()}`);
    let field: Field | null = null;
    for (const line of (await r.text()).split('\n')) {
      if (!line.trim()) continue;
      const ev = decodeEvent(line);
      if (ev.t === 'error') throw new Error(`prisme: ${ev.message}`);
      if (ev.t === 'field') field = ev.field;
    }
    if (!field) throw new Error('prisme: no field');
    const m = field.meta;
    const t = (v: number) => (v === UNREACHED ? -1 : v);
    const keep: number[] = [];
    for (let i = 0; i < field.n; i++) {
      const e = m.e0 + (field.x[i]! + 0.5) * m.cellM, n = m.n0 + (field.y[i]! + 0.5) * m.cellM;
      if (field.res[i]! > 0 && Math.hypot(e - m.site.e, n - m.site.n) <= HECTARE_RADIUS_KM * 1000) keep.push(i);
    }
    const saves = new Map<number, number[]>();
    for (const i of keep) if (field.railAt[i]! !== 255 && field.rail[i]! !== UNREACHED) {
      const gain = (field.pt[i]! === UNREACHED ? 120 : field.pt[i]!) - field.rail[i]!;
      saves.set(field.railAt[i]!, [...(saves.get(field.railAt[i]!) ?? []), gain]);
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
    const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const file: HectaresFile = {
      ...header('data/demo/record.ts hectares', `Prism field on the live stack, ${m.date} (weekday), arriving ${m.from} to ${m.to}; car with ${OWN_SPACE_MIN} min from the company car park instead of Prism's ${m.parkMin} min to park. Pass prices: ${m.zones?.label ?? 'no fare network'}.`),
      siteId: site.id,
      arrivalWindow: site.arrivalWindow,
      cellM: 100,
      radiusKm: HECTARE_RADIUS_KM,
      e: keep.map((i) => m.e0 + (field.x[i]! + 0.5) * m.cellM),
      n: keep.map((i) => m.n0 + (field.y[i]! + 0.5) * m.cellM),
      residents: keep.map((i) => field.res[i]!),
      pt: keep.map((i) => t(field.pt[i]!)),
      car: keep.map((i) => (field.car[i]! === UNREACHED ? -1 : Math.max(1, field.car[i]! - m.parkMin + OWN_SPACE_MIN))),
      bike: keep.map((i) => t(field.bike[i]!)),
      ebike: keep.map((i) => t(field.ebike[i]!)),
      parkRail: keep.map((i) => t(field.rail[i]!)),
      zones: keep.map((i) => (field.zones[i]! === UNREACHED ? -1 : field.zones[i]!)),
      passChf: keep.map((i) => (field.zones[i]! === UNREACHED || field.zones[i]! === 0 ? -1 : (m.zones?.yearly[field.zones[i]!] ?? -1))),
      parks: [...saves.entries()].sort(([a], [b]) => a - b).map(([at, gains]) => {
        const p = field.railParks[at]!;
        return { id: `prail-${slug(p.name)}`, name: p.name, lat: p.lat, lon: p.lon, kind: 'parkRail' as const, ...(p.capacity != null ? { spaces: p.capacity } : {}), savesMin: Math.max(0, median(gains)) };
      }),
    };
    writeFileSync(resolve(HERE, `hectares-${site.id}.json`), JSON.stringify(file) + '\n');
    // The whole field as Prism has it (every hectare, every layer), for the climate report's
    // site access pages drawn the way Prism's report draws them (@pareto/reach stats).
    const whole = { ...header('data/demo/record.ts hectares', `Prism field on the live stack, ${m.date} (weekday), arriving ${m.from} to ${m.to}; Prism's own times (car with ${m.parkMin} min to park).`), siteId: site.id, wire: encodeEvent({ t: 'field', field }) };
    writeFileSync(resolve(HERE, `prism-${site.id}.json.gz`), gzipSync(JSON.stringify(whole) + '\n', { level: 9 }));
    console.log(`hectares-${site.id}.json: ${keep.length} hectares, ${file.parks.length} station car parks, ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}

/**
 * Adds `ptArrivals` (C2) to the records of commutes.json without recording them again: one MOTIS
 * search per person with a PT trip. `--only` limits it to some people.
 */
async function ptArrivalsOnly(): Promise<void> {
  const path = resolve(HERE, 'commutes.json');
  const file = JSON.parse(readFileSync(path, 'utf8')) as CommutesFile;
  const byId = new Map(staff.employees.map((e) => [e.id, e]));
  const todo = file.records.filter((r) => r.modes.pt && (!ONLY || ONLY.includes(r.employeeId)) && byId.get(r.employeeId)?.home.location);
  let next = 0, done = 0, missed = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < todo.length) {
      const r = todo[next++]!;
      const e = byId.get(r.employeeId)!;
      const a = await ptArrivals(e.home.location!, siteOf.get(r.siteId)!.location, file.referenceDate, r.arrivalWindow);
      if (a) r.ptArrivals = a; else missed++;
      if (++done % 50 === 0) console.log(`${done} / ${todo.length}, ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  }));
  writeFileSync(path, serialize('commutes.json', { ...file, notes: `${file.notes ?? ''} ptArrivals: MOTIS arrive-by search over the arrival window (at least ${PT_WINDOW_MIN} min), ${new Date().toISOString().slice(0, 10)}.`.trim() }));
  console.log(`commutes.json: ptArrivals for ${todo.length - missed} of ${todo.length} records`);
}

/**
 * Adds `ptHome` (the way home after the end of the day, Cyprien 14 Dec) to the records of
 * commutes.json without recording them again: one MOTIS search per person (`--via paths`: one Paths
 * search, for a cloud session with only the public API). `--only` limits it.
 */
async function ptHomeOnly(): Promise<void> {
  const path = resolve(HERE, 'commutes.json');
  const file = JSON.parse(readFileSync(path, 'utf8')) as CommutesFile;
  const byId = new Map(staff.employees.map((e) => [e.id, e]));
  const todo = file.records.filter((r) => (!ONLY || ONLY.includes(r.employeeId)) && byId.get(r.employeeId)?.home.location);
  let next = 0, done = 0, missed = 0, none = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < todo.length) {
      const r = todo[next++]!;
      const e = byId.get(r.employeeId)!;
      const h = await ptHomeTrip(siteOf.get(r.siteId)!.location, e.home.location!, file.referenceDate, endOfDay(e), r.modes.pt?.minutes ?? null);
      if (h === undefined) missed++;
      else {
        r.ptHome = h;
        if (h === null) none++;
      }
      if (++done % 50 === 0) console.log(`${done} / ${todo.length}, ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  }));
  writeFileSync(path, serialize('commutes.json', { ...file, notes: `${file.notes ?? ''} ptHome: ${VIA_PATHS ? 'Paths' : 'MOTIS'} search leaving the site at the end of the day, ${new Date().toISOString().slice(0, 10)}.`.trim() }));
  console.log(`commutes.json: ptHome for ${todo.length - missed} of ${todo.length} records (${none} with no PT home that evening)`);
}

// --- R1 routing: measured figures for the insights (engines doc, 14 Dec) ---------------------------

type Cost = { min: number; km: number } | null;

/** Valhalla matrix at the stack's rush-hour speeds, chunked to 50 x 50. Minutes and km; null = no route. */
async function matrix(sources: LatLon[], targets: LatLon[]): Promise<Cost[][]> {
  const out: Cost[][] = sources.map(() => targets.map(() => null));
  for (let i = 0; i < sources.length; i += 50) {
    for (let j = 0; j < targets.length; j += 50) {
      const src = sources.slice(i, i + 50), tgt = targets.slice(j, j + 50);
      const d = await post<{ sources_to_targets: ({ time: number | null; distance: number | null; from_index?: number; to_index?: number } | null)[] | ({ time: number | null; distance: number | null } | null)[][] }>(`${VALHALLA}/sources_to_targets`, {
        sources: src.map((x) => ({ lat: x.lat, lon: x.lon })),
        targets: tgt.map((x) => ({ lat: x.lat, lon: x.lon })),
        costing: 'auto',
        units: 'kilometers',
      });
      const rows = d.sources_to_targets;
      const put = (a: number, b: number, c: { time: number | null; distance: number | null } | null) => {
        if (c && c.time !== null && c.distance !== null) out[i + a]![j + b] = { min: Math.round((c.time / 60) * 10) / 10, km: r1(c.distance) };
      };
      // Valhalla answers rows of columns, or (newer) one flat list with indexes.
      if (Array.isArray(rows[0])) (rows as ({ time: number | null; distance: number | null } | null)[][]).forEach((row, a) => row.forEach((c, b) => put(a, b, c)));
      else (rows as ({ time: number | null; distance: number | null; from_index?: number; to_index?: number } | null)[]).forEach((c, k) => put(c?.from_index ?? Math.floor(k / tgt.length), c?.to_index ?? k % tgt.length, c));
    }
  }
  return out;
}

const clockOfMs = (ms: number): string => {
  const local = new Date(ms + 3600_000); // CET in January
  return `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
};

/** PT arriving by `by` (local): the latest PT trip arriving in the 30 minutes before, the shortest of those. */
async function ptArrivingBy(from: LatLon, to: LatLon, date: string, by: string): Promise<PtAt | null | undefined> {
  const t = new Date(`${date}T${by}:00+01:00`).getTime();
  try {
    const r = await fetch(`${MOTIS}/api/v1/plan?fromPlace=${from.lat},${from.lon}&toPlace=${to.lat},${to.lon}&time=${new Date(t).toISOString()}&arriveBy=true&numItineraries=4&searchWindow=1800&maxPreTransitTime=1500`);
    const d = (await r.json()) as { itineraries?: { startTime: string; endTime: string; transfers?: number; legs: { mode: string }[] }[] };
    const trips = (d.itineraries ?? [])
      .filter((i) => i.legs.some((l) => l.mode !== 'WALK'))
      .map((i) => ({ end: new Date(i.endTime).getTime(), min: Math.round((new Date(i.endTime).getTime() - new Date(i.startTime).getTime()) / 60_000), changes: i.transfers ?? Math.max(0, i.legs.filter((l) => l.mode !== 'WALK').length - 1) }))
      .filter((x) => x.end <= t && t - x.end <= 30 * 60_000)
      .sort((a, b) => a.min - b.min);
    const x = trips[0];
    return x ? { minutes: x.min, changes: x.changes, arrival: clockOfMs(x.end) } : null;
  } catch { return undefined; }
}

/** A stop's id and place from its name (MOTIS geocoder). */
async function stopByName(name: string, near: LatLon): Promise<{ id: string; location: LatLon; modes: string[] } | null> {
  try {
    const r = await fetch(`${MOTIS}/api/v1/geocode?text=${encodeURIComponent(name)}&type=STOP&place=${near.lat},${near.lon}`);
    const d = (await r.json()) as { id: string; name: string; lat: number; lon: number; modes?: string[] }[];
    const hit = d.find((x) => x.name === name) ?? d[0];
    return hit ? { id: hit.id, location: { lat: hit.lat, lon: hit.lon }, modes: hit.modes ?? [] } : null;
  } catch { return null; }
}

/**
 * Train times at a stop between two local times: arrivals or departures (MOTIS stop times, paged
 * with its cursor; arriveBy=true for arrivals, or trains ending there are missing). MOTIS names the SBB S-Bahn `METRO` (Lausanne's m1/m2 are `SUBWAY`).
 */
const TRAIN = /RAIL|SUBURBAN|LONG_DISTANCE|^METRO$/;
async function trainTimes(stopId: string, date: string, from: string, to: string, which: 'arrival' | 'departure'): Promise<string[]> {
  const t0 = new Date(`${date}T${from}:00+01:00`).getTime(), t1 = new Date(`${date}T${to}:00+01:00`).getTime();
  const out = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 30; page++) {
    const r = await fetch(`${MOTIS}/api/v1/stoptimes?stopId=${encodeURIComponent(stopId)}&time=${new Date(t0).toISOString()}&n=200&arriveBy=${which === 'arrival'}&direction=LATER${cursor ? `&pageCursor=${encodeURIComponent(cursor)}` : ''}`);
    const d = (await r.json()) as { nextPageCursor?: string; stopTimes?: { mode: string; place: { arrival?: string; departure?: string; scheduledArrival?: string; scheduledDeparture?: string } }[] };
    const rows = d.stopTimes ?? [];
    let last = 0;
    for (const x of rows) {
      const any = x.place.departure ?? x.place.arrival;
      if (any) last = Math.max(last, new Date(any).getTime());
      if (!TRAIN.test(x.mode)) continue;
      const at = which === 'arrival' ? (x.place.arrival ?? x.place.scheduledArrival) : (x.place.departure ?? x.place.scheduledDeparture);
      if (!at) continue;
      const ms = new Date(at).getTime();
      if (ms >= t0 && ms <= t1) out.add(clockOfMs(ms));
    }
    if (!rows.length || last > t1 || !d.nextPageCursor) break;
    cursor = d.nextPageCursor;
  }
  return [...out].sort();
}

const startOfEmp = (e: Employee): string => {
  const sh = e.workPattern.shiftId ? siteOf.get(e.siteId)?.shifts.find((x) => x.id === e.workPattern.shiftId) : undefined;
  return sh?.start ?? e.workPattern.start;
};

/**
 * R1: `record.ts routing` writes data/demo/routing.json: the carpool pairs measured by road
 * (Valhalla matrix), PT at start -30 / +30 / 08:00 (MOTIS), and the stations a shuttle could serve
 * with their train times. About 30 to 40 minutes for Demo SA with --parallel 3.
 */
async function routing(): Promise<void> {
  const commutes = JSON.parse(readFileSync(resolve(HERE, 'commutes.json'), 'utf8')) as CommutesFile;
  const date = commutes.referenceDate;
  const rec = new Map(commutes.records.map((r) => [r.employeeId, r]));
  const people = staff.employees.filter((e) => e.home.location && rec.has(e.id) && (!ONLY || ONLY.includes(e.id)));
  const placeOf = (e: Employee): LatLon => (e.carpool?.optedIn ? (e.carpool.pickUp.location ?? e.home.location!) : e.home.location!);
  const car: RoutingFile['car'] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string, c: Cost) => {
    const k = `${from}|${to}`;
    if (!c || seen.has(k)) return;
    seen.add(k);
    car.push({ from, to, min: c.min, km: c.km });
  };
  const t0 = Date.now();

  // 1. Carpool: geometry finds the candidates (generously), then the matrix measures each distinct
  // pair once, one source against all its targets (a 15 x 15 matrix per driver costs as much as 15
  // rows, and the same riders come back for many drivers).
  // Keyed by person and place: a driver leaves from home, the same person as a rider from their pick-up point.
  const want = new Map<string, { from: string; at: LatLon; to: Map<string, LatLon> }>();
  const ask = (from: string, fromAt: LatLon, to: string, toAt: LatLon) => {
    if (from === to) return;
    const k = `${from}@${fromAt.lat},${fromAt.lon}`;
    if (!want.has(k)) want.set(k, { from, at: fromAt, to: new Map() });
    if (!want.get(k)!.to.has(to)) want.get(k)!.to.set(to, toAt);
  };
  for (const site of company.sites) {
    const here = people.filter((e) => e.siteId === site.id);
    const siteKey = `site:${site.id}`;
    // Everyone to the site.
    for (const e of here) ask(e.id, placeOf(e), siteKey, site.location);
    let pairs = 0;
    for (const d of here) {
      const dr = rec.get(d.id)!;
      const route = dr.carRoute?.coordinates;
      if (!route || route.length < 2) continue;
      const cands = here
        .filter((r) => {
          if (r.id === d.id) return false;
          const rr = rec.get(r.id)!;
          if (rr.homeKm >= dr.homeKm || rr.homeKm < dr.homeKm * 0.3) return false;
          if (Math.abs(toMin(startOfEmp(r)) - toMin(startOfEmp(d))) > 30) return false;
          const p = pickUp({ route, km: dr.carRoute.km, minutes: dr.carRoute.minutes }, placeOf(r), 1.3, 35, { stopMin: 0 });
          return !!p && p.min <= 25;
        })
        .slice(0, 40);
      for (const r of cands) ask(d.id, d.home.location!, r.id, placeOf(r));
      // Riders of the same driver to each other (crews of three), the nearest 15.
      const near = cands.slice(0, 15);
      for (const x of near) for (const y of near) ask(x.id, placeOf(x), y.id, placeOf(y));
      pairs += cands.length;
    }
    console.log(`${site.id}: ${here.length} people, ${pairs} driver-rider candidates, ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  const sources = [...want.values()];
  let nextSrc = 0, rows = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (nextSrc < sources.length) {
      const src = sources[nextSrc++]!;
      const targets = [...src.to];
      const m = await matrix([src.at], targets.map(([, at]) => at));
      targets.forEach(([to], j) => add(src.from, to, m[0]![j]!));
      if (++rows % 200 === 0) console.log(`car: ${rows} / ${sources.length} sources, ${car.length} pairs, ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  }));
  console.log(`car: ${car.length} pairs from ${sources.length} sources, ${Math.round((Date.now() - t0) / 1000)} s`);

  // 2. PT at other starts (R5, R4).
  const ptAt: RoutingFile['ptAt'] = {};
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < people.length) {
      const e = people[next++]!;
      const site = siteOf.get(e.siteId)!;
      const s = toMin(startOfEmp(e));
      const x: RoutingFile['ptAt'][string] = {};
      const early = await ptArrivingBy(e.home.location!, site.location, date, hhmm(s - 30));
      const late = await ptArrivingBy(e.home.location!, site.location, date, hhmm(s + 30));
      if (early !== undefined) x.early = early;
      if (late !== undefined) x.late = late;
      if (s < toMin('07:30') || s > toMin('08:30')) {
        const at = await ptArrivingBy(e.home.location!, site.location, date, '08:00');
        if (at !== undefined) x.at0800 = at;
      }
      ptAt[e.id] = x;
      if (next % 100 === 0) console.log(`PT at other starts: ${next} / ${people.length}, ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  }));

  // 3. Stations (R3): the last train stops of the PT trips, used by 5 people or more.
  const stations: RoutingFile['stations'] = [];
  for (const site of company.sites) {
    const use = new Map<string, number>();
    for (const r of commutes.records) if (r.siteId === site.id && r.ptLastLeg && r.ptLastLeg.mode !== 'walk') use.set(r.ptLastLeg.from, (use.get(r.ptLastLeg.from) ?? 0) + 1);
    for (const r of commutes.records) if (r.siteId === site.id && r.ptLastLeg?.mode === 'walk') use.set(r.ptLastLeg.from, (use.get(r.ptLastLeg.from) ?? 0) + 1);
    for (const [name, n] of [...use].sort((a, b) => b[1] - a[1])) {
      if (n < 5) break;
      const stop = await stopByName(name, site.location);
      // A shuttle meets trains: the metro, tram and bus stops people change at are not stations.
      if (!stop || km(stop.location, site.location) > 8 || !stop.modes.some((m) => TRAIN.test(m))) continue;
      const c = (await matrix([stop.location], [site.location]))[0]![0];
      const back = (await matrix([site.location], [stop.location]))[0]![0];
      stations.push({
        siteId: site.id,
        name,
        location: stop.location,
        driveMin: c && back ? Math.round(((c.min + back.min) / 2) * 10) / 10 : c?.min ?? 0,
        driveKm: c?.km ?? 0,
        arrivals: await trainTimes(stop.id, date, '05:00', '10:00', 'arrival'),
        departures: await trainTimes(stop.id, date, '15:00', '23:59', 'departure'),
      });
      console.log(`station ${name} (${site.id}): ${n} people, ${stations.at(-1)!.arrivals.length} arrivals, ${stations.at(-1)!.departures.length} departures`);
    }
  }

  const file: RoutingFile = {
    source: 'recorded',
    generatedAt: new Date().toISOString(),
    generator: 'data/demo/record.ts routing',
    notes: `Valhalla matrix at the stack's rush-hour speeds (carpool candidates found by geometry, then measured); MOTIS 2027 timetable on ${date}: PT arriving by start - 30, start + 30, 08:00; train times at the stations staff change at.`,
    referenceDate: date,
    car,
    ptAt,
    stations,
  };
  writeFileSync(resolve(HERE, 'routing.json'), serialize('routing.json', file));
  console.log(`routing.json: ${car.length} car times, ${Object.keys(ptAt).length} people, ${stations.length} stations, ${Math.round((Date.now() - t0) / 1000)} s`);
}

const cmd = process.argv[2];
if (cmd === 'commutes') await commutes();
else if (cmd === 'pt-arrivals') await ptArrivalsOnly();
else if (cmd === 'pt-home') await ptHomeOnly();
else if (cmd === 'routing') await routing();
else if (cmd === 'personas') await personas();
else if (cmd === 'trips') await trips();
else if (cmd === 'pareto') await pareto();
else if (cmd === 'hectares') await hectares();
else { console.error('usage: pnpm tsx data/demo/record.ts commutes [--parallel 3] [--only E-0001,...]'); process.exit(2); }
