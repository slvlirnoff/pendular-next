/**
 * P6 closure routes, shared by the API (routes/closures.ts) and the fixture API (mock mode): one
 * set of rules over a small store, so both answer the same.
 */
import { applyClosure, closureImpact, closureProblem, fullReason, lastDayOf, topUpClosure, type ClosureShape } from '../engine/closures.js';
import { addDays } from '../engine/dates.js';
import { overCapacity } from '../engine/occupancy.js';
import type { ProcessContext } from '../engine/context.js';
import type { Booking, Closure, ClosureFix, EmployeeId, Grant, IsoDate, Round } from '../types.js';
import type { News } from './notify.js';
import type { ClosureBody, ClosureImpact } from './daily.js';

export interface ClosureStore {
  ctx(): ProcessContext;
  all(): Closure[];
  get(id: string): Closure | undefined;
  put(c: Closure): void;
  putBooking(b: Booking): void;
  /** P5's notify(): the Home card and the e-mail, per the person's choice. */
  notify(n: News): void;
  newId(prefix: 'CL-'): string;
  now(): string;
  today(): IsoDate;
  nameOf(id: EmployeeId): string;
  carParkName(id: string): string;
  isWorkingDay(d: IsoDate): boolean;
  /** U6: the stored yearly rounds, to count next year's holders before the round is published. */
  rounds?(): Round[];
}

/**
 * U6: permits stored yearly rounds would grant but has not yet (simulated, not published): as
 * grants over the round's period, so a closure's impact finds next year's holders.
 */
export function projectedPermits(rounds: Round[], grants: Grant[]): Grant[] {
  const out: Grant[] = [];
  for (const r of rounds) {
    if (r.kind !== 'yearly' || r.status === 'published' || !r.result) continue;
    const has = new Set(grants.filter((g) => g.offerId === r.offerId && g.from <= r.covers.to && (g.endedOn ?? g.to) >= r.covers.from).map((g) => g.employeeId));
    for (const t of r.result.tiers) {
      for (const p of t.placements) {
        if (!p.granted || has.has(p.employeeId)) continue;
        const cp = p.assigned?.carParkId ?? p.carParkId ?? r.carParkIds[0];
        if (!cp) continue;
        const pool = p.assigned?.poolId ?? p.poolId;
        out.push({ id: `proj-${r.id}-${p.employeeId}`, requestId: p.requestId, employeeId: p.employeeId, offerId: r.offerId, kind: 'permit', carParkId: cp, ...(pool ? { poolId: pool } : {}), ...(p.assigned?.space ? { space: p.assigned.space } : {}), from: r.covers.from, to: r.covers.to });
        has.add(p.employeeId);
      }
    }
  }
  return out;
}

/** An answer the route turns into an HTTP error. */
export class ClosureError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const shapeOf = (b: ClosureBody): ClosureShape => ({
  carParkId: b.carParkId,
  ...(b.poolIds?.length ? { poolIds: b.poolIds } : {}),
  spaces: b.spaces,
  ...(b.features?.length ? { features: b.features.filter((f) => f.spaces > 0) } : {}),
  ...(b.namedSpaces?.length ? { namedSpaces: b.namedSpaces } : {}),
  from: b.from,
  to: b.to ?? null,
});

export function closureOps(s: ClosureStore) {
  const check = (b: ClosureBody | undefined): ClosureBody => {
    const p = closureProblem(b as never, s.ctx());
    if (p) throw new ClosureError(400, 'badRequest', p);
    return b!;
  };
  const impactOf = (shape: ClosureShape, id?: string): ClosureImpact =>
    closureImpact(shape, s.ctx(), { ...(id ? { closureId: id } : {}), nameOf: s.nameOf, isWorkingDay: s.isWorkingDay, today: s.today(), ...(s.rounds ? { projected: projectedPermits(s.rounds(), s.ctx().grants) } : {}) });

  /**
   * Cyprien 14 Dec (never over capacity): the days a closure with these fixes would leave over
   * capacity in its site's car parks, with how many cars over. Empty = it can be applied.
   */
  const overWith = (c: Closure, fixes: ClosureFix[]): { date: IsoDate; over: number }[] => {
    const ctx = s.ctx();
    const done = applyClosure(c, fixes, ctx, { now: s.now(), carParkName: s.carParkName });
    const changed = new Map(done.bookings.map((b) => [b.id, b]));
    const site = ctx.carParks.find((x) => x.id === c.carParkId)?.siteId;
    const parks = ctx.carParks.filter((x) => x.id === c.carParkId || (site && x.siteId === site)).map((x) => x.id);
    const after = { ...ctx, closures: [...(ctx.closures ?? []).filter((x) => x.id !== c.id), done.closure], bookings: ctx.bookings.map((b) => changed.get(b.id) ?? b) };
    const from = c.from < s.today() ? s.today() : c.from;
    const to = lastDayOf(c);
    if (to < from) return [];
    const byDay = new Map<IsoDate, number>();
    for (const o of overCapacity(parks, from, to, after)) if (s.isWorkingDay(o.date)) byDay.set(o.date, (byDay.get(o.date) ?? 0) + o.used - o.capacity);
    return [...byDay].map(([date, over]) => ({ date, over })).sort((a, b) => a.date.localeCompare(b.date));
  };

  /** Stores a closure; applying it moves or cancels bookings and tells the people hit. */
  const save = (c: Closure, b: ClosureBody): Closure => {
    if (!b.apply) {
      s.put(c);
      return c;
    }
    const impact = impactOf(c, c.id);
    // The desk's edited fixes, else the proposed ones; only for people this closure hits.
    const hitKeys = new Set(impact.hit.map((h) => h.grantId ?? h.bookingId));
    const fixes: ClosureFix[] = b.fixes ? b.fixes.filter((f) => hitKeys.has(f.grantId ?? f.bookingId)) : impact.proposed;
    const over = overWith(c, fixes);
    if (over.length) {
      const total = over.reduce((a, x) => a + x.over, 0);
      throw new ClosureError(409, 'overCapacity', `This closure would leave the car park over capacity (${total} over in all, ${over.length} day(s) from ${over[0]!.date}): free more spaces first`);
    }
    const done = applyClosure(c, fixes, s.ctx(), { now: s.now(), carParkName: s.carParkName });
    for (const bk of done.bookings) s.putBooking(bk);
    for (const n of done.news) s.notify(n);
    s.put(done.closure);
    return done.closure;
  };

  return {
    list(carParkId?: string | null): Closure[] {
      return s
        .all()
        .filter((c) => !carParkId || c.carParkId === carParkId)
        .sort((a, b) => (a.status === 'cancelled' ? 1 : 0) - (b.status === 'cancelled' ? 1 : 0) || a.from.localeCompare(b.from) || a.id.localeCompare(b.id));
    },
    impact(b: ClosureBody | undefined, id?: string): ClosureImpact {
      const shape = shapeOf(check(b));
      const impact = impactOf(shape, id);
      // What the proposed fixes still leave over (the closure screen counts it down to zero).
      const draft: Closure = { id: id ?? '__draft', ...shape, reason: { fr: '' }, status: 'draft', createdAt: s.now(), by: '' };
      return { ...impact, overLeft: overWith(draft, b!.fixes ?? impact.proposed) };
    },
    create(b: ClosureBody | undefined, by: string): Closure {
      const body = check(b);
      const c: Closure = { id: s.newId('CL-'), ...shapeOf(body), reason: fullReason(body.reason), status: 'draft', createdAt: s.now(), by };
      return save(c, body);
    },
    /**
     * Changes a draft, or an applied closure: the fixes are worked out again (bookings already
     * moved or cancelled stay so; permit fixes are replaced).
     */
    update(id: string, b: ClosureBody | undefined, by: string): Closure {
      const old = s.get(id);
      if (!old) throw new ClosureError(404, 'notFound', `closure ${id}`);
      if (old.status === 'cancelled') throw new ClosureError(409, 'cancelled', 'This closure is cancelled; make a new one');
      const body = check(b);
      const { poolIds: _p, features: _f, namedSpaces: _n, fixes: _x, appliedAt: _a, ...keep } = old;
      const c: Closure = { ...keep, ...shapeOf(body), reason: fullReason(body.reason), by };
      // An applied closure stays applied: saving it again works out its fixes for the new dates.
      return save(old.status === 'applied' ? c : { ...c, status: 'draft' }, { ...body, apply: body.apply || old.status === 'applied' });
    },
    /**
     * Cyprien 14 Dec: applied closures starting within `aheadDays` are checked again; days that
     * became over capacity since (new permits, days booked) get fixes, and only the people newly
     * asked to give way are told. Runs as the clock moves.
     */
    topUp(aheadDays = 14): number {
      const today = s.today();
      const until = addDays(today, aheadDays);
      let n = 0;
      for (const c of s.all()) {
        if (c.status !== 'applied' || lastDayOf(c) < today || c.from > until) continue;
        const { fixes, added } = topUpClosure(c, s.ctx(), { closureId: c.id, nameOf: s.nameOf, isWorkingDay: s.isWorkingDay, today });
        if (!added.length) continue;
        const done = applyClosure(c, added, s.ctx(), { now: s.now(), carParkName: s.carParkName });
        for (const bk of done.bookings) s.putBooking(bk);
        for (const x of done.news) s.notify(x);
        s.put({ ...c, fixes });
        n += added.length;
      }
      return n;
    },
    /** Cancels a closure: capacity comes back; bookings already moved or cancelled stay so. */
    cancel(id: string): Closure {
      const old = s.get(id);
      if (!old) throw new ClosureError(404, 'notFound', `closure ${id}`);
      const c: Closure = { ...old, status: 'cancelled' };
      s.put(c);
      return c;
    },
  };
}
