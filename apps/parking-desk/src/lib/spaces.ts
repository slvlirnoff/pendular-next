/**
 * K4: what the desk shows of pool features (EV, accessible, motorbike, wide, covered), of the
 * assignment pass (which space a granted person got) and of tiers drawing by pool purpose. Pure.
 */
import { DEFAULT_UNUSED_GOES_TO, featuresOf, poolPurposeOf, tierPurposes, unusedGoesTo } from '@pareto/parking';
import type { Condition, PoolFeatureCount, PoolPurpose, Round, SpaceAssignment, SpaceFeature, SpacePool, Tier, UnusedGoesTo } from '@pareto/parking';

/** The order features are listed in: the ones that steer the assignment first. */
export const FEATURES: SpaceFeature[] = ['accessible', 'ev', 'motorbike', 'wide', 'covered'];
/** Features whose unused spaces have a rule (wide and covered spaces are ordinary spaces). */
export const RULED_FEATURES: SpaceFeature[] = ['accessible', 'ev', 'motorbike'];
export const UNUSED_CHOICES: UnusedGoesTo[] = ['keep', 'daily', 'general'];
export const PURPOSES: PoolPurpose[] = ['yearly', 'occasional', 'carpool', 'visitor', 'reserve', 'fleet'];
/** Purposes a tier may draw from (visitor and reserve spaces are never in a round). */
export const ROUND_PURPOSES: PoolPurpose[] = ['carpool', 'yearly', 'occasional'];

/** The rule "reduced mobility checked", for a pool kept for people with the need. */
export const REDUCED_MOBILITY: Condition = { field: 'reducedMobility', op: 'isTrue' };

export function isReducedMobilityOnly(c: Condition | undefined): boolean {
  return !!c && 'field' in c && c.field === 'reducedMobility' && c.op === 'isTrue';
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
export function unusedRules(p: SpacePool): { feature: SpaceFeature; goesTo: UnusedGoesTo; isDefault: boolean }[] {
  return featuresOf(p)
    .filter((f) => RULED_FEATURES.includes(f.feature) && f.spaces > 0)
    .map((f) => ({ feature: f.feature, goesTo: unusedGoesTo(p, f.feature), isDefault: p.unusedGoesTo?.[f.feature] === undefined }));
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

/** The purposes a tier draws from, in order (K1's rule: `poolPurposes`, else read from its pool ids). */
export function purposesOf(tier: Pick<Tier, 'poolIds' | 'poolPurposes'>, general: PoolPurpose, pools: SpacePool[]): PoolPurpose[] {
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
