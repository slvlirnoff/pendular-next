/**
 * The aggregate figures of the insights screen (A9): share of staff within 30, 45 and 60 min by
 * mode, PT/car ratio per department and site, and homes per hectare with a privacy threshold.
 */
import type { FindingId, InsightsView } from '../contract/dto.js';
import type { EmployeeId, FinderId, Segment } from '../types.js';
import { hectareCentre, lv95ToWgs84, pct, round } from './geo.js';
import type { Context, Person } from './people.js';

export function withinShares(people: Person[]): InsightsView['within'] {
  const recs = people.filter((p) => p.commute).map((p) => p.commute!);
  const of = (m: 'pt' | 'bike' | 'car') => {
    const mins = recs.map((r) => r.modes[m]?.minutes ?? Infinity);
    const share = (lim: number) => pct(mins.filter((x) => x <= lim).length, mins.length);
    return { m30: share(30), m45: share(45), m60: share(60) };
  };
  return { pt: of('pt'), bike: of('bike'), car: of('car') };
}

/** Mean PT/car ratio per group; groups under the privacy threshold are left out. */
export function ratioBy(people: Person[], key: (p: Person) => string, threshold: number): { key: string; ratio: number; people: number }[] {
  const groups = new Map<string, number[]>();
  for (const p of people) if (p.commute) groups.set(key(p), [...(groups.get(key(p)) ?? []), p.commute.ptCarRatio]);
  return [...groups.entries()]
    .filter(([, rs]) => rs.length >= threshold)
    .map(([k, rs]) => ({ key: k, ratio: round(rs.reduce((a, x) => a + x, 0) / rs.length, 2), people: rs.length }))
    .sort((a, b) => b.ratio - a.ratio || a.key.localeCompare(b.key));
}

type Cell = InsightsView['cells'][number];

/**
 * Homes per hectare by segment. A hectare under the privacy threshold is merged into its square
 * kilometre, and that into its 5 km square; what is still under the threshold is hidden.
 * Cells are keyed and placed at the centre of the square they end up as. `byFinder` counts the
 * cell's people each finder picks (the cell is already over the threshold, so counts are safe to show).
 */
export function homeCells(people: Person[], threshold: number, finders: Map<FinderId, Set<EmployeeId>> = new Map(), findings: Map<FindingId, Set<EmployeeId>> = new Map()): Cell[] {
  interface Acc { e: number; n: number; size: number; people: Person[] }
  const keyOf = (e: number, n: number, size: number) => `${size}|${Math.floor(e / size)}|${Math.floor(n / size)}`;
  const level = (list: Acc[], size: number): Map<string, Acc> => {
    const m = new Map<string, Acc>();
    for (const a of list) {
      const k = keyOf(a.e, a.n, size);
      const cur = m.get(k) ?? { e: Math.floor(a.e / size) * size + size / 2, n: Math.floor(a.n / size) * size + size / 2, size, people: [] };
      cur.people.push(...a.people);
      m.set(k, cur);
    }
    return m;
  };
  const start: Acc[] = [];
  for (const p of people) {
    if (!p.commute?.hectare) continue;
    const c = hectareCentre(p.commute.hectare);
    start.push({ e: c.e, n: c.n, size: 100, people: [p] });
  }
  const kept: Acc[] = [];
  let pending = [...level(start, 100).values()];
  for (const size of [1000, 5000]) {
    const small = pending.filter((a) => a.people.length < threshold);
    kept.push(...pending.filter((a) => a.people.length >= threshold));
    pending = [...level(small, size).values()];
  }
  kept.push(...pending.filter((a) => a.people.length >= threshold));
  return kept
    .map((a) => {
      const bySegment: Record<Segment, number> = { goodPt: 0, cycling: 0, noAlternative: 0 };
      for (const p of a.people) bySegment[p.commute!.segment]++;
      const byFinder: Partial<Record<FinderId, number>> = {};
      for (const [id, ids] of finders) {
        const n = a.people.filter((p) => ids.has(p.employee.id)).length;
        if (n) byFinder[id] = n;
      }
      const byFinding: Partial<Record<FindingId, number>> = {};
      for (const [id, ids] of findings) {
        const n = a.people.filter((p) => ids.has(p.employee.id)).length;
        if (n) byFinding[id] = n;
      }
      const { lat, lon } = lv95ToWgs84(a.e, a.n);
      return { e: a.e, n: a.n, lat: round(lat, 5), lon: round(lon, 5), people: a.people.length, bySegment, permits: a.people.filter((p) => p.holdsPermit).length, byFinder, ...(findings.size ? { byFinding } : {}), sizeM: a.size };
    })
    .sort((a, b) => a.e - b.e || a.n - b.n);
}

export function sitePeople(ctx: Context, siteId: string): Person[] {
  return ctx.people.filter((p) => p.employee.siteId === siteId && p.commute && p.employee.home.location);
}
