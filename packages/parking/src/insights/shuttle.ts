/**
 * Shuttle potential (spec, "Commute insights", Shuttle potential). Two cases, both among people
 * with bad PT, counted per arrival window of `shuttle.windowMin` minutes:
 *
 * - feeder: homes within `feederRadiusKm` (about 10 min by road) of each other, as a group
 *   around a centre home with every member within half that distance of it;
 * - last mile: the PT trip ends with a long walk or a rare bus from the same stop. Needs the
 *   optional `ptLastLeg` of the commute record (recorded by W1); synthetic records have none.
 *
 * A group with at least `shuttle.minPeople` people is a candidate. Its rough yearly cost is the
 * vehicle hours (a run in and a run out per day, per vehicle, plus a loop at each end) times the
 * desk's hourly rate; the spaces it could free are the permits the group holds.
 */
import type { ShuttleCandidate } from '../contract/dto.js';
import type { LatLon, SiteId } from '../types.js';
import { finderCondition, matches } from './finders.js';
import { haversineKm, round } from './geo.js';
import { clockOf, minutesOf, type Context, type Person } from './people.js';

function windowOf(start: number, size: number): { from: number; to: number } {
  const from = Math.floor(start / size) * size;
  return { from, to: from + size };
}

function yearlyCost(ctx: Context, people: number, rideMin: number): number {
  const s = ctx.opts.shuttle;
  const vehicles = Math.ceil(people / s.seats);
  // In the morning: out empty, back full; the same in the evening. Four legs a day.
  const hoursPerDay = (vehicles * 4 * (rideMin + s.loopMin)) / 60;
  return Math.round((hoursPerDay * ctx.opts.workingWeeksPerYear * 5 * ctx.settings.shuttle.vehicleHourChf) / 100) * 100;
}

export function shuttleCandidates(ctx: Context): ShuttleCandidate[] {
  const bad = finderCondition('badPt', ctx.opts);
  const pool = ctx.people.filter((p) => p.commute && p.employee.home.location && matches(bad, p, ctx.opts));
  const size = ctx.settings.shuttle.windowMin;
  const min = ctx.settings.shuttle.minPeople;
  const siteName = new Map((ctx.input.sites ?? []).map((s) => [s.id, s.name]));
  const out: ShuttleCandidate[] = [];

  // Group by site and arrival window.
  const groups = new Map<string, Person[]>();
  for (const p of pool) {
    const w = windowOf(minutesOf(p.start), size);
    const key = `${p.employee.siteId}|${w.from}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }

  for (const [key, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const [siteId, fromS] = key.split('|') as [SiteId, string];
    const w = { from: Number(fromS), to: Number(fromS) + size };
    const label = `${clockOf(w.from)} to ${clockOf(w.to)}`;
    const site = siteName.get(siteId) ?? siteId;

    // Last mile: same last stop, and the last leg is a long walk or a rare bus.
    const s = ctx.opts.shuttle;
    const stops = new Map<string, Person[]>();
    for (const p of list) {
      const leg = p.commute!.ptLastLeg;
      if (!leg) continue;
      const long = leg.mode === 'walk' ? leg.minutes >= s.lastMileWalkMin : (leg.headwayMin ?? 0) >= s.lastMileHeadwayMin;
      if (long) stops.set(leg.from, [...(stops.get(leg.from) ?? []), p]);
    }
    for (const [stop, ps] of stops) {
      if (ps.length < min) continue;
      const ride = Math.max(...ps.map((p) => p.commute!.ptLastLeg!.minutes)) / 2;
      out.push({
        id: `${siteId}-last-${slug(stop)}-${clockOf(w.from).replace(':', '')}`,
        kind: 'lastMile',
        name: `${stop} to ${site}, ${label}`,
        window: { from: clockOf(w.from), to: clockOf(w.to) },
        people: ps.length,
        yearlyCostChf: yearlyCost(ctx, ps.length, Math.max(5, ride)),
        spacesFreed: ps.filter((p) => p.holdsPermit).length,
      });
    }

    // Feeder: greedy clusters around the home with the most bad-PT neighbours.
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
      const towns = new Map<string, number>();
      for (const q of bestN) towns.set(q.employee.home.town, (towns.get(q.employee.home.town) ?? 0) + 1);
      const town = [...towns.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
      const ride = bestN.reduce((a, q) => a + (q.commute!.modes.car?.minutes ?? q.commute!.carRoute.minutes), 0) / bestN.length;
      out.push({
        id: `${siteId}-feeder-${slug(town)}-${clockOf(w.from).replace(':', '')}`,
        kind: 'feeder',
        name: `${town} area to ${site}, ${label}`,
        window: { from: clockOf(w.from), to: clockOf(w.to) },
        people: bestN.length,
        yearlyCostChf: yearlyCost(ctx, bestN.length, round(ride)),
        spacesFreed: bestN.filter((q) => q.holdsPermit).length,
      });
    }
  }
  return out.sort((a, b) => b.people - a.people || a.id.localeCompare(b.id));
}

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
