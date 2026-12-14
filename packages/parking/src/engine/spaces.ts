/**
 * Which space (K1): what a pool's spaces are, which car parks a round covers, and the spaces a
 * round can hand out one by one. Tiers decide who gets a space; the assignment pass in round.ts
 * uses these helpers to decide which one.
 *
 * Accessible and EV spaces are features of the yearly, occasional and visitor pools (10 Dec: no
 * separate reduced-mobility or EV pools any more): "258 of which 6 accessible and 14 EV". Per
 * feature, `unusedGoesTo` says what happens to them when nobody with the need takes them.
 *
 * Older data: a pool whose `category` is a kind of space (reducedMobility, ev, motorbike) and has
 * no `purpose` is a "feature pool": all its spaces have that feature, and they sit outside the
 * round's general capacity (as the old own pools did).
 */
import { poolPurposeOf } from '../config.js';
import type {
  Booking,
  CarParkId,
  CompanyConfig,
  Condition,
  IsoDate,
  ParkingRequest,
  PoolCategory,
  PoolFeatureCount,
  PoolId,
  PoolPurpose,
  Round,
  RoundPolicy,
  SpaceFeature,
  SpacePool,
  Tier,
  UnusedGoesTo,
} from '../types.js';
import { activeOn, isPermit } from './common.js';
import { type Counts, coverOn, dayBefore, floorAt0, gridFor, mayTouch, total, uniform } from './slots.js';
import type { ProcessContext, RuleSubject } from './context.js';
import { hash32 } from './lottery.js';
import { passes } from './rules.js';

/** The feature of an older pool whose category is a kind of space. */
const LEGACY_FEATURE: Partial<Record<PoolCategory, SpaceFeature>> = { reducedMobility: 'accessible', ev: 'ev', motorbike: 'motorbike' };

/** An older pool whose category is a kind of space (no `purpose`): its spaces are extra, for people with the need. */
export function legacyFeatureOf(p: SpacePool): SpaceFeature | null {
  if (p.purpose) return null;
  return LEGACY_FEATURE[p.category] ?? null;
}

/** Bike stands and motorbike-only pools never hold a car; fleet pools (F1) hold pool vehicles only, never given out. */
export function holdsCars(p: SpacePool): boolean {
  if (p.category === 'bike' || p.category === 'motorbike') return false;
  if (poolPurposeOf(p) === 'fleet') return false;
  if (legacyFeatureOf(p) === 'motorbike') return false;
  return !(p.features ?? []).some((f) => f.feature === 'motorbike' && f.spaces >= p.spaces && p.spaces > 0);
}

/**
 * Whether a pool may lend its spaces nobody holds or booked on a day to the daily round (the
 * whole pool, 10 Dec): `openToDaily`, else yes for yearly and carpool pools, no for visitor and
 * reserve pools. Fleet pools and pools that hold no car never. Whether a daily round actually
 * takes them is the tier policy's choice (`dailySources`, Cyprien 11 Dec): a pool that may lend
 * only lends to a tier that ticks its purpose.
 */
export function opensToDaily(p: SpacePool): boolean {
  if (!holdsCars(p)) return false;
  const purpose = poolPurposeOf(p);
  if (purpose === 'occasional') return true;
  if (purpose === 'fleet') return false;
  // Cyprien 14 Dec: visitor pools lend by default, less the spaces kept for visitors booked on the
  // day (`keptForSameDayOf`); the reserve stays closed unless the desk opens it (upheld appeals need
  // a free reserve space). A tier that takes released spaces takes theirs just before (`dailySources`).
  return p.openToDaily ?? (purpose === 'yearly' || purpose === 'carpool' || purpose === 'visitor');
}

/** Spaces of a visitor pool the daily round never takes: the pool's `keptForSameDay`, else a quarter, rounded up. */
export function keptForSameDayOf(p: Pick<SpacePool, 'spaces' | 'keptForSameDay' | 'purpose' | 'category'>): number {
  if (poolPurposeOf(p as SpacePool) !== 'visitor') return 0;
  return Math.max(0, Math.min(p.spaces, p.keptForSameDay ?? Math.ceil(p.spaces / 4)));
}

/**
 * I10 (Cyprien 14 Dec): the car parks whose released spaces a daily round of `carParkIds` hands
 * out: its own, and the car parks of the same site that have no daily round of their own (no
 * occasional pool), such as a rented Park and Rail lot next to the site. Their releases were
 * never offered to anyone before (593 days at Renens in 2026).
 */
export function dailyReleaseCarParks(round: Pick<Round, 'siteId' | 'carParkIds'>, ctx: Pick<ProcessContext, 'carParks' | 'pools'>): CarParkId[] {
  const own = new Set(round.carParkIds);
  const ownRound = (id: CarParkId) => ctx.pools.some((p) => p.carParkId === id && poolPurposeOf(p) === 'occasional');
  return roundCarParkIds(round, ctx).filter((id) => own.has(id) || !ownRound(id));
}

/** What a pool's spaces are: `features` (K0), else the feature its older category names. */
export function featuresOf(p: SpacePool): PoolFeatureCount[] {
  if (p.features) return p.features;
  const f = legacyFeatureOf(p);
  return f ? [{ feature: f, spaces: p.spaces, ...(p.namedSpaces ? { namedSpaces: p.namedSpaces } : {}) }] : [];
}

/**
 * What happens to a pool's featured spaces when nobody with the need takes them (defaults, 10 Dec):
 * accessible spaces are kept free (bookable daily by people with the need), motorbike spaces stay
 * for motorbikes, EV, wide and covered spaces are ordinary spaces of the pool (EV wishes first).
 */
export const DEFAULT_UNUSED_GOES_TO: Record<SpaceFeature, UnusedGoesTo> = { accessible: 'keep', ev: 'general', motorbike: 'keep', wide: 'general', covered: 'general' };

export function unusedGoesTo(p: SpacePool, f: SpaceFeature): UnusedGoesTo {
  return p.unusedGoesTo?.[f] ?? DEFAULT_UNUSED_GOES_TO[f];
}

/**
 * The car parks a round covers: every car park of its site when it names one (one yearly round
 * per site, K0), else its own list.
 */
export function roundCarParkIds(round: Pick<Round, 'siteId' | 'carParkIds'>, ctx: Pick<ProcessContext, 'carParks'>): CarParkId[] {
  if (!round.siteId) return round.carParkIds;
  const ids = ctx.carParks.filter((c) => c.siteId === round.siteId).map((c) => c.id);
  return ids.length ? ids : round.carParkIds;
}

/** Pools of a purpose in some car parks that hold cars (feature pools of older data left out). */
export function purposePools(ctx: Pick<ProcessContext, 'pools'>, carParkIds: CarParkId[], purpose: PoolPurpose): SpacePool[] {
  const order = new Map(carParkIds.map((id, i) => [id, i]));
  return ctx.pools
    .filter((p) => order.has(p.carParkId) && holdsCars(p) && !legacyFeatureOf(p) && poolPurposeOf(p) === purpose)
    .sort((a, b) => order.get(a.carParkId)! - order.get(b.carParkId)!);
}

/** Older feature pools (accessible, EV) in some car parks. */
export function legacyFeaturePools(ctx: Pick<ProcessContext, 'pools'>, carParkIds: CarParkId[], feature: SpaceFeature): SpacePool[] {
  const order = new Map(carParkIds.map((id, i) => [id, i]));
  return ctx.pools.filter((p) => order.has(p.carParkId) && legacyFeatureOf(p) === feature).sort((a, b) => order.get(a.carParkId)! - order.get(b.carParkId)!);
}

/**
 * The pool purposes a tier draws from, in order: `poolPurposes` (K0), else read from its older
 * `poolIds` (an older feature pool is a feature of the general pool, not a purpose, so a
 * "reduced mobility pool, then general" tier draws from the general purpose and the assignment
 * pass gives the accessible space). Visitor and reserve spaces are never in a round.
 */
export function tierPurposes(tier: Pick<Tier, 'poolIds' | 'poolPurposes'>, general: PoolPurpose, pools: SpacePool[]): PoolPurpose[] {
  const byId = new Map(pools.map((p) => [p.id, p]));
  const raw: PoolPurpose[] = tier.poolPurposes?.length
    ? tier.poolPurposes
    : tier.poolIds.flatMap((id) => {
        const p = byId.get(id);
        if (!p) return [];
        return [legacyFeatureOf(p) ? general : poolPurposeOf(p)];
      });
  const out = [...new Set(raw)].filter((x) => x !== 'visitor' && x !== 'reserve');
  return out.length ? out : [general];
}

/** Where a daily round's spaces come from (Cyprien, 11 Dec: only what the tier policy ticks). */
export type DailySource = 'occasional' | 'yearly' | 'carpool' | 'reserve' | 'visitor' | 'released';

const DAILY_PURPOSES: readonly PoolPurpose[] = ['occasional', 'yearly', 'carpool', 'reserve', 'visitor'];

/**
 * The sources a daily tier draws from, in order: the purposes it ticks (`poolPurposes`, else read
 * from its older `poolIds`): the occasional pool, then yearly, carpool or reserve spaces nobody
 * holds that day; and, last, spaces holders released (`releasedSpaces`). A tier that names no
 * purpose draws from the occasional pool, as `tierPurposes` does. Nothing else is added: the
 * daily round takes only what the policy ticks.
 */
export function dailySources(tier: Pick<Tier, 'poolIds' | 'poolPurposes' | 'releasedSpaces'>, pools: SpacePool[]): DailySource[] {
  const byId = new Map(pools.map((p) => [p.id, p]));
  const raw: PoolPurpose[] = tier.poolPurposes?.length
    ? tier.poolPurposes
    : tier.poolIds.flatMap((id) => {
        const p = byId.get(id);
        if (!p) return [];
        return [legacyFeatureOf(p) ? 'occasional' : poolPurposeOf(p)];
      });
  const purposes = [...new Set(raw)].filter((x) => DAILY_PURPOSES.includes(x)) as DailySource[];
  const base: DailySource[] = purposes.length || tier.releasedSpaces ? purposes : ['occasional'];
  // I10 (Cyprien 14 Dec): a tier that takes released spaces also takes the reserve and visitor
  // spaces nobody booked that day, when the desk opened their pool to daily bookings, just before released ones.
  return tier.releasedSpaces ? [...base, ...(['reserve', 'visitor'] as const).filter((x) => !base.includes(x) && pools.some((p) => poolPurposeOf(p) === x && opensToDaily(p))), 'released'] : base;
}

/** Every source some tier of a daily policy draws from: what the round counts as its capacity. */
export function dailySourcesOf(policy: Pick<RoundPolicy, 'tiers'>, pools: SpacePool[]): Set<DailySource> {
  return new Set(policy.tiers.flatMap((t) => dailySources(t, pools)));
}

/** The daily source of a pool's spaces nobody holds (an older feature pool counts as the occasional pool's). */
export function dailySourceOfPool(p: SpacePool): DailySource | null {
  if (legacyFeatureOf(p)) return 'occasional';
  const purpose = poolPurposeOf(p);
  return (DAILY_PURPOSES as readonly string[]).includes(purpose) ? (purpose as DailySource) : null;
}

// --- One space at a time --------------------------------------------------------------------------

/** One space of a pool as the assignment pass sees it. */
export interface SpaceSlot {
  poolId: PoolId;
  carParkId: CarParkId;
  /** Its name, when the pool names its spaces and nobody else holds it over the period. */
  space?: string;
  features: SpaceFeature[];
  /**
   * Kept for people with this need (`unusedGoesTo` keep or daily): a standard holder gets an
   * accessible or EV one only when nothing else is left; a motorbike space never holds a car.
   */
  keptFor?: SpaceFeature;
}

/**
 * The spaces of a pool, one by one, with their features. Named feature spaces get the feature;
 * unnamed feature counts go to the first spaces without that feature, so counts of different
 * features fall on different spaces when they can (overlap is only known from names). A named
 * space someone else holds over the period keeps its feature but loses its name here.
 */
export function slotsOf(pool: SpacePool, taken: Set<string> = new Set()): SpaceSlot[] {
  const slots: SpaceSlot[] = Array.from({ length: Math.max(0, pool.spaces) }, (_, i) => {
    const name = pool.namedSpaces?.[i];
    return { poolId: pool.id, carParkId: pool.carParkId, ...(name && !taken.has(`${pool.id}|${name}`) ? { space: name } : {}), features: [] };
  });
  const nameAt = new Map((pool.namedSpaces ?? []).map((n, i) => [n, i]));
  for (const fc of featuresOf(pool)) {
    let left = Math.min(fc.spaces, slots.length);
    for (const n of fc.namedSpaces ?? []) {
      const i = nameAt.get(n);
      if (i === undefined || i >= slots.length || left === 0) continue;
      if (!slots[i]!.features.includes(fc.feature)) slots[i]!.features.push(fc.feature);
      left--;
    }
    // Unnamed counts: spaces with no feature yet first (from the end, so the first named spaces stay standard), then any.
    for (const pass of [(s: SpaceSlot) => s.features.length === 0, (s: SpaceSlot) => !s.features.includes(fc.feature)]) {
      for (let i = slots.length - 1; i >= 0 && left > 0; i--) {
        if (!pass(slots[i]!)) continue;
        slots[i]!.features.push(fc.feature);
        left--;
      }
    }
  }
  // Kept for one need, in this order (an accessible space with a charger is kept for reduced mobility).
  for (const s of slots) {
    const f = (['accessible', 'ev', 'motorbike'] as const).find((x) => s.features.includes(x) && unusedGoesTo(pool, x) !== 'general');
    if (f) s.keptFor = f;
  }
  return slots;
}

// --- Needs and wishes -----------------------------------------------------------------------------

/** What steers which space a person gets. */
export interface SpaceNeeds {
  /** Reduced mobility, counted from the source the company names. */
  accessible: boolean;
  /** Asked for an EV charging space. */
  ev: boolean;
  /** Drives an EV or PHEV (or asked for charging): first for unused or released EV spaces in the daily round. */
  evDriver: boolean;
  /** Car parks in order of preference (an older request's one car park counts as the only one). */
  prefs: CarParkId[];
}

/** HR's reduced-mobility flag, when the company maps one (`CompanyConfig.hrFields.reducedMobility`). */
function hrReducedMobility(s: RuleSubject): boolean | undefined {
  const v = (s.employee.hr as { reducedMobility?: unknown }).reducedMobility;
  return typeof v === 'boolean' ? v : undefined;
}

/**
 * Whether reduced mobility counts for a person, from the source the company names
 * (`CompanyConfig.reducedMobility.source`): HR's field, a declaration the desk checked, or either.
 * A request's `needs.reducedMobility` is a declaration like `declared.reducedMobility`.
 */
export function reducedMobilityOf(s: RuleSubject, source: CompanyConfig['reducedMobility']['source'] = 'declaredProof'): boolean {
  const hr = hrReducedMobility(s) === true;
  if (source === 'hr') return hr;
  const declaredOnRequest = s.request?.needs?.reducedMobility === true;
  const subj = declaredOnRequest && s.request ? { ...s, request: { ...s.request, declared: { ...s.request.declared, reducedMobility: true } } } : s;
  const checked = passes({ field: 'reducedMobility', op: 'isTrue' }, subj);
  return source === 'both' ? hr || checked : checked;
}

export function needsOf(s: RuleSubject, request: ParkingRequest, config?: Pick<CompanyConfig, 'reducedMobility'>): SpaceNeeds {
  const ev = request.wishes?.ev === true;
  const evDriver = ev || (s.employee.vehicles ?? []).some((v) => v.kind === 'ev' || v.kind === 'phev');
  const prefs = request.wishes?.carParkPrefs?.length ? [...request.wishes.carParkPrefs] : request.carParkId ? [request.carParkId] : [];
  return { accessible: reducedMobilityOf(s, config?.reducedMobility.source), ev, evDriver, prefs };
}

/** Whether a person may use a pool's featured spaces first (or at all) in the daily round. */
export function dailyFirstFor(pool: SpacePool, feature: SpaceFeature, s: RuleSubject, n: SpaceNeeds): boolean {
  const cond: Condition | undefined = pool.dailyFirst?.[feature];
  if (cond) return passes(cond, s);
  if (feature === 'accessible') return n.accessible;
  if (feature === 'ev') return n.evDriver;
  return false;
}

// --- Daily round: featured spaces nobody holds that day -------------------------------------------

/** Featured spaces free on a day in one pool, per time segment of the round's car parks (T6), and whether anyone may book them after the people with the need. */
export interface FeaturedFree {
  poolId: PoolId;
  carParkId: CarParkId;
  feature: SpaceFeature;
  free: Counts;
  /** After people with the need: anyone (unusedGoesTo daily or general), or nobody (keep). */
  openToAll: boolean;
  /** Spaces freed by a holder's release (they come back to people with the need first, R4). */
  releaseIds: string[];
}

/**
 * The accessible and EV spaces nobody holds on a day, in the round's car parks (K1): spaces of
 * the feature, minus permits on them (`grant.features`, or the older feature pool), minus
 * bookings already on them; plus spaces with the feature that holders released that day. Kept
 * spaces (unusedGoesTo keep) only go to people with the need; daily and general ones to anyone
 * after them. Released spaces of a featured permit always count here, not with the ordinary
 * released spaces.
 */
export function featuredFree(ctx: ProcessContext, carParkIds: CarParkId[], date: IsoDate, features: SpaceFeature[] = ['accessible', 'ev']): FeaturedFree[] {
  const out: FeaturedFree[] = [];
  // Only pools the daily round books from (visitor and reserve spaces stay out unless the pool is open to it).
  // A visitor pool lends only plain spaces (`spareFree`); its EV and accessible spaces stay for visitors (14 Dec).
  const pools = ctx.pools.filter((p) => carParkIds.includes(p.carParkId) && (legacyFeatureOf(p) ? holdsCars(p) : opensToDaily(p) && poolPurposeOf(p) !== 'visitor'));
  const grid = gridFor(ctx, carParkIds);
  // The day's standing bookings of these pools (not on a release), once: the loops below run per pool and feature.
  const poolIds = new Set(pools.map((p) => p.id));
  const prev = dayBefore(date);
  const standing = new Map<string, Booking[]>();
  for (const b of ctx.bookings) {
    if ((b.date !== date && b.date !== prev) || !b.poolId || !poolIds.has(b.poolId) || b.releaseId || (b.status !== 'granted' && b.status !== 'noShow')) continue;
    const list = standing.get(b.poolId);
    if (list) list.push(b);
    else standing.set(b.poolId, [b]);
  }
  for (const pool of pools) {
    const onPool = standing.get(pool.id) ?? [];
    // Cyprien 14 Dec (never over capacity): ordinary occupants past the pool's standard spaces (a desk
    // grant, a day allowed over the quota) stand on its featured spaces, so those are not free.
    const overflow = legacyFeatureOf(pool) ? uniform(grid, 0) : ordinaryOverflow(ctx, pool, date, grid, onPool);
    const start = out.length;
    for (const fc of featuresOf(pool)) {
      if (!features.includes(fc.feature)) continue;
      const legacy = legacyFeatureOf(pool) === fc.feature;
      const holders = ctx.grants.filter((g) => isPermit(g) && g.poolId === pool.id && activeOn(g, date) && (legacy || (g.features ?? []).includes(fc.feature)));
      const free: Counts = uniform(grid, fc.spaces - holders.length);
      // Bookings on the pool that are not a reuse of a release sit on a featured space (a daily round gave it).
      for (const b of onPool) {
        if (!legacy && !b.id.endsWith(featuredBookingMark(fc.feature))) continue;
        for (const p of coverOn(ctx.config, grid, b, date)) free[p] = (free[p] ?? 0) - 1;
      }
      // Never more than the pool has left: holders without the feature may fill it (a P+Rail car park
      // whose 20 holders all sit on plain spaces has no EV space to lend, 14 Dec).
      if (!legacy) {
        const allHeld = ctx.grants.filter((g) => isPermit(g) && g.poolId === pool.id && activeOn(g, date));
        const left: Counts = uniform(grid, pool.spaces - new Set(allHeld.map((g) => (g.crew?.length ? [...g.crew].sort().join('+') : g.id))).size);
        for (const b of onPool) {
          for (const p of coverOn(ctx.config, grid, b, date)) left[p] = (left[p] ?? 0) - 1;
        }
        for (const p of Object.keys(free)) free[p] = Math.min(free[p] ?? 0, Math.max(0, left[p] ?? 0));
      }
      const holderIds = new Set(holders.map((g) => g.id));
      const released = ctx.releases.filter((r) => r.date === date && !r.undoneAt && !r.rebookedBy && holderIds.has(r.grantId));
      for (const r of released) for (const p of coverOn(ctx.config, grid, r, date)) free[p] = (free[p] ?? 0) + 1;
      floorAt0(free);
      if (total(free) === 0) continue;
      out.push({ poolId: pool.id, carParkId: pool.carParkId, feature: fc.feature, free, openToAll: unusedGoesTo(pool, fc.feature) !== 'keep', releaseIds: released.map((r) => r.id) });
    }
    // The overflow takes spaces open to anyone first, kept ones (accessible) last.
    const mine = out.slice(start).sort((a, b) => Number(b.openToAll) - Number(a.openToAll));
    for (const h of grid.segs) {
      let left = overflow[h] ?? 0;
      for (const f of mine) {
        if (left <= 0) break;
        const take = Math.min(left, f.free[h] ?? 0);
        f.free[h] = (f.free[h] ?? 0) - take;
        left -= take;
      }
    }
    for (let i = out.length - 1; i >= start; i--) if (total(out[i]!.free) === 0) out.splice(i, 1);
  }
  return out;
}

/**
 * Per segment, how many ordinary occupants of a pool (permits without a featured space, bookings not
 * on a featured space nor on a release) are past its standard spaces: they stand on featured spaces.
 */
function ordinaryOverflow(ctx: ProcessContext, pool: SpacePool, date: IsoDate, grid: ReturnType<typeof gridFor>, onPool: Booking[]): Counts {
  const featuredCount = featuresOf(pool)
    .filter((f) => f.feature === 'accessible' || f.feature === 'ev' || f.feature === 'motorbike')
    .reduce((a, f) => a + f.spaces, 0);
  const standard = Math.max(0, pool.spaces - featuredCount);
  const marks = (['accessible', 'ev'] as SpaceFeature[]).map(featuredBookingMark);
  const held = ctx.grants.filter((g) => isPermit(g) && g.poolId === pool.id && activeOn(g, date) && !(g.features ?? []).some((f) => f === 'accessible' || f === 'ev'));
  const n: Counts = uniform(grid, new Set(held.map((g) => (g.crew?.length ? [...g.crew].sort().join('+') : g.id))).size);
  for (const b of onPool) {
    if (marks.some((m) => b.id.endsWith(m))) continue;
    for (const p of coverOn(ctx.config, grid, b, date)) n[p] = (n[p] ?? 0) + 1;
  }
  const out: Counts = uniform(grid, 0);
  for (const h of grid.segs) out[h] = Math.max(0, (n[h] ?? 0) - standard);
  return out;
}

/** A booking the daily round made on a featured space ends its id with this mark (bookings have no features field). */
export function featuredBookingMark(f: SpaceFeature): string {
  return `~${f}`;
}

// --- Daily round: other spaces nobody holds that day ------------------------------------------------

/** Standard spaces of a yearly or carpool pool nobody holds or booked on a day, per time segment (T6). */
export interface SpareFree {
  poolId: PoolId;
  carParkId: CarParkId;
  free: Counts;
}

/**
 * Yearly and carpool spaces nobody holds on a day (Cyprien, 9 Dec: whatever is not claimed by the
 * daily round time goes to the daily round), and those of any other pool open to the daily round
 * (`openToDaily`, e.g. the reserve, 10 Dec): the pool's standard spaces (its accessible and EV
 * spaces are counted by `featuredFree`, motorbike spaces never hold a car) minus the permits on
 * them and the bookings already there. A held space its holder released is not spare: it comes
 * through the release, last. Visitor and reserve spaces stay out unless their pool is open.
 */
export function spareFree(ctx: ProcessContext, carParkIds: CarParkId[], date: IsoDate): SpareFree[] {
  const out: SpareFree[] = [];
  const pools = ctx.pools.filter((p) => carParkIds.includes(p.carParkId) && !legacyFeatureOf(p) && opensToDaily(p) && poolPurposeOf(p) !== 'occasional');
  const marks = (['accessible', 'ev'] as SpaceFeature[]).map(featuredBookingMark);
  const grid = gridFor(ctx, carParkIds);
  for (const pool of pools) {
    const featuredCount = featuresOf(pool)
      .filter((f) => f.feature === 'accessible' || f.feature === 'ev' || f.feature === 'motorbike')
      .reduce((a, f) => a + f.spaces, 0);
    const standard = Math.max(0, pool.spaces - featuredCount);
    const yearlyPool = poolPurposeOf(pool) === 'yearly';
    const held = ctx.grants.filter(
      (g) =>
        isPermit(g) &&
        activeOn(g, date) &&
        (g.poolId === pool.id || (!g.poolId && yearlyPool && g.carParkId === pool.carParkId)) &&
        !(g.features ?? []).some((f) => f === 'accessible' || f === 'ev'),
    );
    // A crew shares one space.
    const spaces = new Set(held.map((g) => (g.crew?.length ? [...g.crew].sort().join('+') : g.id))).size;
    // Visitor pools keep some spaces for visitors booked on the day (Cyprien 14 Dec).
    const free: Counts = uniform(grid, standard - spaces - keptForSameDayOf(pool));
    for (const b of ctx.bookings) {
      if (!mayTouch(b.date, date) || b.poolId !== pool.id || b.releaseId || (b.status !== 'granted' && b.status !== 'noShow')) continue;
      if (marks.some((m) => b.id.endsWith(m))) continue;
      for (const p of coverOn(ctx.config, grid, b, date)) free[p] = (free[p] ?? 0) - 1;
    }
    floorAt0(free);
    if (total(free) > 0) out.push({ poolId: pool.id, carParkId: pool.carParkId, free });
  }
  return out;
}

// --- Seeds ----------------------------------------------------------------------------------------

/**
 * A lottery seed of its own for a round made from a shared policy (daily rounds): the same day
 * and car park always give the same seed, and two days do not share their draws. Stored on the
 * round (`policy.lotterySeed`) so the desk sees it and a tie can be checked.
 */
export function seedForRound(roundId: string, base: number): number {
  return hash32(`${base}|${roundId}`) % 1_000_000;
}

/** B1 (Y13): the spaces a yearly round hands out at these car parks: yearly pools that hold cars (motorbike spaces apart). */
export function yearlyRoundSpaces(pools: readonly SpacePool[], carParkIds: readonly CarParkId[]): number {
  return pools.filter((p) => carParkIds.includes(p.carParkId) && poolPurposeOf(p) === 'yearly' && holdsCars(p)).reduce((a, p) => a + p.spaces, 0);
}
