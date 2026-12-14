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
import { parkRailUseful, shiftGapMin, type Context, type Person } from './people.js';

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

/** Tier 1 and 2 people of a daily policy: a need (reduced mobility) or a shift before the first PT. */
function hasNeed(p: Person): boolean {
  return !!p.employee.declared.reducedMobility || (shiftGapMin(p) ?? 0) > 0;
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
  const o = ctx.opts;
  const f = o.findings;
  const people = ctx.people.filter((p) => p.employee.siteId === siteId);
  const use = usageOf(ctx, people);
  const u = (p: Person) => use.get(p.employee.id)!;
  const row = (p: Person, cells: FindingRow['cells']): FindingRow => ({ employeeId: p.employee.id, name: nameOf(p), cells });
  const out: Finding[] = [];
  const walkable = (p: Person) => {
    const w = walkMin(p);
    return w !== null && w <= o.walkMaxMin;
  };

  // 1. Turned away: a need for the car (shift before the first PT, reduced mobility) and day requests not served.
  const away = people.filter((p) => hasNeed(p) && !walkable(p) && u(p).refused + u(p).waitlisted >= f.minTurnedAwayDays).sort((a, b) => u(b).refused + u(b).waitlisted - (u(a).refused + u(a).waitlisted));
  const awayDays = away.reduce((a, p) => a + u(p).refused + u(p).waitlisted, 0);
  out.push({
    id: 'turnedAway',
    kind: 'hurt',
    figure: awayDays,
    unit: 'days',
    people: away.length,
    facts: { n: away.length, days: awayDays, refused: away.reduce((a, p) => a + u(p).refused, 0) },
    columns: ['start', 'firstPt', 'refused', 'waitlisted', 'parked'],
    rows: away.map((p) => row(p, { start: p.start, firstPt: p.commute?.firstPtArrival ?? null, refused: u(p).refused, waitlisted: u(p).waitlisted, parked: u(p).parkedDays })),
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
    columns: ['km', 'ebike', 'car', 'climb'],
    rows: bike.map((p) => row(p, { km: round1(p.commute!.modes.ebike?.km ?? p.commute!.modes.bike?.km ?? 0), ebike: p.commute!.modes.ebike!.minutes, car: car(p), climb: p.commute!.bikeClimbM })),
    action: { key: 'offers', route: 'offers' },
  });

  // 8. Long PT commutes: people who do not park and spend an hour or more on PT, or have no usable PT.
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
    facts: { n: long.length, median: median(long.map((p) => p.commute!.modes.pt!.minutes)), min: f.longPtMin },
    // Cyprien 14 Dec: the start (a shift's) and the first PT arrival, so a long trip for a 04:30 shift reads as such.
    columns: ['town', 'start', 'firstPt', 'pt', 'car', 'changes'],
    rows: long.map((p) => row(p, { town: p.employee.home.town, start: p.start, firstPt: p.commute!.firstPtArrival ?? null, pt: p.commute!.modes.pt!.minutes, car: car(p), changes: p.commute!.modes.pt!.changes })),
  });

  return out.filter((x) => x.people > 0 || (x.idle?.length ?? 0) > 0);
}
