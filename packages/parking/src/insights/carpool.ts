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
}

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

/** Minutes a pick-up of `b` adds to `a`'s trip, and where along the route it is; null if b is not on the way. */
export function pickUp(a: { route: [number, number][]; km: number; minutes: number }, bHome: LatLon, roadFactor: number, kmh: number): { min: number; along: number } | null {
  const { km, along } = distanceToLine(bHome, a.route);
  // Behind the driver's home is not on the way.
  if (along <= 0 && km > 0.5) return null;
  const speed = a.minutes > 0 && a.km > 0 ? (a.km / a.minutes) * 60 : kmh;
  return { min: ((2 * km * roadFactor) / speed) * 60, along };
}

export function carpoolCrews(ctx: Context): Crew[] {
  const c = { ...ctx.config.carpool, crewMax: ctx.config.carpool.crewMax ?? 4 };
  const o = ctx.opts;
  const bySite = new Map<SiteId, Candidate[]>();
  for (const x of candidates(ctx)) bySite.set(x.p.employee.siteId, [...(bySite.get(x.p.employee.siteId) ?? []), x]);
  // Declared partners, both ways: a declaration by either side links them.
  const partners = new Map<EmployeeId, Set<EmployeeId>>();
  const link = (a: EmployeeId, b: EmployeeId) => partners.set(a, (partners.get(a) ?? new Set()).add(b));
  for (const p of ctx.people) for (const q of p.employee.declared.carpoolPartnerIds ?? []) {
    link(p.employee.id, q);
    link(q, p.employee.id);
  }
  const crews: Crew[] = [];
  for (const [siteId, list] of [...bySite.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // Farthest drivers first: they pass the most homes on the way in.
    const sorted = [...list].sort((a, b) => b.km - a.km || a.p.employee.id.localeCompare(b.p.employee.id));
    const taken = new Set<EmployeeId>();
    for (const host of sorted) {
      if (taken.has(host.p.employee.id)) continue;
      const limit = Math.max(c.maxDetourMin, (host.minutes * c.maxDetourPct) / 100);
      const options = sorted
        .filter((b) => b !== host && !taken.has(b.p.employee.id) && Math.abs(b.start - host.start) <= c.arrivalWindowMin)
        // People with declared partners ride with them, not in someone else's crew.
        .filter((b) => !partners.has(b.p.employee.id))
        // A pick-up nearer the site than the driver, so the colleague's own trip is not longer.
        .filter((b) => b.km <= host.km + 0.5 && haversineKm(b.home, b.site) <= haversineKm(host.home, host.site) + 0.5)
        .map((b) => ({ b, at: pickUp(host, b.home, o.roadFactor, o.carpoolDetourKmh) }))
        .filter((x): x is { b: Candidate; at: { min: number; along: number } } => !!x.at && x.at.min <= limit)
        .sort((x, y) => x.at.min - y.at.min || x.b.p.employee.id.localeCompare(y.b.p.employee.id));
      // Partners the driver already declared ride together whatever the detour.
      const declared = partners.get(host.p.employee.id) ?? new Set<EmployeeId>();
      const crew: { b: Candidate; at: { min: number; along: number } }[] = [];
      let detour = 0;
      for (const b of sorted) {
        if (!declared.has(b.p.employee.id) || taken.has(b.p.employee.id) || crew.length + 1 >= c.crewMax) continue;
        const at = pickUp(host, b.home, o.roadFactor, o.carpoolDetourKmh) ?? { min: 0, along: 1 };
        crew.push({ b, at });
        detour += at.min;
      }
      for (const x of options) {
        if (declared.has(x.b.p.employee.id)) continue;
        if (crew.length + 1 >= c.crewMax) break;
        if (detour + x.at.min > limit) continue;
        crew.push(x);
        detour += x.at.min;
      }
      if (crew.length + 1 < c.crewMin) continue;
      crew.sort((x, y) => x.at.along - y.at.along);
      const members = [host.p.employee.id, ...crew.map((x) => x.b.p.employee.id)];
      for (const id of members) taken.add(id);
      const sector = Math.round(bearing(host.site, host.home) / 45) % 8;
      crews.push({ siteId, members, detourMin: Math.round(detour), sector });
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
      people,
      crews: withIds && ctx.ids && people >= ctx.minGroup ? list.map((x) => x.members) : list.map(() => []),
      spacesFreed: people - list.length,
      optedIn: list.reduce((a, x) => a + x.members.filter((m) => ctx.byId.get(m)?.employee.carpool?.optedIn).length, 0),
    });
  }
  return out.sort((a, b) => b.people - a.people || a.id.localeCompare(b.id));
}
