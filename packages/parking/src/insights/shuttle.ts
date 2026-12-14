/**
 * Shuttle potential (spec, "Commute insights", Shuttle potential). A candidate is a named pick-up
 * point to the site with an arrival time, as the desk would order it (Cyprien, 10 Dec: "station or
 * bus stop -> Lausanne HQ, time"). Two cases; people within walking distance of the site
 * (`walkMaxMin`) are never in one:
 *
 * - last mile: everyone whose PT trip ends with a weak last leg from the same stop (a walk of at
 *   least `lastMileWalkMin`, or a vehicle that runs every `lastMileHeadwayMin` or less often).
 *   Not only people with bad PT: a driver whose PT trip ends that way is the space a shuttle frees.
 *   One run per `shuttle.windowMin` arrival window that has people; the candidate spans them.
 *   Needs `ptLastLeg` of the commute record (recorded by W1; synthetic records have none).
 * - feeder: people with bad PT whose homes lie within `feederRadiusKm` of each other, at least
 *   `feederMinSiteKm` from the site. Picked up at the Park and Rail station of the group nearest
 *   its centre, else in their main town; one run per arrival window, as for the last mile.
 *
 * I6 (Cyprien 14 Dec): only the last mile is proposed (a feeder from home areas is a bus line the
 * desk does not run). Each driver at the stop counts by the share of people who accept a trip that
 * much slower than their car (`acceptance`); the drivers moved times the yearly cost of one space
 * (`CompanyConfig.spaceYearlyChf`) is what the shuttle saves, and it pays when that covers its cost.
 *
 * A group with at least `shuttle.minPeople` people is a candidate (from half of it, a near miss). Its rough yearly cost is the
 * vehicle hours (each run in and back, morning and evening, plus a loop at each end) times the
 * company's hourly rate; the spaces it could free are the permits the group holds.
 */
import type { ShuttleCandidate } from '../contract/dto.js';
import type { LatLon, SiteId } from '../types.js';
import { finderCondition, matches } from './finders.js';
import { haversineKm, round } from './geo.js';
import { TOOL_DEFAULTS } from '../config.js';
import { clockOf, minutesOf, type Context, type Person } from './people.js';

function windowOf(start: number, size: number): number {
  return Math.floor(start / size) * size;
}

/** Vehicle hours a year for runs of `people[i]` riders each, `rideMin` one way. */
function yearlyCost(ctx: Context, runs: number[], rideMin: number): number {
  const s = ctx.opts.shuttle;
  // Each run: out empty, back full in the morning; the same in the evening. Four legs.
  const legs = runs.reduce((a, n) => a + Math.ceil(n / s.seats) * 4, 0);
  const hoursPerDay = (legs * (rideMin + s.loopMin)) / 60;
  return Math.round((hoursPerDay * ctx.opts.workingWeeksPerYear * 5 * ctx.config.shuttle!.vehicleHourChf) / 100) * 100;
}

const walkable = (p: Person, ctx: Context) => {
  const w = p.commute?.modes.walk?.minutes;
  return w !== undefined && w <= ctx.opts.walkMaxMin;
};

export function shuttleCandidates(ctx: Context): ShuttleCandidate[] {
  const s = ctx.opts.shuttle;
  const size = ctx.config.shuttle!.windowMin;
  const need = ctx.config.shuttle!.minPeople;
  // Groups from half the minimum are kept as near misses (`belowMin`), so the desk sees the
  // largest groups there are rather than an empty card; the report counts only full candidates.
  // Never above the company's own minimum, never under the privacy group size when shared.
  const min = Math.max(ctx.minGroup, Math.min(need, Math.max(2, Math.ceil(need / 2))));
  const siteName = new Map((ctx.input.sites ?? []).map((x) => [x.id, x.name]));
  const siteOf = (id: SiteId) => siteName.get(id) ?? id;
  const people = ctx.people.filter((p) => p.commute && !walkable(p, ctx));
  const out: ShuttleCandidate[] = [];

  // Last mile: same site and same last stop, weak last leg.
  const stops = new Map<string, Person[]>();
  for (const p of people) {
    const leg = p.commute!.ptLastLeg;
    if (!leg || !p.commute!.modes.pt) continue;
    const weak = leg.mode === 'walk' ? leg.minutes >= s.lastMileWalkMin : (leg.headwayMin ?? 0) >= s.lastMileHeadwayMin;
    if (!weak) continue;
    const key = `${p.employee.siteId}|${leg.from}`;
    stops.set(key, [...(stops.get(key) ?? []), p]);
  }
  for (const [key, ps] of [...stops.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (ps.length < min) continue;
    const [siteId, stop] = key.split('|') as [SiteId, string];
    const station = (ctx.input.routing?.stations ?? []).find((x) => x.siteId === siteId && x.name === stop);
    const trains = station ? trainRuns(ps, station) : null;
    const runs = trains ? { counts: trains.inCounts, window: trains.window } : runsOf(ps, size);
    // The shuttle rides the road the last leg walks or waits for: measured (R3), else about half of it.
    const ride = trains ? Math.max(1, station!.driveMin) : Math.max(5, Math.max(...ps.map((p) => p.commute!.ptLastLeg!.minutes)) / 2);
    const cost = trains ? trainCost(ctx, trains, ride) : yearlyCost(ctx, runs.counts, ride);
    const moved = round(ps.filter((p) => p.holdsPermit || p.drives).reduce((a, p) => a + acceptOf(ctx, shuttleTripMin(p, ride) - (p.commute!.modes.car?.minutes ?? p.commute!.carRoute.minutes)), 0), 1);
    const value = Math.round(moved * spaceChf(ctx));
    out.push({
      id: `${siteId}-last-${slug(stop)}`,
      kind: 'lastMile',
      from: stop,
      name: `${stop} → ${siteOf(siteId)}`,
      window: runs.window,
      runs: runs.counts.length,
      people: ps.length,
      yearlyCostChf: cost,
      spacesFreed: ps.filter((p) => p.holdsPermit).length,
      driversMoved: moved,
      spaceValueChf: value,
      pays: value >= cost,
      ...(ps.length < need ? { belowMin: true } : {}),
      ...(trains ? { timetable: { in: trains.in, out: trains.out, rideMin: round(ride), vehicles: trains.vehicles } } : {}),
    });
  }
  if (!ctx.opts.shuttleFeeder) return finish(out);

  // Feeder: bad-PT homes away from the site, grouped by site, then by home area.
  const bad = finderCondition('badPt', ctx.opts);
  const minSiteKm = s.feederMinSiteKm ?? 2 * s.feederRadiusKm;
  const pool = people.filter((p) => p.employee.home.location && p.commute!.homeKm >= minSiteKm && matches(bad, p, ctx.opts, ctx.config.exclusionZone));
  const bySite = new Map<SiteId, Person[]>();
  for (const p of pool) bySite.set(p.employee.siteId, [...(bySite.get(p.employee.siteId) ?? []), p]);
  for (const [siteId, list] of [...bySite.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const left = new Set(list);
    // Within half the radius of a centre home, so any two members are within the radius of each other.
    const near = (a: LatLon, b: LatLon) => haversineKm(a, b) <= s.feederRadiusKm / 2;
    while (left.size >= min) {
      let best: Person | null = null;
      let bestN: Person[] = [];
      for (const p of left) {
        const ns = [...left].filter((q) => near(p.employee.home.location!, q.employee.home.location!));
        if (ns.length > bestN.length || (ns.length === bestN.length && best && p.employee.id < best.employee.id)) {
          best = p;
          bestN = ns;
        }
      }
      if (!best || bestN.length < min) break;
      for (const q of bestN) left.delete(q);
      const pickup = pickupOf(bestN, best.employee.home.location!);
      const runs = runsOf(bestN, size);
      const ride = bestN.reduce((a, q) => a + (q.commute!.modes.car?.minutes ?? q.commute!.carRoute.minutes), 0) / bestN.length;
      out.push({
        id: `${siteId}-feeder-${slug(pickup)}`,
        kind: 'feeder',
        from: pickup,
        name: `${pickup} → ${siteOf(siteId)}`,
        window: runs.window,
        runs: runs.counts.length,
        people: bestN.length,
        yearlyCostChf: yearlyCost(ctx, runs.counts, round(ride)),
        spacesFreed: bestN.filter((q) => q.holdsPermit).length,
        ...(bestN.length < need ? { belowMin: true } : {}),
      });
    }
  }
  return finish(out);
}

/** Trains within 5 min of each other are one run. */
const MERGE_MIN = 5;

interface TrainRuns {
  in: string[];
  out: string[];
  inCounts: number[];
  outCounts: number[];
  vehicles: number;
  window: { from: string; to: string };
}

/**
 * R3: runs on the trains. A rider takes the latest train that gets them to the site by their start
 * (train arrival + ride + 2 min to the door), and in the evening the first train they can catch
 * after their end. Trains within `MERGE_MIN` share a run. Vehicles: as many as the closest two runs
 * need (a loop is the ride both ways plus 5 min at each end).
 */
function trainRuns(ps: Person[], st: { driveMin: number; arrivals: string[]; departures: string[] }): TrainRuns | null {
  const ride = Math.max(1, st.driveMin);
  const arr = st.arrivals.map(minutesOf).sort((a, b) => a - b);
  const dep = st.departures.map(minutesOf).sort((a, b) => a - b);
  if (!arr.length) return null;
  const inRuns = new Map<number, number>();
  const outRuns = new Map<number, number>();
  for (const p of ps) {
    const by = minutesOf(p.start) - ride - 2;
    const a = [...arr].reverse().find((x) => x <= by);
    if (a !== undefined) inRuns.set(a, (inRuns.get(a) ?? 0) + 1);
    const leave = minutesOf(p.end) + ride + 2;
    const d = dep.find((x) => x >= leave);
    if (d !== undefined) outRuns.set(d, (outRuns.get(d) ?? 0) + 1);
  }
  const merge = (m: Map<number, number>) => {
    const keys = [...m.keys()].sort((a, b) => a - b);
    const out: { at: number; n: number }[] = [];
    for (const k of keys) {
      const last = out[out.length - 1];
      if (last && k - last.at <= MERGE_MIN) last.n += m.get(k)!;
      else out.push({ at: k, n: m.get(k)! });
    }
    return out;
  };
  const i = merge(inRuns), o = merge(outRuns);
  if (!i.length) return null;
  const loop = 2 * ride + 10;
  const gaps = (xs: { at: number }[]) => xs.slice(1).map((x, k) => x.at - xs[k]!.at);
  const closest = Math.min(loop, ...gaps(i), ...gaps(o));
  return {
    in: i.map((x) => clockOf(x.at)),
    out: o.map((x) => clockOf(x.at)),
    inCounts: i.map((x) => x.n),
    outCounts: o.map((x) => x.n),
    vehicles: Math.max(1, Math.ceil(loop / Math.max(1, closest))),
    window: { from: clockOf(i[0]!.at + ride), to: clockOf(i[i.length - 1]!.at + ride) },
  };
}

/** R3: a year of runs on the trains: each run there and back, seats permitting, at the company's hourly rate. */
function trainCost(ctx: Context, t: TrainRuns, rideMin: number): number {
  const s = ctx.opts.shuttle;
  const legs = [...t.inCounts, ...t.outCounts].reduce((a, n) => a + Math.ceil(n / s.seats) * 2, 0);
  const hoursPerDay = (legs * (rideMin + s.loopMin)) / 60;
  return Math.round((hoursPerDay * ctx.opts.workingWeeksPerYear * 5 * ctx.config.shuttle!.vehicleHourChf) / 100) * 100;
}

/** The PT trip with the shuttle instead of the last leg: the shuttle ride and half a window's wait at most 5 min. */
function shuttleTripMin(p: Person, ride: number): number {
  const r = p.commute!;
  return (r.modes.pt?.minutes ?? 0) - (r.ptLastLeg?.minutes ?? 0) + ride + 5;
}

/** Share of drivers who take a trip `extraMin` slower than their car (I6, from the year's commutes). */
export function acceptOf(ctx: Context, extraMin: number): number {
  for (const [upTo, share] of ctx.opts.acceptance) if (extraMin <= upTo) return share;
  return 0;
}

/** What a space costs a year: the company's figure, else the tool default. */
export function spaceChf(ctx: Context): number {
  return ctx.config.spaceYearlyChf ?? TOOL_DEFAULTS.spaceYearlyChf;
}

function finish(out: ShuttleCandidate[]): ShuttleCandidate[] {
  // Two groups can share a pick-up (two clusters near one station): ids stay unique.
  const seen = new Map<string, number>();
  for (const c of out) {
    const n = (seen.get(c.id) ?? 0) + 1;
    seen.set(c.id, n);
    if (n > 1) c.id = `${c.id}-${n}`;
  }
  return out.sort((a, b) => Number(!!a.belowMin) - Number(!!b.belowMin) || Number(!!b.pays) - Number(!!a.pays) || (b.spaceValueChf ?? 0) - (b.yearlyCostChf ?? 0) - ((a.spaceValueChf ?? 0) - (a.yearlyCostChf ?? 0)) || b.spacesFreed - a.spacesFreed || b.people - a.people || a.id.localeCompare(b.id));
}

/** One run per arrival window with people: riders per run, and the first to the last window. */
function runsOf(group: Person[], size: number): { counts: number[]; window: { from: string; to: string } } {
  const runs = new Map<number, number>();
  for (const p of group) {
    const w = windowOf(minutesOf(p.start), size);
    runs.set(w, (runs.get(w) ?? 0) + 1);
  }
  const keys = [...runs.keys()].sort((a, b) => a - b);
  return { counts: keys.map((k) => runs.get(k)!), window: { from: clockOf(keys[0]!), to: clockOf(keys[keys.length - 1]! + size) } };
}

/** The Park and Rail station of the group nearest its centre home, else the group's main town. */
function pickupOf(group: Person[], centre: LatLon): string {
  const stations = new Map<string, LatLon>();
  for (const q of group) if (q.commute?.parkRail) stations.set(q.commute.parkRail.station, q.commute.parkRail.location);
  const nearest = [...stations.entries()].sort((a, b) => haversineKm(a[1], centre) - haversineKm(b[1], centre) || a[0].localeCompare(b[0]))[0];
  if (nearest) return nearest[0];
  const towns = new Map<string, number>();
  for (const q of group) towns.set(q.employee.home.town, (towns.get(q.employee.home.town) ?? 0) + 1);
  return [...towns.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
}

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
