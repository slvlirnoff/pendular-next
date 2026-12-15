/**
 * Parking use (reports review U0, Cyprien 14 Dec): how full the car parks got over a period, and how
 * often people were turned away. One builder for the desk's Parking use page, its workbook and the
 * Parking and costs PDF, in the API and in mock mode.
 *
 * Booked spaces of a day = car spaces held by a permit (not released) or booked for the day, at the
 * day's busiest time segment, from the engine's occupancy (the same figures as the Occupancy grid).
 * Pool vehicles, motorbike and bike spaces are left out (`holdsCars`). Unmet = day requests still
 * waiting when the day came; refused = day requests refused (the monthly quota, by the desk).
 */
import type { CarPark, CarParkKind, Employee, EmployeeId, Grant, IsoDate, ParkingRequest, SiteId, Weekday } from '../types.js';
import type { ProcessContext } from '../engine/context.js';
import { occupancy } from '../engine/occupancy.js';
import { activeOn, isPermit } from '../engine/common.js';
import { holdsCars } from '../engine/spaces.js';
import { workCalendar } from '../calendar.js';
import { addDays } from '../engine/dates.js';

export const USE_WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** One working day of one car park. */
export interface ParkingUseDay {
  date: IsoDate;
  /** Car spaces held or booked at the busiest time of the day. */
  used: number;
  /** Car spaces that day (closed spaces taken off). */
  spaces: number;
  /** Day requests still waiting when the day came. */
  unmet: number;
  /** Day requests refused for that day. */
  refused: number;
}

export interface ParkingUseStats {
  /** Booked spaces on the middle day, and on the day busier than 85 % and 95 % of the days. */
  median: number;
  p85: number;
  p95: number;
  max: number;
  maxDate: IsoDate | null;
  mean: number;
  /** Working days at 85 % of the spaces or more, at 95 % or more. */
  days85: number;
  days95: number;
}

export interface ParkingUseMonth {
  month: string;
  days: number;
  mean: number;
  max: number;
  unmet: number;
  daysUnmet: number;
  refused: number;
  released: number;
  rebooked: number;
  dayBookings: number;
  visitors: number;
}

export interface ParkingUseCarPark {
  carParkId: string;
  name: string;
  siteId: SiteId;
  kind: CarParkKind;
  /** Car spaces (pool vehicles, motorbikes and bikes left out). */
  spaces: number;
  /** Permits held on the last day of the period. */
  permits: number;
  stats: ParkingUseStats;
  byWeekday: { weekday: Weekday; days: number; mean: number; p90: number }[];
  byMonth: ParkingUseMonth[];
  days: ParkingUseDay[];
  /** Released days, and those a colleague booked, by weekday. */
  releases: { released: number; rebooked: number; byWeekday: { weekday: Weekday; released: number; rebooked: number }[] };
  unmet: { requests: number; days: number };
  refused: { requests: number; days: number };
  dayBookings: number;
  visitors: number;
}

/** Permit holders against staff, by one way of grouping people (HR, mobility manager). */
export interface PermitShareGroup {
  by: 'department' | 'contract' | 'distance' | 'grade';
  rows: { key: string; staff: number; holders: number }[];
}

export interface ParkingUseView {
  from: IsoDate;
  to: IsoDate;
  siteId?: SiteId;
  /** Working days counted. */
  days: number;
  carParks: ParkingUseCarPark[];
  /** All car parks together, day by day (the busiest time of each car park, added). */
  total: { spaces: number; stats: ParkingUseStats; unmet: number; refused: number; released: number; rebooked: number; /** Working days with a day request left waiting at any of the car parks. */ unmetDays: number };
  /** Permit share on the last day, by group. Grade only for HR (`withGrade`). */
  permitShare: PermitShareGroup[];
}

/**
 * ST10c: the day figures of a window, for every car park: the working days (used, spaces, unmet,
 * refused) and the granted bookings by month (`${carParkId}|${month}`). The API keeps them per month.
 */
export interface UsePart {
  days: Record<string, ParkingUseDay[]>;
  booked: Record<string, { dayBookings: number; visitors: number }>;
}

export interface ParkingUseInput {
  ctx: ProcessContext;
  /** Day requests of the window (with `part`, unused). */
  requests?: ParkingRequest[];
  /** ST10c: the day figures from..last (default: computed here from `ctx` and `requests`). */
  part?: (from: IsoDate, last: IsoDate) => UsePart;
  employees: Employee[];
  /** Home to site, km (commute records). */
  homeKm?: ReadonlyMap<EmployeeId, number>;
  from: IsoDate;
  to: IsoDate;
  /** Days after today are left out (a forecast is not use). */
  today: IsoDate;
  siteId?: SiteId | undefined;
  withGrade?: boolean;
}

/** The value below which `p` of the sorted values fall (linear between neighbours). */
export function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const k = (sorted.length - 1) * p;
  const f = Math.floor(k);
  const c = Math.min(f + 1, sorted.length - 1);
  return sorted[f]! + (sorted[c]! - sorted[f]!) * (k - f);
}

const r1 = (n: number) => Math.round(n * 10) / 10;

function statsOf(days: { date: IsoDate; used: number; spaces: number }[]): ParkingUseStats {
  const used = days.map((d) => d.used).sort((a, b) => a - b);
  let max = 0;
  let maxDate: IsoDate | null = null;
  for (const d of days) if (d.used > max || maxDate === null) [max, maxDate] = [d.used, d.date];
  return {
    median: Math.round(percentile(used, 0.5)),
    p85: Math.round(percentile(used, 0.85)),
    p95: Math.round(percentile(used, 0.95)),
    max,
    maxDate,
    mean: r1(used.reduce((a, b) => a + b, 0) / (used.length || 1)),
    days85: days.filter((d) => d.spaces > 0 && d.used >= 0.85 * d.spaces).length,
    days95: days.filter((d) => d.spaces > 0 && d.used >= 0.95 * d.spaces).length,
  };
}

const weekdayOf = (d: IsoDate): Weekday => USE_WEEKDAYS[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]!;

/** Day offers: the occasional type (a motorbike day holds no car space). */
function dayOfferIds(ctx: ProcessContext): Set<string> {
  return new Set(ctx.offers.filter((o) => o.type === 'occasional').map((o) => o.id));
}

/** Per car park and date: day requests refused and still waiting when the day came. */
function turnedAway(ctx: ProcessContext, requests: ParkingRequest[], parks: Set<string>, from: IsoDate, last: IsoDate) {
  const day = dayOfferIds(ctx);
  const refused = new Map<string, number>();
  const unmet = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const inRange = (d: IsoDate) => d >= from && d <= last;
  const reqById = new Map<string, ParkingRequest>();
  for (const r of requests) {
    if (!day.has(r.offerId) || !r.carParkId || !parks.has(r.carParkId)) continue;
    reqById.set(r.id, r);
    const days = new Set<IsoDate>();
    if (r.status === 'refused') for (const d of r.dates ?? []) days.add(d);
    for (const h of r.history) if (h.action === 'refuseDays') for (const d of (h as { days?: IsoDate[] }).days ?? []) days.add(d);
    for (const d of days) if (inRange(d)) bump(refused, `${r.carParkId}|${d}`);
  }
  // Waiting when the day came: the day's booking never granted, its request not refused or withdrawn.
  for (const b of ctx.bookings) {
    if (b.visitor || !parks.has(b.carParkId) || !inRange(b.date) || (b.status !== 'waitlisted' && b.status !== 'requested')) continue;
    const r = reqById.get(b.requestId ?? '');
    if (!r || r.status === 'refused' || r.status === 'cancelled') continue;
    bump(unmet, `${b.carParkId}|${b.date}`);
  }
  return { refused, unmet };
}

/** ST10c: the day figures of every car park from..last (see UsePart). */
export function usePart(ctx: ProcessContext, requests: ParkingRequest[], from: IsoDate, last: IsoDate): UsePart {
  const parkIds = new Set(ctx.carParks.map((c) => c.id));
  const carPools = new Set(ctx.pools.filter((p) => parkIds.has(p.carParkId) && holdsCars(p)).map((p) => p.id));
  const away = turnedAway(ctx, requests, parkIds, from, last);
  const out: UsePart = { days: {}, booked: {} };
  for (const cp of ctx.carParks) {
    const cal = workCalendar(ctx.config, cp.siteId);
    // Per working day and time segment: car spaces used and their number; the day is its busiest segment.
    const perDay = new Map<IsoDate, Map<string, [number, number]>>();
    for (const c of from <= last ? occupancy(cp.id, from, last, ctx) : []) {
      if (c.part === 'full' || !carPools.has(c.poolId) || !cal.isWorkingDay(c.date)) continue;
      const d = perDay.get(c.date) ?? new Map<string, [number, number]>();
      const x = d.get(c.part) ?? [0, 0];
      x[0] += c.granted + c.booked;
      x[1] += c.capacity;
      d.set(c.part, x);
      perDay.set(c.date, d);
    }
    out.days[cp.id] = [...perDay.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([date, segs]) => {
        const xs = [...segs.values()];
        const k = `${cp.id}|${date}`;
        return { date, used: Math.max(0, ...xs.map((x) => x[0])), spaces: Math.max(0, ...xs.map((x) => x[1])), unmet: away.unmet.get(k) ?? 0, refused: away.refused.get(k) ?? 0 };
      });
  }
  for (const b of ctx.bookings) {
    if (!parkIds.has(b.carParkId) || b.status !== 'granted' || b.date < from || b.date > last || (b.poolId && !carPools.has(b.poolId))) continue;
    const k = `${b.carParkId}|${b.date.slice(0, 7)}`;
    const x = (out.booked[k] ??= { dayBookings: 0, visitors: 0 });
    if (b.visitor) x.visitors++;
    else x.dayBookings++;
  }
  return out;
}

/** U0: parking use of a period, per car park, with the permit share by group. */
export function parkingUse(input: ParkingUseInput): ParkingUseView {
  const { ctx, from } = input;
  // Use is what happened: the period stops yesterday when it reaches today (today's day is not over).
  const yesterday = addDays(input.today, -1);
  const last = input.to < yesterday ? input.to : yesterday;
  const parks = ctx.carParks.filter((c) => !input.siteId || c.siteId === input.siteId);
  const parkIds = new Set(parks.map((c) => c.id));
  const carPools = new Set(ctx.pools.filter((p) => parkIds.has(p.carParkId) && holdsCars(p)).map((p) => p.id));
  const part = input.part ? input.part(from, last) : usePart(ctx, input.requests ?? [], from, last);
  const releases = ctx.releases.filter((r) => !r.undoneAt && parkIds.has(r.carParkId) && r.date >= from && r.date <= last);
  const totalByDate = new Map<IsoDate, { used: number; spaces: number }>();
  const unmetDates = new Set<IsoDate>();
  let workingDays = 0;

  const carParks = parks.map((cp): ParkingUseCarPark => {
    const days: ParkingUseDay[] = part.days[cp.id] ?? [];
    workingDays = Math.max(workingDays, days.length);
    for (const d of days) {
      const t = totalByDate.get(d.date) ?? { used: 0, spaces: 0 };
      t.used += d.used;
      t.spaces += d.spaces;
      totalByDate.set(d.date, t);
      if (d.unmet > 0) unmetDates.add(d.date);
    }
    const mine = releases.filter((r) => r.carParkId === cp.id);
    const relWeight = (r: { part?: string }) => (r.part && r.part !== 'full' ? 0.5 : 1);
    const booked = (month?: string) => {
      let dayBookings = 0;
      let visitors = 0;
      for (const [k, x] of Object.entries(part.booked)) {
        const [c, m] = k.split('|');
        if (c !== cp.id || (month && m !== month)) continue;
        dayBookings += x.dayBookings;
        visitors += x.visitors;
      }
      return { dayBookings, visitors };
    };
    const months = new Map<string, ParkingUseDay[]>();
    for (const d of days) months.set(d.date.slice(0, 7), [...(months.get(d.date.slice(0, 7)) ?? []), d]);
    const sumBy = <T,>(xs: T[], f: (x: T) => number) => r1(xs.reduce((a, x) => a + f(x), 0));
    const spacesNow = days.length ? days[days.length - 1]!.spaces : ctx.pools.filter((p) => p.carParkId === cp.id && holdsCars(p)).reduce((a, p) => a + p.spaces, 0);
    return {
      carParkId: cp.id,
      name: cp.name,
      siteId: cp.siteId,
      kind: cp.kind,
      spaces: ctx.pools.filter((p) => p.carParkId === cp.id && holdsCars(p)).reduce((a, p) => a + p.spaces, 0) || spacesNow,
      permits: ctx.grants.filter((g: Grant) => isPermit(g) && g.carParkId === cp.id && activeOn(g, last)).length,
      stats: statsOf(days),
      byWeekday: USE_WEEKDAYS.map((weekday) => {
        const xs = days.filter((d) => weekdayOf(d.date) === weekday).map((d) => d.used).sort((a, b) => a - b);
        return { weekday, days: xs.length, mean: r1(xs.reduce((a, b) => a + b, 0) / (xs.length || 1)), p90: Math.round(percentile(xs, 0.9)) };
      }).filter((w) => w.days > 0),
      byMonth: [...months.entries()].map(([month, ds]) => {
        const inMonth = (d: IsoDate) => d.slice(0, 7) === month;
        const rel = mine.filter((r) => inMonth(r.date));
        const bk = booked(month);
        return {
          month,
          days: ds.length,
          mean: r1(ds.reduce((a, d) => a + d.used, 0) / ds.length),
          max: Math.max(...ds.map((d) => d.used)),
          unmet: ds.reduce((a, d) => a + d.unmet, 0),
          daysUnmet: ds.filter((d) => d.unmet > 0).length,
          refused: ds.reduce((a, d) => a + d.refused, 0),
          released: sumBy(rel, relWeight),
          rebooked: sumBy(rel.filter((r) => r.rebookedBy), relWeight),
          dayBookings: bk.dayBookings,
          visitors: bk.visitors,
        };
      }),
      days,
      releases: {
        released: sumBy(mine, relWeight),
        rebooked: sumBy(mine.filter((r) => r.rebookedBy), relWeight),
        byWeekday: USE_WEEKDAYS.slice(0, 5).map((weekday) => {
          const xs = mine.filter((r) => weekdayOf(r.date) === weekday);
          return { weekday, released: sumBy(xs, relWeight), rebooked: sumBy(xs.filter((r) => r.rebookedBy), relWeight) };
        }),
      },
      unmet: { requests: days.reduce((a, d) => a + d.unmet, 0), days: days.filter((d) => d.unmet > 0).length },
      refused: { requests: days.reduce((a, d) => a + d.refused, 0), days: days.filter((d) => d.refused > 0).length },
      ...booked(),
    };
  });

  const total = [...totalByDate.entries()].map(([date, t]) => ({ date, ...t }));
  return {
    from,
    to: last,
    ...(input.siteId ? { siteId: input.siteId } : {}),
    days: workingDays,
    carParks,
    total: {
      spaces: carParks.reduce((a, c) => a + c.spaces, 0),
      stats: statsOf(total),
      unmet: carParks.reduce((a, c) => a + c.unmet.requests, 0),
      refused: carParks.reduce((a, c) => a + c.refused.requests, 0),
      released: r1(carParks.reduce((a, c) => a + c.releases.released, 0)),
      rebooked: r1(carParks.reduce((a, c) => a + c.releases.rebooked, 0)),
      unmetDays: unmetDates.size,
    },
    permitShare: permitShare(input, parks, last),
  };
}

const CONTRACT_BANDS: [number, string][] = [
  [60, 'under60'],
  [80, '60to79'],
  [100, '80to99'],
];
const DISTANCE_BANDS: [number, string][] = [
  [5, 'under5'],
  [10, '5to10'],
  [20, '10to20'],
  [40, '20to40'],
];

/** Band keys, in order: contract `under60` … `full`, distance `under5` … `40plus`, `unknown` last. */
export const CONTRACT_BAND_KEYS = [...CONTRACT_BANDS.map((b) => b[1]), 'full'];
export const DISTANCE_BAND_KEYS = [...DISTANCE_BANDS.map((b) => b[1]), '40plus', 'unknown'];

function band(v: number | undefined, bands: [number, string][], top: string): string {
  if (v === undefined) return 'unknown';
  for (const [lim, key] of bands) if (v < lim) return key;
  return top;
}

/** Permit holders (not carpool passengers) of the car parks on `day`, against the staff of their sites. */
function permitShare(input: ParkingUseInput, parks: CarPark[], day: IsoDate): PermitShareGroup[] {
  const parkIds = new Set(parks.map((c) => c.id));
  const sites = new Set(parks.map((c) => c.siteId));
  const holders = new Set(input.ctx.grants.filter((g) => isPermit(g) && g.carParkId && parkIds.has(g.carParkId) && activeOn(g, day)).map((g) => g.employeeId));
  const staff = input.employees.filter((e) => sites.has(e.siteId) && (!e.employment?.from || e.employment.from <= day) && (!e.employment?.to || e.employment.to >= day));
  const group = (by: PermitShareGroup['by'], keyOf: (e: Employee) => string, order?: string[]): PermitShareGroup => {
    const m = new Map<string, { staff: number; holders: number }>();
    for (const e of staff) {
      const k = keyOf(e);
      const x = m.get(k) ?? { staff: 0, holders: 0 };
      x.staff++;
      if (holders.has(e.id)) x.holders++;
      m.set(k, x);
    }
    const rows = [...m.entries()].map(([key, x]) => ({ key, ...x }));
    rows.sort(order ? (a, b) => order.indexOf(a.key) - order.indexOf(b.key) : (a, b) => (a.key < b.key ? -1 : 1));
    return { by, rows };
  };
  const out = [
    group('department', (e) => e.department || '—'),
    group('contract', (e) => band(e.contractPct ?? 100, CONTRACT_BANDS, 'full'), CONTRACT_BAND_KEYS),
    group('distance', (e) => band(input.homeKm?.get(e.id), DISTANCE_BANDS, '40plus'), DISTANCE_BAND_KEYS),
  ];
  if (input.withGrade) out.push(group('grade', (e) => e.hr?.grade ?? '—'));
  return out.filter((g) => g.rows.length > 0);
}
