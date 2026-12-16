/**
 * Closures with dates (P6, M7): spaces out of a car park for some days (works, events, snow), or
 * with no end ("what if we lose this car park").
 *
 * - `closedOn` is what occupancy takes off each pool's capacity on a day (applied closures only),
 *   so the desk occupancy, the daily round (via `freeSpaces`) and the Book screen read less.
 * - `closureImpact` says who is hit and proposes a fix for each: a move (K1 rules: EV to EV,
 *   accessible to accessible), else the company's compensation (`CompanyConfig.closureCompensation`)
 *   for permit holders, or a cancelled day (nothing charged) for bookings.
 * - `applyClosure` keeps the fixes on the closure (a moved permit is a fix, not a new grant:
 *   occupancy, the gate list and the ledger read it), moves or cancels the bookings hit, and
 *   gives one piece of news per person hit for P5's notify().
 */
import { poolPurposeOf } from '../config.js';
import type {
  Booking,
  CarParkId,
  Closure,
  ClosureFix,
  CompanyConfig,
  EmployeeId,
  Grant,
  IsoDate,
  Localized,
  PoolId,
  SpaceFeature,
  SpacePool,
} from '../types.js';
import { activeOn, isPermit } from './common.js';
import type { ProcessContext } from './context.js';
import { addDays, eachDate } from './dates.js';
import { hash32 } from './lottery.js';
import { fieldValue } from './rules.js';
import { occupancy, overCapacity } from './occupancy.js';
import { featuresOf } from './spaces.js';
import { fmtChf, fmtDate } from '../format.js';
import { each, type Full } from './text.js';

/** What a closure covers; the body of the desk's form and the stored closure share it. */
export interface ClosureShape {
  carParkId: CarParkId;
  poolIds?: PoolId[];
  spaces: number;
  features?: { feature: SpaceFeature; spaces: number }[];
  namedSpaces?: string[];
  from: IsoDate;
  to: IsoDate | null;
}

/** One person hit (desk view): mirrors the contract's ClosureHit. */
export interface Hit {
  employeeId: EmployeeId;
  name: string;
  kind: 'permit' | 'booking' | 'visitor';
  grantId?: string;
  bookingId?: string;
  dates: IsoDate[];
  space?: string;
  features?: SpaceFeature[];
  /** U6: a permit a stored round would grant (not published yet): counted, never fixed. */
  projected?: boolean;
}

export interface Impact {
  carParkId: string;
  days: { date: IsoDate; capacity: number; closed: number; usualPeak: number }[];
  hit: Hit[];
  proposed: ClosureFix[];
  counts: { permits: number; bookings: number; moved: number; compensated: number; projected?: number };
}

/** Days an open-ended closure is looked at (who is hit, capacity): about six working weeks. */
export const OPEN_END_DAYS = 42;

/** What people who lose their space get when no other space is left: the company's, else the release credit a day. */
export function closureCompensationOf(config: Pick<CompanyConfig, 'closureCompensation' | 'releaseCredit'>): NonNullable<CompanyConfig['closureCompensation']> {
  return config.closureCompensation ?? { kind: 'credit', chfPerDay: config.releaseCredit.chf };
}

/** The last day a closure is looked at: its own, or `OPEN_END_DAYS` after it starts. */
export function lastDayOf(c: Pick<ClosureShape, 'from' | 'to'>): IsoDate {
  return c.to ?? addDays(c.from, OPEN_END_DAYS - 1);
}

const covers = (c: Pick<ClosureShape, 'from' | 'to'>, d: IsoDate) => c.from <= d && (c.to === null || d <= c.to);

/** Pools of a car park a closure can hit: the ones it names, else every pool that holds cars. */
function hitPools(c: ClosureShape, pools: SpacePool[]): SpacePool[] {
  const mine = pools.filter((p) => p.carParkId === c.carParkId && p.category !== 'bike');
  return c.poolIds?.length ? mine.filter((p) => c.poolIds!.includes(p.id)) : mine;
}

/**
 * Spaces closed per pool: all in the named pool when there is one; else spread over the car
 * park's pools by their size (largest remainder), never more than a pool has.
 */
export function closedPerPool(c: ClosureShape, pools: SpacePool[]): Map<PoolId, number> {
  const ps = hitPools(c, pools);
  const out = new Map<PoolId, number>();
  const total = ps.reduce((a, p) => a + p.spaces, 0);
  const n = Math.max(0, Math.min(c.spaces, total));
  if (!ps.length || n === 0) return out;
  const raw = ps.map((p) => ({ p, x: (n * p.spaces) / total }));
  let left = n;
  for (const r of raw) {
    const k = Math.min(r.p.spaces, Math.floor(r.x));
    out.set(r.p.id, k);
    left -= k;
  }
  for (const r of [...raw].sort((a, b) => b.x - Math.floor(b.x) - (a.x - Math.floor(a.x)) || b.p.spaces - a.p.spaces)) {
    if (left <= 0) break;
    const k = out.get(r.p.id) ?? 0;
    if (k < r.p.spaces) {
      out.set(r.p.id, k + 1);
      left--;
    }
  }
  return out;
}

/** Applied closures running on a day. */
export function closuresOn(closures: readonly Closure[] | undefined, date: IsoDate, carParkId?: string): Closure[] {
  return (closures ?? []).filter((c) => c.status === 'applied' && covers(c, date) && (!carParkId || c.carParkId === carParkId));
}

/** Spaces out per pool of a car park on a day, over every applied closure (capped at the pool's spaces). */
export function closedOn(ctx: Pick<ProcessContext, 'closures' | 'pools'>, carParkId: string, date: IsoDate): Map<PoolId, number> {
  const out = new Map<PoolId, number>();
  for (const c of closuresOn(ctx.closures, date, carParkId)) for (const [p, k] of closedPerPool(c, ctx.pools)) out.set(p, (out.get(p) ?? 0) + k);
  for (const p of ctx.pools) if (out.has(p.id)) out.set(p.id, Math.min(p.spaces, out.get(p.id)!));
  return out;
}

/**
 * Permits away from their car park on a day because of an applied closure: the fix per grant
 * (moved elsewhere, compensated, or nothing), and the moves into each car park.
 */
export function permitFixesOn(closures: readonly Closure[] | undefined, date: IsoDate): { away: Map<string, ClosureFix>; movedTo: (carParkId: string) => ClosureFix[] } {
  const away = new Map<string, ClosureFix>();
  for (const c of closuresOn(closures, date)) for (const f of c.fixes ?? []) if (f.grantId && f.dates.includes(date)) away.set(f.grantId, f);
  const moves = [...away.values()].filter((f) => f.fix === 'move' && f.to);
  return { away, movedTo: (cp) => moves.filter((f) => f.to!.carParkId === cp) };
}

// ---------------------------------------------------------------------------------------------
// Impact
// ---------------------------------------------------------------------------------------------

export interface ImpactOptions {
  /** The closure being edited: left out of the closures already applied. */
  closureId?: string;
  nameOf(employeeId: EmployeeId): string;
  /** Days people park (weekends and holidays left out). */
  isWorkingDay(date: IsoDate): boolean;
  /** Days before it are past: nobody is hit there. */
  today: IsoDate;
  /**
   * U6: permits a stored yearly round would grant, not published yet (next year's holders): they
   * count in occupancy and who is hit (marked `projected`), with no fix proposed.
   */
  projected?: Grant[];
}

const permitPoolOf = (g: Grant, pools: SpacePool[], cp: string): PoolId | undefined => {
  const mine = pools.filter((p) => p.carParkId === cp);
  if (g.poolId && mine.some((p) => p.id === g.poolId)) return g.poolId;
  return (mine.find((p) => p.category === 'yearly') ?? mine[0])?.id;
};

const FEATURE_ORDER: SpaceFeature[] = ['accessible', 'ev'];

/**
 * Who a closure hits and what each could get. Per working day and pool: permits past the pool's
 * capacity less the closure are hit (named spaces first, then holders of the closed featured
 * spaces, then a lottery seeded by the closure so the same people are hit every day), then
 * bookings past what is left (the last booked first). Each hit is moved, day by day, to a free
 * space of the same car park (occasional, then reserve) or another car park of the site, featured
 * spaces to people who need them; else compensated (permits) or cancelled (bookings).
 */
export function closureImpact(shape: ClosureShape, ctxIn: ProcessContext, opts: ImpactOptions): Impact {
  const projectedIds = new Set((opts.projected ?? []).map((g) => g.id));
  const ctx: ProcessContext = projectedIds.size ? { ...ctxIn, grants: [...ctxIn.grants, ...opts.projected!] } : ctxIn;
  const others = (ctx.closures ?? []).filter((c) => c.id !== opts.closureId);
  const draft: Closure = { ...shape, id: opts.closureId ?? '__draft', reason: { fr: '' }, status: 'applied', createdAt: ctx.now, by: '' };
  const without: ProcessContext = { ...ctx, closures: others };
  const withIt: ProcessContext = { ...ctx, closures: [...others, draft] };
  const cp = ctx.carParks.find((c) => c.id === shape.carParkId);
  const siteParks = ctx.carParks.filter((c) => c.siteId === cp?.siteId).map((c) => c.id);
  const parkOrder = [shape.carParkId, ...siteParks.filter((id) => id !== shape.carParkId)];
  const myPools = ctx.pools.filter((p) => p.carParkId === shape.carParkId);
  const closedMine = closedPerPool(shape, ctx.pools);
  const seed = `${shape.carParkId}|${shape.from}|${opts.closureId ?? ''}`;
  const named = new Set(shape.namedSpaces ?? []);
  const closedFeatures = new Map((shape.features ?? []).map((f) => [f.feature, f.spaces]));
  const grantById = new Map(ctx.grants.map((g) => [g.id, g]));
  // Days each permit already gave way to an applied closure this year (fairness, Cyprien 14 Dec).
  const givenWay = new Map<string, number>();
  for (const c of others) {
    if (c.status !== 'applied' || c.from.slice(0, 4) !== shape.from.slice(0, 4)) continue;
    for (const f of c.fixes ?? []) if (f.grantId && f.fix !== 'move') givenWay.set(f.grantId, (givenWay.get(f.grantId) ?? 0) + f.dates.length);
  }

  const stands = new Map<string, { keep: number; pt: number }>();
  const standOf = (g: Grant) => {
    let x = stands.get(g.id);
    if (!x) stands.set(g.id, (x = { keep: keepsSpace(g, ctx), pt: ptRatioOf(g.employeeId, ctx) }));
    return x;
  };

  const last = lastDayOf(shape);
  const dates = eachDate(shape.from, last).filter((d) => opts.isWorkingDay(d));
  const days: Impact['days'] = [];
  const hitsByKey = new Map<string, Hit>();
  // Free spaces per date and pool once the closure applies, used up as people are moved.
  const freeLeft = new Map<string, number>();
  const freeKey = (d: IsoDate, pool: string) => `${d}|${pool}`;
  const hitDates: IsoDate[] = [];

  for (const d of dates) {
    const before = occupancy(shape.carParkId, d, d, without).filter((c) => c.part === 'full');
    const after = new Map(occupancy(shape.carParkId, d, d, withIt).filter((c) => c.part === 'full').map((c) => [c.poolId, c]));
    const total = myPools.reduce((a, p) => a + p.spaces, 0);
    const closedNow = [...closedOn(withIt, shape.carParkId, d).values()].reduce((a, k) => a + k, 0);
    days.push({ date: d, capacity: Math.max(0, total - closedNow), closed: closedNow, usualPeak: before.reduce((a, c) => a + c.granted + c.booked, 0) });
    if (d < opts.today) continue;
    for (const id of parkOrder) for (const c of occupancy(id, d, d, withIt)) if (c.part === 'full') freeLeft.set(freeKey(d, c.poolId), c.free);

    const { away } = permitFixesOn(others, d);
    const released = new Set(ctx.releases.filter((r) => r.date === d && !r.undoneAt && r.carParkId === shape.carParkId).map((r) => r.grantId));
    let any = false;
    for (const pool of myPools) {
      if (!closedMine.get(pool.id)) continue;
      const cell = after.get(pool.id);
      if (!cell) continue;
      const overPermits = Math.max(0, cell.granted - cell.capacity);
      const overBookings = Math.max(0, cell.booked - Math.max(0, cell.capacity - cell.granted));
      if (overPermits > 0) {
        const holders = ctx.grants.filter((g) => isPermit(g) && activeOn(g, d) && g.crewRole !== 'passenger' && permitPoolOf(g, ctx.pools, shape.carParkId) === pool.id && (g.carParkId === shape.carParkId || g.poolId === pool.id) && !away.has(g.id) && !released.has(g.id));
        const featureLeft = new Map(closedFeatures);
        const rank = (g: Grant): number => {
          if (g.space && named.has(g.space)) return 0;
          for (const f of g.features ?? []) if ((featureLeft.get(f) ?? 0) > 0) return 1;
          return 2;
        };
        // Cyprien 14 Dec: who gives way. Holders who need the space (reduced mobility, a shift before
        // the first useful train, a carpool driver with passengers) last; then the best PT alternative
        // (lowest PT/car ratio) and the fewest days already given way this year, so it rotates.
        const order = holders
          .map((g) => ({ g, r: rank(g), ...standOf(g), given: givenWay.get(g.id) ?? 0, h: hash32(`${seed}|${g.id}`) }))
          .sort((a, b) => a.r - b.r || a.keep - b.keep || a.pt - b.pt || a.given - b.given || a.h - b.h || a.g.id.localeCompare(b.g.id));
        for (const { g } of order.slice(0, overPermits)) {
          for (const f of g.features ?? []) if (featureLeft.has(f)) featureLeft.set(f, Math.max(0, featureLeft.get(f)! - 1));
          addHit(hitsByKey, `g:${g.id}`, { employeeId: g.employeeId, name: opts.nameOf(g.employeeId), kind: 'permit', ...(projectedIds.has(g.id) ? { projected: true } : { grantId: g.id }), dates: [], ...(g.space ? { space: g.space } : {}), ...(g.features?.length ? { features: g.features } : {}) }, d);
          any = true;
        }
      }
      if (overBookings > 0) {
        const bs = ctx.bookings
          .filter((b) => b.carParkId === shape.carParkId && b.date === d && (b.status === 'granted' || b.status === 'requested') && (b.poolId ?? pool.id) === pool.id && (b.poolId !== undefined || pool.category === 'occasional'))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
        for (const b of bs.filter((x) => x.status === 'granted').slice(0, overBookings)) {
          addHit(hitsByKey, `b:${b.id}`, { employeeId: b.employeeId, name: b.visitor ? `${b.visitor} (${opts.nameOf(b.employeeId)})` : opts.nameOf(b.employeeId), kind: b.visitor ? 'visitor' : 'booking', bookingId: b.id, dates: [], ...(b.space ? { space: b.space } : {}) }, d);
          any = true;
        }
      }
    }
    if (any) hitDates.push(d);
  }

  // Fixes: permits first (they paid for the year), then bookings; day by day.
  const comp = closureCompensationOf(ctx.config);
  const hit = [...hitsByKey.values()].sort((a, b) => kindRank(a) - kindRank(b) || a.name.localeCompare(b.name));
  const proposed: ClosureFix[] = [];
  for (const h of hit) {
    if (h.projected) continue;
    const g = h.grantId ? grantById.get(h.grantId) : undefined;
    const needs = FEATURE_ORDER.filter((f) => g?.features?.includes(f));
    const targets = targetPools(ctx, parkOrder, h.kind === 'visitor' ? ['visitor'] : ['occasional', 'reserve', 'yearly'], shape.carParkId, closedMine, needs);
    const byTarget = new Map<string, IsoDate[]>();
    const stuck: IsoDate[] = [];
    for (const d of h.dates) {
      const t = targets.find((p) => (freeLeft.get(freeKey(d, p.id)) ?? 0) > 0);
      if (!t) {
        stuck.push(d);
        continue;
      }
      freeLeft.set(freeKey(d, t.id), freeLeft.get(freeKey(d, t.id))! - 1);
      byTarget.set(t.id, [...(byTarget.get(t.id) ?? []), d]);
    }
    const base = { employeeId: h.employeeId, ...(h.grantId ? { grantId: h.grantId } : {}), ...(h.bookingId ? { bookingId: h.bookingId } : {}) };
    for (const [poolId, ds] of byTarget) {
      const p = ctx.pools.find((x) => x.id === poolId)!;
      proposed.push({ ...base, dates: ds, fix: 'move', to: { carParkId: p.carParkId, poolId } });
    }
    if (stuck.length) {
      if (h.kind === 'permit') proposed.push(comp.kind === 'none' ? { ...base, dates: stuck, fix: 'none' } : { ...base, dates: stuck, fix: 'compensate', compensation: { kind: comp.kind, chfPerDay: comp.chfPerDay } });
      else proposed.push({ ...base, dates: stuck, fix: 'cancel' });
    }
  }
  settleOver(draft, proposed, hitsByKey, hit, ctx, others, parkOrder, dates.filter((d) => d >= opts.today), opts, comp);
  const who = (f: ClosureFix) => f.grantId ?? f.bookingId ?? f.employeeId;
  return {
    carParkId: shape.carParkId,
    days,
    hit,
    proposed,
    counts: {
      ...(projectedIds.size ? { projected: hit.filter((h) => h.projected).length } : {}),
      permits: hit.filter((h) => h.kind === 'permit').length,
      bookings: hit.filter((h) => h.kind !== 'permit').length,
      moved: new Set(proposed.filter((f) => f.fix === 'move').map(who)).size,
      compensated: new Set(proposed.filter((f) => f.fix === 'compensate').map(who)).size,
    },
  };
}

/**
 * Cyprien 14 Dec (never over capacity): an applied closure checked again before its days (permits
 * granted or days booked since it was saved may fill what it left). Its fixes are kept; days now
 * over get new ones the same way (the best PT alternative gives way). `added` = the new fixes only.
 */
export function topUpClosure(c: Closure, ctx: ProcessContext, opts: ImpactOptions): { fixes: ClosureFix[]; added: ClosureFix[] } {
  const before = (c.fixes ?? []).map((f) => ({ ...f, dates: [...f.dates] }));
  const fixes = (c.fixes ?? []).map((f) => ({ ...f, dates: [...f.dates] }));
  const others = (ctx.closures ?? []).filter((x) => x.id !== c.id);
  const cp = ctx.carParks.find((x) => x.id === c.carParkId);
  const parkOrder = [c.carParkId, ...ctx.carParks.filter((x) => x.siteId === cp?.siteId && x.id !== c.carParkId).map((x) => x.id)];
  const from = c.from < opts.today ? opts.today : c.from;
  const dates = eachDate(from, lastDayOf(c)).filter((d) => opts.isWorkingDay(d));
  if (!dates.length) return { fixes, added: [] };
  settleOver(c, fixes, new Map(), [], ctx, others, parkOrder, dates, opts, closureCompensationOf(ctx.config));
  const key = (f: ClosureFix) => `${f.employeeId}|${f.grantId ?? ''}|${f.bookingId ?? ''}|${f.fix}`;
  const had = new Map(before.map((f) => [key(f), new Set(f.dates)]));
  const added: ClosureFix[] = [];
  for (const f of fixes) {
    const was = had.get(key(f));
    const ds = f.dates.filter((d) => !was?.has(d));
    if (ds.length && f.fix !== 'move') added.push({ ...f, dates: ds });
  }
  return { fixes, added };
}

/**
 * Cyprien 14 Dec (never over capacity): with the proposed fixes in place, a day may still be over
 * (a move counted a space twice, a holder the hit pass missed). Day by day, the last move into an
 * over pool becomes a compensated day (a booking: cancelled), then holders still in an over pool of
 * the closed car park give way, in the same order. What is left the closure screen shows as over.
 */
function settleOver(draft: Closure, proposed: ClosureFix[], hitsByKey: Map<string, Hit>, hit: Hit[], ctx: ProcessContext, others: Closure[], parkOrder: string[], dates: IsoDate[], opts: ImpactOptions, comp: ReturnType<typeof closureCompensationOf>): void {
  const away = (f: Omit<ClosureFix, 'dates' | 'fix' | 'to' | 'compensation'>, d: IsoDate, permit: boolean) => {
    const kind: ClosureFix['fix'] = permit ? (comp.kind === 'none' ? 'none' : 'compensate') : 'cancel';
    const have = proposed.find((x) => x.employeeId === f.employeeId && x.grantId === f.grantId && x.bookingId === f.bookingId && x.fix === kind);
    if (have) {
      if (!have.dates.includes(d)) have.dates.push(d);
    } else proposed.push({ ...f, dates: [d], fix: kind, ...(kind === 'compensate' ? { compensation: { kind: comp.kind as 'ptDayPass' | 'credit', chfPerDay: comp.chfPerDay } } : {}) });
  };
  for (const d of dates) {
    for (let guard = 0; guard < 500; guard++) {
      const closure: Closure = { ...draft, status: 'applied', fixes: proposed };
      const done = applyClosure(closure, proposed, ctx, { now: ctx.now, carParkName: (id) => id });
      const changed = new Map(done.bookings.map((b) => [b.id, b]));
      const after: ProcessContext = { ...ctx, closures: [...others, closure], bookings: ctx.bookings.map((b) => changed.get(b.id) ?? b) };
      const over = overCapacity(parkOrder, d, d, after)[0];
      if (!over) break;
      // 1. Undo the last move into that pool on that day.
      const move = [...proposed].reverse().find((f) => f.fix === 'move' && f.to?.poolId === over.poolId && f.dates.includes(d));
      if (move) {
        move.dates = move.dates.filter((x) => x !== d);
        if (!move.dates.length) proposed.splice(proposed.indexOf(move), 1);
        away({ employeeId: move.employeeId, ...(move.grantId ? { grantId: move.grantId } : {}), ...(move.bookingId ? { bookingId: move.bookingId } : {}) }, d, !!move.grantId);
        continue;
      }
      // 2. A holder still parked in that pool gives way (the same order as the hit pass).
      if (over.carParkId === draft.carParkId) {
        const { away: gone } = permitFixesOn(after.closures, d);
        const released = new Set(ctx.releases.filter((r) => r.date === d && !r.undoneAt).map((r) => r.grantId));
        // Permits another closure moved into this pool count as parked here too.
        const movedIn = new Set([...gone.values()].filter((f) => f.fix === 'move' && f.to?.poolId === over.poolId && f.grantId && !proposed.some((x) => x.grantId === f.grantId && x.dates.includes(d))).map((f) => f.grantId!));
        const holder = ctx.grants
          .filter((g) => isPermit(g) && activeOn(g, d) && g.crewRole !== 'passenger' && (movedIn.has(g.id) || ((g.poolId === over.poolId || (!g.poolId && permitPoolOf(g, ctx.pools, draft.carParkId) === over.poolId)) && !gone.has(g.id))) && !released.has(g.id) && !opts.projected?.some((x) => x.id === g.id))
          .map((g) => ({ g, k: keepsSpace(g, ctx), pt: ptRatioOf(g.employeeId, ctx) }))
          .sort((a, b) => a.k - b.k || a.pt - b.pt || a.g.id.localeCompare(b.g.id))[0]?.g;
        if (holder) {
          addHit(hitsByKey, `g:${holder.id}`, { employeeId: holder.employeeId, name: opts.nameOf(holder.employeeId), kind: 'permit', grantId: holder.id, dates: [] }, d);
          if (!hit.includes(hitsByKey.get(`g:${holder.id}`)!)) hit.push(hitsByKey.get(`g:${holder.id}`)!);
          away({ employeeId: holder.employeeId, grantId: holder.id }, d, true);
          continue;
        }
        // 3. A day booking in that pool is cancelled (the last booked first).
        const booking = after.bookings
          .filter((b) => b.carParkId === draft.carParkId && b.date === d && b.status === 'granted' && b.poolId === over.poolId && !proposed.some((f) => f.bookingId === b.id && f.fix === 'cancel' && f.dates.includes(d)))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0];
        if (booking) {
          addHit(hitsByKey, `b:${booking.id}`, { employeeId: booking.employeeId, name: opts.nameOf(booking.employeeId), kind: booking.visitor ? 'visitor' : 'booking', bookingId: booking.id, dates: [] }, d);
          if (!hit.includes(hitsByKey.get(`b:${booking.id}`)!)) hit.push(hitsByKey.get(`b:${booking.id}`)!);
          away({ employeeId: booking.employeeId, bookingId: booking.id }, d, false);
          continue;
        }
      }
      break;
    }
  }
}

/** 1 when the holder needs the space (reduced mobility, accessible space, shift before the first useful train, carpool driver with passengers), else 0. */
function keepsSpace(g: Grant, ctx: ProcessContext): number {
  if (g.features?.includes('accessible')) return 1;
  if (g.crewRole === 'driver' && (g.crew?.length ?? 0) > 1) return 1;
  try {
    const subject = ctx.subject(g.employeeId);
    if (fieldValue('reducedMobility', subject) === true) return 1;
    const gap = fieldValue('shiftGapMin', subject);
    if (typeof gap === 'number' && gap > 0) return 1;
  } catch {
    // No rule subject here (mock occupancy context): nobody is kept.
  }
  return 0;
}

/** The holder's PT/car ratio (lower = a better PT alternative); unknown = last. */
function ptRatioOf(employeeId: EmployeeId, ctx: ProcessContext): number {
  try {
    const v = fieldValue('ptCarRatio', ctx.subject(employeeId));
    return typeof v === 'number' && Number.isFinite(v) ? v : Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const kindRank = (h: Hit) => (h.kind === 'permit' ? 0 : h.kind === 'booking' ? 1 : 2);

function addHit(m: Map<string, Hit>, key: string, h: Hit, d: IsoDate): void {
  const have = m.get(key) ?? h;
  if (!have.dates.includes(d)) have.dates.push(d);
  m.set(key, have);
}

/**
 * Where a hit person can go, in order: pools of these purposes in the closed car park (its
 * closed pools too, while they have room), then the site's other car parks; pools with the
 * features the person needs first (K1: EV to EV, accessible to accessible).
 */
function targetPools(ctx: ProcessContext, parkOrder: string[], purposes: string[], _closedPark: string, _closed: Map<PoolId, number>, needs: SpaceFeature[]): SpacePool[] {
  const list: SpacePool[] = [];
  for (const cp of parkOrder) for (const purpose of purposes) list.push(...ctx.pools.filter((p) => p.carParkId === cp && poolPurposeOf(p) === purpose && p.category !== 'bike' && p.category !== 'motorbike'));
  if (!needs.length) return list;
  const has = (p: SpacePool) => needs.every((f) => featuresOf(p).some((x) => x.feature === f && x.spaces > 0));
  return [...list.filter(has), ...list.filter((p) => !has(p))];
}

// ---------------------------------------------------------------------------------------------
// Checks, apply, words
// ---------------------------------------------------------------------------------------------

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with a closure the desk sends, or null. */
export function closureProblem(b: Partial<ClosureShape> & { reason?: Localized; fixes?: ClosureFix[] } | undefined, ctx: Pick<ProcessContext, 'carParks' | 'pools'>): string | null {
  if (!b || typeof b !== 'object') return 'A closure is required';
  if (!b.carParkId || !ctx.carParks.some((c) => c.id === b.carParkId)) return `carParkId must be one of ${ctx.carParks.map((c) => c.id).join(', ')}`;
  if (!Number.isInteger(b.spaces) || b.spaces! < 1) return 'spaces must be a whole number, 1 or more';
  if (!b.from || !ISO.test(b.from)) return 'from must be a date (YYYY-MM-DD)';
  if (b.to !== null && (typeof b.to !== 'string' || !ISO.test(b.to))) return 'to must be a date (YYYY-MM-DD), or null for no end';
  if (b.to && b.to < b.from) return 'to is on or after from';
  if (!b.reason || typeof b.reason !== 'object' || !Object.values(b.reason).some((x) => typeof x === 'string' && x.trim())) return 'reason is required (shown to the people hit)';
  const pools = ctx.pools.filter((p) => p.carParkId === b.carParkId);
  for (const id of b.poolIds ?? []) if (!pools.some((p) => p.id === id)) return `pool ${id} is not in ${b.carParkId}`;
  const room = (b.poolIds?.length ? pools.filter((p) => b.poolIds!.includes(p.id)) : pools).reduce((a, p) => a + p.spaces, 0);
  if (b.spaces! > room) return `Only ${room} spaces to close there`;
  for (const f of b.features ?? []) if (!Number.isInteger(f.spaces) || f.spaces < 0 || f.spaces > b.spaces!) return `features: ${f.feature} spaces must be between 0 and ${b.spaces}`;
  for (const f of b.fixes ?? []) {
    if (!['move', 'compensate', 'cancel', 'none'].includes(f.fix)) return 'fix is move, compensate, cancel or none';
    if (!Array.isArray(f.dates) || f.dates.some((d) => !ISO.test(d))) return 'fix dates must be dates';
    if (f.fix === 'move' && (!f.to || !ctx.carParks.some((c) => c.id === f.to!.carParkId))) return 'a move names the car park it goes to';
    if (f.fix === 'move' && f.to?.poolId && !ctx.pools.some((p) => p.id === f.to!.poolId && p.carParkId === f.to!.carParkId)) return `pool ${f.to.poolId} is not in ${f.to.carParkId}`;
    if (f.fix === 'cancel' && !f.bookingId) return 'only a booking is cancelled';
  }
  return null;
}

/** The reason in every language (French fallback), as the desk typed it. */
export function fullReason(r: Localized): Full {
  const any = r.fr?.trim() || r.en?.trim() || r.de?.trim() || r.it?.trim() || '';
  return each((l) => r[l]?.trim() || any);
}

/** News for one person hit (P5's `News` shape): the caller hands it to notify(). */
export interface ClosureNews {
  employeeId: EmployeeId;
  kind: 'closure';
  title: Full;
  body: Full;
  closureId: string;
  grantId?: string;
}

export interface Applied {
  closure: Closure;
  /** Bookings moved or cancelled. */
  bookings: Booking[];
  /** One per person and grant or booking hit. */
  news: ClosureNews[];
}

/**
 * Applies a closure with its fixes (the desk's, else the proposed ones): moved bookings change
 * car park, cancelled or compensated bookings are cancelled (nothing charged), permit fixes stay
 * on the closure. One notification per person hit, in their four languages.
 */
export function applyClosure(c: Closure, fixes: ClosureFix[], ctx: ProcessContext, opts: { now: string; carParkName(id: string): string }): Applied {
  const poolOf = (id: string | undefined) => (id ? ctx.pools.find((p) => p.id === id) : undefined);
  const closure: Closure = { ...c, status: 'applied', appliedAt: opts.now, fixes };
  const bookings: Booking[] = [];
  const bookingById = new Map(ctx.bookings.map((b) => [b.id, b]));
  for (const f of fixes) {
    if (!f.bookingId) continue;
    const b = bookingById.get(f.bookingId);
    if (!b || b.status === 'cancelled') continue;
    if (f.fix === 'move' && f.to) {
      const { space: _s, ...rest } = b;
      bookings.push({ ...rest, carParkId: f.to.carParkId, ...(f.to.poolId ? { poolId: f.to.poolId } : {}), ...(f.to.space ? { space: f.to.space } : {}) });
    } else if (f.fix === 'cancel' || f.fix === 'compensate') bookings.push({ ...b, status: 'cancelled' });
  }
  const people = new Map<string, ClosureFix[]>();
  for (const f of fixes) {
    const k = `${f.employeeId}|${f.grantId ?? f.bookingId ?? ''}`;
    people.set(k, [...(people.get(k) ?? []), f]);
  }
  const news: ClosureNews[] = [];
  for (const fs of people.values()) {
    const first = fs[0]!;
    const visitor = first.bookingId ? bookingById.get(first.bookingId)?.visitor : undefined;
    news.push({
      employeeId: first.employeeId,
      kind: 'closure',
      title: closureTitle(closure, opts.carParkName(closure.carParkId)),
      body: closureSentence(closure, fs, opts.carParkName, visitor, (id) => poolOf(id)),
      closureId: closure.id,
      ...(first.grantId ? { grantId: first.grantId } : {}),
    });
  }
  return { closure, bookings, news };
}

const fmtDays = (ds: IsoDate[], lang: 'fr' | 'en' | 'de' | 'it'): string => {
  const sorted = [...ds].sort();
  if (sorted.length === 1) return fmtDate(sorted[0], lang, { weekday: 'short' });
  return `${fmtDate(sorted[0], lang, { weekday: 'short' })} – ${fmtDate(sorted[sorted.length - 1], lang, { weekday: 'short' })}`;
};

/** "Renens surface lot: 20 spaces closed from 12 Jan" in four languages. */
export function closureTitle(c: Pick<Closure, 'spaces' | 'from' | 'to'>, carParkName: string): Full {
  return each((l) => {
    const from = fmtDate(c.from, l, { weekday: 'short' });
    const to = c.to ? fmtDate(c.to, l, { weekday: 'short' }) : null;
    switch (l) {
      case 'fr':
        return `${carParkName} : ${c.spaces} places fermées ${to ? `du ${from} au ${to}` : `dès le ${from}`}`;
      case 'de':
        return `${carParkName}: ${c.spaces} Plätze gesperrt ${to ? `vom ${from} bis ${to}` : `ab ${from}`}`;
      case 'it':
        return `${carParkName}: ${c.spaces} posti chiusi ${to ? `dal ${from} al ${to}` : `dal ${from}`}`;
      default:
        return `${carParkName}: ${c.spaces} spaces closed ${to ? `${from} to ${to}` : `from ${from}`}`;
    }
  });
}

/**
 * What the person reads (home card and e-mail): the reason, then what they get. Never another
 * person's name (T14).
 */
export function closureSentence(c: Pick<Closure, 'reason'> & Partial<Pick<Closure, 'carParkId'>>, fixes: ClosureFix[], carParkName: (id: string) => string, visitor?: string, poolOf?: (id: string | undefined) => SpacePool | undefined): Full {
  const reason = fullReason(c.reason);
  return each((l) => {
    const parts = fixes.map((f) => {
      const days = fmtDays(f.dates, l);
      // U6: inside the same car park, say which spaces (the occasional ones, the reserve), not just the car park again.
      const pool = f.to ? poolOf?.(f.to.poolId) : undefined;
      const kind = pool ? POOL_WORDS[poolPurposeOf(pool)]?.[l] : undefined;
      const same = !!f.to && f.to.carParkId === c.carParkId;
      const where = f.to ? carParkName(f.to.carParkId) + (f.to.space ? ` (${f.to.space})` : kind && (same || !f.to.space) ? `, ${kind}` : '') : '';
      const amount = f.compensation ? fmtChf(f.compensation.chfPerDay) : '';
      const pass = f.compensation?.kind === 'ptDayPass';
      const v = visitor ? { fr: ` pour ${visitor}`, en: ` for ${visitor}`, de: ` für ${visitor}`, it: ` per ${visitor}` }[l] : '';
      if (f.fix === 'move') return { fr: `${days} : vous parquez à ${where}${v}.`, en: `${days}: you park at ${where}${v}.`, de: `${days}: Sie parkieren in ${where}${v}.`, it: `${days}: parcheggia a ${where}${v}.` }[l];
      if (f.fix === 'compensate')
        return pass
          ? { fr: `${days} : pas de place libre ; vous recevez un abonnement journalier TP (${amount} par jour).`, en: `${days}: no space left; you get a public transport day pass (${amount} a day).`, de: `${days}: kein Platz frei; Sie erhalten eine ÖV-Tageskarte (${amount} pro Tag).`, it: `${days}: nessun posto libero; riceve un biglietto giornaliero TP (${amount} al giorno).` }[l]
          : { fr: `${days} : pas de place libre ; vous recevez un crédit de ${amount} par jour, avec le salaire du mois (voir Paiements).`, en: `${days}: no space left; you get a credit of ${amount} a day, paid with that month's salary (see Payments).`, de: `${days}: kein Platz frei; Sie erhalten eine Gutschrift von ${amount} pro Tag, mit dem Lohn des Monats (siehe Zahlungen).`, it: `${days}: nessun posto libero; riceve un credito di ${amount} al giorno, con lo stipendio del mese (vedi Pagamenti).` }[l];
      if (f.fix === 'cancel') return { fr: `${days} : la réservation${v} est annulée, rien n'est facturé.`, en: `${days}: the booking${v} is cancelled, nothing is charged.`, de: `${days}: die Reservation${v} ist storniert, nichts wird verrechnet.`, it: `${days}: la prenotazione${v} è annullata, nulla viene addebitato.` }[l];
      return { fr: `${days} : pas de place pour vous ces jours-là.`, en: `${days}: there is no space for you on those days.`, de: `${days}: an diesen Tagen gibt es keinen Platz für Sie.`, it: `${days}: in quei giorni non c'è posto per lei.` }[l];
    });
    return `${reason[l]}. ${parts.join(' ')}`.replace(/\.\. /g, '. ');
  });
}

/** U6: the kind of spaces a pool is, inside a sentence ("the occasional spaces"). */
const POOL_WORDS: Record<string, Full> = {
  occasional: { fr: 'places occasionnelles', en: 'occasional spaces', de: 'Gelegenheitsplätze', it: 'posti occasionali' },
  reserve: { fr: 'places de réserve', en: 'reserve spaces', de: 'Reserveplätze', it: 'posti di riserva' },
  yearly: { fr: 'places à l’année', en: 'yearly spaces', de: 'Jahresplätze', it: 'posti annuali' },
  visitor: { fr: 'places visiteurs', en: 'visitor spaces', de: 'Besucherplätze', it: 'posti visitatori' },
};

/** Compensation days of applied closures in a month, per fix: for the ledger. */
export function compensatedDays(closures: readonly Closure[] | undefined, month: string): { closure: Closure; fix: ClosureFix; days: IsoDate[] }[] {
  const out: { closure: Closure; fix: ClosureFix; days: IsoDate[] }[] = [];
  for (const c of closures ?? []) {
    if (c.status !== 'applied') continue;
    for (const f of c.fixes ?? []) {
      if (f.fix !== 'compensate' || !f.compensation || !f.grantId) continue;
      const days = f.dates.filter((d) => d.startsWith(month) && covers(c, d));
      if (days.length) out.push({ closure: c, fix: f, days });
    }
  }
  return out;
}
