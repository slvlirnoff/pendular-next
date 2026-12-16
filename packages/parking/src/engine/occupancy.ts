/**
 * Occupancy per car park, pool, day and time segment (spec, A7; T6): granted (held by a permit and not
 * released), booked, released, free.
 *
 * A released space counts once (R4): the permit pool shows it as released (not used, not free),
 * and it moves into the car park's occasional pool for those segments, whose capacity grows by it.
 * A booking on a released space counts as booked in the occasional pool. So in every cell
 * granted + booked <= capacity, and the car park's capacities add up to its spaces.
 * `use` (option A, Cyprien 10 Dec) is the same cell as the desk grid shows it: the pool at its own
 * size, released spaces kept in the holder's pool (rebooked or left empty), day bookings in the
 * pool they sit on. Its parts add up to `use.size`. `capacity`/`free` stay as above for booking.
 * `freeSpaces()` is the one count of spaces left to book, used by the desk occupancy, the daily
 * round, the desk's quota card and the employee's Book screen.
 */
import type { Booking, Grant, IsoDate, OccupancyCell, OccupancyUse, SpaceFeature, SpacePool } from '../types.js';
import { activeOn, isPermit } from './common.js';
import { poolPurposeOf } from '../config.js';
import { suspendedOn } from './grantActions.js';
import type { ProcessContext } from './context.js';
import { eachDate } from './dates.js';
import { closedOn, permitFixesOn } from './closures.js';
import { featuredBookingMark, featuresOf } from './spaces.js';
import { bump as add, type Counts, coverOn, dayBefore, fullSlot, gridFor, leastOf, mayTouch, type Seg, type SlotRef, segsOf, slotFor } from './slots.js';

function crewKey(g: Grant): string {
  return g.crew?.length ? [...g.crew].sort().join('+') : g.id;
}

/**
 * Cells for every pool of the car park, every date from `from` to `to`: one per time segment of
 * the car park's day (T6: cut at every edge of the slots it sells; `part` is the segment,
 * "07:00-13:00"), where a booking or release counts in each segment its slot covers and a permit
 * in all; then the day (`part: 'full'`), which holds the figures of the car park's busiest
 * segment (a space used in the morning only is still used that day; one segment for all pools so
 * capacities add up), and the spaces free all day. Sum
 * `part: 'full'` cells for a day's totals: summing every cell counts a space once per segment.
 */
export function occupancy(carParkId: string, from: IsoDate, to: IsoDate, ctx: ProcessContext): OccupancyCell[] {
  const pools = ctx.pools.filter((p) => p.carParkId === carParkId);
  if (pools.length === 0) return [];
  const grid = gridFor(ctx, [carParkId]);
  const cfg = ctx.config;
  const byCategory = (c: SpacePool['category']) => pools.find((p) => p.category === c);
  const fallbackPermit = byCategory('yearly') ?? pools[0]!;
  const fallbackBooking = byCategory('occasional') ?? fallbackPermit;
  const grantById = new Map(ctx.grants.map((g) => [g.id, g]));
  const permitPool = (g: Grant) => (g.poolId && pools.some((p) => p.id === g.poolId) ? g.poolId : fallbackPermit.id);
  // Only permits that overlap the dates asked (activeOn below checks each day): past years' permits are skipped once.
  const permits = ctx.grants.filter((g) => g.from <= to && (g.endedOn ?? g.to) >= from && isPermit(g) && (g.carParkId === carParkId || pools.some((p) => p.id === g.poolId)));
  const releases = ctx.releases.filter((r) => r.carParkId === carParkId && !r.undoneAt && r.date <= to && r.date >= prevDay(from));
  const releaseById = new Map(ctx.releases.map((r) => [r.id, r]));
  // Released spaces go to the occasional pool (the receiver); with none, they stay in their pool.
  const receiver = byCategory('occasional');
  const releasePool = (r: { grantId: string }) => {
    const g = grantById.get(r.grantId);
    return g ? permitPool(g) : fallbackPermit.id;
  };
  const rebookedRel = new Map<string, string>();
  for (const r of ctx.releases) if (r.rebookedBy) rebookedRel.set(r.rebookedBy, r.id);
  const releaseOf = (b: Booking) => {
    const relId = b.releaseId ?? rebookedRel.get(b.id);
    return relId ? releaseById.get(relId) : undefined;
  };
  const bookingPool = (b: Booking): string => {
    const rel = releaseOf(b);
    if (rel) return receiver?.id ?? releasePool(rel);
    return b.poolId && pools.some((p) => p.id === b.poolId) ? b.poolId : fallbackBooking.id;
  };
  const bookings = ctx.bookings.filter((b) => b.carParkId === carParkId && (b.status === 'granted' || b.status === 'noShow') && b.date <= to && b.date >= prevDay(from));

  // By date, so each day reads its own and the day before's (a slot ending the next day) only.
  const byDate = <T extends { date: IsoDate }>(xs: T[]) => {
    const m = new Map<IsoDate, T[]>();
    for (const x of xs) {
      const l = m.get(x.date);
      if (l) l.push(x);
      else m.set(x.date, [x]);
    }
    return (d: IsoDate) => [...(m.get(dayBefore(d)) ?? []), ...(m.get(d) ?? [])];
  };
  const releasesOn = byDate(releases);
  const bookingsOn = byDate(bookings);
  const full = fullSlot(cfg);
  const daySegs = new Set(segsOf(grid, full));
  const cells: OccupancyCell[] = [];
  for (const date of eachDate(from, to)) {
    const held = new Map<string, Map<Seg, Set<string>>>();
    const released = new Map<string, Counts>();
    const booked = new Map<string, Counts>();
    // Released spaces moved into a pool (the occasional one) for those segments.
    const movedIn = new Map<string, Counts>();
    // Option A (10 Dec): bookings on released spaces by the holder's pool, other bookings by their own pool.
    const rebooked = new Map<string, Counts>();
    const ownBooked = new Map<string, Counts>();
    const bumpIn = (m: Map<string, Counts>, pool: string, segs: Seg[]) => m.set(pool, add(m.get(pool) ?? {}, segs));
    // Accessible and EV spaces in use, per pool and feature ("<pool>|<feature>").
    const featUsed = new Map<string, Counts>();
    const releasedGrantSegs = new Map<string, Set<Seg>>();
    // sim-world-1: suspended permits (a carpool passenger's own permit on leave) lend their space to the
    // occasional pool with no release record: a day booked on it is that space rebooked, not the
    // occasional pool over its size (HQ showed "12 of 10").
    const suspended = new Map<string, Counts>();
    // P6: spaces closed that day, permits sent elsewhere by a closure, and those sent here.
    const closed = closedOn(ctx, carParkId, date);
    const { away, movedTo } = permitFixesOn(ctx.closures, date);
    for (const r of releasesOn(date)) {
      // U10: releasing the full day frees the space for the whole day the permit covers (an early
      // shift segment before the full-day slot too), not only the full-day slot's hours.
      const segs = r.date === date && slotFor(cfg, r).id === full.id ? grid.segs : coverOn(cfg, grid, r, date);
      if (!segs.length) continue;
      const pool = releasePool(r);
      bumpIn(released, pool, segs);
      if (receiver && receiver.id !== pool) bumpIn(movedIn, receiver.id, segs);
      const s = releasedGrantSegs.get(r.grantId) ?? new Set<Seg>();
      for (const p of segs) s.add(p);
      releasedGrantSegs.set(r.grantId, s);
    }
    for (const g of permits) {
      if (!activeOn(g, date) || away.has(g.id)) continue;
      const pool = permitPool(g);
      // P3: a suspended permit is not at the gate; its space counts as released into the occasional pool.
      if (suspendedOn(g, date)) {
        bumpIn(released, pool, grid.segs);
        bumpIn(suspended, pool, grid.segs);
        if (receiver && receiver.id !== pool) bumpIn(movedIn, receiver.id, grid.segs);
        continue;
      }
      const m = held.get(pool) ?? new Map<Seg, Set<string>>();
      const heldSegs: Seg[] = [];
      for (const p of grid.segs) {
        if (releasedGrantSegs.get(g.id)?.has(p)) continue;
        const s = m.get(p) ?? new Set<string>();
        s.add(crewKey(g));
        m.set(p, s);
        heldSegs.push(p);
      }
      held.set(pool, m);
      for (const f of g.features ?? []) if (FEATURED.includes(f)) bumpIn(featUsed, `${pool}|${f}`, heldSegs);
    }
    for (const f of movedTo(carParkId)) {
      const pool = f.to!.poolId && pools.some((p) => p.id === f.to!.poolId) ? f.to!.poolId : fallbackPermit.id;
      const m = held.get(pool) ?? new Map<Seg, Set<string>>();
      for (const p of grid.segs) {
        const s = m.get(p) ?? new Set<string>();
        s.add(`closure:${f.grantId}`);
        m.set(p, s);
      }
      held.set(pool, m);
    }
    for (const b of bookingsOn(date)) {
      const segs = coverOn(cfg, grid, b, date);
      if (!segs.length) continue;
      bumpIn(booked, bookingPool(b), segs);
      // 10 Dec (option A): a booking on a released space counts in the holder's pool, as rebooked.
      const rel = releaseOf(b);
      if (rel) bumpIn(rebooked, releasePool(rel), segs);
      else bumpIn(ownBooked, bookingPool(b), segs);
      const f = FEATURED.find((x) => b.id.endsWith(featuredBookingMark(x)));
      if (f && !b.releaseId) bumpIn(featUsed, `${bookingPool(b)}|${f}`, segs);
    }
    const lentBack = new Map<string, Counts>();
    const recvOver: Counts = {};
    if (receiver) {
      const recvSize = Math.max(0, receiver.spaces - (closed.get(receiver.id) ?? 0));
      for (const part of grid.segs) {
        let over = Math.max(0, (ownBooked.get(receiver.id)?.[part] ?? 0) - recvSize);
        recvOver[part] = 0;
        for (const [pool, c] of suspended) {
          const take = Math.min(over, c[part] ?? 0);
          if (!take) continue;
          over -= take;
          recvOver[part] = (recvOver[part] ?? 0) + take;
          const l = lentBack.get(pool) ?? {};
          l[part] = (l[part] ?? 0) + take;
          lentBack.set(pool, l);
        }
      }
    }
    const byPool: OccupancyCell[][] = [];
    for (const pool of pools) {
      const parts: OccupancyCell[] = [];
      for (const part of grid.segs) {
        // F1: a fleet pool's spaces are held by pool vehicles, every day and segment.
        const granted = poolPurposeOf(pool) === 'fleet' ? Math.max(0, pool.spaces - (closed.get(pool.id) ?? 0)) : (held.get(pool.id)?.get(part)?.size ?? 0);
        const bk = booked.get(pool.id)?.[part] ?? 0;
        const rel = released.get(pool.id)?.[part] ?? 0;
        const inn = movedIn.get(pool.id)?.[part] ?? 0;
        // Released spaces leave a pool that has a receiver, and join the receiver.
        const out = receiver && receiver.id !== pool.id ? rel : 0;
        const shut = closed.get(pool.id) ?? 0;
        const capacity = Math.max(0, pool.spaces - shut - out + inn);
        const fleet = poolPurposeOf(pool) === 'fleet';
        const reb = Math.min(rel, (rebooked.get(pool.id)?.[part] ?? 0) + (lentBack.get(pool.id)?.[part] ?? 0));
        const own = (ownBooked.get(pool.id)?.[part] ?? 0) - (receiver?.id === pool.id ? (recvOver[part] ?? 0) : 0);
        const size = Math.max(0, pool.spaces - shut);
        const use: OccupancyUse = {
          size,
          held: fleet ? 0 : granted,
          releasedRebooked: reb,
          releasedEmpty: rel - reb,
          booked: own,
          lent: DAILY_HOME.includes(poolPurposeOf(pool)) ? 0 : own,
          vehicles: fleet ? granted : 0,
          free: Math.max(0, size - granted - rel - own),
        };
        parts.push({
          carParkId,
          poolId: pool.id,
          date,
          part,
          capacity,
          granted,
          booked: bk,
          released: rel,
          free: Math.max(0, capacity - granted - bk),
          ...(shut ? { closed: shut } : {}),
          ...featureCells(pool, featUsed, part),
          use,
        });
      }
      byPool.push(parts);
    }
    // The day is the car park's busiest segment (most spaces held or booked over all pools), the
    // same segment for every pool so the day's capacities still add up to the car park's spaces.
    // U10: only segments of the full-day slot count (the busier half, never an early-shift or night
    // edge where nobody books and nothing is released), so the full day is never below a half day.
    const usedIn = (i: number) => byPool.reduce((a, ps) => a + ps[i]!.granted + ps[i]!.booked, 0);
    const inDay = grid.segs.map((sg) => daySegs.has(sg));
    const pickFrom = inDay.some(Boolean) ? grid.segs.map((_, i) => i).filter((i) => inDay[i]) : grid.segs.map((_, i) => i);
    let busiest = pickFrom[0]!;
    for (const i of pickFrom) if (usedIn(i) > usedIn(busiest)) busiest = i;
    for (const parts of byPool) {
      const busy = parts[busiest]!;
      cells.push(...parts, {
        ...busy,
        part: 'full',
        released: Math.max(...pickFrom.map((i) => parts[i]!.released)),
        free: Math.min(...pickFrom.map((i) => parts[i]!.free)),
      });
    }
  }
  return cells;
}

const prevDay = dayBefore;

/** Pools whose purpose is day bookings: a booking there is not lent from another pool. */
const DAILY_HOME: string[] = ['occasional', 'visitor'];

/** The features occupancy counts per pool (10 Dec): the ones kept for a need or wished for. */
const FEATURED: SpaceFeature[] = ['accessible', 'ev'];

function featureCells(pool: SpacePool, used: Map<string, Counts>, part: Seg): Pick<OccupancyCell, 'features'> {
  if (poolPurposeOf(pool) === 'fleet') return {};
  const fs = featuresOf(pool).filter((f) => FEATURED.includes(f.feature) && f.spaces > 0);
  if (!fs.length) return {};
  return { features: fs.map((f) => ({ feature: f.feature, spaces: f.spaces, used: Math.min(f.spaces, used.get(`${pool.id}|${f.feature}`)?.[part] ?? 0) })) };
}

/** Free spaces of a pool on a date over some segments (the fewest of them). */
export function freeIn(cells: OccupancyCell[], poolId: string, date: IsoDate, segs: Seg[]): number {
  return segs.length ? Math.min(...segs.map((p) => cells.find((c) => c.poolId === poolId && c.date === date && c.part === p)?.free ?? 0)) : 0;
}

/**
 * The cell of a pool and date for a slot (T6): the segment of the slot with the fewest free
 * spaces; `undefined` slot = the day (the busiest segment).
 */
export function slotCell(cells: OccupancyCell[], poolId: string, date: IsoDate, segs: Seg[] | undefined): OccupancyCell | undefined {
  const mine = cells.filter((c) => c.poolId === poolId && c.date === date);
  if (!segs) return mine.find((c) => c.part === 'full');
  const inSlot = mine.filter((c) => segs.includes(c.part));
  return inSlot.length ? inSlot.reduce((a, c) => (c.free < a.free ? c : a)) : mine.find((c) => c.part === 'full');
}

/**
 * Released spaces of a car park on a date not rebooked yet, per segment of its day (they sit in
 * the occasional pool's capacity until booked).
 */
export function openReleases(carParkId: string, date: IsoDate, ctx: ProcessContext): Counts {
  const grid = gridFor(ctx, [carParkId]);
  const s: Counts = {};
  for (const p of grid.segs) s[p] = 0;
  for (const r of ctx.releases) {
    if (r.carParkId !== carParkId || !mayTouch(r.date, date) || r.undoneAt || r.rebookedBy) continue;
    add(s, coverOn(ctx.config, grid, r, date));
  }
  return s;
}

/**
 * Spaces left to book at these car parks on a date for a slot (R4, T6): the occasional pools'
 * free spaces, released spaces included, in the slot's tightest segment, summed over the car
 * parks. A car park with no occasional pool offers its open releases. One count for the desk
 * (occupancy, quota card, round page) and the employee (Book).
 */
export function freeSpaces(carParkIds: string[], date: IsoDate, slot: SlotRef, ctx: ProcessContext): number {
  return sumSlot(carParkIds, date, slot, ctx, false);
}

/**
 * The occasional pools' own spaces left, released spaces left out: what a daily round hands
 * out before it uses released spaces (they go last, PR 28). `freeSpaces` minus open releases.
 */
export function poolFreeSpaces(carParkIds: string[], date: IsoDate, slot: SlotRef, ctx: ProcessContext): number {
  return sumSlot(carParkIds, date, slot, ctx, true);
}

/** `freeSpaces` for several slots of one car park and date at once (one occupancy pass): the Book screen's chips (T6). */
export function freeBySlot(carParkId: string, date: IsoDate, slots: SlotRef[], ctx: ProcessContext): number[] {
  const grid = gridFor(ctx, [carParkId]);
  const occ = ctx.pools.filter((p) => p.carParkId === carParkId && p.category === 'occasional');
  const open = openReleases(carParkId, date, ctx);
  const cells = occ.length ? occupancy(carParkId, date, date, ctx) : [];
  const per: Counts = {};
  for (const h of grid.segs) per[h] = occ.length ? occ.reduce((k, p) => k + (cells.find((c) => c.poolId === p.id && c.part === h)?.free ?? 0), 0) : (open[h] ?? 0);
  return slots.map((x) => leastOf(per, segsOf(grid, slotFor(ctx.config, x))));
}

function sumSlot(carParkIds: string[], date: IsoDate, slot: SlotRef, ctx: ProcessContext, poolOnly: boolean): number {
  const s = slotFor(ctx.config, slot);
  let n = 0;
  for (const cp of carParkIds) {
    const grid = gridFor(ctx, [cp]);
    const segs = segsOf(grid, s);
    const occ = ctx.pools.filter((p) => p.carParkId === cp && p.category === 'occasional');
    const open = openReleases(cp, date, ctx);
    if (occ.length === 0) {
      if (!poolOnly) n += leastOf(open, segs);
      continue;
    }
    const cells = occupancy(cp, date, date, ctx);
    const per: Counts = {};
    for (const h of segs) {
      let k = 0;
      for (const p of occ) k += cells.find((c) => c.poolId === p.id && c.part === h)?.free ?? 0;
      per[h] = poolOnly ? Math.max(0, k - (open[h] ?? 0)) : k;
    }
    n += leastOf(per, segs);
  }
  return n;
}

/** A pool over its spaces on a day (any time segment): what must never happen (Cyprien 14 Dec). */
export interface OverCapacity {
  date: IsoDate;
  carParkId: string;
  poolId: string;
  used: number;
  capacity: number;
}

/**
 * Every pool-day over capacity in [from, to] (held + booked past the pool's spaces that day, released
 * spaces moved in counted): the year run's guard and the tests' check. Empty when all is well.
 */
export function overCapacity(carParkIds: string[], from: IsoDate, to: IsoDate, ctx: ProcessContext): OverCapacity[] {
  const worst = new Map<string, OverCapacity>();
  for (const cp of carParkIds) {
    for (const c of occupancy(cp, from, to, ctx)) {
      const used = c.granted + c.booked;
      if (used <= c.capacity) continue;
      const k = `${c.date}|${c.poolId}`;
      const was = worst.get(k);
      if (!was || used - c.capacity > was.used - was.capacity) worst.set(k, { date: c.date, carParkId: cp, poolId: c.poolId, used, capacity: c.capacity });
    }
  }
  return [...worst.values()].sort((a, b) => a.date.localeCompare(b.date) || a.poolId.localeCompare(b.poolId));
}
