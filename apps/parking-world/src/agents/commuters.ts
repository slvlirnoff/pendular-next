/**
 * W1: every employee, every working day. Two moments a day:
 *
 * - `plan` (10:00): a permit holder releases the days they will not come by car (holidays and planned
 *   home-office days ahead, other days the day before). Someone without a permit plans their car days
 *   once a week, on their own planning day, for the whole next week (kids, sport, appointments: Cyprien
 *   13 Dec), adds a day or two later as plans change, and cancels a booked day they no longer need.
 *   The tool's daily round decides each day at 15:00 the day before.
 * - `arrive` (07:30): who comes, how, and where the cars go. The world counts cars per car park; when
 *   more arrive than there are spaces, the ones left over report it as the tool lets them.
 *
 * Decisions come from named random streams (person, day, what), so they do not depend on order.
 */
import { parkFor } from '../company.js';
import type { Booking, Grant, IsoDate, Release } from '@pareto/parking/types';
import { grantStateOn, workCalendar } from '@pareto/parking';
import type { Tool } from '../api.js';
import { type Mode, type Person, type World, weekdayOf } from '../model.js';
import { stream } from '../rng.js';
import { addDays } from '@pareto/parking/dates';
import { ensureVehicles } from './life.js';

/** What the tool holds for a person on a day, read once per step. */
export interface Holdings {
  permit?: Grant;
  subsidy?: Grant;
  passenger?: Grant;
  released: boolean;
  booking?: Booking;
}

export interface DayStats {
  date: IsoDate;
  present: number;
  byMode: Record<Mode | 'home' | 'off' | 'sick' | 'trip', number>;
  carsByPark: Record<string, number>;
  capacityByPark: Record<string, number>;
  turnedAway: number;
}

const active = (g: Grant, d: IsoDate) => g.kind !== 'days' && g.kind !== 'visitor' && grantStateOn(g, d) === 'active';

export function holdingsOn(tool: Tool, date: IsoDate): Map<string, Holdings> {
  const out = new Map<string, Holdings>();
  const of = (id: string) => {
    let h = out.get(id);
    if (!h) out.set(id, (h = { released: false }));
    return h;
  };
  for (const g of tool.db.all('grants') as Grant[]) {
    if (!active(g, date)) continue;
    const h = of(g.employeeId);
    if ((g.kind === 'permit' || g.kind === 'carpoolPermit') && g.crewRole !== 'passenger') h.permit = g;
    else if (g.kind === 'carpoolPermit' && g.crewRole === 'passenger') h.passenger = g;
    else if (g.kind === 'subsidy' && !g.offerId.startsWith('bike')) h.subsidy ??= g;
  }
  for (const r of tool.db.all('releases') as Release[]) if (r.date === date && !r.undoneAt) of(r.employeeId).released = true;
  for (const b of tool.db.all('bookings') as Booking[]) if (b.date === date && !b.visitor && b.status !== 'cancelled') of(b.employeeId).booking = b;
  return out;
}

/** Is the person at work that day, and if not why. `planned` = known the day before (not sickness). */
export function presence(w: World, p: Person, d: IsoDate, isWorkingDay: (d: IsoDate) => boolean, planned = false): 'work' | 'home' | 'off' | 'sick' {
  if ((p.employment.from && d < p.employment.from) || (p.employment.to && d > p.employment.to)) return 'off';
  if (!isWorkingDay(d) || !p.weekdays.includes(weekdayOf(d)) || p.daysOff.has(d)) return 'off';
  const r = stream(w.seed, p.id, d, 'presence');
  // Home office: more on Mondays and Fridays; planned the day before.
  const ho = p.homeOffice * (['mon', 'fri'].includes(weekdayOf(d)) ? 1.5 : 1);
  if (r.chance(ho)) return 'home';
  if (planned) return 'work';
  // Winter colds, and a child at home now and then.
  const sick = 0.03 + (p.household.dependants ? 0.01 : 0) + (d.slice(5, 7) === '01' || d.slice(5, 7) === '02' ? 0.015 : 0);
  return r.chance(sick) ? 'sick' : 'work';
}

/** How a person comes on a day they work, given what they hold. */
export function modeOn(w: World, p: Person, d: IsoDate, h: Holdings | undefined): Mode {
  const r = stream(w.seed, p.id, d, 'mode');
  const wet = stream(w.seed, 'weather', d).chance(['11', '12', '01', '02'].includes(d.slice(5, 7)) ? 0.45 : 0.25);
  if (h?.passenger) return 'car';
  if (h?.permit) return r.chance(p.habit.mode === 'car' ? 0.92 : 0.7) || !p.commute?.modes.pt ? 'car' : 'pt';
  if (h?.subsidy) return r.chance(0.97) ? 'pt' : p.car ? 'car' : 'pt';
  if (p.habit.mode === 'bike') return wet && r.chance(0.6) ? 'pt' : 'bike';
  if (p.habit.mode === 'walk') return 'walk';
  if (p.car && r.chance(p.habit.carDaysPerWeek / 5)) return 'car';
  return 'pt';
}

export const parkOf = (p: Person) => parkFor(p.siteId);

/** 10:00: plan the next working day: releases and day requests. */
export async function plan(tool: Tool, w: World, today: IsoDate, leave: Set<string> = new Set()): Promise<{ released: number; asked: number; cancelled: number }> {
  const config = tool.service.config;
  let released = 0;
  let asked = 0;
  let cancelled = 0;
  const byDay = new Map<IsoDate, Map<string, Holdings>>();
  const hold = (d: IsoDate) => byDay.get(d) ?? (byDay.set(d, holdingsOn(tool, d)), byDay.get(d)!);
  for (const p of w.people.values()) {
    if (leave.has(p.id)) continue;
    const cal = workCalendar(config, p.siteId);
    const next = cal.next(today);
    const h = hold(next).get(p.id);
    const where = presence(w, p, next, cal.isWorkingDay, true);
    if (h?.permit) {
      // Holidays: release them in one go, the first working day of the week before.
      if (where === 'off' && p.daysOff.has(next)) {
        const days: IsoDate[] = [];
        for (let d = next, i = 0; i < 15 && (p.daysOff.has(d) || !cal.isWorkingDay(d)); i++, d = cal.next(d)) if (cal.isWorkingDay(d) && !hold(d).get(p.id)?.released) days.push(d);
        if (days.length && stream(w.seed, p.id, days[0]!, 'releaseHoliday').chance(0.8)) {
          const r = await tool.call('POST', '/api/me/releases', p.id, { dates: days });
          if (r.status === 200) (released += days.length, days.forEach((d) => (hold(d).get(p.id)!.released = true)));
        }
        continue;
      }
      // Regular home-office days of the next week, released when the week is planned (one in two does).
      if (weekdayOf(today) === planDayOf(w, p) && stream(w.seed, p.id, today, 'releaseWeek').chance(0.5)) {
        const days = nextWeek(today).filter((d) => cal.isWorkingDay(d) && hold(d).get(p.id)?.permit && !hold(d).get(p.id)?.released && presence(w, p, d, cal.isWorkingDay, true) === 'home');
        if (days.length) {
          const r = await tool.call('POST', '/api/me/releases', p.id, { dates: days });
          if (r.status === 200) (released += days.length, days.forEach((d) => (hold(d).get(p.id)!.released = true)));
        }
      }
      if (h.released) continue;
      const comesByCar = where === 'work' && modeOn(w, p, next, h) === 'car';
      if (!comesByCar && where !== 'off' && stream(w.seed, p.id, next, 'release').chance(0.7)) {
        const r = await tool.call('POST', '/api/me/releases', p.id, { dates: [next] });
        if (r.status === 200) released++;
      }
      continue;
    }
    if (h?.passenger || !p.car) continue;
    // A booked day the plan no longer needs (home office, holiday, the car stays home): cancelled.
    if (h?.booking && h.booking.status !== 'cancelled' && h.booking.requestId && !carDay(w, p, next, h, cal.isWorkingDay)) {
      const r = await tool.call('DELETE', `/api/me/bookings/${h.booking.id}`, p.id);
      if (r.status === 200) cancelled++;
      continue;
    }
    // The weekly plan: on their planning day, the car days of the next week, in one request.
    if (weekdayOf(today) === planDayOf(w, p)) {
      const week = nextWeek(today).filter((d) => cal.isWorkingDay(d) && !adHoc(w, p, d) && !hold(d).get(p.id)?.booking && carDay(w, p, d, hold(d).get(p.id), cal.isWorkingDay));
      if (week.length) {
        await ensureVehicles(tool, p);
        const r = await tool.call('POST', '/api/me/bookings', p.id, { carParkId: parkOf(p), dates: week });
        if (r.status === 200) (asked += week.length, week.forEach((d) => (hold(d).get(p.id) ?? (hold(d).set(p.id, { released: false }), hold(d).get(p.id)!)).booking = { id: 'planned', status: 'requested' } as Booking));
      }
    }
    // Extra days decided later (1 to 3 working days ahead), and any car day still without a request
    // the day before (a joiner, a week planned before they had a car).
    for (let d = next, i = 1; i <= 3; i++, d = cal.next(d)) {
      const hd = hold(d).get(p.id);
      if (hd?.booking || hd?.passenger || hd?.permit) continue;
      const due = adHoc(w, p, d) ? i === leadOf(w, p, d) : i === 1;
      if (!due || !carDay(w, p, d, hd, cal.isWorkingDay)) continue;
      await ensureVehicles(tool, p);
      const r = await tool.call('POST', '/api/me/bookings', p.id, { carParkId: parkOf(p), dates: [d] });
      if (r.status === 200) asked++;
    }
  }
  return { released, asked, cancelled };
}

/** A day the person plans to come by car (known ahead: not sickness). */
const carDay = (w: World, p: Person, d: IsoDate, h: Holdings | undefined, isWorkingDay: (d: IsoDate) => boolean) => presence(w, p, d, isWorkingDay, true) === 'work' && modeOn(w, p, d, h) === 'car';
/** The weekday a person plans the next week (most on Thursday or Friday). */
const planDayOf = (w: World, p: Person) => stream(w.seed, p.id, 'planDay').pick(['wed', 'thu', 'thu', 'fri', 'fri', 'fri']);
/** One car day in five is decided later than the weekly plan, 1 to 3 working days ahead. */
const adHoc = (w: World, p: Person, d: IsoDate) => stream(w.seed, p.id, d, 'adHoc').chance(0.2);
const leadOf = (w: World, p: Person, d: IsoDate) => stream(w.seed, p.id, d, 'lead').int(1, 3);
/** Monday to Friday of the week after `today`'s. */
function nextWeek(today: IsoDate): IsoDate[] {
  let d = today;
  do d = addDays(d, 1);
  while (weekdayOf(d) !== 'mon');
  return [0, 1, 2, 3, 4].map((i) => addDays(d, i));
}

/** 07:30: who comes and how; cars into car parks; the ones that find it full say so. */
export async function arrive(tool: Tool, w: World, today: IsoDate): Promise<DayStats> {
  const config = tool.service.config;
  const hold = holdingsOn(tool, today);
  const stats: DayStats = { date: today, present: 0, byMode: { car: 0, pt: 0, bike: 0, walk: 0, home: 0, off: 0, sick: 0, trip: 0 }, carsByPark: {}, capacityByPark: {}, turnedAway: 0 };
  for (const cp of tool.service.config ? (tool.db.all('carParks') as { id: string; totalSpaces?: number }[]) : []) stats.capacityByPark[cp.id] = cp.totalSpaces ?? 0;
  const cars: { p: Person; park: string; how: 'permit' | 'day' | 'none' }[] = [];
  for (const p of w.people.values()) {
    const cal = workCalendar(config, p.siteId);
    const where = presence(w, p, today, cal.isWorkingDay);
    if (where !== 'work') {
      stats.byMode[where]++;
      continue;
    }
    stats.present++;
    const h = hold.get(p.id);
    let mode = modeOn(w, p, today, h);
    // A car with nowhere granted to park: most take the train instead; a few drive anyway.
    if (mode === 'car' && !h?.passenger && !(h?.permit && !h.released) && h?.booking?.status !== 'granted') {
      if (!stream(w.seed, p.id, today, 'driveAnyway').chance(0.05)) mode = 'pt';
    }
    stats.byMode[mode]++;
    if (mode === 'car' && !h?.passenger) cars.push({ p, park: h?.permit && !h.released ? h.permit.carParkId ?? parkOf(p) : (h?.booking?.carParkId ?? parkOf(p)), how: h?.permit && !h.released ? 'permit' : h?.booking?.status === 'granted' ? 'day' : 'none' });
  }
  // Visitors and pool cars stay in their own pools; the people count against the rest.
  for (const c of cars) stats.carsByPark[c.park] = (stats.carsByPark[c.park] ?? 0) + 1;
  const room = (park: string) => (tool.db.all('pools') as { carParkId: string; purpose: string; spaces: number }[]).filter((x) => x.carParkId === park && x.purpose !== 'fleet' && x.purpose !== 'visitor').reduce((s, x) => s + x.spaces, 0);
  for (const [park, n] of Object.entries(stats.carsByPark)) {
    const over = n - room(park);
    if (over > 0) stats.turnedAway += over;
  }
  return stats;
}

/** Per car park on a day (read at 07:30, after the day's round): what the tool gave out and how full it got. */
export interface ParkUsage {
  capacity: number;
  occasionalPool: number;
  permits: number;
  released: number;
  rebooked: number;
  dayGranted: number;
  dayWaitlisted: number;
  visitors: number;
  cars: number;
}

export function usageOn(tool: Tool, d: IsoDate, cars: Record<string, number>): Record<string, ParkUsage> {
  const out: Record<string, ParkUsage> = {};
  const pools = tool.db.all('pools') as { carParkId: string; purpose: string; category: string; spaces: number }[];
  for (const cp of tool.db.all('carParks') as { id: string }[]) {
    const mine = pools.filter((x) => x.carParkId === cp.id);
    out[cp.id] = { capacity: mine.filter((x) => x.purpose !== 'fleet' && x.purpose !== 'visitor').reduce((s, x) => s + x.spaces, 0), occasionalPool: mine.filter((x) => x.category === 'occasional').reduce((s, x) => s + x.spaces, 0), permits: 0, released: 0, rebooked: 0, dayGranted: 0, dayWaitlisted: 0, visitors: 0, cars: cars[cp.id] ?? 0 };
  }
  for (const g of tool.db.all('grants') as Grant[]) if ((g.kind === 'permit' || (g.kind === 'carpoolPermit' && g.crewRole !== 'passenger')) && g.carParkId && out[g.carParkId] && active(g, d)) out[g.carParkId]!.permits++;
  for (const r of tool.db.all('releases') as Release[]) if (r.date === d && !r.undoneAt && out[r.carParkId]) (out[r.carParkId]!.released++, r.rebookedBy && out[r.carParkId]!.rebooked++);
  for (const b of tool.db.all('bookings') as Booking[]) {
    if (b.date !== d || !out[b.carParkId]) continue;
    const u = out[b.carParkId]!;
    if (b.visitor) b.status === 'granted' && u.visitors++;
    else if (b.status === 'granted') u.dayGranted++;
    else if (b.status === 'waitlisted' || b.status === 'requested') u.dayWaitlisted++;
  }
  return out;
}
