/**
 * Tier policies and the offers and rounds that use them (company configuration review, Cyprien
 * 10 Dec 2026). A policy holds everything that decides a round: its tiers, and for a daily policy
 * its run time and leftover deadline, for a yearly one the days to accept a waitlist offer. The
 * offer names its policy (`Offer.roundPolicyId`, a site's own in `roundPolicyBySite`); a round
 * copies the policy when it is made, and the desk may save a round's tiers back to the policy.
 * Pure TS, shared by the API, the mock and the desk.
 */
import type { CarPark, ClockTime, CompanyConfig, Condition, Id, Offer, Round, RoundPolicy, SiteId, TieBreak } from './types.js';

/** The policy id an offer's rounds at a site are decided with (a site's own, else the offer's). */
export function policyIdOf(offer: Pick<Offer, 'roundPolicyId' | 'roundPolicyBySite'> | undefined, siteId?: SiteId): Id | undefined {
  if (!offer) return undefined;
  return (siteId ? offer.roundPolicyBySite?.[siteId] : undefined) ?? offer.roundPolicyId;
}

/** The tiered occasional-day offer: its rounds are the daily rounds. */
export function dailyOfferOf<O extends Pick<Offer, 'type' | 'process' | 'active'>>(offers: readonly O[]): O | undefined {
  const all = offers.filter((o) => o.type === 'occasional' && o.process === 'tieredRound');
  return all.find((o) => o.active) ?? all[0];
}

/**
 * The daily policy of a car park: the occasional offer's policy for the car park's site. Falls back
 * to a policy marked daily, then (files from before 10 Dec) one whose id says "daily".
 */
export function dailyPolicyOf(
  x: { offers: readonly Offer[]; policies: readonly RoundPolicy[]; carParks: readonly Pick<CarPark, 'id' | 'siteId'>[] },
  carParkId?: string,
): RoundPolicy | undefined {
  const offer = dailyOfferOf(x.offers);
  const siteId = carParkId ? x.carParks.find((c) => c.id === carParkId)?.siteId : undefined;
  const id = policyIdOf(offer, siteId);
  return (id ? x.policies.find((p) => p.id === id) : undefined) ?? x.policies.find((p) => p.kind === 'daily') ?? x.policies.find((p) => p.id.includes('daily'));
}

export interface DailyTimes {
  runsAt: ClockTime;
  leftoversUntil: ClockTime;
}

/** When a daily policy's round runs, and until when its leftover days are first come (the company values when the policy says nothing). */
export function dailyTimesOf(policy: Pick<RoundPolicy, 'runsAt' | 'leftoversUntil'> | undefined, config: Pick<CompanyConfig, 'dailyRoundAt' | 'leftoversUntil'>): DailyTimes {
  return { runsAt: policy?.runsAt ?? config.dailyRoundAt, leftoversUntil: policy?.leftoversUntil ?? config.leftoversUntil };
}

/** Days to accept a space offered from the waitlist of a round decided with this policy. */
export function acceptWithinOf(policy: Pick<RoundPolicy, 'acceptWithinDays'> | undefined, config: Pick<CompanyConfig, 'acceptWithinDays'>): number {
  return policy?.acceptWithinDays ?? config.acceptWithinDays;
}

/** How a policy's ties are broken. */
export function tieBreakOf(policy: Pick<RoundPolicy, 'tieBreak'> | undefined, config: Pick<CompanyConfig, 'tieBreak'> | undefined): TieBreak {
  return policy?.tieBreak ?? config?.tieBreak ?? 'lottery';
}

/** What a policy decides: its own `kind`, else daily when the occasional offer names it, else yearly. */
export function policyKindOf(policy: Pick<RoundPolicy, 'id' | 'kind'>, offers: readonly Offer[]): 'yearly' | 'daily' {
  if (policy.kind) return policy.kind;
  const users = offers.filter((o) => o.roundPolicyId === policy.id || Object.values(o.roundPolicyBySite ?? {}).includes(policy.id));
  if (users.some((o) => o.type === 'occasional')) return 'daily';
  if (!users.length && policy.id.includes('daily')) return 'daily';
  return 'yearly';
}

export interface PolicyUse {
  offerId: Id;
  /** Sites the offer uses the policy at; empty = every site of the offer. */
  siteIds: SiteId[];
}

/** The offers that decide their rounds with a policy, and at which sites. */
export function policyUses(policyId: Id, offers: readonly Offer[]): PolicyUse[] {
  const out: PolicyUse[] = [];
  for (const o of offers) {
    const own = Object.entries(o.roundPolicyBySite ?? {}).filter(([, p]) => p === policyId).map(([s]) => s);
    if (o.roundPolicyId === policyId) {
      const elsewhere = Object.entries(o.roundPolicyBySite ?? {}).filter(([, p]) => p && p !== policyId).map(([s]) => s);
      const sites = elsewhere.length ? o.siteIds.filter((s) => !elsewhere.includes(s)) : [];
      out.push({ offerId: o.id, siteIds: sites });
    } else if (own.length) out.push({ offerId: o.id, siteIds: own });
  }
  return out;
}

/** The parts of a policy that decide a round (not its name, id or lottery seed). */
function decides(p: RoundPolicy): unknown {
  return { tiers: p.tiers, waitlistRankedBy: p.waitlistRankedBy, renewalTier: p.renewalTier, departmentFloorPct: p.departmentFloorPct, tieBreak: p.tieBreak ?? null };
}

/** Stable JSON: keys sorted, so two equal policies compare equal whatever order their keys came in. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** Whether two policies decide a round the same way (tiers, waitlist order, renewal, floor, ties). */
export function samePolicy(a: RoundPolicy, b: RoundPolicy): boolean {
  return stable(decides(a)) === stable(decides(b));
}

export interface PolicyDiff {
  added: Id[];
  removed: Id[];
  changed: Id[];
  /** Waitlist order, renewal, department floor or tie-break differ. */
  other: boolean;
}

/** How a round's tiers differ from its policy's (by tier id); null when they decide the same way. */
export function policyDiff(round: RoundPolicy, policy: RoundPolicy): PolicyDiff | null {
  if (samePolicy(round, policy)) return null;
  const mine = new Map(round.tiers.map((t) => [t.id, t]));
  const theirs = new Map(policy.tiers.map((t) => [t.id, t]));
  const added = round.tiers.filter((t) => !theirs.has(t.id)).map((t) => t.id);
  const removed = policy.tiers.filter((t) => !mine.has(t.id)).map((t) => t.id);
  const changed = round.tiers.filter((t) => theirs.has(t.id) && stable(t) !== stable(theirs.get(t.id))).map((t) => t.id);
  const order = round.tiers.map((t) => t.id).filter((id) => theirs.has(id)).join() !== policy.tiers.map((t) => t.id).filter((id) => mine.has(id)).join();
  const rest = (p: RoundPolicy) => stable({ w: p.waitlistRankedBy, r: p.renewalTier, f: p.departmentFloorPct, t: p.tieBreak ?? null });
  return { added, removed, changed, other: order || rest(round) !== rest(policy) };
}

/**
 * Rounds a saved policy should follow: rounds not yet simulated or published whose policy is this
 * one and that the desk has not changed by hand (they still decide like the policy did before).
 */
export function roundsFollowing(rounds: readonly Round[], before: RoundPolicy | undefined, policyId: Id): Round[] {
  return rounds.filter((r) => r.status === 'open' && r.policy.id === policyId && (!before || samePolicy(r.policy, before)));
}

/**
 * B1 (Y14): the daily policy a company gets with its first tier-based occasional offer: reduced
 * mobility first (all granted), then everyone else by when they asked; the waitlist the same way.
 * Its run time and leftover deadline are the company's (`dailyRoundAt`, `leftoversUntil`) until
 * the desk sets them on the policy. Its tiers tick the occasional pool, yearly and carpool spaces
 * nobody holds that day and released spaces (11 Dec: the daily round takes only what is ticked).
 */
export function starterDailyPolicy(id: Id = 'policy-daily'): RoundPolicy {
  return {
    id,
    kind: 'daily',
    name: { fr: 'Tour quotidien', en: 'Daily round', de: 'Tägliche Runde', it: 'Turno giornaliero' },
    tiers: [
      { id: 'd1-reduced', name: { fr: 'Mobilité réduite', en: 'Reduced mobility', de: 'Eingeschränkte Mobilität', it: 'Mobilità ridotta' }, who: { field: 'reducedMobility', op: 'isTrue' }, rankedBy: [{ field: 'requestedAt', dir: 'asc' }], poolIds: [], poolPurposes: ['occasional', 'yearly', 'carpool'], releasedSpaces: true, ifNotGranted: 'nextTier', grantAll: true },
      { id: 'd2-others', name: { fr: 'Les autres', en: 'Everyone else', de: 'Alle anderen', it: 'Tutti gli altri' }, who: { all: [] }, rankedBy: [{ field: 'requestedAt', dir: 'asc' }], poolIds: [], poolPurposes: ['occasional', 'yearly', 'carpool'], releasedSpaces: true, ifNotGranted: 'waitlist' },
    ],
    waitlistRankedBy: [{ field: 'requestedAt', dir: 'asc' }],
    renewalTier: false,
    departmentFloorPct: null,
    lotterySeed: 1,
  };
}

/**
 * B1 (Y14): a tier-based occasional offer always has a daily policy. When it names none that
 * exists, it takes the company's daily policy, or a new starter one (`starterDailyPolicy`).
 * Returns the offer to save and the policy to add, if any.
 */
export function withDailyPolicy<O extends Offer>(offer: O, policies: readonly RoundPolicy[]): { offer: O; add?: RoundPolicy } {
  if (offer.type !== 'occasional' || offer.process !== 'tieredRound') return { offer };
  const own = policyIdOf(offer);
  if (own && policies.some((p) => p.id === own)) return { offer };
  const daily = policies.find((p) => p.kind === 'daily');
  if (daily) return { offer: { ...offer, roundPolicyId: daily.id } };
  let id = 'policy-daily';
  for (let i = 2; policies.some((p) => p.id === id); i++) id = `policy-daily-${i}`;
  return { offer: { ...offer, roundPolicyId: id }, add: starterDailyPolicy(id) };
}

/**
 * Whether a person is exempt from the monthly quota under a daily policy (Cyprien 14 Dec):
 * they pass the tier `quotaExemptUpToTierId` names, or a tier above it. `pass` tests a tier's rule
 * for the person (the engine's evaluator, or the mock's).
 */
export function quotaExemptOf(policy: Pick<RoundPolicy, 'tiers' | 'quotaExemptUpToTierId'> | undefined, pass: (c: Condition) => boolean): boolean {
  const id = policy?.quotaExemptUpToTierId;
  if (!id) return false;
  const i = policy.tiers.findIndex((t) => t.id === id);
  if (i < 0) return false;
  return policy.tiers.slice(0, i + 1).some((t) => pass(t.who));
}
