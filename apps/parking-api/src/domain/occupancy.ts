/**
 * Stand-in occupancy until the allocation engine (W2) writes `occupancy`: per pool and working
 * day, the busier half day (a full-day booking takes both halves, a morning only the morning).
 */
import type { ProcessContext } from '@pareto/parking';
import type { Booking, DayPart, Grant, IsoDate, OccupancyCell, Release, SpacePool } from '@pareto/parking/types';
import { days, isWeekend } from '../util.js';

/** Whether a booking or release of `part` takes the half day `half`. */
export const bookingCovers = (part: DayPart, half: 'am' | 'pm') => part === 'full' || part === 'shift' || part === half;

const isPermit = (g: Grant) => g.kind === 'permit' || g.kind === 'carpoolPermit';
/** A carpool crew shares one space: count the grant once, on its first member. */
const takesSpace = (g: Grant) => !g.crew?.length || g.crew[0] === g.employeeId;
export const activeOn = (g: Grant, d: IsoDate) => g.from <= d && g.to >= d && (!g.endedOn || g.endedOn > d);

interface Half {
  capacity: number;
  granted: number;
  booked: number;
  released: number;
}

function halves(pool: SpacePool, date: IsoDate, grants: Grant[], bookings: Booking[], releases: Release[]): Record<'am' | 'pm', Half> {
  const held = grants.filter((g) => g.poolId === pool.id && isPermit(g) && takesSpace(g) && activeOn(g, date));
  const heldIds = new Set(held.map((g) => g.id));
  const rel = releases.filter((r) => r.date === date && !r.undoneAt && heldIds.has(r.grantId));
  const bk = bookings.filter((b) => b.poolId === pool.id && b.date === date && b.status === 'granted');
  const half = (h: 'am' | 'pm'): Half => {
    const released = rel.filter((r) => bookingCovers(r.part, h)).length;
    return { capacity: pool.spaces, granted: Math.max(0, held.length - released), booked: bk.filter((b) => bookingCovers(b.part, h)).length, released };
  };
  return { am: half('am'), pm: half('pm') };
}

export function cellOf(pool: SpacePool, date: IsoDate, grants: Grant[], bookings: Booking[], releases: Release[]): OccupancyCell {
  const { am, pm } = halves(pool, date, grants, bookings, releases);
  const h = am.granted + am.booked >= pm.granted + pm.booked ? am : pm;
  return { carParkId: pool.carParkId, poolId: pool.id, date, part: 'full', capacity: h.capacity, granted: h.granted, booked: h.booked, released: h.released, free: Math.max(0, h.capacity - h.granted - h.booked) };
}

export function localOccupancy(carParkId: string, from: IsoDate, to: IsoDate, ctx: ProcessContext): OccupancyCell[] {
  const pools = ctx.pools.filter((p) => p.carParkId === carParkId);
  const poolIds = new Set(pools.map((p) => p.id));
  const grants = ctx.grants.filter((g) => g.poolId && poolIds.has(g.poolId) && g.to >= from && g.from <= to);
  const bookings = ctx.bookings.filter((b) => b.carParkId === carParkId && b.date >= from && b.date <= to);
  const releases = ctx.releases.filter((r) => r.carParkId === carParkId && r.date >= from && r.date <= to);
  const cells: OccupancyCell[] = [];
  for (const d of days(from, to)) {
    if (isWeekend(d)) continue;
    const bd = bookings.filter((b) => b.date === d);
    const rd = releases.filter((r) => r.date === d);
    for (const p of pools) cells.push(cellOf(p, d, grants, bd, rd));
  }
  return cells;
}

/** Spaces of a pool nobody holds or booked on a day (both halves free). */
export function poolFreeOn(pool: SpacePool, date: IsoDate, ctx: ProcessContext): number {
  const bookings = ctx.bookings.filter((b) => b.date === date && b.poolId === pool.id);
  const releases = ctx.releases.filter((r) => r.date === date && r.carParkId === pool.carParkId);
  return cellOf(pool, date, ctx.grants, bookings, releases).free;
}

/** Days released at a car park and not given to anyone yet. */
export function freeReleases(carParkId: string, date: IsoDate, ctx: ProcessContext): Release[] {
  return ctx.releases.filter((r) => r.carParkId === carParkId && r.date === date && !r.undoneAt && !r.rebookedBy);
}
