/**
 * K4: what the desk shows of pool features (EV, accessible, motorbike, wide, covered), of the
 * assignment pass (which space a granted person got) and of tiers drawing by pool purpose. Pure.
 */
import { dailySources, DEFAULT_UNUSED_GOES_TO, featuresOf, opensToDaily, poolPurposeOf, tierPurposes, unusedGoesTo } from '@pareto/parking';
import type { PoolCategory, PoolFeatureCount, PoolPurpose, Round, SpaceAssignment, SpaceFeature, SpacePool, Tier, UnusedGoesTo } from '@pareto/parking';

/** The order features are listed in: the ones that steer the assignment first. */
export const FEATURES: SpaceFeature[] = ['accessible', 'ev', 'motorbike', 'wide', 'covered'];
/** Features whose unused spaces have a rule (wide and covered spaces are ordinary spaces). */
export const RULED_FEATURES: SpaceFeature[] = ['accessible', 'ev', 'motorbike'];
export const UNUSED_CHOICES: UnusedGoesTo[] = ['keep', 'daily', 'general'];
export const PURPOSES: PoolPurpose[] = ['yearly', 'occasional', 'carpool', 'visitor', 'reserve', 'fleet'];
/** Purposes a tier may draw from (visitor and reserve spaces are never in a round). */
export const ROUND_PURPOSES: PoolPurpose[] = ['carpool', 'yearly', 'occasional'];

/**
 * Pool kinds the desk can add (10 Dec): no reduced-mobility or EV pool any more, those spaces are
 * accessible and EV spaces inside the yearly, occasional and visitor pools.
 */
export const NEW_POOL_KINDS: PoolCategory[] = ['yearly', 'occasional', 'visitor', 'carpool', 'motorbike', 'bike', 'reserve', 'fleet'];

/** Pools whose whole-pool "open to daily bookings" switch means something (the occasional pool is the daily round's own; fleet never). */
export function dailySwitchApplies(p: Pick<SpacePool, 'category' | 'purpose'>): boolean {
  const purpose = poolPurposeOf(p as SpacePool);
  return purpose !== 'occasional' && purpose !== 'fleet' && p.category !== 'motorbike' && p.category !== 'bike';
}

/** Whether a pool lends its unheld spaces to the daily round (engine rule, `opensToDaily`). */
export function openToDailyOf(p: Omit<SpacePool, 'id' | 'carParkId'>): boolean {
  return opensToDaily({ ...p, id: '', carParkId: '' });
}

type T = (k: string, v?: Record<string, string | number>) => string;

/** "EV 12 (11 kW)", "Accessible 8". */
export function featureText(f: PoolFeatureCount, t: T): string {
  return f.feature === 'ev' && f.kw ? t('d.k4.featureKw', { feature: t(`d.k4.f.${f.feature}`), n: f.spaces, kw: f.kw }) : t('d.k4.featureN', { feature: t(`d.k4.f.${f.feature}`), n: f.spaces });
}

/** Per feature, the spaces of a car park's pools that have it, and the charger powers. */
export function carParkFeatures(pools: SpacePool[]): { feature: SpaceFeature; spaces: number; kw: number[] }[] {
  return FEATURES.map((feature) => {
    const fs = pools.flatMap((p) => featuresOf(p).filter((f) => f.feature === feature));
    return { feature, spaces: fs.reduce((a, f) => a + f.spaces, 0), kw: [...new Set(fs.map((f) => f.kw).filter((x): x is number => !!x))].sort((a, b) => b - a) };
  }).filter((x) => x.spaces > 0);
}

/** What happens to a pool's unused featured spaces, only where it differs from nothing (features it has). */
export function unusedRules(p: SpacePool): { feature: SpaceFeature; spaces: number; goesTo: UnusedGoesTo; isDefault: boolean }[] {
  // Pool vehicles hold their spaces: nobody else ever gets them.
  if (poolPurposeOf(p) === 'fleet') return [];
  return [...featuresOf(p)]
    .sort((a, b) => FEATURES.indexOf(a.feature) - FEATURES.indexOf(b.feature))
    .filter((f) => RULED_FEATURES.includes(f.feature) && f.spaces > 0)
    .map((f) => ({ feature: f.feature, spaces: f.spaces, goesTo: unusedGoesTo(p, f.feature), isDefault: p.unusedGoesTo?.[f.feature] === undefined }));
}

export { DEFAULT_UNUSED_GOES_TO, featuresOf, poolPurposeOf };

/** Sets the count of one feature on a pool draft; 0 removes it. */
export function setFeature(features: PoolFeatureCount[] | undefined, feature: SpaceFeature, spaces: number, kw?: number): PoolFeatureCount[] | undefined {
  const rest = (features ?? []).filter((f) => f.feature !== feature);
  const old = (features ?? []).find((f) => f.feature === feature);
  if (!Number.isFinite(spaces) || spaces <= 0) return rest.length ? rest : undefined;
  const next: PoolFeatureCount = { ...(old ?? {}), feature, spaces };
  if (feature === 'ev') {
    if (kw && kw > 0) next.kw = kw;
    else delete next.kw;
  }
  // Named spaces stay only while they still fit the count.
  if (next.namedSpaces && next.namedSpaces.length !== spaces) delete next.namedSpaces;
  const out = [...rest, next];
  return out.sort((a, b) => FEATURES.indexOf(a.feature) - FEATURES.indexOf(b.feature));
}

/** Feature counts larger than the pool: one problem per feature. */
export function featureProblems(p: Pick<SpacePool, 'spaces' | 'features'>): SpaceFeature[] {
  return (p.features ?? []).filter((f) => Number.isFinite(p.spaces) && f.spaces > p.spaces).map((f) => f.feature);
}

/** The purpose a round hands out when a tier names nothing: yearly for yearly and monthly rounds, occasional for daily ones. */
export function generalPurpose(round: Pick<Round, 'kind'>): PoolPurpose {
  return round.kind === 'daily' ? 'occasional' : 'yearly';
}

/** Purposes a daily tier may tick (11 Dec): reserve only where a reserve pool is open to daily bookings. */
export const DAILY_PURPOSES: PoolPurpose[] = ['occasional', 'yearly', 'carpool', 'reserve', 'visitor'];

/**
 * What a tier draws from, in order (K1's rule: `poolPurposes`, else read from its pool ids). A
 * daily tier (general = occasional) also names released spaces last when it ticks them (11 Dec).
 */
export function purposesOf(tier: Pick<Tier, 'poolIds' | 'poolPurposes' | 'releasedSpaces'>, general: PoolPurpose, pools: SpacePool[]): (PoolPurpose | 'released')[] {
  if (general === 'occasional') return dailySources(tier, pools);
  return tierPurposes(tier, general, pools);
}

/** Ticks or unticks a purpose; ticking adds it at the end (the order is the order of drawing). */
export function togglePurpose(current: PoolPurpose[], purpose: PoolPurpose, on: boolean): PoolPurpose[] {
  const rest = current.filter((x) => x !== purpose);
  return on ? [...rest, purpose] : rest;
}

/** The space words of a placement: "HQ garage · -2/005 · EV, covered", with how wishes fared. */
export function assignmentParts(a: SpaceAssignment, carParkName: (id: string) => string, t: T): { space: string; flags: { key: string; tone: 'ok' | 'warn' | 'info' }[] } {
  const space = [carParkName(a.carParkId), a.space ? spaceText(a.space, t) : null].filter(Boolean).join(' · ');
  const flags: { key: string; tone: 'ok' | 'warn' | 'info' }[] = [];
  // An EV space given for an EV wish says it once ("EV"), not twice.
  for (const f of a.features) if (f !== 'covered' && f !== 'wide' && !(f === 'ev' && a.ev === 'met')) flags.push({ key: `d.k4.f.${f}`, tone: 'info' });
  if (a.accessibleOverflow) flags.push({ key: 'd.k4.accOverflow', tone: 'warn' });
  if (a.ev === 'met') flags.push({ key: 'd.k4.evMet', tone: 'ok' });
  if (a.ev === 'listed') flags.push({ key: 'd.k4.evListed', tone: 'warn' });
  // The first choice is the normal case: only a missed one is flagged (the card counts both).
  if (a.prefRank && a.prefRank > 1) flags.push({ key: 'd.k4.prefMissed', tone: 'warn' });
  return { space, flags };
}

/** "-2/105" reads "105 (level -2)". */
export function spaceText(s: string, t: T): string {
  const m = /^(-?\d+)\/(.+)$/.exec(s);
  return m ? t('d.k4.spaceLevel', { space: m[2]!, level: m[1]! }) : s;
}

/** Employees drawn by lot in a tier: their rank was decided by the seeded lottery. */
export function drawnIn(lottery: { draws: { tierId: string; employeeIds: string[] }[] } | undefined, tierId: string | null): Set<string> {
  const out = new Set<string>();
  for (const d of lottery?.draws ?? []) if (d.tierId === tierId) for (const id of d.employeeIds) out.add(id);
  return out;
}

/** Features whose spaces a yearly round may leave empty on purpose (`unusedGoesTo` keep). */
const KEEPABLE: SpaceFeature[] = ['accessible', 'motorbike'];

/**
 * Why a yearly round leaves spaces empty (Cyprien 10 Dec, "Not given 2"): per feature, the spaces
 * its pools keep free for the need (accessible for reduced mobility) that nobody with the need took;
 * `other` is what is left beyond them.
 */
export function notGivenOf(
  left: number,
  placements: { granted: boolean; poolId?: string; assigned?: Pick<SpaceAssignment, 'features' | 'poolId'> }[],
  pools: Pick<SpacePool, 'id' | 'features' | 'unusedGoesTo' | 'category' | 'spaces'>[],
): { kept: { feature: SpaceFeature; n: number }[]; other: number } {
  const used = new Set(placements.filter((p) => p.granted && p.poolId).map((p) => p.poolId!));
  const kept: { feature: SpaceFeature; n: number }[] = [];
  let rest = left;
  for (const f of KEEPABLE) {
    let n = 0;
    for (const pool of pools.filter((p) => used.has(p.id) && unusedGoesTo(p as SpacePool, f) === 'keep')) {
      const spaces = featuresOf(pool as SpacePool).find((x) => x.feature === f)?.spaces ?? 0;
      const taken = placements.filter((p) => p.granted && (p.assigned?.poolId ?? p.poolId) === pool.id && p.assigned?.features?.includes(f)).length;
      n += Math.max(0, spaces - taken);
    }
    n = Math.min(n, rest);
    if (n > 0) kept.push({ feature: f, n });
    rest -= n;
  }
  return { kept, other: rest };
}
