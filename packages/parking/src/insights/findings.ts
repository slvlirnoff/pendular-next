/**
 * Findings (Insights review, Cyprien 14 Dec): facts of the year that change a decision of the
 * mobility desk, each with its people, its figure and where to act. They read what happened (day
 * requests turned away, days parked, releases, pools) next to the commute records, rather than the
 * commute records alone as the finders do.
 *
 * Ranked by what they cost (Q5, "both"): people turned away first, then spaces (days parked by
 * people next to the site, idle spaces, carpool pairs), then CO2, then commutes to look after.
 * Thresholds are fixed options for now (`InsightsOptions.findings`); I11 learns them per site from
 * the people who already commute that way.
 */
import type { Finding, FindingRow, IdleSpaceRow } from '../contract/dto.js';
import type { CarPark, EmployeeId, Grant, IsoDate, SiteId, SpacePool, Weekday } from '../types.js';
import { carpoolCrews } from './carpool.js';
import { minutesOf, parkRailUseful, shiftGapMin, type Context, type Person } from './people.js';
import { homeGap } from '../engine/rules.js';
import { aboard, isLiveCrew, nearestFit, type MatchWorld } from '../engine/carpool.js';

const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** I0: what one person did in the year, up to today. */
export interface Usage {
  /** Days with a day booking (granted, not for a visitor). */
  dayDays: number;
  /** Working days on a permit (not as a passenger), less the days released. */
  permitDays: number;
  parkedDays: number;
  /** Day-request days refused, and still waiting when the day came. */
  refused: number;
  waitlisted: number;
  /** Days the desk allowed over the monthly quota. */
  overQuota: number;
  /** Drives to work: a permit of their own, or at least `parksFromDays` day bookings. */
  parks: boolean;
}

const addDay = (d: IsoDate, n = 1): IsoDate => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** The year the findings read: the year of `today` (else of the latest booking). */
export function yearOf(ctx: Context): { from: IsoDate; to: IsoDate } {
  const today = ctx.input.today ?? (ctx.input.bookings ?? []).reduce<IsoDate>((a, b) => (b.date > a ? b.date : a), '2026-01-01');
  return { from: `${today.slice(0, 4)}-01-01`, to: today };
}

/** I0: usage per person in the year, from bookings, releases, requests and permits. */
export function usageOf(ctx: Context, people: Person[] = ctx.people): Map<EmployeeId, Usage> {
  const { from, to } = yearOf(ctx);
  const inYear = (d: IsoDate) => d >= from && d <= to;
  const ids = new Set(people.map((p) => p.employee.id));
  const occasional = new Set((ctx.input.offers ?? []).filter((o) => o.type === 'occasional').map((o) => o.id));
  const isDay = (offerId: string) => (occasional.size ? occasional.has(offerId) : offerId === 'occasional');
  const dayDates = new Map<EmployeeId, Set<IsoDate>>();
  for (const b of ctx.input.bookings ?? []) {
    if (!ids.has(b.employeeId) || b.visitor || b.status !== 'granted' || !inYear(b.date)) continue;
    const set = dayDates.get(b.employeeId) ?? new Set();
    set.add(b.date);
    dayDates.set(b.employeeId, set);
  }
  const released = new Map<string, Set<IsoDate>>();
  for (const r of ctx.input.releases ?? []) {
    if (!ids.has(r.employeeId) || r.undoneAt || !inYear(r.date)) continue;
    const set = released.get(r.grantId) ?? new Set();
    set.add(r.date);
    released.set(r.grantId, set);
  }
  const refused = new Map<EmployeeId, number>();
  const waitlisted = new Map<EmployeeId, number>();
  const overQuota = new Map<EmployeeId, number>();
  for (const r of ctx.input.requests ?? []) {
    if (!ids.has(r.employeeId) || !isDay(r.offerId)) continue;
    const past = (r.dates ?? []).filter(inYear).length;
    if (r.status === 'refused') refused.set(r.employeeId, (refused.get(r.employeeId) ?? 0) + past);
    if (r.status === 'waitlisted') waitlisted.set(r.employeeId, (waitlisted.get(r.employeeId) ?? 0) + past);
    const allowed = r.history.filter((e) => e.action === 'allowOverQuota').flatMap((e) => (e as { days?: IsoDate[] }).days ?? []).filter(inYear).length;
    if (allowed) overQuota.set(r.employeeId, (overQuota.get(r.employeeId) ?? 0) + allowed);
  }
  // Permits of the whole year, not only those active today: a permit that ended in June still parked until June.
  const permits = new Map<EmployeeId, Grant[]>();
  for (const g of ctx.input.grants) {
    if (!ids.has(g.employeeId) || (g.kind !== 'permit' && g.kind !== 'carpoolPermit') || g.crewRole === 'passenger') continue;
    if ((g.endedOn ?? g.to) < from || g.from > to) continue;
    permits.set(g.employeeId, [...(permits.get(g.employeeId) ?? []), g]);
  }
  const out = new Map<EmployeeId, Usage>();
  const min = ctx.opts.findings.parksFromDays;
  for (const p of people) {
    const id = p.employee.id;
    const wd = new Set(p.employee.workPattern.weekdays);
    let permitDays = 0;
    for (const g of permits.get(id) ?? []) {
      const end = (g.endedOn ?? g.to) < to ? (g.endedOn ?? g.to) : to;
      const rel = released.get(g.id);
      for (let d = g.from > from ? g.from : from; d <= end; d = addDay(d)) {
        if (wd.has(WEEKDAYS[new Date(`${d}T12:00:00Z`).getUTCDay()]!) && !rel?.has(d)) permitDays++;
      }
    }
    const dayDays = dayDates.get(id)?.size ?? 0;
    const holds = (permits.get(id)?.length ?? 0) > 0 && p.holdsPermit;
    out.set(id, {
      dayDays,
      permitDays,
      parkedDays: dayDays + permitDays,
      refused: refused.get(id) ?? 0,
      waitlisted: waitlisted.get(id) ?? 0,
      overQuota: overQuota.get(id) ?? 0,
      parks: holds || dayDays >= min,
    });
  }
  return out;
}

const nameOf = (p: Person) => `${p.employee.firstName} ${p.employee.lastName}`.trim();
const pctOf = (p: Person) => (p.employee.contractPct ?? 100) / 100;
const round1 = (x: number) => Math.round(x * 10) / 10;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)]! : 0;
};

/** The 75th percentile (nearest rank). */
const p75 = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(s.length * 0.75) - 1)]!;
};
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** I11: fewest people who already commute that way for a limit to be learned from them. */
export const LEARN_MIN_PEOPLE = 30;

/** I11: the limits of one site, and where they come from. */
export interface Learned {
  findings: Context['opts']['findings'];
  ebikeKm: number;
  /** People the PT and bike limits were read from; 0 = the defaults. */
  ptUsers: number;
  bikeUsers: number;
}

/**
 * I11 (Cyprien 14 Dec, Q7 "derive thresholds from data, it's insights"): a site's limits are what
 * three in four of the people who already come by PT (or by bike) live with: the 75th percentile
 * of their PT minutes and of PT minus car, and of their bike km and e-bike minus car. A site with
 * fewer than `LEARN_MIN_PEOPLE` such people keeps the defaults.
 */
export function learnedOf(ctx: Context, people: Person[], use: Map<EmployeeId, Usage>): Learned {
  const o = ctx.opts;
  const declared = (p: Person, modes: string[]) => {
    const d = p.declaredDays as Record<string, number | undefined>;
    const work = Object.entries(d).filter(([m]) => m !== 'telework').reduce((a, [, x]) => a + (x ?? 0), 0);
    const n = modes.reduce((a, m) => a + (d[m] ?? 0), 0);
    return work > 0 && n * 2 >= work;
  };
  const walks = (p: Person) => (p.commute?.modes.walk?.minutes ?? Infinity) <= o.walkMaxMin;
  const car = (p: Person) => p.commute!.modes.car?.minutes ?? p.commute!.carRoute.minutes;
  const bikeUser = (p: Person) => p.allocated === 'bikeSubsidy' || declared(p, ['bike', 'ebike']);
  const ptUser = (p: Person) =>
    !use.get(p.employee.id)?.parks && !walks(p) && !!p.commute?.modes.pt && !bikeUser(p) && (p.allocated === 'ptSubsidy' || declared(p, ['pt', 'parkRail']) || (!p.answer && p.allocated === 'none'));
  const pt = people.filter(ptUser);
  const bike = people.filter((p) => !use.get(p.employee.id)?.parks && bikeUser(p) && p.commute && (p.commute.modes.ebike?.km ?? p.commute.modes.bike?.km) !== undefined);
  const f = { ...o.findings };
  let ebikeKm = o.bike.ebikeKm;
  if (pt.length >= LEARN_MIN_PEOPLE) {
    f.ptMaxMin = clamp(Math.round(p75(pt.map((p) => p.commute!.modes.pt!.minutes))), 20, 90);
    f.ptExtraMin = clamp(Math.round(p75(pt.map((p) => p.commute!.modes.pt!.minutes - car(p)))), 0, 30);
  }
  if (bike.length >= LEARN_MIN_PEOPLE) {
    ebikeKm = clamp(Math.round(p75(bike.map((p) => p.commute!.modes.ebike?.km ?? p.commute!.modes.bike!.km)) * 10) / 10, 2, 20);
    const withEbike = bike.filter((p) => p.commute!.modes.ebike);
    if (withEbike.length >= LEARN_MIN_PEOPLE) f.bikeExtraMin = clamp(Math.round(p75(withEbike.map((p) => p.commute!.modes.ebike!.minutes - car(p)))), 0, 30);
  }
  return { findings: f, ebikeKm, ptUsers: pt.length >= LEARN_MIN_PEOPLE ? pt.length : 0, bikeUsers: bike.length >= LEARN_MIN_PEOPLE ? bike.length : 0 };
}

/** Tier 1 and 2 people of a daily policy: a need (reduced mobility) or a shift PT misses, way in or home. */
function hasNeed(p: Person): boolean {
  return !!p.employee.declared.reducedMobility || (shiftGapMin(p) ?? 0) > 0;
}

/** R4: why the person needs the car: reduced mobility, or the way PT misses their shift (in, home, both). */
function needOf(p: Person): 'reducedMobility' | 'wayIn' | 'wayHome' | 'both' {
  if (p.employee.declared.reducedMobility) return 'reducedMobility';
  const c = p.commute;
  const wayIn = !c?.firstPtArrival || minutesOf(c.firstPtArrival) > minutesOf(p.start) - (p.shiftBufferMin ?? 0);
  const home = c ? homeGap(c, p.end) : null;
  const wayHome = home !== null && home > 0;
  return wayIn && wayHome ? 'both' : wayHome ? 'wayHome' : 'wayIn';
}

/** The first PT home as a clock time, "none" when there is none that evening, null when not recorded. */
function ptHomeOf(p: Person): string | null {
  const h = p.commute?.ptHome;
  return h === undefined ? null : h === null ? 'none' : h.departure;
}

function walkMin(p: Person): number | null {
  return p.commute?.modes.walk?.minutes ?? null;
}

/** Spaces of a site nobody used: visitor and reserve pools at their busiest day, and releases in car parks with no daily round. */
function idleSpaces(ctx: Context, siteId: SiteId): IdleSpaceRow[] {
  const { from, to } = yearOf(ctx);
  const carParks = (ctx.input.carParks ?? []).filter((c: CarPark) => c.siteId === siteId);
  const ids = new Set(carParks.map((c) => c.id));
  const pools = (ctx.input.pools ?? []).filter((p: SpacePool) => ids.has(p.carParkId));
  const purpose = (p: SpacePool) => p.purpose ?? p.category;
  const out: IdleSpaceRow[] = [];
  for (const pool of pools.filter((p) => purpose(p) === 'visitor' || purpose(p) === 'reserve')) {
    const perDay = new Map<IsoDate, number>();
    for (const b of ctx.input.bookings ?? []) if (b.poolId === pool.id && b.status === 'granted' && b.date >= from && b.date <= to) perDay.set(b.date, (perDay.get(b.date) ?? 0) + 1);
    // Permits held in the pool today (a visitor's day comes as a booking; its grant is not a held space).
    const held = ctx.input.grants.filter((g) => g.poolId === pool.id && (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.from <= to && (g.endedOn ?? g.to) >= to).length;
    const used = Math.max(0, ...perDay.values()) + held;
    if (used < pool.spaces) out.push({ carParkId: pool.carParkId, poolId: pool.id, kind: 'pool', spaces: pool.spaces - used, used, openToDaily: pool.openToDaily === true });
  }
  // Releases in a car park with no occasional pool: before I10 no daily round offered them.
  for (const cp of carParks) {
    if (pools.some((p) => p.carParkId === cp.id && purpose(p) === 'occasional')) continue;
    const rel = (ctx.input.releases ?? []).filter((r) => r.carParkId === cp.id && !r.undoneAt && r.date >= from && r.date <= to);
    if (!rel.length) continue;
    const rebooked = rel.filter((r) => r.rebookedBy).length;
    if (rebooked < rel.length) out.push({ carParkId: cp.id, kind: 'releases', spaces: 0, used: rel.length, rebooked, openToDaily: true });
  }
  return out;
}

/** The findings of one site, ranked. */
export function findingsOf(ctx: Context, siteId: SiteId): Finding[] {
  const people = ctx.people.filter((p) => p.employee.siteId === siteId);
  const use = usageOf(ctx, people);
  const learned = learnedOf(ctx, people, use);
  const o = { ...ctx.opts, bike: { ...ctx.opts.bike, ebikeKm: learned.ebikeKm } };
  const f = learned.findings;
  const u = (p: Person) => use.get(p.employee.id)!;
  const row = (p: Person, cells: FindingRow['cells']): FindingRow => ({ employeeId: p.employee.id, name: nameOf(p), cells });
  const out: Finding[] = [];
  const walkable = (p: Person) => {
    const w = walkMin(p);
    return w !== null && w <= o.walkMaxMin;
  };

  // 1. Turned away: a need for the car (a shift PT misses, reduced mobility) and day requests not served.
  const away = people.filter((p) => hasNeed(p) && !walkable(p) && u(p).refused + u(p).waitlisted >= f.minTurnedAwayDays).sort((a, b) => u(b).refused + u(b).waitlisted - (u(a).refused + u(a).waitlisted));
  const awayDays = away.reduce((a, p) => a + u(p).refused + u(p).waitlisted, 0);
  out.push({
    id: 'turnedAway',
    kind: 'hurt',
    figure: awayDays,
    unit: 'days',
    people: away.length,
    facts: { n: away.length, days: awayDays, refused: away.reduce((a, p) => a + u(p).refused, 0) },
    // R4: which way PT misses (in, home, both), next to the first PT in and the first PT home.
    columns: ['need', 'start', 'firstPt', 'end', 'ptHome', 'refused', 'waitlisted', 'parked'],
    rows: away.map((p) => row(p, { need: needOf(p), start: p.start, firstPt: p.commute?.firstPtArrival ?? null, end: p.end, ptHome: ptHomeOf(p), refused: u(p).refused, waitlisted: u(p).waitlisted, parked: u(p).parkedDays })),
    action: { key: 'quotaExempt', route: 'rounds/policies' },
  });

  // 2. Short walk: people who park though they live a short walk away (Q1: no rule, the desk looks).
  const short = people.filter((p) => u(p).parks && walkable(p) && !p.employee.declared.reducedMobility).sort((a, b) => u(b).parkedDays - u(a).parkedDays);
  const shortDays = short.reduce((a, p) => a + u(p).parkedDays, 0);
  out.push({
    id: 'shortWalk',
    kind: 'space',
    figure: shortDays,
    unit: 'days',
    people: short.length,
    facts: { n: short.length, days: shortDays, walk: o.walkMaxMin, overQuota: short.reduce((a, p) => a + u(p).overQuota, 0) },
    columns: ['walk', 'parked', 'overQuota'],
    rows: short.map((p) => row(p, { walk: walkMin(p), parked: u(p).parkedDays, overQuota: u(p).overQuota })),
  });

  // 3. Idle spaces: visitor and reserve spaces never used, releases nobody was offered.
  const idle = idleSpaces(ctx, siteId);
  const idleN = idle.reduce((a, x) => a + x.spaces, 0);
  const neverOffered = idle.filter((x) => x.kind === 'releases').reduce((a, x) => a + x.used - (x.rebooked ?? 0), 0);
  out.push({
    id: 'idleSpaces',
    kind: 'space',
    figure: idleN,
    unit: 'spaces',
    people: 0,
    facts: { spaces: idleN, releases: neverOffered },
    columns: [],
    rows: [],
    idle,
    action: { key: 'carParks', route: 'setup' },
  });

  // 4. Carpool pairs: colleagues who both park, on the same way, starting within the window.
  const parks = new Set(people.filter((p) => u(p).parks).map((p) => p.employee.id));
  // Only colleagues who both park free a space; a crew member who comes by PT today frees none.
  const crews = carpoolCrews(ctx)
    .filter((c) => c.siteId === siteId)
    .map((c) => ({ ...c, members: c.members.filter((m) => parks.has(m)) }))
    .filter((c) => c.members.length >= 2);
  const crewRows: FindingRow[] = crews.flatMap((c, i) =>
    c.members.map((m, j) => {
      const p = ctx.byId.get(m)!;
      return row(p, { crew: i + 1, role: j === 0 ? 'driver' : 'rider', town: p.employee.home.town, start: p.start, detour: j === 0 ? Math.round(c.detourMin) : null });
    }),
  );
  const freed = crews.reduce((a, c) => a + c.members.length - 1, 0);
  out.push({
    id: 'carpoolPairs',
    kind: 'space',
    figure: freed,
    unit: 'spaces',
    people: crewRows.length,
    facts: { crews: crews.length, n: crewRows.length, spaces: freed },
    source: crews.some((c) => c.measured) ? 'measured' : 'estimated',
    columns: ['crew', 'role', 'town', 'start', 'detour'],
    rows: crewRows,
    action: { key: 'crews', route: 'crews' },
  });

  // 5-7. People who park and have a way that costs them little time: PT, Park and Rail, e-bike. Not tier 1-2, not walkers.
  const drivers = people.filter((p) => u(p).parks && !hasNeed(p) && !walkable(p) && p.commute);
  const car = (p: Person) => p.commute!.modes.car?.minutes ?? p.commute!.carRoute.minutes;
  const taken = new Set<EmployeeId>();
  const co2 = (p: Person, alt: number) => Math.max(0, ((p.commute!.modes.car?.co2KgPerYear ?? 0) - alt) * pctOf(p));
  const pt = drivers.filter((p) => {
    const m = p.commute!.modes.pt?.minutes;
    return m !== undefined && m <= f.ptMaxMin && m <= car(p) + f.ptExtraMin;
  });
  for (const p of pt) taken.add(p.employee.id);
  const ptT = pt.reduce((a, p) => a + co2(p, p.commute!.modes.pt?.co2KgPerYear ?? 0), 0) / 1000;
  out.push({
    id: 'ptInReach',
    kind: 'co2',
    figure: round1(ptT),
    unit: 'tCo2',
    people: pt.length,
    facts: { n: pt.length, t: round1(ptT), extra: f.ptExtraMin, max: f.ptMaxMin },
    basis: { from: learned.ptUsers ? 'learned' : 'default', users: learned.ptUsers, mode: 'pt' },
    columns: ['car', 'pt', 'changes', 'co2'],
    rows: pt.sort((a, b) => co2(b, 0) - co2(a, 0)).map((p) => row(p, { car: car(p), pt: p.commute!.modes.pt!.minutes, changes: p.commute!.modes.pt!.changes, co2: Math.round(co2(p, p.commute!.modes.pt?.co2KgPerYear ?? 0)) })),
    action: { key: 'offers', route: 'offers' },
  });
  const pr = drivers.filter((p) => !taken.has(p.employee.id) && parkRailUseful(p, o) && (p.commute!.modes.parkRail?.minutes ?? Infinity) <= car(p) + f.ptExtraMin);
  for (const p of pr) taken.add(p.employee.id);
  const stations = new Map<string, number>();
  for (const p of pr) stations.set(p.commute!.parkRail!.station, (stations.get(p.commute!.parkRail!.station) ?? 0) + 1);
  const top = [...stations].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([s, n]) => `${s} (${n})`).join(', ');
  // The train part of the trip: the car km beyond the drive to the station.
  const prCo2 = (p: Person) => co2(p, ((p.commute!.modes.car?.co2KgPerYear ?? 0) * Math.min(1, p.commute!.parkRail!.driveMin / Math.max(1, car(p)))));
  const prT = pr.reduce((a, p) => a + prCo2(p), 0) / 1000;
  out.push({
    id: 'parkRail',
    kind: 'co2',
    figure: round1(prT),
    unit: 'tCo2',
    people: pr.length,
    facts: { n: pr.length, t: round1(prT), stations: top },
    basis: { from: learned.ptUsers ? 'learned' : 'default', users: learned.ptUsers, mode: 'pt' },
    columns: ['station', 'drive', 'parkRail', 'car'],
    rows: pr.map((p) => row(p, { station: p.commute!.parkRail!.station, drive: p.commute!.parkRail!.driveMin, parkRail: p.commute!.modes.parkRail?.minutes ?? null, car: car(p) })),
    action: { key: 'offers', route: 'offers' },
  });
  const bike = drivers.filter((p) => {
    const r = p.commute!;
    const km = r.modes.ebike?.km ?? r.modes.bike?.km;
    const min = r.modes.ebike?.minutes;
    return !taken.has(p.employee.id) && km !== undefined && min !== undefined && km <= o.bike.ebikeKm && r.bikeClimbM < o.bike.climbM && min <= car(p) + f.bikeExtraMin;
  });
  const bikeT = bike.reduce((a, p) => a + co2(p, 0), 0) / 1000;
  out.push({
    id: 'bike',
    kind: 'co2',
    figure: round1(bikeT),
    unit: 'tCo2',
    people: bike.length,
    facts: { n: bike.length, t: round1(bikeT), extra: f.bikeExtraMin, km: o.bike.ebikeKm },
    basis: { from: learned.bikeUsers ? 'learned' : 'default', users: learned.bikeUsers, mode: 'bike' },
    columns: ['km', 'ebike', 'car', 'climb'],
    rows: bike.map((p) => row(p, { km: round1(p.commute!.modes.ebike?.km ?? p.commute!.modes.bike?.km ?? 0), ebike: p.commute!.modes.ebike!.minutes, car: car(p), climb: p.commute!.bikeClimbM })),
    action: { key: 'offers', route: 'offers' },
  });

  // 7b. Flexible start (R5): people who park and whose PT 30 min earlier or later is within the limits PT in reach uses.
  const ptAt = ctx.input.routing?.ptAt;
  if (ptAt) {
    const fits = (x: { minutes: number } | null | undefined, p: Person) => !!x && x.minutes <= f.ptMaxMin && x.minutes <= car(p) + f.ptExtraMin;
    const flex = drivers
      .filter((p) => !taken.has(p.employee.id) && !bike.includes(p))
      .map((p) => ({ p, at: ptAt[p.employee.id] }))
      .filter((x) => x.at && (fits(x.at.early, x.p) || fits(x.at.late, x.p)));
    const shift = (x: (typeof flex)[number]) => (fits(x.at!.early, x.p) && (!fits(x.at!.late, x.p) || x.at!.early!.minutes <= x.at!.late!.minutes) ? -30 : 30);
    const flexT = flex.reduce((a, x) => a + co2(x.p, x.p.commute!.modes.pt?.co2KgPerYear ?? 0), 0) / 1000;
    out.push({
      id: 'flexStart',
      kind: 'co2',
      figure: round1(flexT),
      unit: 'tCo2',
      people: flex.length,
      facts: { n: flex.length, t: round1(flexT), earlier: flex.filter((x) => shift(x) < 0).length, later: flex.filter((x) => shift(x) > 0).length },
      basis: { from: learned.ptUsers ? 'learned' : 'default', users: learned.ptUsers, mode: 'pt' },
      source: 'measured',
      columns: ['start', 'pt', 'shift', 'ptShifted', 'car'],
      rows: flex.map((x) => {
        const d = shift(x);
        const alt = d < 0 ? x.at!.early! : x.at!.late!;
        return row(x.p, { start: x.p.start, pt: x.p.commute!.modes.pt?.minutes ?? null, shift: d, ptShifted: alt.minutes, car: car(x.p) });
      }),
      action: { key: 'offers', route: 'offers' },
    });
  }

  // 8. Opted in, no crew (R8): people who said yes to carpooling and ride with nobody, the reason and the nearest fit.
  const live = (ctx.input.crews ?? []).filter((c) => c.siteId === siteId && isLiveCrew(c));
  const riding = new Set(live.flatMap((c) => (aboard(c).length ? [c.driverId, ...aboard(c).map((x) => x.employeeId)] : [])));
  const alone = people.filter((p) => p.employee.carpool?.optedIn && !riding.has(p.employee.id) && !(p.employee.employment?.to && p.employee.employment.to < yearOf(ctx).to));
  if (alone.length) {
    const world: MatchWorld = { employees: ctx.input.employees, commuteOf: (e) => ctx.byId.get(e.id)?.commute ?? null, crews: ctx.input.crews ?? [], config: ctx.config.carpool };
    const left = new Set(ctx.input.employees.filter((e) => e.employment?.to && e.employment.to < yearOf(ctx).to).map((e) => e.id));
    const optedRows = alone.map((p) => {
      const opted = nearestFit(p.employee, world, { optedOnly: true, skip: new Set([...left, ...riding]) });
      const other = opted?.timesFit ? null : nearestFit(p.employee, world, { optedOnly: false, skip: left });
      const fit = opted?.timesFit ? opted : other?.timesFit ? other : (opted ?? other);
      const reason = opted?.timesFit ? 'match' : other?.timesFit ? 'colleague' : fit ? 'times' : 'none';
      const n = fit ? ctx.byId.get(fit.other.id) : undefined;
      return {
        reason,
        row: row(p, {
          role: p.employee.carpool!.role,
          town: p.employee.home.town,
          start: p.start,
          reason,
          nearest: n ? `${fit!.other.id} ${nameOf(n)}` : null,
          nearestTown: fit?.other.home.town ?? null,
          detour: fit ? fit.detourMin : null,
          gap: fit ? Math.max(fit.arriveGapMin, fit.departGapMin) : null,
        }),
      };
    });
    const order = ['match', 'colleague', 'times', 'none'];
    optedRows.sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason));
    const count = (r: string) => optedRows.filter((x) => x.reason === r).length;
    out.push({
      id: 'optedAlone',
      kind: 'space',
      figure: alone.length,
      unit: 'people',
      people: alone.length,
      facts: { n: alone.length, match: count('match'), colleague: count('colleague'), times: count('times'), none: count('none') },
      columns: ['role', 'town', 'start', 'reason', 'nearest', 'nearestTown', 'detour', 'gap'],
      rows: optedRows.map((x) => x.row),
      action: { key: 'crews', route: 'crews' },
    });
  }

  // 9. Long PT commutes: people who do not park and spend an hour or more on PT, or have no usable PT.
  const noUsable = ctx.config.badPt?.noUsablePtRatio ?? 5;
  const long = people
    .filter((p) => !u(p).parks && !walkable(p) && p.commute?.modes.pt && (p.commute.modes.pt.minutes >= f.longPtMin || (p.commute.ptCarRatio ?? 0) >= noUsable))
    .sort((a, b) => b.commute!.modes.pt!.minutes - a.commute!.modes.pt!.minutes);
  out.push({
    id: 'longPt',
    kind: 'care',
    figure: long.length,
    unit: 'people',
    people: long.length,
    facts: { n: long.length, median: median(long.map((p) => p.commute!.modes.pt!.minutes)), min: f.longPtMin, shiftTime: ptAt ? long.filter((p) => (ptAt[p.employee.id]?.at0800?.minutes ?? Infinity) < f.longPtMin).length : 0 },
    // Cyprien 14 Dec: the start (a shift's) and the first PT arrival, so a long trip for a 04:30 shift reads as such.
    // R4: "shift time" when the same trip arriving by 08:00 is shorter than the limit, else "far" (needs routing.json).
    columns: ['town', 'start', 'firstPt', 'pt', 'car', 'changes', ...(ptAt ? ['why', 'pt0800'] : [])],
    rows: long.map((p) => {
      const at8 = ptAt?.[p.employee.id]?.at0800;
      const why = !ptAt ? undefined : at8 && at8.minutes < f.longPtMin ? 'shiftTime' : 'far';
      return row(p, { town: p.employee.home.town, start: p.start, firstPt: p.commute!.firstPtArrival ?? null, pt: p.commute!.modes.pt!.minutes, car: car(p), changes: p.commute!.modes.pt!.changes, ...(ptAt ? { why: why!, pt0800: at8?.minutes ?? null } : {}) });
    }),
  });

  return out.filter((x) => x.people > 0 || (x.idle?.length ?? 0) > 0);
}
