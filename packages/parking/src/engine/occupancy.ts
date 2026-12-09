/**
 * Occupancy per car park, pool, day and half day (spec, A7): granted (held by a permit and not
 * released), booked, released, free.
 *
 * A released space counts once (R4): the permit pool shows it as released (not used, not free),
 * and it moves into the car park's occasional pool for that half day, whose capacity grows by it.
 * A booking on a released space counts as booked in the occasional pool. So in every cell
 * granted + booked <= capacity, and the car park's capacities add up to its spaces.
 * `freeSpaces()` is the one count of spaces left to book, used by the desk occupancy, the daily
 * round, the desk's quota card and the employee's Book screen.
 */
import type { Booking, Grant, IsoDate, OccupancyCell, SpacePool } from '../types.js';
import type { DayPart } from '../types.js';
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
  // Released spaces go to the occasional pool (the receiver); with none, they stay in their pool.
  const receiver = byCategory('occasional');
  const releasePool = (r: { grantId: string }) => {
    const g = grantById.get(r.grantId);
    return g ? permitPool(g) : fallbackPermit.id;
  };
  const bookingPool = (b: Booking): string => {
    const relId = b.releaseId ?? ctx.releases.find((r) => r.rebookedBy === b.id)?.id;
    const rel = relId ? releaseById.get(relId) : undefined;
    if (rel) return receiver?.id ?? releasePool(rel);
    return b.poolId && pools.some((p) => p.id === b.poolId) ? b.poolId : fallbackBooking.id;
  };
  const bookings = ctx.bookings.filter((b) => b.carParkId === carParkId && (b.status === 'granted' || b.status === 'noShow'));

  const cells: OccupancyCell[] = [];
  for (const date of eachDate(from, to)) {
    const held = new Map<string, Map<Part, Set<string>>>();
    const released = new Map<string, Record<Part, number>>();
    const booked = new Map<string, Record<Part, number>>();
    // Released spaces moved into a pool (the occasional one) for that half day.
    const movedIn = new Map<string, Record<Part, number>>();
    const bump = (m: Map<string, Record<Part, number>>, pool: string, parts: Part[]) => {
      const x = m.get(pool) ?? { am: 0, pm: 0 };
      for (const p of parts) x[p] += 1;
      m.set(pool, x);
    };
    const releasedGrantParts = new Map<string, Set<Part>>();
    for (const r of releases) {
      if (r.date !== date) continue;
      const pool = releasePool(r);
      bump(released, pool, partsOf(r.part));
      if (receiver && receiver.id !== pool) bump(movedIn, receiver.id, partsOf(r.part));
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
        const rel = released.get(pool.id)?.[part] ?? 0;
        const inn = movedIn.get(pool.id)?.[part] ?? 0;
        // Released spaces leave a pool that has a receiver, and join the receiver.
        const out = receiver && receiver.id !== pool.id ? rel : 0;
        const capacity = Math.max(0, pool.spaces - out + inn);
        halves.push({
          carParkId,
          poolId: pool.id,
          date,
          part,
          capacity,
          granted,
          booked: bk,
          released: rel,
          free: Math.max(0, capacity - granted - bk),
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
        capacity: busy.capacity,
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

/**
 * Released spaces of a car park on a date not rebooked yet, per half day (they sit in the
 * occasional pool's capacity until booked).
 */
export function openReleases(carParkId: string, date: IsoDate, ctx: ProcessContext): Record<Part, number> {
  const s: Record<Part, number> = { am: 0, pm: 0 };
  for (const r of ctx.releases) {
    if (r.carParkId !== carParkId || r.date !== date || r.undoneAt || r.rebookedBy) continue;
    for (const p of partsOf(r.part)) s[p] += 1;
  }
  return s;
}

/**
 * Spaces left to book at these car parks on a date for a day part (R4): the occasional pools'
 * free spaces, released spaces included. A car park with no occasional pool offers its open
 * releases. One count for the desk (occupancy, quota card, round page) and the employee (Book).
 */
export function freeSpaces(carParkIds: string[], date: IsoDate, part: DayPart, ctx: ProcessContext): number {
  return sumParts(carParkIds, date, part, ctx, false);
}

/**
 * The occasional pools' own spaces left, released spaces left out: what a daily round hands
 * out before it uses released spaces (they go last, PR 28). `freeSpaces` minus open releases.
 */
export function poolFreeSpaces(carParkIds: string[], date: IsoDate, part: DayPart, ctx: ProcessContext): number {
  return sumParts(carParkIds, date, part, ctx, true);
}

function sumParts(carParkIds: string[], date: IsoDate, part: DayPart, ctx: ProcessContext, poolOnly: boolean): number {
  const halves = partsOf(part) as Part[];
  const per: Record<Part, number> = { am: 0, pm: 0 };
  for (const cp of carParkIds) {
    const occ = ctx.pools.filter((p) => p.carParkId === cp && p.category === 'occasional');
    const open = openReleases(cp, date, ctx);
    if (occ.length === 0) {
      if (!poolOnly) for (const h of halves) per[h] += open[h];
      continue;
    }
    const cells = occupancy(cp, date, date, ctx);
    for (const h of halves) {
      let n = 0;
      for (const p of occ) n += cells.find((c) => c.poolId === p.id && c.part === h)?.free ?? 0;
      per[h] += poolOnly ? Math.max(0, n - open[h]) : n;
    }
  }
  return Math.min(...halves.map((h) => per[h]));
}
