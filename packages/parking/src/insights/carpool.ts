/**
 * Carpool potential (spec, "Commute insights", Carpool potential).
 *
 * For each person who drives, the simplified car route home to site is known. A colleague is a
 * match for a driver when picking them up adds at most `maxDetourMin` minutes or `maxDetourPct`
 * of the driver's trip (whichever allows more), and both start within `arrivalWindowMin`. The
 * pick-up detour is the way there and back from the driver's route to the colleague's home.
 * Crews of `crewMin` to `crewMax` are formed greedily, farthest drivers first, and grouped by
 * corridor: the direction homes lie in, seen from the site, in eight sectors. Partners a
 * driver already declared start in the driver's crew. Nobody living inside the exclusion zone
 * rides: they cannot park on site anyway, so sharing a car with them frees no space.
 */
import type { CarpoolCorridor } from '../contract/dto.js';
import type { EmployeeId, LatLon, SiteId } from '../types.js';
import { bearing, distanceToLine, haversineKm } from './geo.js';
import { minutesOf, type Context, type Person } from './people.js';
import { outsideZone } from '../engine/rules.js';

export interface Crew {
  siteId: SiteId;
  /** The driver first, then pick-ups in route order. */
  members: EmployeeId[];
  /** Minutes the pick-ups add to the driver's trip. */
  detourMin: number;
  sector: number;
  /** R2: the detour was measured by road (data/demo/routing.json), not estimated from the route's geometry. */
  measured?: boolean;
}

/** R2: rush-hour car minutes between two places of the routing file (`id` or `site:<id>`), or undefined. */
export function carTimes(ctx: Context): ((from: string, to: string) => number | undefined) | null {
  const r = ctx.input.routing;
  if (!r?.car.length) return null;
  let m = carIndex.get(r);
  if (!m) {
    m = new Map(r.car.map((x) => [`${x.from}|${x.to}`, x.min]));
    carIndex.set(r, m);
  }
  const idx = m;
  return (from, to) => idx.get(`${from}|${to}`);
}
const carIndex = new WeakMap<object, Map<string, number>>();

const SECTORS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

interface Candidate {
  p: Person;
  home: LatLon;
  site: LatLon;
  route: [number, number][];
  km: number;
  minutes: number;
  start: number;
}

function candidates(ctx: Context): Candidate[] {
  const out: Candidate[] = [];
  const zone = ctx.config.exclusionZone;
  for (const p of ctx.people) {
    const r = p.commute;
    const home = p.employee.home.location;
    const route = r?.carRoute.coordinates;
    if (!p.drives || !r || !home || !route || route.length < 2) continue;
    // Inside the exclusion zone (a short walk): no permit to free.
    if (zone && outsideZone(r, zone) === false) continue;
    const [lon, lat] = route[route.length - 1]!;
    out.push({ p, home, site: { lat, lon }, route, km: r.carRoute.km, minutes: r.carRoute.minutes, start: minutesOf(p.start) });
  }
  return out;
}

/**
 * Minutes a pick-up of `b` adds to `a`'s trip, and where along the route it is; null if b is not on the way.
 * By default the way off the route runs at the driver's average speed (employee matching). With
 * `local` (insights crews, Cyprien 14 Dec: Chavornay "on the A1" came out at 5 min) it runs on local
 * roads at `kmh`, plus `local.stopMin` for the stop itself.
 */
export function pickUp(a: { route: [number, number][]; km: number; minutes: number }, bHome: LatLon, roadFactor: number, kmh: number, local?: { stopMin: number }): { min: number; along: number } | null {
  const { km, along } = distanceToLine(bHome, a.route);
  // Behind the driver's home is not on the way.
  if (along <= 0 && km > 0.5) return null;
  if (local) return { min: ((2 * km * roadFactor) / kmh) * 60 + local.stopMin, along };
  const speed = a.minutes > 0 && a.km > 0 ? (a.km / a.minutes) * 60 : kmh;
  return { min: ((2 * km * roadFactor) / speed) * 60, along };
}

/**
 * Homes by grid cell (perf D, 10 Dec): a driver is compared only with colleagues whose home lies
 * in a cell near their route, not with every colleague of the site. The radius is the farthest a
 * pick-up can be from the route within the driver's detour limit, plus margins, so the crews are
 * exactly those of the full comparison (a test checks it).
 */
const CELL_KM = 1;
const KM_PER_DEG_LAT = 111.2;
function cellGrid(list: Candidate[]) {
  const lat0 = list.length ? list.reduce((a, x) => a + x.home.lat, 0) / list.length : 46.5;
  const kmLon = KM_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  const at = (p: LatLon): [number, number] => [Math.floor((p.lon * kmLon) / CELL_KM), Math.floor((p.lat * KM_PER_DEG_LAT) / CELL_KM)];
  const cells = new Map<string, Candidate[]>();
  for (const x of list) {
    const [i, j] = at(x.home);
    const k = `${i},${j}`;
    const xs = cells.get(k);
    if (xs) xs.push(x);
    else cells.set(k, [x]);
  }
  /** Candidates whose home may lie within `km` of the route. */
  const near = (route: [number, number][], km: number): Set<Candidate> => {
    const out = new Set<Candidate>();
    // Points every half cell along the route: a home near the route is near one of them.
    const pts: LatLon[] = [];
    for (let i = 0; i < route.length; i++) {
      const b = { lon: route[i]![0], lat: route[i]![1] };
      if (i > 0) {
        const a = { lon: route[i - 1]![0], lat: route[i - 1]![1] };
        const steps = Math.ceil(haversineKm(a, b) / (CELL_KM / 2));
        for (let k = 1; k < steps; k++) pts.push({ lat: a.lat + ((b.lat - a.lat) * k) / steps, lon: a.lon + ((b.lon - a.lon) * k) / steps });
      }
      pts.push(b);
    }
    const r = km * 1.05 + CELL_KM / 4 + 0.5;
    const n = Math.ceil(r / CELL_KM);
    const seen = new Set<string>();
    for (const p of pts) {
      const [ci, cj] = at(p);
      for (let di = -n; di <= n; di++)
        for (let dj = -n; dj <= n; dj++) {
          const k = `${ci + di},${cj + dj}`;
          if (seen.has(k)) continue;
          seen.add(k);
          for (const x of cells.get(k) ?? []) out.add(x);
        }
    }
    return out;
  };
  return { near };
}

/** The crews of the last few inputs (perf A): the same people, homes, routes and settings give the same crews. */
const crewMemo = new Map<string, Crew[]>();

export function carpoolCrews(ctx: Context, opts: { exhaustive?: boolean } = {}): Crew[] {
  const all = candidates(ctx);
  const c0 = ctx.config.carpool;
  const o0 = ctx.opts;
  const partnersKey = ctx.people.filter((p) => p.employee.declared.carpoolPartnerIds?.length).map((p) => `${p.employee.id}>${p.employee.declared.carpoolPartnerIds!.join('+')}`).join(';');
  const key = opts.exhaustive
    ? null
    : JSON.stringify([c0, o0.roadFactor, o0.carpoolDetourKmh, o0.carpoolStopMin, o0.carpoolRiderShare, partnersKey, ctx.input.routing?.generatedAt ?? null]) +
      all.map((x) => `${x.p.employee.id}|${x.p.employee.siteId}|${x.home.lat},${x.home.lon}|${x.km}|${x.minutes}|${x.start}|${x.route.length}|${x.route[0]}|${x.route[x.route.length - 1]}`).join(';');
  const hit = key !== null ? crewMemo.get(key) : undefined;
  if (hit) return hit;
  const crews = computeCrews(ctx, all, !opts.exhaustive);
  if (key !== null) {
    if (crewMemo.size >= 4) crewMemo.delete(crewMemo.keys().next().value!);
    crewMemo.set(key, crews);
  }
  return crews;
}

function computeCrews(ctx: Context, all: Candidate[], useGrid: boolean): Crew[] {
  const c = { ...ctx.config.carpool, crewMax: ctx.config.carpool.crewMax ?? 4 };
  const o = ctx.opts;
  const bySite = new Map<SiteId, Candidate[]>();
  for (const x of all) bySite.set(x.p.employee.siteId, [...(bySite.get(x.p.employee.siteId) ?? []), x]);
  // Declared partners, both ways: a declaration by either side links them.
  const partners = new Map<EmployeeId, Set<EmployeeId>>();
  const link = (a: EmployeeId, b: EmployeeId) => partners.set(a, (partners.get(a) ?? new Set()).add(b));
  for (const p of ctx.people) for (const q of p.employee.declared.carpoolPartnerIds ?? []) {
    link(p.employee.id, q);
    link(q, p.employee.id);
  }
  const stopMin = o.carpoolStopMin ?? 0;
  const riderShare = o.carpoolRiderShare ?? 0;
  // R2: measured by road at rush hour when the routing file has the pair; it was recorded for every
  // pair geometry finds within 25 min, so a pair it lacks is not on the way.
  const car = carTimes(ctx);
  const at = (host: Candidate, b: Candidate): { min: number; along: number } | null => {
    if (!car) return pickUp(host, b.home, o.roadFactor, o.carpoolDetourKmh, { stopMin });
    const site = `site:${host.p.employee.siteId}`;
    const toB = car(host.p.employee.id, b.p.employee.id), bSite = car(b.p.employee.id, site), hSite = car(host.p.employee.id, site);
    if (toB === undefined || bSite === undefined || hSite === undefined) return null;
    return { min: Math.max(0, toB + bSite - hSite) + stopMin, along: toB };
  };
  /** The whole detour of a crew, riders in pick-up order: measured legs where the file has them. */
  const crewDetour = (host: Candidate, riders: { b: Candidate; at: { min: number; along: number } }[]): number => {
    if (!car || riders.length < 2) return riders.reduce((a, x) => a + x.at.min, 0);
    const site = `site:${host.p.employee.siteId}`;
    const order = [...riders].sort((x, y) => x.at.along - y.at.along);
    let t = car(host.p.employee.id, order[0]!.b.p.employee.id);
    for (let i = 1; i < order.length && t !== undefined; i++) {
      const leg = car(order[i - 1]!.b.p.employee.id, order[i]!.b.p.employee.id);
      t = leg === undefined ? undefined : t + leg;
    }
    const last = car(order[order.length - 1]!.b.p.employee.id, site), hSite = car(host.p.employee.id, site);
    if (t === undefined || last === undefined || hSite === undefined) return riders.reduce((a, x) => a + x.at.min, 0);
    return Math.max(0, t + last - hSite) + stopMin * riders.length;
  };
  const depWindow = c.departureWindowMin ?? c.arrivalWindowMin;
  const endOf = (x: Candidate) => minutesOf(x.p.end);
  const crews: Crew[] = [];
  for (const [siteId, list] of [...bySite.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // Farthest drivers first: they pass the most homes on the way in.
    const sorted = [...list].sort((a, b) => b.km - a.km || a.p.employee.id.localeCompare(b.p.employee.id));
    const taken = new Set<EmployeeId>();
    const grid = useGrid ? cellGrid(sorted) : null;
    for (const host of sorted) {
      if (taken.has(host.p.employee.id)) continue;
      const limit = Math.max(c.maxDetourMin, (host.minutes * c.maxDetourPct) / 100);
      // The farthest from the route a pick-up within the limit can live (pickUp's formula turned round).
      const reach = (Math.max(0, limit - stopMin) * o.carpoolDetourKmh) / (120 * o.roadFactor);
      const pool = grid ? grid.near(host.route, reach) : null;
      const options = (pool ? sorted.filter((b) => pool.has(b)) : sorted)
        .filter((b) => b !== host && !taken.has(b.p.employee.id) && Math.abs(b.start - host.start) <= c.arrivalWindowMin)
        // Both ways (Cyprien 14 Dec): they also go home together.
        .filter((b) => Math.abs(endOf(b) - endOf(host)) <= depWindow)
        // People with declared partners ride with them, not in someone else's crew.
        .filter((b) => !partners.has(b.p.employee.id))
        // A pick-up nearer the site than the driver, so the colleague's own trip is not longer.
        .filter((b) => b.km <= host.km + 0.5 && haversineKm(b.home, b.site) <= haversineKm(host.home, host.site) + 0.5)
        // A rider shares a real part of the way: their own drive is at least `carpoolRiderShare` of the driver's.
        .filter((b) => b.km >= host.km * riderShare)
        .map((b) => ({ b, at: at(host, b) }))
        .filter((x): x is { b: Candidate; at: { min: number; along: number } } => !!x.at && x.at.min <= limit)
        .sort((x, y) => x.at.min - y.at.min || x.b.p.employee.id.localeCompare(y.b.p.employee.id));
      // Partners the driver already declared ride together whatever the detour.
      const declared = partners.get(host.p.employee.id) ?? new Set<EmployeeId>();
      const crew: { b: Candidate; at: { min: number; along: number } }[] = [];
      let detour = 0;
      for (const b of sorted) {
        if (!declared.has(b.p.employee.id) || taken.has(b.p.employee.id) || crew.length + 1 >= c.crewMax) continue;
        const p = at(host, b) ?? { min: 0, along: 1 };
        crew.push({ b, at: p });
        detour += p.min;
      }
      for (const x of options) {
        if (declared.has(x.b.p.employee.id)) continue;
        if (crew.length + 1 >= c.crewMax) break;
        const next = crewDetour(host, [...crew, x]);
        if (next > limit) continue;
        crew.push(x);
        detour = next;
      }
      if (crew.length + 1 < c.crewMin) continue;
      crew.sort((x, y) => x.at.along - y.at.along);
      const members = [host.p.employee.id, ...crew.map((x) => x.b.p.employee.id)];
      for (const id of members) taken.add(id);
      const sector = Math.round(bearing(host.site, host.home) / 45) % 8;
      crews.push({ siteId, members, detourMin: Math.round(detour), sector, ...(car ? { measured: true } : {}) });
    }
  }
  return crews;
}

/**
 * Crews grouped by site and corridor. A corridor is a 45° sector seen from the site, so it spans
 * many places: its name gives the direction and the places most of its people live in ("North-east:
 * Payerne, Moudon, Epalinges and 14 more places to Lausanne HQ"), never one town for the whole
 * count (Payerne alone has 11 people at HQ, the north-east corridor 160).
 *
 * Crew member lists are shown only to a caller who may see ids, and only for corridors with at
 * least `minGroup` people (1 for the desk, the privacy threshold when shared); otherwise each crew
 * is an empty list (the count stays).
 */
export function corridorsOf(ctx: Context, crews: Crew[], withIds = true): CarpoolCorridor[] {
  const siteName = new Map((ctx.input.sites ?? []).map((s) => [s.id, s.name]));
  const groups = new Map<string, Crew[]>();
  for (const crew of crews) {
    const key = `${crew.siteId}|${crew.sector}`;
    groups.set(key, [...(groups.get(key) ?? []), crew]);
  }
  const out: CarpoolCorridor[] = [];
  for (const [key, list] of groups) {
    const [siteId, sector] = key.split('|') as [SiteId, string];
    const towns = new Map<string, number>();
    for (const crew of list) for (const m of crew.members) {
      const t = ctx.byId.get(m)!.employee.home.town;
      towns.set(t, (towns.get(t) ?? 0) + 1);
    }
    const ranked = [...towns.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
    const shown = ranked.slice(0, 3).join(', ');
    const more = ranked.length - 3;
    const direction = SECTORS[Number(sector)]!;
    const people = list.reduce((a, x) => a + x.members.length, 0);
    out.push({
      id: `${siteId}-${direction}`,
      name: `${direction[0]!.toUpperCase()}${direction.slice(1)}: ${shown}${more > 0 ? ` and ${more} more place${more > 1 ? 's' : ''}` : ''} to ${siteName.get(siteId) ?? siteId}`,
      nameParts: { direction, towns: ranked.slice(0, 3), more: Math.max(0, more), site: siteName.get(siteId) ?? siteId },
      people,
      crews: withIds && ctx.ids && people >= ctx.minGroup ? list.map((x) => x.members) : list.map(() => []),
      spacesFreed: people - list.length,
      optedIn: list.reduce((a, x) => a + x.members.filter((m) => ctx.byId.get(m)?.employee.carpool?.optedIn).length, 0),
    });
  }
  return out.sort((a, b) => b.people - a.people || a.id.localeCompare(b.id));
}
