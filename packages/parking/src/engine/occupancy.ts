/**
 * Occupancy per car park, pool, day and half day (spec, A7): granted (held by a permit and not
 * released), booked, released, free. A booking that reuses a released space counts in the pool
 * of the permit it reuses, so the yearly pool shows released days that were rebooked.
 */
import type { Booking, Grant, IsoDate, OccupancyCell, SpacePool } from '../types.js';
import { activeOn, isPermit, type Part, partsOf } from './common.js';
import type { ProcessContext } from './context.js';
import { eachDate } from './dates.js';

function crewKey(g: Grant): string {
  return g.crew?.length ? [...g.crew].sort().join('+') : g.id;
}

/**
 * Cells for every pool of the car park, every date from `from` to `to`: each half day (am, pm),
 * where a full-day booking or release counts in both, then the full day. A full-day cell holds
 * the busier half of each figure (a space used in the morning only is still used that day), so
 * its free count is the spaces free all day. Sum `part: 'full'` cells for a day's totals: summing
 * every cell counts each space three times.
 */
export function occupancy(carParkId: string, from: IsoDate, to: IsoDate, ctx: ProcessContext): OccupancyCell[] {
  const pools = ctx.pools.filter((p) => p.carParkId === carParkId);
  if (pools.length === 0) return [];
  const byCategory = (c: SpacePool['category']) => pools.find((p) => p.category === c);
  const fallbackPermit = byCategory('yearly') ?? pools[0]!;
  const fallbackBooking = byCategory('occasional') ?? fallbackPermit;
  const grantById = new Map(ctx.grants.map((g) => [g.id, g]));
  const permitPool = (g: Grant) => (g.poolId && pools.some((p) => p.id === g.poolId) ? g.poolId : fallbackPermit.id);
  const permits = ctx.grants.filter((g) => isPermit(g) && (g.carParkId === carParkId || pools.some((p) => p.id === g.poolId)));
  const releases = ctx.releases.filter((r) => r.carParkId === carParkId && !r.undoneAt);
  const releaseById = new Map(ctx.releases.map((r) => [r.id, r]));
  const bookingPool = (b: Booking): string => {
    const relId = b.releaseId ?? ctx.releases.find((r) => r.rebookedBy === b.id)?.id;
    const rel = relId ? releaseById.get(relId) : undefined;
    const g = rel ? grantById.get(rel.grantId) : undefined;
    if (g) return permitPool(g);
    return b.poolId && pools.some((p) => p.id === b.poolId) ? b.poolId : fallbackBooking.id;
  };
  const bookings = ctx.bookings.filter((b) => b.carParkId === carParkId && (b.status === 'granted' || b.status === 'noShow'));

  const cells: OccupancyCell[] = [];
  for (const date of eachDate(from, to)) {
    const held = new Map<string, Map<Part, Set<string>>>();
    const released = new Map<string, Record<Part, number>>();
    const booked = new Map<string, Record<Part, number>>();
    const bump = (m: Map<string, Record<Part, number>>, pool: string, parts: Part[]) => {
      const x = m.get(pool) ?? { am: 0, pm: 0 };
      for (const p of parts) x[p] += 1;
      m.set(pool, x);
    };
    const releasedGrantParts = new Map<string, Set<Part>>();
    for (const r of releases) {
      if (r.date !== date) continue;
      const g = grantById.get(r.grantId);
      const pool = g ? permitPool(g) : fallbackPermit.id;
      bump(released, pool, partsOf(r.part));
      const s = releasedGrantParts.get(r.grantId) ?? new Set<Part>();
      for (const p of partsOf(r.part)) s.add(p);
      releasedGrantParts.set(r.grantId, s);
    }
    for (const g of permits) {
      if (!activeOn(g, date)) continue;
      const pool = permitPool(g);
      const m = held.get(pool) ?? new Map<Part, Set<string>>();
      for (const p of ['am', 'pm'] as Part[]) {
        if (releasedGrantParts.get(g.id)?.has(p)) continue;
        const s = m.get(p) ?? new Set<string>();
        s.add(crewKey(g));
        m.set(p, s);
      }
      held.set(pool, m);
    }
    for (const b of bookings) if (b.date === date) bump(booked, bookingPool(b), partsOf(b.part));
    for (const pool of pools) {
      const halves: OccupancyCell[] = [];
      for (const part of ['am', 'pm'] as Part[]) {
        const granted = held.get(pool.id)?.get(part)?.size ?? 0;
        const bk = booked.get(pool.id)?.[part] ?? 0;
        halves.push({
          carParkId,
          poolId: pool.id,
          date,
          part,
          capacity: pool.spaces,
          granted,
          booked: bk,
          released: released.get(pool.id)?.[part] ?? 0,
          free: Math.max(0, pool.spaces - granted - bk),
        });
      }
      const [am, pm] = halves as [OccupancyCell, OccupancyCell];
      // The busier half: used = granted + booked of that half, so the figures add up to it.
      const busy = am.granted + am.booked >= pm.granted + pm.booked ? am : pm;
      cells.push(...halves, {
        carParkId,
        poolId: pool.id,
        date,
        part: 'full',
        capacity: pool.spaces,
        granted: busy.granted,
        booked: busy.booked,
        released: Math.max(am.released, pm.released),
        free: Math.min(am.free, pm.free),
      });
    }
  }
  return cells;
}

/** Free spaces of a pool on a date for a day part (the smaller of its half days). */
export function freeIn(cells: OccupancyCell[], poolId: string, date: IsoDate, parts: Part[]): number {
  return Math.min(...parts.map((p) => cells.find((c) => c.poolId === poolId && c.date === date && c.part === p)?.free ?? 0));
}
