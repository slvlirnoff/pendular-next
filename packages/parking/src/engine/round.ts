/**
 * Tiered rounds (spec, "Tiered rounds"). A round is an ordered list of tiers set by the desk.
 * Each employee sits in the first tier they qualify for; spaces are handed out tier by tier,
 * ranked inside a tier by one criterion, then tie-breakers, then a seeded lottery that is logged.
 * Someone not granted in a tier falls to the next tier they qualify for (or straight to the
 * waitlist, as the tier says) and is ranked again there. Everyone eligible but in no tier ends on
 * the final waitlist, with its own ranking.
 *
 * Options: a weighted score inside a tier, a cap per tier, own pools per tier (reduced mobility
 * pool, then the general one), a renewal tier at the top and a department floor (both off by
 * default), and the desk's overrides (pin in, pin out, move to another car park).
 */
import { poolPurposeOf } from '../config.js';
import type { CommuteRecord } from '../fixtures.js';
import type {
  Booking,
  CarParkId,
  EmployeeId,
  Grant,
  IsoDate,
  Lang,
  Localized,
  Offer,
  ParkingRequest,
  Placement,
  PoolId,
  PoolPurpose,
  RankKey,
  Release,
  Round,
  RoundDiff,
  RoundOverride,
  RoundResult,
  RuleField,
  SpaceAssignment,
  SpaceFeature,
  SpacePool,
  Tier,
  TierResult,
  TieBreak,
  WeightedScore,
} from '../types.js';
import { companySlots, type Counts, coverOn, type Grid, gridFor, mayTouch, type Seg, segsOf, slotFields, slotFor, slotIdOf, total as totalOf, uniform } from './slots.js';
import {
  chf,
  consumeRelease,
  decide,
  generalCategory,
  giveUp,
  isPermit,
  offerFor,
  offerOf,
  poolsOf,
  priceFor,
  quotaFor,
  releaseFits,
  subjectWith,
  today,
  withinQuota,
} from './common.js';
import type { ProcessContext, ProcessResult, RuleSubject } from './context.js';
import { addDays } from './dates.js';
import { aboard, grantCrew } from './carpool.js';
import { lotteryNumber } from './lottery.js';
import {
  type DailySource,
  dailySourceOfPool,
  dailySources,
  dailySourcesOf,
  featuredBookingMark,
  featuredFree,
  type FeaturedFree,
  legacyFeaturePools,
  needsOf,
  purposePools,
  spareFree,
  type SpareFree,
  roundCarParkIds,
  dailyReleaseCarParks,
  type SpaceNeeds,
  type SpaceSlot,
  slotsOf,
  tierPurposes,
  unusedGoesTo,
} from './spaces.js';
import { evaluate, fieldValue, formatValue, passes, ptCarRatioOf } from './rules.js';
import { freeSpaces } from './occupancy.js';
import { each, L, num } from './text.js';
import { fmtRatio } from '../format.js';

/** Notes the engine writes on placements (desk-facing, English); sentences key off them. */
export const NOTE = {
  pinnedIn: 'pinned in by the desk',
  pinnedOut: 'pinned out by the desk',
  moved: 'moved to another car park by the desk',
  /** Older results only: before 14 Dec a "grant everyone" tier went over capacity. */
  overCapacity: 'attributed over capacity (tier attributes everyone)',
  /** Cyprien 14 Dec: a "grant everyone" tier never goes over capacity; with no space left, first on the waitlist. */
  noSpaceLeft: 'no space left: first on the waitlist',
  /** Cyprien 14 Dec: a desk pin needs a free space too. */
  pinNoSpace: 'pinned in by the desk, but no space was left',
  /** Cyprien 14 Dec: a desk move needs a free space in the car park it moves to. */
  moveNoSpace: 'moved by the desk, but that car park had no space left',
  tieAtCutOff: 'tie at the cut-off, decided by the lottery',
  floorIn: 'attributed by the department floor',
  floorOut: 'gave way to the department floor',
  onceChecked: 'would sit in a higher tier once the desk checks a declared field',
  ineligible: 'not eligible for the offer, attributed as a desk exception',
  eligibleOnceChecked: 'eligible once the desk checks a declared field',
  /** Run 5 D-06 / R6: spaces were left, but none in the part of the day this person asked for. */
  noSlot: 'no space left in the part of the day asked, though spaces are free at other times',
} as const;

/** One part of a placement note, for the apps to translate: `key` names a NOTE entry, "late", "crew" (params.ids) or "text" (params.text, kept as is). */
export interface NotePart {
  key: keyof typeof NOTE | 'late' | 'crew' | 'text';
  params?: Record<string, string>;
}

/** Splits a placement note ("pinned in by the desk; crew E-1 + E-2") into parts the apps translate. */
export function noteParts(note: string | undefined): NotePart[] {
  if (!note) return [];
  const byText = new Map(Object.entries(NOTE).map(([k, v]) => [v as string, k as keyof typeof NOTE]));
  return note
    .split('; ')
    .filter(Boolean)
    .map((seg): NotePart => {
      const k = byText.get(seg);
      if (k) return { key: k };
      if (seg === 'late') return { key: 'late' };
      const crew = /^crew (.+)$/.exec(seg);
      if (crew) return { key: 'crew', params: { ids: crew[1]! } };
      return { key: 'text', params: { text: seg } };
    });
}

/** The id of the optional renewal tier the engine puts above the desk's tiers. */
export const RENEWAL_TIER_ID = 'renewal';

/** The id of the list of people the desk pinned in or moved who sit in no tier. */
export const DESK_TIER_ID = 'desk';

const RENEWAL_TIER_NAME = L('Renouvellement', 'Renewal', 'Erneuerung', 'Rinnovo');

/** Request statuses a round decides. */
const IN_ROUND: ParkingRequest['status'][] = ['submitted', 'needsCheck', 'waitlisted'];

interface Cand {
  request: ParkingRequest;
  employeeId: EmployeeId;
  subject: RuleSubject;
  /** What steers which space they get (K1). */
  needs: SpaceNeeds;
  /** Indexes, in the effective tier list, of the tiers the person qualifies for. */
  tiers: number[];
  /** First tier they would sit in once declared fields are checked, if higher. */
  wouldTier: number | null;
  override?: RoundOverride;
  /** The time segments the request's slot covers (T6); a permit's whole day. */
  parts: Seg[];
  /** Not eligible for the offer, kept only because the desk pinned them in. */
  ineligible?: boolean;
  /** Not eligible yet, but would be once the desk checks a declared field: waitlisted, flagged. */
  eligibleOnceChecked?: boolean;
}

interface Unit {
  members: Cand[];
  crew: boolean;
  keys: (number | string | null)[];
  lottery: number;
  score?: Placement['score'];
}

type Slots = Counts;

/** A yearly or monthly round hands out whole days: one segment. */
const DAY_GRID: Grid = { segs: ['day'], spans: [[0, 24 * 60]] };

/** The segments a round counts capacity in (T6): a daily round's car parks' slots, else the whole day. */
function roundGrid(round: Round, ctx: ProcessContext): Grid {
  return round.kind === 'daily' ? gridFor(ctx, roundCarParkIds(round, ctx)) : DAY_GRID;
}

/** The segments a request takes in a round's grid. */
function segsFor(grid: Grid, ctx: ProcessContext, r: ParkingRequest): Seg[] {
  return grid === DAY_GRID ? grid.segs : segsOf(grid, slotFor(ctx.config, r));
}

/** Daily round: featured spaces of one source (the pool's purpose, or a holder's release). */
type FeaturedSrc = FeaturedFree & { source: DailySource };
/** Daily round: spaces nobody holds that day in a pool, with the pool's source. */
type SpareSrc = SpareFree & { source: DailySource };

/** What the core allocation needs beyond the round: capacity per half day, for the daily round. */
interface AllocateOptions {
  /** Capacity of the round per half day (every source its policy ticks); defaults to the round's capacity. */
  capacity?: Slots;
  /** Daily round: featured spaces of the sources the policy ticks (K1). */
  featured?: FeaturedSrc[];
  /** Daily round: yearly, carpool or reserve spaces nobody holds that day, for tiers that tick them (K1, 11 Dec). */
  spare?: SpareSrc[];
  /** Daily round: the occasional pool's own spaces. */
  poolSpaces?: Slots;
  /** Daily round: spaces holders released, for tiers that tick released spaces (given last). */
  released?: Slots;
  /** The segments the counts are kept in (T6). */
  grid?: Grid;
}

// --- Ranking -------------------------------------------------------------------------------------

function scoreOf(score: WeightedScore, s: RuleSubject): NonNullable<Placement['score']> {
  const parts = score.parts.map((p) => {
    const raw = fieldValue(p.field, s);
    const v = typeof raw === 'boolean' ? (raw ? 1 : 0) : typeof raw === 'number' ? raw : null;
    let share = 0;
    if (v !== null && p.full > 0) {
      share = p.dir === 'desc' ? v / p.full : (2 * p.full - v) / p.full;
      share = Math.max(0, Math.min(1, share));
    }
    return { field: p.field, points: Math.round(p.weight * share * 10) / 10, max: p.weight };
  });
  return { total: Math.round(parts.reduce((a, p) => a + p.points, 0) * 10) / 10, parts };
}

function keyValue(k: RankKey, c: Cand, score: Placement['score'] | undefined): number | string | null {
  if (k.field === 'requestedAt') return c.request.createdAt;
  if (k.field === 'score') return score?.total ?? null;
  const v = fieldValue(k.field, c.subject);
  return typeof v === 'boolean' ? (v ? 1 : 0) : v;
}

function compareKeys(a: Unit, b: Unit, rankedBy: RankKey[]): number {
  for (let i = 0; i < rankedBy.length; i++) {
    const va = a.keys[i] ?? null;
    const vb = b.keys[i] ?? null;
    if (va === vb) continue;
    if (va === null) return 1;
    if (vb === null) return -1;
    const d = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
    if (d !== 0) return rankedBy[i]!.dir === 'asc' ? d : -d;
  }
  return 0;
}

/** The value of the first ranking criterion as the ranked list shows it ("2.21", "95 min"). */
function displayKey(k: RankKey | undefined, v: number | string | null, lang: Lang = 'en'): number | string {
  if (!k || v === null) return '–';
  if (k.field === 'requestedAt') return String(v).slice(0, 16).replace('T', ' ');
  if (k.field === 'score') return v;
  if (k.field === 'ptCarRatio' && typeof v === 'number') return fmtRatio(v, lang, 2);
  return formatValue(k.field as RuleField, v, lang);
}

function rankUnits(units: Unit[], tier: Tier, seed: number): { sorted: Unit[]; draws: EmployeeId[][] } {
  for (const u of units) {
    const lead = u.members[0]!;
    u.score = tier.score ? scoreOf(tier.score, lead.subject) : undefined;
    u.keys = tier.rankedBy.map((k) => keyValue(k, lead, u.score));
    u.lottery = Math.min(...u.members.map((m) => lotteryNumber(seed, tier.id, m.employeeId)));
  }
  const sorted = [...units].sort((a, b) => compareKeys(a, b, tier.rankedBy) || a.lottery - b.lottery);
  const draws: EmployeeId[][] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && compareKeys(sorted[i]!, sorted[j]!, tier.rankedBy) === 0) j++;
    if (j - i > 1) draws.push(sorted.slice(i, j).flatMap((u) => u.members.map((m) => m.employeeId)));
    i = j;
  }
  return { sorted, draws };
}

/**
 * People already placed in a tier, ranked as the round would rank them (its keys, its score, the
 * lottery for ties): for history that was not computed by a run, such as the seeded 2026 holders,
 * so their "Tier 6, rank n" reads like a real round's.
 */
export function rankInTier(tier: Tier, people: { request: ParkingRequest; subject: RuleSubject }[], seed: number): { requestId: string; rank: number; key: number | string; score?: Placement['score'] }[] {
  const units: Unit[] = people.map((p) => ({ members: [{ request: p.request, employeeId: p.request.employeeId, subject: p.subject, needs: NO_NEEDS, tiers: [], wouldTier: null, parts: [] }], crew: false, keys: [], lottery: 0 }));
  return rankUnits(units, tier, seed).sorted.map((u, i) => ({ requestId: u.members[0]!.request.id, rank: i + 1, key: displayKey(tier.rankedBy[0], u.keys[0] ?? null), ...(u.score ? { score: u.score } : {}) }));
}

const NO_NEEDS: SpaceNeeds = { accessible: false, ev: false, evDriver: false, prefs: [] };

/**
 * The tier's ranking with the company's tie-break (X0): the seeded lottery always comes last;
 * with `seniority`, longer seniority wins a tie before the lottery (Cyprien: lottery by default,
 * seniority only as a company option).
 */
export function withTieBreak<T extends Pick<Tier, 'rankedBy'>>(tier: T, tieBreak: TieBreak): T {
  if (tieBreak !== 'seniority' || tier.rankedBy.some((k) => k.field === 'seniorityYears')) return tier;
  return { ...tier, rankedBy: [...tier.rankedBy, { field: 'seniorityYears', dir: 'desc' }] };
}

/** Units of a tier: one person each (K2: a carpool crew is the driver's one request). */
function unitsOf(cands: Cand[]): Unit[] {
  return cands.map((c) => ({ members: [c], crew: false, keys: [], lottery: 0 }));
}

// --- Candidates ----------------------------------------------------------------------------------

function effectiveTiers(round: Round, generalPools: SpacePool[]): Tier[] {
  const tiers = [...round.policy.tiers];
  if (round.policy.renewalTier) {
    tiers.unshift({
      id: RENEWAL_TIER_ID,
      name: RENEWAL_TIER_NAME,
      who: { all: [] },
      rankedBy: [{ field: 'seniorityYears', dir: 'desc' }],
      poolIds: generalPools.map((p) => p.id),
      ifNotGranted: 'nextTier',
      grantAll: true,
    });
  }
  return tiers;
}

/**
 * The requests a round decides: the round's offer, still open, one per employee (the latest).
 * Until the round is published, requests it already granted or waitlisted in an earlier run count
 * again, so the desk can re-run it.
 */
export function roundRequests(round: Round, requests: ParkingRequest[], carParkIds: CarParkId[] = round.carParkIds): ParkingRequest[] {
  const latest = new Map<EmployeeId, ParkingRequest>();
  const rerun = round.status !== 'published';
  for (const r of requests) {
    if (r.offerId !== round.offerId) continue;
    // P9: a long-leave suspension or a quota increase names the offer but does not ask for it.
    if (r.kind && r.kind !== 'offer') continue;
    if (r.roundId && r.roundId !== round.id) continue;
    if (!IN_ROUND.includes(r.status) && !(rerun && r.roundId === round.id && r.status === 'granted')) continue;
    if (r.carParkId && !carParkIds.includes(r.carParkId)) continue;
    const prev = latest.get(r.employeeId);
    if (!prev || prev.createdAt < r.createdAt) latest.set(r.employeeId, r);
  }
  return [...latest.values()];
}

/**
 * R6 (N-15): the first tier of the round's policy a request meets now (renewal tier aside), or null.
 * Used once the desk checked a proof the published round left out.
 */
export function tierOf(round: Round, r: ParkingRequest, ctx: ProcessContext): number | null {
  const subject = subjectWith(ctx, r);
  const i = round.policy.tiers.findIndex((t) => t.id !== RENEWAL_TIER_ID && passes(t.who, subject));
  return i >= 0 ? i : null;
}

/** Holds a grant of the round's offer that runs until the day before the round's period. */
function holdsCurrent(ctx: ProcessContext, round: Round, employeeId: EmployeeId): boolean {
  const eve = addDays(round.covers.from, -1);
  return ctx.grants.some((g) => g.employeeId === employeeId && g.offerId === round.offerId && isPermit(g) && g.from <= eve && (g.endedOn ?? g.to) >= eve);
}

// --- Allocation ----------------------------------------------------------------------------------

interface State {
  granted: boolean;
  poolId?: PoolId;
  carParkId?: string;
  /** Tier placements, in the order the person was ranked. */
  placements: Placement[];
  firstTier: number | null;
  firstRank: number;
  locked: boolean;
  /** A desk pin that found no space (Cyprien 14 Dec: never over capacity). */
  pinMissed?: boolean;
  /** A desk move to a car park with no space left (Cyprien 14 Dec: never over capacity). */
  moveMissed?: boolean;
  /** Where their space comes from (K1). */
  cls?: Cls;
  /** What the assignment pass gave them (K1). */
  assigned?: SpaceAssignment;
}

/** Needs a yearly space can be kept for (`SpaceSlot.keptFor`), in the order a space is kept for them. */
const KEPT = ['accessible', 'ev'] as const;

/** Where a granted unit's space comes from, decided with who (K1); the assignment pass then picks the space. */
type Cls =
  /** The round's general capacity (the yearly or occasional purpose). */
  | 'general'
  /** A pool reserved to the tier's purpose (carpool). */
  | `own:${PoolPurpose}`
  /** Featured spaces outside the general capacity for people with the need: older feature pools; in a daily round, featured spaces of a source the tier ticks. */
  | `feat:${SpaceFeature}:${'keep' | 'open'}`
  | `feat:${SpaceFeature}:${'keep' | 'open'}:${DailySource}`
  /** Daily round: yearly, carpool or reserve spaces nobody holds that day. */
  | `spare:${DailySource}`
  /** Daily round: a space a holder released. */
  | 'released'
  /** Granted by a "grant everyone" tier with nothing left. */
  | 'over'
  /** Moved by the desk to another car park, outside capacity. */
  | 'move';

function allocate(round: Round, requests: ParkingRequest[], ctx: ProcessContext, opts: AllocateOptions = {}): RoundResult {
  const offer = offerOf(ctx, round.offerId);
  const category = generalCategory(offer.type);
  const general = category as PoolPurpose;
  const daily = round.kind === 'daily';
  const carParkIds = roundCarParkIds(round, ctx);
  const generalPools = purposePools(ctx, carParkIds, general);
  const tieBreak: TieBreak = round.policy.tieBreak ?? ctx.config?.tieBreak ?? 'lottery';
  const tiers = effectiveTiers(round, generalPools).map((t) => withTieBreak(t, tieBreak));
  const purposesOf = tiers.map((t) => tierPurposes(t, general, ctx.pools));
  // Daily round (Cyprien, 11 Dec): each tier draws only from the sources its policy ticks.
  const sourcesOf = tiers.map((t) => dailySources(t, ctx.pools));
  const seed = round.policy.lotterySeed;
  const overrides = new Map(round.overrides.map((o) => [o.employeeId, o]));
  const poolById = new Map(ctx.pools.map((p) => [p.id, p]));

  // Buckets, per half day. general: the round's capacity. own:<purpose>: the spaces of the pools
  // reserved to that purpose. feat:<feature>:<keep|open>: featured spaces outside the capacity.
  // kept:<feature> / std (yearly): spaces kept for a need (accessible for reduced mobility, EV for
  // EV wishes when the pool keeps them out of the yearly round) and the other spaces of the
  // general pools, so a standard holder never takes a kept space while another is left.
  const grid = opts.grid ?? roundGrid(round, ctx);
  const buckets = new Map<string, Slots>();
  const cap = opts.capacity ? { ...opts.capacity } : uniform(grid, round.capacity);
  buckets.set('general', cap);
  const add = (key: string, n: Slots) => {
    const b = buckets.get(key) ?? uniform(grid, 0);
    for (const sg of grid.segs) b[sg] = (b[sg] ?? 0) + (n[sg] ?? 0);
    buckets.set(key, b);
  };
  const taken = takenSpaces(ctx, round);
  const generalSlots = generalPools.flatMap((p) => slotsOf(p, taken));
  let featured: FeaturedSrc[] = [];
  if (daily) {
    featured = opts.featured ?? [];
    for (const f of featured) add(`feat:${f.feature}:${f.openToAll ? 'open' : 'keep'}:${f.source}`, f.free);
    if (opts.poolSpaces) buckets.set('general', { ...opts.poolSpaces });
    for (const f of opts.spare ?? []) add(`spare:${f.source}`, f.free);
    if (opts.released) add('released', opts.released);
  } else {
    const carSlots = generalSlots.filter((s) => s.keptFor !== 'motorbike');
    for (const f of KEPT) buckets.set(`kept:${f}`, uniform(grid, carSlots.filter((s) => s.keptFor === f).length));
    buckets.set('std', uniform(grid, carSlots.filter((s) => !s.keptFor).length));
    for (const p of legacyFeaturePools(ctx, carParkIds, 'accessible')) add(`feat:accessible:${unusedGoesTo(p, 'accessible') === 'keep' ? 'keep' : 'open'}`, uniform(grid, p.spaces));
  }
  for (const purpose of daily ? [] : new Set(purposesOf.flat())) {
    if (purpose === general) continue;
    const n = purposePools(ctx, carParkIds, purpose).reduce((a, p) => a + p.spaces, 0);
    buckets.set(`own:${purpose}`, uniform(grid, n));
  }
  const left = (key: string, p: Seg) => buckets.get(key)?.[p] ?? 0;
  const fits = (parts: Seg[], key: string) => parts.every((p) => left(key, p) > 0);
  const takeFrom = (parts: Seg[], key: string) => {
    const b = buckets.get(key);
    if (b) for (const p of parts) b[p] = (b[p] ?? 0) - 1;
  };
  /** Daily round: the bucket of a source. */
  const srcKey = (x: DailySource): string => (x === 'occasional' ? 'general' : x === 'released' ? 'released' : `spare:${x}`);
  /**
   * Daily round: a space from the tier's sources only (11 Dec), in rank order (Cyprien, 11 Dec:
   * rank first, chargers at assignment). Featured spaces anyone may use (EV, an accessible space
   * the company lends) are ordinary spaces: nobody jumps the ranking for them. Kept spaces go only
   * to people with the need. Each person takes, in order: a kept space for their need, a featured
   * space for their need, the plain spaces of their sources, other featured spaces left to anyone,
   * and released spaces last.
   */
  const tryTakeDaily = (parts: Seg[], sources: DailySource[], n: SpaceNeeds): Cls | null => {
    const mine: SpaceFeature[] = [...(n.accessible ? (['accessible'] as const) : []), ...(n.evDriver ? (['ev'] as const) : [])];
    const others = (['ev', 'accessible'] as const).filter((f) => !mine.includes(f));
    const tiersOf = (xs: DailySource[]): string[] => [
      ...mine.flatMap((f) => (['keep', 'open'] as const).flatMap((kind) => xs.map((x) => `feat:${f}:${kind}:${x}`))),
      ...xs.map(srcKey),
      ...others.flatMap((f) => xs.map((x) => `feat:${f}:open:${x}`)),
    ];
    const own = sources.filter((x) => x !== 'released');
    const rel = sources.includes('released');
    // Reduced mobility is a need, not a wish: a released accessible space comes before any space that is not accessible.
    const accessibleRel = rel && n.accessible ? (['keep', 'open'] as const).map((kind) => `feat:accessible:${kind}:released`) : [];
    const ownKeys = tiersOf(own);
    const firstPlain = ownKeys.findIndex((k) => !k.startsWith('feat:accessible:'));
    const keys = [...(firstPlain < 0 ? ownKeys : ownKeys.slice(0, firstPlain)), ...accessibleRel, ...(firstPlain < 0 ? [] : ownKeys.slice(firstPlain)), ...(rel ? tiersOf(['released']) : [])];
    for (const key of keys) {
      if (fits(parts, key)) {
        takeFrom(parts, key);
        return key as Cls;
      }
    }
    return null;
  };
  /** Takes a space for a unit from the tier's purposes, in order; null when none is left. */
  const tryTake = (parts: Seg[], purposes: PoolPurpose[], n: SpaceNeeds, sources?: DailySource[]): Cls | null => {
    if (daily) return tryTakeDaily(parts, sources ?? [general as DailySource], n);
    for (const purpose of purposes) {
      if (purpose !== general) {
        const key = `own:${purpose}`;
        if (fits(parts, key)) {
          takeFrom(parts, key);
          return key as Cls;
        }
        continue;
      }
      // People with the need use the featured spaces outside capacity first (kept ones before open ones).
      const featureFirst: SpaceFeature[] = [...(n.accessible ? (['accessible'] as const) : []), ...(daily && n.evDriver ? (['ev'] as const) : [])];
      for (const f of featureFirst) {
        for (const kind of ['keep', 'open'] as const) {
          const key = `feat:${f}:${kind}`;
          if (fits(parts, key)) {
            takeFrom(parts, key);
            return key as Cls;
          }
        }
      }
      if (!fits(parts, 'general')) continue;
      if (daily) {
        takeFrom(parts, 'general');
        return 'general';
      }
      // Yearly: a kept space only for the need it is kept for; past the spaces, only what the capacity adds over them (overbooking).
      const mine = KEPT.filter((f) => (f === 'accessible' ? n.accessible : n.ev)).map((f) => `kept:${f}`);
      if (n.accessible) {
        takeFrom(parts, 'general');
        takeFrom(parts, [...mine, 'std'].find((k) => fits(parts, k)) ?? 'std');
        return 'general';
      }
      const ownKept = mine.find((k) => fits(parts, k));
      if (ownKept) {
        takeFrom(parts, 'general');
        takeFrom(parts, ownKept);
        return 'general';
      }
      const keptLeft = (p: Seg) => KEPT.reduce((a, f) => a + left(`kept:${f}`, p), 0);
      if (fits(parts, 'std') || parts.every((p) => left('general', p) > keptLeft(p))) {
        takeFrom(parts, 'general');
        if (fits(parts, 'std')) takeFrom(parts, 'std');
        return 'general';
      }
    }
    return null;
  };

  // Candidates: eligible for the offer, with the tiers they qualify for.
  const cands: Cand[] = [];
  for (const r of roundRequests(round, requests, carParkIds)) {
    const subject = subjectWith(ctx, r);
    const needs = needsOf(subject, r, ctx.config);
    // T7: decided under the rules of the version the request was made under.
    const elig = evaluate(versionFor(ctx, offer, r).eligibility, subject);
    if (!elig.pass) {
      // A desk pin-in is a deliberate exception: honour it, in the desk list, and say so.
      // (Edge case: an ineligible pinned person's carpool partner ranks alone in the tiers, so
      // that crew can use two spaces.)
      const ov = overrides.get(r.employeeId);
      if (ov?.action === 'pinIn') {
        cands.push({ request: r, employeeId: r.employeeId, subject, needs, tiers: [], wouldTier: null, override: ov, parts: segsFor(grid, ctx, r), ineligible: true });
      } else if (elig.needsCheck.length > 0) {
        // Eligible once a declared field is checked: keep them visible on the waitlist.
        cands.push({ request: r, employeeId: r.employeeId, subject, needs, tiers: [], wouldTier: null, ...(ov?.action === 'pinOut' ? { override: ov } : {}), parts: segsFor(grid, ctx, r), eligibleOnceChecked: true });
      }
      continue;
    }
    const qualifies: number[] = [];
    let would: number | null = null;
    tiers.forEach((t, i) => {
      const inTier = t.id === RENEWAL_TIER_ID ? holdsCurrent(ctx, round, r.employeeId) : passes(t.who, subject);
      if (inTier) qualifies.push(i);
      else if (would === null && t.id !== RENEWAL_TIER_ID && evaluate(t.who, subject).needsCheck.length > 0) would = i;
    });
    // A renewal holder still has to meet one of the desk's tiers.
    if (qualifies[0] === 0 && tiers[0]!.id === RENEWAL_TIER_ID && qualifies.length === 1) qualifies.shift();
    const first = qualifies[0] ?? Number.POSITIVE_INFINITY;
    const ov = overrides.get(r.employeeId);
    cands.push({
      request: r,
      employeeId: r.employeeId,
      subject,
      needs,
      tiers: qualifies,
      wouldTier: would !== null && would < first ? would : null,
      ...(ov ? { override: ov } : {}),
      parts: segsFor(grid, ctx, r),
    });
  }

  const state = new Map<EmployeeId, State>(cands.map((c) => [c.employeeId, { granted: false, placements: [], firstTier: null, firstRank: 0, locked: false }]));
  const st = (c: Cand) => state.get(c.employeeId)!;
  /** Granted units in the order they were granted: desk pins first, then tier by tier, rank by rank. */
  const grantedOrder: { members: Cand[]; cls: Cls; needs: SpaceNeeds; moveTo?: CarParkId }[] = [];

  // Pins in take their space before any tier. A move takes a space in the car park it moves to (Cyprien
  // 14 Dec: never over capacity): yearly, a free space of the round there (it counts in the capacity);
  // daily, a day space free there (and the round's own space when that car park is in the round).
  const movedTo = new Map<CarParkId, number>();
  const moveRoom = (c: Cand, cp: CarParkId): boolean => {
    const used = movedTo.get(cp) ?? 0;
    if (!daily) {
      if (carParkIds.includes(cp)) {
        const there = generalSlots.filter((x) => x.carParkId === cp && !x.keptFor).length;
        return used < there && !!tryTake(c.parts, [general], c.needs);
      }
      // A car park outside the round: its general pools' spaces less the permits held there in the round's period.
      const pools = purposePools(ctx, [cp], general);
      const ids = new Set(pools.map((p) => p.id));
      const held = new Set(
        ctx.grants
          .filter((g) => isPermit(g) && g.poolId && ids.has(g.poolId) && (g.endedOn ?? g.to) >= round.covers.from && g.from <= round.covers.to)
          .map((g) => (g.crew?.length ? [...g.crew].sort().join('+') : g.id)),
      ).size;
      return used < pools.reduce((a, p) => a + p.spaces, 0) - held;
    }
    const ref = slotFields(ctx.config, slotIdOf(c.request));
    // A day space there: the occasional pool and open releases, and the spare spaces of pools open to the daily round.
    const spare = spareFree(ctx, [cp], round.covers.from).reduce((a, f) => a + Math.max(0, Math.min(...c.parts.map((h) => f.free[h] ?? 0))), 0);
    if (freeSpaces([cp], round.covers.from, ref, ctx) + spare - used <= 0) return false;
    if (!carParkIds.includes(cp)) return true;
    const ti = c.tiers.length ? c.tiers[0]! : -1;
    return !!tryTake(c.parts, ti >= 0 ? purposesOf[ti]! : [general], c.needs, ti >= 0 ? sourcesOf[ti] : undefined);
  };
  for (const c of cands) {
    const ov = c.override;
    if (!ov) continue;
    const s = st(c);
    if (ov.action === 'pinIn') {
      const ti = c.tiers.length ? c.tiers[0]! : -1;
      // Cyprien 14 Dec: never over capacity, a desk pin included; with no space the person is ranked as usual.
      const cls = tryTake(c.parts, ti >= 0 ? purposesOf[ti]! : [general], c.needs, ti >= 0 ? sourcesOf[ti] : undefined);
      if (!cls) {
        s.pinMissed = true;
        continue;
      }
      grantedOrder.push({ members: [c], cls, needs: c.needs });
      s.cls = cls;
      s.granted = true;
      s.locked = true;
    } else if (ov.action === 'moveCarPark' && ov.carParkId) {
      // With no space there the person is ranked as usual (the desk sees the note).
      if (!moveRoom(c, ov.carParkId)) {
        s.moveMissed = true;
        continue;
      }
      movedTo.set(ov.carParkId, (movedTo.get(ov.carParkId) ?? 0) + 1);
      s.granted = true;
      s.locked = true;
      s.cls = 'move';
      s.carParkId = ov.carParkId;
      grantedOrder.push({ members: [c], cls: 'move', needs: c.needs, moveTo: ov.carParkId });
    }
  }

  const entrants: Cand[][] = tiers.map(() => []);
  const noTier: Cand[] = [];
  const pinnedOut: Cand[] = [];
  for (const c of cands) {
    if (c.override?.action === 'pinOut') pinnedOut.push(c);
    else if (c.tiers.length) entrants[c.tiers[0]!]!.push(c);
    else noTier.push(c);
  }

  const capacityTotal = opts.capacity ? Math.max(0, ...Object.values(opts.capacity)) : round.capacity;
  const tierResults: TierResult[] = [];
  const draws: { tierId: string; employeeIds: EmployeeId[] }[] = [];
  const units: { unit: Unit; tier: number; rank: number }[] = [];

  tiers.forEach((tier, ti) => {
    const { sorted, draws: d } = rankUnits(unitsOf(entrants[ti]!), tier, seed);
    for (const ids of d) draws.push({ tierId: tier.id, employeeIds: ids });
    const limits = [tier.cap?.spaces, tier.cap?.crews, tier.cap?.pct !== undefined ? Math.floor((capacityTotal * tier.cap.pct) / 100) : undefined].filter(
      (x): x is number => x !== undefined,
    );
    const capLimit = limits.length ? Math.min(...limits) : Number.POSITIVE_INFINITY;
    let grantedUnits = 0;
    let cutOff: number | null = null;
    const placements: Placement[] = [];
    const unitGranted: boolean[] = [];

    sorted.forEach((u, i) => {
      const rank = i + 1;
      // A unit with a pinned or moved member keeps the space reserved for it before the tiers.
      const lockedBy = u.members.find((m) => st(m).locked);
      let granted = false;
      let cls: Cls | undefined;
      let note: string | undefined;
      if (lockedBy) {
        granted = true;
        cls = st(lockedBy).cls;
        note = lockedBy.override?.action === 'moveCarPark' ? NOTE.moved : NOTE.pinnedIn;
        grantedUnits++;
        // A member ranked with a pinned partner shares the partner's space.
        const entry = grantedOrder.find((g) => g.members.includes(lockedBy));
        if (entry) for (const m of u.members) if (!entry.members.includes(m)) entry.members.push(m);
      } else if (tier.grantAll || grantedUnits < capLimit) {
        const parts = u.members.reduce<Seg[]>((acc, m) => [...new Set([...acc, ...m.parts])], []);
        const lead = u.members[0]!;
        cls = tryTake(parts, purposesOf[ti]!, lead.needs, sourcesOf[ti]) ?? undefined;
        // Cyprien 14 Dec: never over capacity. Nobody in a "grant everyone" tier is ranked out, but
        // with no space left they wait, first on the waitlist (the tier comes first).
        if (!cls && tier.grantAll) note = NOTE.noSpaceLeft;
        // Run 5 D-06: ranked within the spaces, but the half or slot asked for is full while others are free.
        if (!cls && daily && grantedUnits < capLimit && sourcesOf[ti]!.some((x) => Object.values(buckets.get(srcKey(x)) ?? {}).some((v) => (v as number) > 0))) note = NOTE.noSlot;
        if (cls) {
          granted = true;
          grantedUnits++;
          if (!tier.grantAll) cutOff = rank;
          grantedOrder.push({ members: [...u.members], cls, needs: lead.needs });
        }
      }
      unitGranted.push(granted);
      units.push({ unit: u, tier: ti, rank });
      for (const m of u.members) {
        const s = st(m);
        if (s.firstTier === null) {
          s.firstTier = ti;
          s.firstRank = rank;
        }
        const p: Placement = {
          employeeId: m.employeeId,
          requestId: m.request.id,
          tierId: tier.id,
          rank,
          key: displayKey(tier.rankedBy[0], u.keys[0] ?? null),
          granted,
          sentence: { fr: '' },
        };
        const fell = s.placements.map((x) => x.tierId!).filter(Boolean);
        if (fell.length) p.fellFrom = fell;
        const notes = [s.pinMissed && s.firstTier === ti ? NOTE.pinNoSpace : undefined, s.moveMissed && s.firstTier === ti ? NOTE.moveNoSpace : undefined, note, u.crew ? `crew ${u.members.map((x) => x.employeeId).join(' + ')}` : undefined, m.wouldTier !== null && s.firstTier === ti ? NOTE.onceChecked : undefined].filter(Boolean);
        if (notes.length) p.note = notes.join('; ');
        if (u.score) p.score = u.score;
        s.placements.push(p);
        placements.push(p);
        if (granted) {
          s.granted = true;
          s.cls = cls;
        } else if (tier.ifNotGranted === 'nextTier') {
          const next = m.tiers.find((j) => j > ti);
          if (next !== undefined) entrants[next]!.push(m);
        }
      }
    });

    // A tie straddling the cut-off goes to the desk's inbox.
    if (cutOff !== null && cutOff < sorted.length && compareKeys(sorted[cutOff - 1]!, sorted[cutOff]!, tier.rankedBy) === 0) {
      for (const p of placements) {
        if (p.rank === cutOff || p.rank === cutOff + 1) p.note = p.note ? `${p.note}; ${NOTE.tieAtCutOff}` : NOTE.tieAtCutOff;
      }
    }

    const allGranted = unitGranted.every(Boolean);
    tierResults.push({
      tierId: tier.id,
      candidates: placements.length,
      granted: placements.filter((p) => p.granted).length,
      cutOffRank: allGranted || cutOff === null ? null : cutOff,
      placements,
    });
  });

  // Daily round: featured spaces open to anyone (EV, accessible the company lends) go, once the
  // people with the need had theirs, to the next people not granted, tier by tier, rank by rank.
  if (daily) {
    for (const { unit: u, tier: ti } of units) {
      if (u.members.some((m) => st(m).granted)) continue;
      const parts = u.members.reduce<Seg[]>((acc, m) => [...new Set([...acc, ...m.parts])], []);
      // Only from the tier's own sources, released spaces last.
      const key = sourcesOf[ti]!.flatMap((x) => (['ev', 'accessible'] as const).map((f) => `feat:${f}:open:${x}`)).find((k) => fits(parts, k));
      if (!key) continue;
      takeFrom(parts, key);
      const cls = key as Cls;
      grantedOrder.push({ members: [...u.members], cls, needs: u.members[0]!.needs });
      for (const m of u.members) {
        const s = st(m);
        const p = s.placements.find((x) => x.tierId === tiers[ti]!.id);
        if (p) {
          p.granted = true;
          // R6: granted after all, on a featured space.
          if (p.note) p.note = p.note.split('; ').filter((x) => x !== NOTE.noSlot).join('; ') || undefined;
          if (!p.note) delete p.note;
        }
        s.granted = true;
        s.cls = cls;
      }
    }
    for (const r of tierResults) r.granted = r.placements.filter((x) => x.granted).length;
  }

  // Department floor: each department gets at least n% of what was granted (guess: off).
  const floorPct = round.policy.departmentFloorPct;
  if (floorPct !== null && floorPct > 0) applyDepartmentFloor(cands, state, tiers, tierResults, floorPct, grantedOrder);

  // Which space (K1): the assignment pass walks the granted in rank order.
  const assignment = daily ? assignDaily(grantedOrder, generalPools, featured, opts.spare ?? [], opts.poolSpaces ?? cap, carParkIds, poolById) : assignYearly(grantedOrder, generalSlots, ctx, carParkIds, taken, general);
  const ownPools: Record<PoolId, number> = {};
  for (const g of grantedOrder) {
    const a = assignment.byUnit.get(g);
    for (const m of g.members) {
      const s = st(m);
      if (a) {
        s.poolId = a.poolId;
        s.carParkId = g.moveTo ?? a.carParkId;
        s.assigned = a;
      } else if (g.moveTo) s.carParkId = g.moveTo;
    }
    if (a && !generalPools.some((p) => p.id === a.poolId)) ownPools[a.poolId] = (ownPools[a.poolId] ?? 0) + 1;
  }
  for (const t of tierResults) {
    for (const p of t.placements) {
      if (!p.granted) continue;
      const s = state.get(p.employeeId)!;
      if (s.poolId) p.poolId = s.poolId;
      if (s.carParkId) p.carParkId = s.carParkId;
      if (s.assigned) p.assigned = s.assigned;
    }
  }

  // People in no tier whom the desk pinned in or moved: granted, listed apart.
  const deskPlaced = noTier.filter((c) => st(c).locked);
  if (deskPlaced.length) {
    const placements: Placement[] = deskPlaced.map((c, i) => {
      const s = st(c);
      return {
        employeeId: c.employeeId,
        requestId: c.request.id,
        tierId: DESK_TIER_ID,
        rank: i + 1,
        key: '–',
        granted: true,
        ...(s.poolId ? { poolId: s.poolId } : {}),
        ...(s.carParkId ? { carParkId: s.carParkId } : {}),
        ...(s.assigned ? { assigned: s.assigned } : {}),
        note: c.override?.action === 'moveCarPark' ? NOTE.moved : c.ineligible ? `${NOTE.pinnedIn}; ${NOTE.ineligible}` : NOTE.pinnedIn,
        sentence: { fr: '' },
      };
    });
    tierResults.push({ tierId: DESK_TIER_ID, candidates: placements.length, granted: placements.length, cutOffRank: null, placements });
  }
  const unplaced = noTier.filter((c) => !st(c).locked);

  // The final waitlist: tier by tier in the order people first sat, then people in no tier.
  const waitlist: Placement[] = [];
  const notGranted = cands.filter((c) => !st(c).granted && c.override?.action !== 'pinOut' && c.tiers.length > 0);
  notGranted.sort((a, b) => st(a).firstTier! - st(b).firstTier! || st(a).firstRank - st(b).firstRank);
  for (const c of notGranted) {
    const s = st(c);
    const first = s.placements[0]!;
    waitlist.push({
      employeeId: c.employeeId,
      requestId: c.request.id,
      tierId: null,
      rank: waitlist.length + 1,
      key: first.key,
      granted: false,
      fellFrom: s.placements.map((p) => p.tierId!),
      ...(first.note ? { note: first.note } : {}),
      sentence: { fr: '' },
    });
  }
  const wlTier: Tier = withTieBreak({ id: 'waitlist', name: L('Liste d’attente', 'Waitlist', 'Warteliste', 'Lista d’attesa'), who: { all: [] }, rankedBy: round.policy.waitlistRankedBy, poolIds: [], ifNotGranted: 'waitlist' }, tieBreak);
  const { sorted: wlSorted, draws: wlDraws } = rankUnits(
    unplaced.map((c) => ({ members: [c], crew: false, keys: [], lottery: 0 })),
    wlTier,
    seed,
  );
  for (const ids of wlDraws) draws.push({ tierId: 'waitlist', employeeIds: ids });
  for (const u of wlSorted) {
    const c = u.members[0]!;
    waitlist.push({
      employeeId: c.employeeId,
      requestId: c.request.id,
      tierId: null,
      rank: waitlist.length + 1,
      key: displayKey(wlTier.rankedBy[0], u.keys[0] ?? null),
      granted: false,
      ...(c.eligibleOnceChecked ? { note: NOTE.eligibleOnceChecked } : c.wouldTier !== null ? { note: NOTE.onceChecked } : {}),
      sentence: { fr: '' },
    });
  }
  for (const c of pinnedOut) {
    waitlist.push({ employeeId: c.employeeId, requestId: c.request.id, tierId: null, rank: waitlist.length + 1, key: '–', granted: false, note: NOTE.pinnedOut, sentence: { fr: '' } });
  }

  // R6 (N-13, D-06): per time segment of a daily round, the spaces left and who waits for a full one,
  // so the desk sees why spaces stay unused while people wait.
  const segments = daily
    ? grid.segs.map((seg) => ({
        seg,
        free: Math.max(0, left('general', seg)),
        waiting: notGranted.filter((c) => c.parts.includes(seg) && left('general', seg) <= 0).length,
      }))
    : undefined;

  return {
    roundId: round.id,
    ranAt: ctx.now,
    capacity: capacityTotal,
    ownPools,
    tiers: tierResults,
    waitlist,
    lottery: { seed, draws },
    assignment: { accessibleOverflow: assignment.accessibleOverflow, evList: assignment.evList },
    ...(segments ? { segments } : {}),
  };
}

// --- Which space ---------------------------------------------------------------------------------

type GrantedUnit = { members: Cand[]; cls: Cls; needs: SpaceNeeds; moveTo?: CarParkId };
interface Assigned {
  byUnit: Map<GrantedUnit, SpaceAssignment>;
  accessibleOverflow: EmployeeId[];
  evList: EmployeeId[];
}

/** Named spaces other grants hold over the round's period (re-runs of the same round excluded). */
function takenSpaces(ctx: ProcessContext, round: Round): Set<string> {
  return new Set(
    ctx.grants
      .filter((g) => g.space && g.poolId && !g.id.startsWith(`G-${round.id}-`) && (g.endedOn ?? g.to) >= round.covers.from && g.from <= round.covers.to)
      .map((g) => `${g.poolId}|${g.space}`),
  );
}

function assignmentOf(slot: SpaceSlot, prefs: CarParkId[], extra: Partial<SpaceAssignment> = {}): SpaceAssignment {
  const i = prefs.indexOf(slot.carParkId);
  return {
    carParkId: slot.carParkId,
    poolId: slot.poolId,
    ...(slot.space ? { space: slot.space } : {}),
    features: [...slot.features],
    ...(i >= 0 ? { prefRank: i + 1 } : {}),
    ...extra,
  };
}

/**
 * The yearly assignment pass (K1): walks the granted in rank order, (1) accessible spaces to
 * reduced-mobility holders, (2) EV spaces to EV wishes, (3) car park preferences, (4) any space
 * left: standard first, then featured spaces nobody needs, then kept accessible ones only when
 * nothing else is left (the capacity is over the standard spaces). A crew takes one space.
 * Reduced mobility on a standard space and EV wishes on a standard space are listed for the
 * pre-publish check (`RoundResult.assignment`).
 */
function assignYearly(order: GrantedUnit[], generalSlots: SpaceSlot[], ctx: ProcessContext, carParkIds: CarParkId[], taken: Set<string>, general: PoolPurpose): Assigned {
  const byUnit = new Map<GrantedUnit, SpaceAssignment>();
  const free = new Set<SpaceSlot>(generalSlots);
  const legacy = new Map<SpaceFeature, Set<SpaceSlot>>(
    (['accessible', 'ev'] as const).map((f) => [f, new Set(legacyFeaturePools(ctx, carParkIds, f).flatMap((p) => slotsOf(p, taken)))]),
  );
  const own = new Map<string, Set<SpaceSlot>>();
  const ownSlots = (purpose: PoolPurpose) => {
    let s = own.get(purpose);
    if (!s) {
      s = new Set(purposePools(ctx, carParkIds, purpose).flatMap((p) => slotsOf(p, taken)));
      own.set(purpose, s);
    }
    return s;
  };
  const byPrefs = (slots: Iterable<SpaceSlot>, prefs: CarParkId[], ok: (s: SpaceSlot) => boolean): SpaceSlot | undefined => {
    const list = [...slots].filter(ok);
    if (!list.length) return undefined;
    for (const cp of prefs) {
      const hit = list.find((s) => s.carParkId === cp);
      if (hit) return hit;
    }
    return list[0];
  };
  const give = (u: GrantedUnit, pool: Set<SpaceSlot>, slot: SpaceSlot, extra: Partial<SpaceAssignment> = {}) => {
    pool.delete(slot);
    byUnit.set(u, assignmentOf(slot, u.needs.prefs, extra));
  };
  const plain = (s: SpaceSlot) => s.features.length === 0;
  const notKept = (s: SpaceSlot) => !s.keptFor;
  /** A motorbike space never holds a car. */
  const carSpace = (s: SpaceSlot) => s.keptFor !== 'motorbike';
  const ids = (u: GrantedUnit) => u.members.map((m) => m.employeeId);
  const inGeneral = (u: GrantedUnit) => u.cls === 'general' || u.cls === 'over';

  // Moved by the desk, first: the allocation counted a space for them in that car park (Cyprien 14 Dec).
  for (const u of order) {
    if (u.cls !== 'move' || !u.moveTo) continue;
    const slot = byPrefs(free, [u.moveTo], (s) => s.carParkId === u.moveTo && notKept(s) && plain(s)) ?? byPrefs(free, [u.moveTo], (s) => s.carParkId === u.moveTo && notKept(s));
    if (slot) give(u, free, slot);
    else {
      const pool = purposePools(ctx, [u.moveTo], general)[0];
      if (pool) byUnit.set(u, { carParkId: u.moveTo, poolId: pool.id, features: [] });
    }
  }
  // Units on their own purpose's pools (carpool): accessible first for a holder who needs it, then by preference.
  for (const u of order) {
    if (!u.cls.startsWith('own:')) continue;
    const pool = ownSlots(u.cls.slice(4) as PoolPurpose);
    const slot = (u.needs.accessible ? byPrefs(pool, u.needs.prefs, (s) => s.features.includes('accessible')) : undefined) ?? byPrefs(pool, u.needs.prefs, plain) ?? byPrefs(pool, u.needs.prefs, () => true);
    if (slot) give(u, pool, slot);
  }
  // (1) Accessible spaces to reduced-mobility holders.
  for (const u of order) {
    if (byUnit.has(u) || !u.needs.accessible || u.cls === 'move') continue;
    const legacyAcc = legacy.get('accessible')!;
    const slot = u.cls.startsWith('feat:accessible') ? byPrefs(legacyAcc, u.needs.prefs, () => true) : byPrefs(free, u.needs.prefs, (s) => s.features.includes('accessible'));
    if (slot) give(u, u.cls.startsWith('feat:accessible') ? legacyAcc : free, slot);
    else if (inGeneral(u)) {
      const spare = byPrefs(legacyAcc, u.needs.prefs, () => true);
      if (spare) give(u, legacyAcc, spare);
    }
  }
  // (2) EV spaces to EV wishes (a kept accessible space with a charger stays kept).
  for (const u of order) {
    if (byUnit.has(u) || !u.needs.ev || !inGeneral(u)) continue;
    const legacyEv = legacy.get('ev')!;
    const slot = byPrefs(free, u.needs.prefs, (s) => s.features.includes('ev') && (!s.keptFor || s.keptFor === 'ev'));
    if (slot) give(u, free, slot, { ev: 'met' });
    else {
      const spare = byPrefs(legacyEv, u.needs.prefs, () => true);
      if (spare) give(u, legacyEv, spare, { ev: 'met' });
    }
  }
  // (3) Car park preferences, then (4) any space left.
  const rest = (u: GrantedUnit, prefsOnly: boolean) => {
    const at = (s: SpaceSlot) => !prefsOnly || u.needs.prefs.includes(s.carParkId);
    const slot =
      byPrefs(free, u.needs.prefs, (s) => at(s) && plain(s) && notKept(s)) ??
      byPrefs(free, u.needs.prefs, (s) => at(s) && notKept(s)) ??
      (prefsOnly ? undefined : byPrefs(free, u.needs.prefs, carSpace));
    if (!slot) return;
    const extra: Partial<SpaceAssignment> = {};
    if (u.needs.ev) extra.ev = slot.features.includes('ev') ? 'met' : 'listed';
    if (u.needs.accessible) extra.accessibleOverflow = !slot.features.includes('accessible');
    give(u, free, slot, extra);
  };
  for (const u of order) if (!byUnit.has(u) && inGeneral(u) && u.needs.prefs.length) rest(u, true);
  for (const u of order) if (!byUnit.has(u) && inGeneral(u)) rest(u, false);
  // Mark the needs and wishes the space does not meet.
  for (const u of order) {
    const a = byUnit.get(u);
    if (!a) continue;
    if (u.needs.ev && !a.ev) a.ev = a.features.includes('ev') ? 'met' : 'listed';
    if (u.needs.accessible && a.accessibleOverflow === undefined && !a.features.includes('accessible')) a.accessibleOverflow = true;
  }
  // Over capacity with no space at all: the first general pool of their first choice (the desk sees it).
  for (const u of order) {
    if (byUnit.has(u)) continue;
    const pool = purposePools(ctx, u.needs.prefs.length ? u.needs.prefs : carParkIds, general)[0] ?? purposePools(ctx, carParkIds, general)[0];
    if (pool) byUnit.set(u, { carParkId: pool.carParkId, poolId: pool.id, features: [], ...(u.needs.accessible ? { accessibleOverflow: true } : {}), ...(u.needs.ev ? { ev: 'listed' as const } : {}) });
  }
  // The lists for the pre-publish check, in rank order, from what each unit finally got.
  const missed = (pick: (a: SpaceAssignment) => boolean) => [...new Set(order.flatMap((u) => (byUnit.has(u) && pick(byUnit.get(u)!) ? ids(u) : [])))];
  return { byUnit, accessibleOverflow: missed((a) => a.accessibleOverflow === true), evList: missed((a) => a.ev === 'listed') };
}

/**
 * The daily assignment: a featured space nobody holds that day (or a holder released) for the
 * people who took one, else the round's general pool in their first car park.
 */
function assignDaily(order: GrantedUnit[], generalPools: SpacePool[], featured: FeaturedSrc[], spare: SpareSrc[], poolSpaces: Slots, carParkIds: CarParkId[], poolById: Map<PoolId, SpacePool>): Assigned {
  const byUnit = new Map<GrantedUnit, SpaceAssignment>();
  const left = featured.map((f) => ({ ...f, free: { ...f.free } }));
  const spareLeft = spare.map((f) => ({ ...f, free: { ...f.free } }));
  const poolLeft = { ...poolSpaces };
  for (const u of order) {
    const parts = u.members.reduce<Seg[]>((acc, m) => [...new Set([...acc, ...m.parts])], []);
    if (u.cls.startsWith('feat:')) {
      const [, feature, kind, source] = u.cls.split(':') as [string, SpaceFeature, 'keep' | 'open', DailySource | undefined];
      const f = left.find((x) => x.feature === feature && x.openToAll === (kind === 'open') && (!source || x.source === source) && parts.every((p) => (x.free[p] ?? 0) > 0));
      if (f) {
        for (const p of parts) f.free[p] = (f.free[p] ?? 0) - 1;
        byUnit.set(u, { carParkId: f.carParkId, poolId: f.poolId, features: [feature], ...(f.source === 'released' ? { released: true } : {}) });
        continue;
      }
    }
    // Where the tier's sources put them (11 Dec): the occasional pool, a yearly, carpool or reserve
    // space nobody holds that day, or a released space (publish books the release).
    if (!u.moveTo && u.cls.startsWith('spare:')) {
      const source = u.cls.slice('spare:'.length);
      const f = spareLeft.find((x) => x.source === source && parts.every((p) => (x.free[p] ?? 0) > 0));
      if (f) {
        for (const p of parts) f.free[p] = (f.free[p] ?? 0) - 1;
        byUnit.set(u, { carParkId: f.carParkId, poolId: f.poolId, features: [] });
        continue;
      }
    }
    if (!u.moveTo && u.cls === 'general' && parts.every((p) => (poolLeft[p] ?? 0) > 0)) for (const p of parts) poolLeft[p] = (poolLeft[p] ?? 0) - 1;
    const cp = u.moveTo ?? u.needs.prefs.find((x) => carParkIds.includes(x));
    const pool = (cp ? generalPools.find((p) => p.carParkId === cp) : undefined) ?? generalPools[0];
    if (pool) byUnit.set(u, { carParkId: u.moveTo ?? pool.carParkId, poolId: pool.id, features: [], ...(u.cls === 'released' && !u.moveTo ? { released: true } : {}) });
    else if (u.moveTo) {
      const any = [...poolById.values()].find((p) => p.carParkId === u.moveTo);
      if (any) byUnit.set(u, { carParkId: u.moveTo, poolId: any.id, features: [] });
    }
  }
  return { byUnit, accessibleOverflow: [], evList: [] };
}

function applyDepartmentFloor(cands: Cand[], state: Map<EmployeeId, State>, tiers: Tier[], results: TierResult[], pct: number, order: GrantedUnit[]): void {
  const st = (c: Cand) => state.get(c.employeeId)!;
  const dept = (c: Cand) => c.subject.employee.department;
  const grantedIn = (d: string) => cands.filter((c) => dept(c) === d && st(c).granted).length;
  const total = cands.filter((c) => st(c).granted).length;
  const floor = Math.ceil((pct / 100) * total);
  const depts = [...new Set(cands.map(dept))].sort();
  const lastPlacement = (c: Cand) => st(c).placements[st(c).placements.length - 1];
  const tierIdx = (p: Placement | undefined) => (p ? tiers.findIndex((t) => t.id === p.tierId) : -1);
  const movable = (c: Cand) => {
    const p = st(c).placements.find((x) => x.granted);
    if (!p || st(c).locked) return false;
    const t = tiers[tierIdx(p)];
    return !!t && !t.grantAll;
  };
  for (let guard = 0; guard < cands.length; guard++) {
    const short = depts.find((d) => grantedIn(d) < floor && cands.some((c) => dept(c) === d && !st(c).granted && c.tiers.length > 0 && c.override?.action !== 'pinOut'));
    if (!short) break;
    const promote = cands
      .filter((c) => dept(c) === short && !st(c).granted && c.tiers.length > 0 && c.override?.action !== 'pinOut')
      .sort((a, b) => st(a).firstTier! - st(b).firstTier! || st(a).firstRank - st(b).firstRank)[0]!;
    const donor = cands
      .filter((c) => dept(c) !== short && grantedIn(dept(c)) > floor && movable(c))
      .map((c) => ({ c, p: st(c).placements.find((x) => x.granted)! }))
      .sort((a, b) => tierIdx(b.p) - tierIdx(a.p) || b.p.rank - a.p.rank)[0];
    if (!donor) break;
    const ds = st(donor.c);
    // The promoted person takes the donor's place in the assignment order, and their space.
    const entry = order.find((g) => g.members.includes(donor.c));
    if (entry) {
      entry.members = entry.members.map((m) => (m === donor.c ? promote : m));
      entry.needs = promote.needs;
    }
    st(promote).cls = ds.cls;
    donor.p.granted = false;
    donor.p.note = donor.p.note ? `${donor.p.note}; ${NOTE.floorOut}` : NOTE.floorOut;
    const p = lastPlacement(promote)!;
    p.granted = true;
    if (ds.poolId) p.poolId = ds.poolId;
    if (donor.p.carParkId) p.carParkId = donor.p.carParkId;
    p.note = p.note ? `${p.note}; ${NOTE.floorIn}` : NOTE.floorIn;
    const ps = st(promote);
    ps.granted = true;
    ps.poolId = ds.poolId;
    ps.carParkId = donor.p.carParkId;
    ds.granted = false;
    delete donor.p.poolId;
    delete donor.p.carParkId;
  }
  for (const r of results) r.granted = r.placements.filter((x) => x.granted).length;
}

// --- Sentences -----------------------------------------------------------------------------------

function tierNumber(round: Round, tierId: string | null): number | null {
  const i = round.policy.tiers.findIndex((t) => t.id === tierId);
  return i < 0 ? null : i + 1;
}

const T = {
  granted: L('Accordé', 'Attributed', 'Bewilligt', 'Concesso'),
  commute: {
    fr: (pt: number, car: number, r: string) => `en TP il vous faut ${pt} min contre ${car} en voiture (rapport ${r})`,
    en: (pt: number, car: number, r: string) => `your PT trip takes ${pt} min vs ${car} by car (ratio ${r})`,
    de: (pt: number, car: number, r: string) => `mit dem ÖV brauchen Sie ${pt} Min. statt ${car} mit dem Auto (Verhältnis ${r})`,
    it: (pt: number, car: number, r: string) => `coi mezzi pubblici le servono ${pt} min contro ${car} in auto (rapporto ${r})`,
  },
  commuteBoth: {
    fr: (pt: number, home: number, car: number, r: string) => `en TP il vous faut ${pt} min à l’aller et ${home} min au retour contre ${car} en voiture (rapport ${r})`,
    en: (pt: number, home: number, car: number, r: string) => `your PT trip takes ${pt} min in and ${home} min home vs ${car} by car (ratio ${r})`,
    de: (pt: number, home: number, car: number, r: string) => `mit dem ÖV brauchen Sie ${pt} Min. hin und ${home} Min. zurück statt ${car} mit dem Auto (Verhältnis ${r})`,
    it: (pt: number, home: number, car: number, r: string) => `coi mezzi pubblici le servono ${pt} min all’andata e ${home} min al ritorno contro ${car} in auto (rapporto ${r})`,
  },
  tier: {
    fr: (n: number | null) => (n === null ? 'Palier de renouvellement' : `Palier ${n}`),
    en: (n: number | null) => (n === null ? 'Renewal tier' : `Tier ${n}`),
    de: (n: number | null) => (n === null ? 'Erneuerungsstufe' : `Stufe ${n}`),
    it: (n: number | null) => (n === null ? 'Livello di rinnovo' : `Livello ${n}`),
  },
  waitlist: {
    fr: (p: number) => `Vous êtes en liste d’attente, position ${p}.`,
    en: (p: number) => `You are on the waitlist, position ${p}.`,
    de: (p: number) => `Sie stehen auf der Warteliste, Position ${p}.`,
    it: (p: number) => `È in lista d’attesa, posizione ${p}.`,
  },
  noSpaceFor: {
    fr: (cp: string, slot: string | null) => `Plus de place à ${cp}${slot ? ` (${slot.toLowerCase()})` : ''}.`,
    en: (cp: string, slot: string | null) => `No space left at ${cp}${slot ? ` for the ${slot.toLowerCase()}` : ''}.`,
    de: (cp: string, slot: string | null) => `Kein Platz mehr in ${cp}${slot ? ` (${slot})` : ''}.`,
    it: (cp: string, slot: string | null) => `Nessun posto libero a ${cp}${slot ? ` (${slot.toLowerCase()})` : ''}.`,
  },
  allGiven: L('Toutes les places du jour sont attribuées.', 'All spaces of the day are given.', 'Alle Plätze des Tages sind zugeteilt.', 'Tutti i posti del giorno sono assegnati.'),
  byDesk: L('accordé par le bureau mobilité', 'attributed by the mobility desk', 'vom Mobilitätsbüro bewilligt', 'concesso dall’ufficio mobilità'),
  moved: L('dans un autre parking choisi par le bureau mobilité', 'in another car park chosen by the mobility desk', 'in einem anderen Parking, vom Mobilitätsbüro gewählt', 'in un altro parcheggio scelto dall’ufficio mobilità'),
  floor: L('au titre du minimum par département', 'under the department floor', 'über die Mindestquote pro Abteilung', 'grazie alla quota minima per reparto'),
  pinnedOut: L(
    'Le bureau mobilité a retiré votre demande de ce tour.',
    'The mobility desk took your request out of this round.',
    'Das Mobilitätsbüro hat Ihr Gesuch aus dieser Runde genommen.',
    'L’ufficio mobilità ha tolto la sua richiesta da questo turno.',
  ),
};

function commuteBit(commute: CommuteRecord | null, lang: Lang): string | null {
  const pt = commute?.modes.pt?.minutes;
  const car = commute?.modes.car?.minutes;
  if (!commute || pt === undefined || car === undefined) return null;
  const ratio = ptCarRatioOf(commute) ?? commute.ptCarRatio;
  if (commute.ptHome) return T.commuteBoth[lang](Math.round(pt), Math.round(commute.ptHome.minutes), Math.round(car), num(ratio, 1));
  return T.commute[lang](Math.round(pt), Math.round(car), num(ratio, 1));
}

/** "Tier 5, Other employees" (or the renewal tier), as the employee reads it. */
function tierLabel(round: Round, tierId: string | null, lang: Lang): string {
  if (tierId === RENEWAL_TIER_ID) return T.tier[lang](null);
  const n = tierNumber(round, tierId);
  const name = round.policy.tiers.find((x) => x.id === tierId)?.name;
  const text = name ? (name[lang] ?? name.fr ?? name.en ?? '') : '';
  return text ? `${T.tier[lang](n)}, ${text}` : T.tier[lang](n);
}

const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** Colon as each language writes it (French: narrow no-break space before). */
const colon = (lang: Lang) => (lang === 'fr' ? '\u202f:' : ':');
const semi = (lang: Lang) => (lang === 'fr' ? '\u202f;' : ';');

/**
 * W2 (run 5): a yearly or monthly result explains itself in words, without score or cut-off keys:
 * "Granted: your PT trip takes 82 min vs 28 by car (ratio 2.9). Tier 4, Other employees: rank 12 of 280."
 * or "Tier 4, Other employees: rank 191 of 280; the spaces went to the first 184. On the waitlist, place 3."
 */
const Y = {
  rankOf: {
    fr: (t: string, r: number, of: number) => `${t}${colon('fr')} rang ${r} sur ${of}`,
    en: (t: string, r: number, of: number) => `${t}: rank ${r} of ${of}`,
    de: (t: string, r: number, of: number) => `${t}: Rang ${r} von ${of}`,
    it: (t: string, r: number, of: number) => `${t}: posizione ${r} su ${of}`,
  },
  wentTo: {
    fr: (c: number) => (c === 1 ? 'la place est allée au premier' : `les places sont allées aux ${c} premiers`),
    en: (c: number) => (c === 1 ? 'the space went to the first' : `the spaces went to the first ${c}`),
    de: (c: number) => (c === 1 ? 'der Platz ging an die erste Person' : `die Plätze gingen an die ersten ${c}`),
    it: (c: number) => (c === 1 ? 'il posto è andato al primo' : `i posti sono andati ai primi ${c}`),
  },
  noneLeft: L('aucune place n’est restée pour ce palier', 'no space was left for this tier', 'für diese Stufe blieb kein Platz', 'per questo livello non è rimasto alcun posto'),
  waitlist: {
    fr: (p: number) => `En liste d’attente, place ${p}.`,
    en: (p: number) => `On the waitlist, place ${p}.`,
    de: (p: number) => `Auf der Warteliste, Platz ${p}.`,
    it: (p: number) => `In lista d’attesa, posto ${p}.`,
  },
};

/**
 * The employee's sentence for a placement. Yearly and monthly rounds: see `Y` (tier by name, rank
 * out of the people ranked in it; no score, no cut-off key). Daily rounds: `dailySentence` (R6).
 * Cut-offs come from `round.result` when it is there.
 */
export function placementSentence(placement: Placement, round: Round, commute: CommuteRecord | null, day?: DayWords): Localized {
  const result = round.result;
  const tierRes = (id: string | null) => result?.tiers.find((t) => t.tierId === id);
  const note = placement.note ?? '';
  if (note.includes(NOTE.pinnedOut)) return T.pinnedOut;
  // R6 (N-13): a day request reads no tier or rank: granted, or why not and the waitlist place.
  if (round.kind === 'daily') return dailySentence(placement, round, note, day);

  const ranked = (id: string | null, r: number, l: Lang) => {
    const count = tierRes(id)?.placements.length ?? 0;
    return Y.rankOf[l](tierLabel(round, id, l), r, Math.max(count, r));
  };
  const missed = (id: string | null, l: Lang) => {
    const cut = tierRes(id)?.cutOffRank ?? null;
    return cut !== null && cut > 0 ? Y.wentTo[l](cut) : Y.noneLeft[l];
  };

  if (placement.tierId === null) {
    const firstId = placement.fellFrom?.[0];
    const first = firstId ? tierRes(firstId)?.placements.find((p) => p.employeeId === placement.employeeId) : undefined;
    return each((l) => {
      const wl = Y.waitlist[l](placement.rank);
      if (!first || !firstId) return wl;
      return `${ranked(firstId, first.rank, l)}${semi(l)} ${missed(firstId, l)}. ${wl}`;
    });
  }

  if (placement.tierId === DESK_TIER_ID) {
    return each((l) => (note.includes(NOTE.moved) ? `${T.granted[l]}${colon(l)} ${T.moved[l]}.` : `${cap(T.byDesk[l])}.`));
  }
  if (!placement.granted) {
    return each((l) => `${ranked(placement.tierId, placement.rank, l)}${semi(l)} ${missed(placement.tierId, l)}.`);
  }
  const first = round.policy.tiers.find((x) => x.id === placement.tierId)?.rankedBy[0]?.field;
  const onCommute = !placement.score && (first === 'ptCarRatio' || first === 'ptMin' || first === 'carMin');
  return each((l) => {
    const how = note.includes(NOTE.moved) ? T.moved[l] : note.includes(NOTE.floorIn) ? T.floor[l] : onCommute ? commuteBit(commute, l) : null;
    const head = note.includes(NOTE.pinnedIn) && !note.includes(NOTE.moved) ? `${cap(T.byDesk[l])}.` : how ? `${T.granted[l]}${colon(l)} ${how}.` : `${T.granted[l]}.`;
    return `${head} ${ranked(placement.tierId, placement.rank, l)}.`;
  });
}

/** R6 (N-13): what a daily round's sentence names: the car park and the slot of each request. */
interface DayWords {
  carPark: string;
  slot(requestId: string): Localized | null;
}

function dailySentence(placement: Placement, round: Round, note: string, day?: DayWords): Localized {
  if (placement.granted) {
    if (placement.tierId === DESK_TIER_ID) return each((l) => `${T.granted[l]}: ${note.includes(NOTE.moved) ? T.moved[l] : T.byDesk[l]}.`);
    return each((l) => `${T.granted[l]}.`);
  }
  const full = note.includes(NOTE.noSlot);
  const slot = day?.slot(placement.requestId) ?? null;
  return each((l) => {
    const why = full && day ? T.noSpaceFor[l](day.carPark, slot ? (slot[l] ?? slot.en ?? slot.fr ?? '') : null) : T.allGiven[l];
    return placement.tierId === null ? `${why} ${T.waitlist[l](placement.rank)}` : why;
  });
}

function withSentences(round: Round, result: RoundResult, ctx: ProcessContext, requests: ParkingRequest[] = []): RoundResult {
  const r = { ...round, result };
  const commute = new Map<EmployeeId, CommuteRecord | null>();
  const c = (id: EmployeeId) => {
    if (!commute.has(id)) commute.set(id, ctx.subject(id).commute);
    return commute.get(id) ?? null;
  };
  let day: DayWords | undefined;
  if (round.kind === 'daily') {
    const cp = round.carParkIds[0];
    const slots = companySlots(ctx.config);
    const byId = new Map(requests.map((q) => [q.id, q]));
    day = {
      carPark: ctx.carParks.find((x) => x.id === cp)?.name ?? cp ?? '',
      slot: (id) => {
        const q = byId.get(id);
        return q ? (slots.find((x) => x.id === slotIdOf(q))?.label ?? null) : null;
      },
    };
  }
  for (const t of result.tiers) for (const p of t.placements) p.sentence = placementSentence(p, r, c(p.employeeId), day);
  for (const p of result.waitlist) p.sentence = placementSentence(p, r, c(p.employeeId), day);
  return result;
}

// --- Public: run, daily, publish, diff -----------------------------------------------------------

/**
 * Runs a tiered round over its open requests (the round's offer, one per employee): per tier the
 * candidates, the granted and the cut-off, the ranked list, the final waitlist and the lottery
 * draws. Pure: nothing is saved; `publishRound` turns a result into grants and statuses.
 */
export function runTieredRound(round: Round, requests: ParkingRequest[], ctx: ProcessContext): RoundResult {
  return withSentences(round, allocate(round, requests, ctx), ctx, requests);
}

/** Released spaces for a date in some car parks, per time segment (T6), not undone and not rebooked yet. */
export function releasedSlots(ctx: ProcessContext, carParkIds: string[], date: IsoDate, except: Set<string> = new Set(), grid: Grid = gridFor(ctx, carParkIds)): Slots {
  const s: Slots = uniform(grid, 0);
  for (const r of ctx.releases) {
    if (!mayTouch(r.date, date) || r.undoneAt || r.rebookedBy || !carParkIds.includes(r.carParkId) || except.has(r.id)) continue;
    for (const p of coverOn(ctx.config, grid, r, date)) s[p] = (s[p] ?? 0) + 1;
  }
  return s;
}

/**
 * The daily round, run at 15:00 the working day before `date`: requests for that day made before
 * the round closed, ranked by the round's tiers. Each tier draws only from the sources its policy
 * ticks (Cyprien, 11 Dec; `dailySources`): the occasional pool (the round's capacity), yearly,
 * carpool or reserve spaces nobody holds that day, and spaces holders released for that day and
 * nobody rebooked yet (always last). Nothing is added by code. Accessible and EV spaces nobody holds that day (per the pool's
 * `unusedGoesTo`) and released ones go to people with the need first, then to anyone when the pool
 * lends them (K1). Leftovers go first come first served (`runFirstCome`) until 09:00 on the day.
 */
export function runDailyRound(date: IsoDate, round: Round, requests: ParkingRequest[], ctx: ProcessContext): RoundResult {
  const offer = offerOf(ctx, round.offerId);
  // The monthly quota (lower for subsidy holders), not counting this round's own earlier bookings.
  const quotaCtx = { ...ctx, bookings: ctx.bookings.filter((b) => b.roundId !== round.id) };
  const forDay = dailyRequests(date, round, requests).filter((r) => withinQuota(offer, quotaCtx, r.employeeId, date, r));
  const grid = roundGrid(round, ctx);
  const capacity: Slots = uniform(grid, round.capacity);
  // Accessible and EV spaces nobody holds that day, and those their holders released, go to
  // people with that need first (K1); the other released spaces add to the capacity.
  // Yearly and carpool spaces nobody holds that day come after the occasional pool, released ones last.
  // Cyprien, 11 Dec: only the sources some tier of the policy ticks count; nothing is added by code.
  const cps = roundCarParkIds(round, ctx);
  const allowed = dailySourcesOf(round.policy, ctx.pools);
  const featuredAll = featuredFree(ctx, cps, date);
  const featured = featuredBySource(featuredAll, ctx, grid, date, allowed);
  const spare = spareBySource(spareFree(ctx, cps, date), ctx, allowed);
  const rel = allowed.has('released') ? releasedSlots(ctx, dailyReleaseCarParks(round, ctx), date, new Set(featuredAll.flatMap((f) => f.releaseIds)), grid) : uniform(grid, 0);
  // The occasional pool's own EV and accessible spaces are in the round's capacity: they go as featured spaces, not twice.
  const own = ownFeatured(featuredAll, ctx, grid);
  const poolSpaces: Slots = uniform(grid, allowed.has('occasional') ? Math.max(0, round.capacity) : 0);
  for (const h of grid.segs) poolSpaces[h] = Math.max(0, (poolSpaces[h] ?? 0) - (own[h] ?? 0));
  for (const h of grid.segs) capacity[h] = Math.max(0, (poolSpaces[h] ?? 0) + (rel[h] ?? 0) + spare.reduce((a, f) => a + (f.free[h] ?? 0), 0));
  const dayRound: Round = { ...round, covers: { from: date, to: date } };
  // Run 5 D-06: where the spaces come from, at the busiest moment: the occasional pool, yearly and
  // carpool spaces nobody holds that day, and spaces holders released (Occupancy's "released").
  // All three are read at the same moment (the busiest), so they add up to that moment's capacity.
  const at = grid.segs.reduce<Seg | undefined>((b, h) => (b === undefined || (capacity[h] ?? 0) > (capacity[b] ?? 0) ? h : b), undefined);
  const sources = at === undefined ? { pool: 0, unheld: 0, released: 0 } : { pool: poolSpaces[at] ?? 0, unheld: spare.reduce((a, f) => a + (f.free[at] ?? 0), 0), released: rel[at] ?? 0 };
  const res = allocate(dayRound, forDay, ctx, { capacity, featured, spare, poolSpaces, released: rel, grid });
  // A later pass may still give the person a space: then the part of the day was not the reason.
  for (const t of res.tiers) for (const p of t.placements) if (p.granted && p.note?.includes(NOTE.noSlot)) {
    const rest = p.note.split('; ').filter((x) => x !== NOTE.noSlot).join('; ');
    if (rest) p.note = rest;
    else delete p.note;
  }
  return { ...withSentences(dayRound, res, ctx, forDay), sources };
}

/**
 * Featured spaces free that day, split by where they come from (11 Dec): the pool's own source for
 * the spaces nobody holds, `released` for a holder's release; only the sources the policy ticks.
 */
function featuredBySource(featured: FeaturedFree[], ctx: ProcessContext, grid: Grid, date: IsoDate, allowed: Set<DailySource>): FeaturedSrc[] {
  const byId = new Map(ctx.pools.map((p) => [p.id, p]));
  const relById = new Map(ctx.releases.map((x) => [x.id, x]));
  const out: FeaturedSrc[] = [];
  for (const f of featured) {
    const pool = byId.get(f.poolId);
    const source = pool ? dailySourceOfPool(pool) : null;
    const unheld: Slots = uniform(grid, 0);
    const released: Slots = uniform(grid, 0);
    for (const h of grid.segs) {
      const r = f.releaseIds.filter((id) => {
        const x = relById.get(id);
        return x ? coverOn(ctx.config, grid, x, date).includes(h) : false;
      }).length;
      const free = f.free[h] ?? 0;
      released[h] = Math.min(free, r);
      unheld[h] = Math.max(0, free - r);
    }
    if (source && allowed.has(source) && totalOf(unheld) > 0) out.push({ ...f, free: unheld, source });
    if (allowed.has('released') && totalOf(released) > 0) out.push({ ...f, free: released, source: 'released' });
  }
  return out;
}

/** Spaces nobody holds that day, only in pools whose source the policy ticks. */
function spareBySource(spare: SpareFree[], ctx: ProcessContext, allowed: Set<DailySource>): SpareSrc[] {
  const byId = new Map(ctx.pools.map((p) => [p.id, p]));
  return spare.flatMap((f) => {
    const pool = byId.get(f.poolId);
    const source = pool ? dailySourceOfPool(pool) : null;
    return source && source !== 'occasional' && allowed.has(source) ? [{ ...f, source }] : [];
  });
}

/**
 * Featured spaces free that day in occasional pools (the daily round's own, already counted in its
 * `capacity`), per segment: the daily round hands them out as featured spaces, so they come off
 * the ordinary count.
 */
function ownFeatured(featured: FeaturedFree[], ctx: ProcessContext, grid: Grid): Slots {
  const byId = new Map(ctx.pools.map((p) => [p.id, p]));
  const out: Slots = uniform(grid, 0);
  for (const f of featured) {
    const pool = byId.get(f.poolId);
    if (!pool || poolPurposeOf(pool) !== 'occasional') continue;
    for (const h of grid.segs) out[h] = (out[h] ?? 0) + (f.free[h] ?? 0);
  }
  return out;
}

/** Requests for a day made before the daily round closed; later ones go first come first served. */
function dailyRequests(date: IsoDate, round: Round, requests: ParkingRequest[]): ParkingRequest[] {
  const closes = Date.parse(round.closesAt);
  return requests.filter((r) => (r.dates ?? []).includes(date) && Date.parse(r.createdAt) <= closes);
}

/** One placement per employee: where the round left them (granted, or on the waitlist). */
export function finalPlacements(result: RoundResult): Map<EmployeeId, Placement> {
  const out = new Map<EmployeeId, Placement>();
  for (const t of result.tiers) for (const p of t.placements) if (p.granted) out.set(p.employeeId, p);
  for (const p of result.waitlist) if (!out.has(p.employeeId)) out.set(p.employeeId, p);
  return out;
}

const REFUSED = L('Refusé', 'Refused', 'Abgelehnt', 'Rifiutato');

/**
 * Publish a round: grants for the granted (permits, or bookings for a daily round), waitlist
 * statuses, refusals for the not eligible, each with its decision sentence. Uses the round's
 * latest result, or runs it. A round result is not an offer to accept (process flows Q2, 11 Dec):
 * only a space the desk offers waits for an answer (`acceptWithinDays`).
 */
export function publishRound(round: Round, requests: ParkingRequest[], ctx: ProcessContext): ProcessResult[] {
  const offer = offerOf(ctx, round.offerId);
  const daily = round.kind === 'daily';
  const date = round.covers.from;
  const result = round.result ?? (daily ? runDailyRound(date, round, requests, ctx) : runTieredRound(round, requests, ctx));
  const finals = finalPlacements(result);
  const now = ctx.now;
  const day = today(ctx);
  const poolById = new Map(ctx.pools.map((p) => [p.id, p]));
  const takenSpaces = new Set(ctx.grants.filter((g) => g.space && (g.endedOn ?? g.to) >= round.covers.from && g.from <= round.covers.to).map((g) => `${g.poolId}|${g.space}`));
  // Released spaces of the day, as the bookings leave them (a half reused, the other half free).
  const relCps = dailyReleaseCarParks(round, ctx);
  const freeReleases = ctx.releases.filter((r) => r.date === date && !r.undoneAt && !r.rebookedBy && relCps.includes(r.carParkId));
  // Featured spaces of the day (K1): the ones nobody holds go first, a holder's release only once
  // those are used (released spaces are given last, so the desk can still cancel an unused release).
  const featuredRel = new Map<string, string[]>();
  const featuredUnheld = new Map<string, Slots>();
  const grid = roundGrid(round, ctx);
  // Daily round: the general pool's spaces go first, released spaces only once those are used up
  // (its own featured spaces go as featured bookings, see `ownFeatured`).
  const poolLeft: Slots = uniform(grid, round.capacity);
  if (daily) {
    const relById = new Map(ctx.releases.map((x) => [x.id, x]));
    const featuredToday = featuredFree(ctx, roundCarParkIds(round, ctx), date);
    const own = ownFeatured(featuredToday, ctx, grid);
    for (const h of grid.segs) poolLeft[h] = Math.max(0, (poolLeft[h] ?? 0) - (own[h] ?? 0));
    for (const f of featuredToday) {
      const key = `${f.poolId}|${f.feature}`;
      featuredRel.set(key, [...(featuredRel.get(key) ?? []), ...f.releaseIds]);
      const unheld = featuredUnheld.get(key) ?? uniform(grid, 0);
      for (const h of grid.segs) {
        const released = f.releaseIds.filter((id) => {
          const x = relById.get(id);
          return x ? coverOn(ctx.config, grid, x, date).includes(h) : false;
        }).length;
        unheld[h] = (unheld[h] ?? 0) + Math.max(0, (f.free[h] ?? 0) - released);
      }
      featuredUnheld.set(key, unheld);
    }
  }
  const featuredRelIds = new Set([...featuredRel.values()].flat());
  // Released spaces only when the policy ticks them (11 Dec).
  const releasedAllowed = daily && dailySourcesOf(round.policy, ctx.pools).has('released');
  // The occasional pool's own EV spaces open to anyone are ordinary spaces of it: once its other
  // spaces are used, they go before a holder's release (released spaces last). Only what the
  // people the round put on them leave over.
  const ownOpen: { key: string; poolId: PoolId; feature: SpaceFeature; left: Slots }[] = [];
  if (daily && dailySourcesOf(round.policy, ctx.pools).has('occasional')) {
    const placedOn = new Map<string, Slots>();
    for (const r of roundRequests(round, dailyRequests(date, round, requests))) {
      const p = finals.get(r.employeeId);
      const f = p?.granted ? p.assigned?.features[0] : undefined;
      if (!f || !p?.poolId) continue;
      const key = `${p.poolId}|${f}`;
      const m = placedOn.get(key) ?? uniform(grid, 0);
      for (const h of segsFor(grid, ctx, r)) m[h] = (m[h] ?? 0) + 1;
      placedOn.set(key, m);
    }
    for (const f of featuredFree(ctx, roundCarParkIds(round, ctx), date)) {
      const pool = poolById.get(f.poolId);
      if (!f.openToAll || !pool || poolPurposeOf(pool) !== 'occasional') continue;
      const key = `${f.poolId}|${f.feature}`;
      const unheld = featuredUnheld.get(key);
      if (!unheld) continue;
      const left: Slots = uniform(grid, 0);
      for (const h of grid.segs) left[h] = Math.max(0, (unheld[h] ?? 0) - (placedOn.get(key)?.[h] ?? 0));
      ownOpen.push({ key, poolId: f.poolId, feature: f.feature, left });
    }
  }

  // R6 (N-15): a yearly round published after its period started gives permits from the publish day
  // (the fee is prorated by the grant's dates; last year's permits ran on until then, see carry-over).
  const startsOn = !daily && day > round.covers.from && day <= round.covers.to ? day : round.covers.from;
  const out: ProcessResult[] = [];
  const decided = daily ? dailyRequests(date, round, requests) : requests;
  const quotaCtx = daily ? { ...ctx, bookings: ctx.bookings.filter((b) => b.roundId !== round.id) } : ctx;
  for (const r of roundRequests(round, decided)) {
    const p = finals.get(r.employeeId);
    const base = { ...r, roundId: round.id };
    if (!p) {
      const ev = evaluate(versionFor(ctx, offer, r).eligibility, subjectWith(ctx, r));
      if (ev.needsCheck.length) {
        out.push({ request: decide(base, now, 'needsCheck', ev.failing[0] ?? REFUSED, { inbox: [...new Set([...r.inbox, 'proofToCheck' as const])] }), grants: [], bookings: [] });
      } else if (ev.pass && daily && !withinQuota(offer, quotaCtx, r.employeeId, date, r)) {
        const q = quotaFor(offer, quotaCtx, r.employeeId, r.carParkId) ?? 0;
        out.push({ request: decide(base, now, 'refused', each((l) => `${REFUSED[l]}: ${QUOTA_REACHED[l](q)}.`)), grants: [], bookings: [] });
      } else {
        const why = ev.failing.length ? each((l) => `${REFUSED[l]}: ${ev.failing.map((f) => f[l] ?? f.fr).join('; ')}.`) : REFUSED;
        out.push({ request: decide(base, now, 'refused', why), grants: [], bookings: [] });
      }
      continue;
    }
    // Cyprien 13 Dec: a tie at the cut-off is settled by the policy's tie-break (lottery or seniority) and
    // noted on the placement; there is nothing left for the desk to do, so it no longer goes to the inbox.
    const inbox = r.inbox.filter((x) => x !== 'tieAtCutOff');
    if (!p.granted) {
      out.push({ request: decide(base, now, 'waitlisted', p.sentence, { placement: p, inbox }), grants: [], bookings: [] });
      continue;
    }
    const pool = p.poolId ? poolById.get(p.poolId) : undefined;
    const carParkId = p.carParkId ?? pool?.carParkId;
    if (daily) {
      const fields = slotFields(ctx.config, slotIdOf(r));
      const halves = segsFor(grid, ctx, r);
      // A featured space (K1): a holder's release of one if there is, else the space nobody holds.
      let feature = p.assigned?.features[0];
      let poolId = p.poolId;
      let rel: Release | undefined;
      if (feature) {
        const key = `${p.poolId}|${feature}`;
        const unheld = featuredUnheld.get(key);
        if (!p.assigned?.released && unheld && halves.every((h) => (unheld[h] ?? 0) > 0)) for (const h of halves) unheld[h] = (unheld[h] ?? 0) - 1;
        else {
          const relIds = featuredRel.get(key) ?? [];
          rel = freeReleases.find((x) => relIds.includes(x.id) && releaseFits(x, fields, ctx.config));
        }
      } else if (p.assigned?.released) {
        // A released space (the tier ticks released spaces, 11 Dec). The occasional pool's own EV
        // spaces nobody took still go first (released spaces last); else a release in the person's
        // car park if one is there.
        const own = ownOpen.find((o) => (!carParkId || poolById.get(o.poolId)?.carParkId === carParkId) && halves.every((h) => (o.left[h] ?? 0) > 0));
        if (own) {
          for (const h of halves) own.left[h] = (own.left[h] ?? 0) - 1;
          feature = own.feature;
          poolId = own.poolId;
        } else {
          const fitsRel = (x: Release) => !featuredRelIds.has(x.id) && releaseFits(x, fields, ctx.config);
          rel = freeReleases.find((x) => fitsRel(x) && (!carParkId || x.carParkId === carParkId)) ?? freeReleases.find(fitsRel);
        }
      } else if (pool && pool.category !== generalCategory(offer.type) && pool.category !== 'occasional') {
        // A yearly or carpool space nobody holds that day (K1): no release, the occasional pool untouched.
      } else {
        const fromPool = halves.every((h) => (poolLeft[h] ?? 0) > 0);
        if (fromPool) for (const h of halves) poolLeft[h] = (poolLeft[h] ?? 0) - 1;
        const own = fromPool ? undefined : ownOpen.find((o) => (!carParkId || poolById.get(o.poolId)?.carParkId === carParkId) && halves.every((h) => (o.left[h] ?? 0) > 0));
        if (own) {
          for (const h of halves) own.left[h] = (own.left[h] ?? 0) - 1;
          feature = own.feature;
          poolId = own.poolId;
        }
        rel = !fromPool && !own && releasedAllowed && pool?.category === generalCategory(offer.type) ? freeReleases.find((x) => !featuredRelIds.has(x.id) && releaseFits(x, fields, ctx.config) && (!carParkId || x.carParkId === carParkId)) : undefined;
      }
      const id = `B-${round.id}-${r.employeeId}${feature ? featuredBookingMark(feature) : ''}`;
      const booking: Booking = {
        id,
        employeeId: r.employeeId,
        carParkId: rel?.carParkId ?? carParkId ?? round.carParkIds[0]!,
        date,
        ...fields,
        status: 'granted',
        requestId: r.id,
        roundId: round.id,
        createdAt: now,
        ...(poolId ? { poolId } : {}),
        ...(rel ? { releaseId: rel.id } : {}),
      };
      let releases: Release[] = [];
      if (rel) {
        releases = consumeRelease(rel, fields, id, ctx.config);
        freeReleases.splice(freeReleases.indexOf(rel), 1, ...releases.filter((x) => !x.rebookedBy));
      }
      out.push({ request: decide(base, now, 'granted', p.sentence, { placement: p, inbox }), grants: [], bookings: [booking], releases });
      continue;
    }
    let space = p.assigned?.space;
    if (space) takenSpaces.add(`${p.poolId}|${space}`);
    if (!space && pool?.namedSpaces) {
      space = pool.namedSpaces.find((x) => !takenSpaces.has(`${pool.id}|${x}`));
      if (space) takenSpaces.add(`${pool.id}|${space}`);
    }
    const version = versionFor(ctx, offer, r);
    // K2: a driver's request with a crew that has a riding passenger gets the carpool permit (carpool
    // rate, no split) and the passengers their grants.
    const crew = r.crewId ? ctx.crews?.find((c) => c.id === r.crewId) : undefined;
    if (crew && aboard(crew).length) {
      const res = grantCrew(r, version, crew, { id: `G-${round.id}-${r.employeeId}`, from: startsOn, to: round.covers.to, ...(carParkId ? { carParkId } : {}), ...(p.poolId ? { poolId: p.poolId } : {}), ...(space ? { space } : {}) }, ctx);
      out.push({ ...res, request: decide(base, now, 'granted', p.sentence, { placement: p, inbox }) });
      continue;
    }
    const price = priceFor(version, carParkId);
    const grant: Grant = {
      id: `G-${round.id}-${r.employeeId}`,
      requestId: r.id,
      employeeId: r.employeeId,
      offerId: round.offerId,
      kind: 'permit',
      from: startsOn,
      to: round.covers.to,
      ...(carParkId ? { carParkId } : {}),
      ...(p.poolId ? { poolId: p.poolId } : {}),
      ...(space ? { space } : {}),
      ...(price !== undefined ? { priceChf: chf(price) } : {}),
      ...(p.assigned?.features.length ? { features: [...p.assigned.features] } : {}),
    };
    const ended = giveUp(r.employeeId, offer, startsOn, round.covers.to, ctx);
    out.push({
      request: decide(base, now, 'granted', p.sentence, { placement: p, inbox }),
      grants: [grant],
      bookings: [],
      ...(ended.length ? { ended } : {}),
    });
  }
  return out;
}

const QUOTA_REACHED = {
  fr: (n: number) => `quota de ${n} jours par mois atteint`,
  en: (n: number) => `quota of ${n} days a month reached`,
  de: (n: number) => `Kontingent von ${n} Tagen pro Monat erreicht`,
  it: (n: number) => `quota di ${n} giorni al mese raggiunta`,
};

const DIFF = {
  none: L('Aucun changement.', 'No change.', 'Keine Änderung.', 'Nessun cambiamento.'),
  // R5 (N-03): singular for 0 and 1 in French, for 1 in German and Italian.
  fr: (n: number, gain: number, lose: number, moved: number) => `Change ${n} personne${n > 1 ? 's' : ''} : ${gain} ${gain > 1 ? 'obtiennent' : 'obtient'} une place, ${lose} ${lose > 1 ? 'la perdent' : 'la perd'}, ${moved} ${moved > 1 ? 'changent' : 'change'} de palier ou de parking.`,
  en: (n: number, gain: number, lose: number, moved: number) => `Changes ${n} ${n === 1 ? 'person' : 'people'}: ${gain} now attributed, ${lose} no longer attributed, ${moved} in another tier or car park.`,
  de: (n: number, gain: number, lose: number, moved: number) => `Betrifft ${n} Person${n === 1 ? '' : 'en'}: ${gain} ${gain === 1 ? 'erhält' : 'erhalten'} neu einen Platz, ${lose} ${lose === 1 ? 'verliert' : 'verlieren'} ihn, ${moved} ${moved === 1 ? 'wechselt' : 'wechseln'} Stufe oder Parking.`,
  it: (n: number, gain: number, lose: number, moved: number) => `Cambia per ${n} ${n === 1 ? 'persona' : 'persone'}: ${gain} ${gain === 1 ? 'ottiene' : 'ottengono'} un posto, ${lose} ${lose === 1 ? 'lo perde' : 'lo perdono'}, ${moved} ${moved === 1 ? 'cambia' : 'cambiano'} livello o parcheggio.`,
  /** R5 (N-03): why people change when the desk changed nothing in the round: grants made outside it hold spaces. */
  outside: {
    fr: (k: number) => ` ${k} demande${k > 1 ? 's' : ''} du tour ${k > 1 ? 'ont été accordées' : 'a été accordée'} hors du tour et ${k > 1 ? 'tiennent' : 'tient'} une place.`,
    en: (k: number) => ` ${k} ${k === 1 ? 'request' : 'requests'} of the round ${k === 1 ? 'was' : 'were'} attributed outside it and ${k === 1 ? 'holds a space' : 'hold spaces'}.`,
    de: (k: number) => ` ${k} ${k === 1 ? 'Antrag' : 'Anträge'} der Runde ${k === 1 ? 'wurde' : 'wurden'} ausserhalb bewilligt und ${k === 1 ? 'belegt einen Platz' : 'belegen Plätze'}.`,
    it: (k: number) => ` ${k} ${k === 1 ? 'richiesta' : 'richieste'} del turno ${k === 1 ? 'è stata concessa' : 'sono state concesse'} fuori dal turno e ${k === 1 ? 'occupa un posto' : 'occupano posti'}.`,
  },
};

/**
 * Two results of the same round compared ("moving carpool above shift workers changes 9
 * people"): everyone whose outcome changed, that is granted or not, tier, or car park. Rank moves
 * inside the same outcome are not counted.
 */
export function diffResults(before: RoundResult, after: RoundResult, opts: { grantedOutside?: number } = {}): RoundDiff {
  const a = finalPlacements(before);
  const b = finalPlacements(after);
  const ids = [...new Set([...a.keys(), ...b.keys()])].sort();
  const changed: RoundDiff['changed'] = [];
  let gain = 0;
  let lose = 0;
  let moved = 0;
  for (const id of ids) {
    const x = a.get(id) ?? null;
    const y = b.get(id) ?? null;
    const gx = x?.granted ?? false;
    const gy = y?.granted ?? false;
    if (gx !== gy) {
      if (gy) gain++;
      else lose++;
      changed.push({ employeeId: id, before: x, after: y });
    } else if (gx && gy && (x!.tierId !== y!.tierId || x!.carParkId !== y!.carParkId)) {
      moved++;
      changed.push({ employeeId: id, before: x, after: y });
    }
  }
  const n = changed.length;
  const k = opts.grantedOutside ?? 0;
  const why = (l: 'fr' | 'en' | 'de' | 'it') => (n === 0 || !k ? '' : DIFF.outside[l](k));
  const summary: Localized = n === 0 ? DIFF.none : { fr: DIFF.fr(n, gain, lose, moved) + why('fr'), en: DIFF.en(n, gain, lose, moved) + why('en'), de: DIFF.de(n, gain, lose, moved) + why('de'), it: DIFF.it(n, gain, lose, moved) + why('it') };
  return { changed, summary };
}


/** The round's offer as it was in the version of the request (T7); another offer's request (a crew) keeps the round's. */
function versionFor(ctx: ProcessContext, offer: Offer, r: ParkingRequest): Offer {
  return r.offerId === offer.id ? offerFor(ctx, r) : offer;
}
