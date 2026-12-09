/**
 * Stand-in tiered, daily and published rounds until the allocation engine (W2) lands. Same
 * signatures as packages/parking/src/process.ts. Kept simple on purpose: no department floor and
 * no renewal tier (W2 writes both); half days take a whole space.
 */
import type { ProcessContext, ProcessResult } from '@pareto/parking';
import type { CommuteRecord } from '@pareto/parking/fixtures';
import type {
  Booking,
  DayPart,
  EmployeeId,
  Grant,
  IsoDate,
  Localized,
  Offer,
  ParkingRequest,
  Placement,
  RankKey,
  Release,
  Round,
  RoundDiff,
  RoundResult,
  SpacePool,
  Tier,
  TierResult,
} from '@pareto/parking/types';
import { L, hash, localDate } from '../util.js';
import { localEvaluate, localFieldValue } from './rules.js';
import { poolFreeOn, freeReleases } from './occupancy.js';

const LIVE: ParkingRequest['status'][] = ['submitted', 'needsCheck', 'waitlisted', 'granted'];

interface Cand {
  req: ParkingRequest;
  emp: EmployeeId;
  qualifies: boolean[];
  fellFrom: string[];
  lottery: number;
  note?: string;
}

type Key = number | string | null;

function keyValue(k: RankKey, c: Cand, ctx: ProcessContext, tier: Tier): Key {
  if (k.field === 'requestedAt') return c.req.createdAt;
  if (k.field === 'score') return tier.score ? scoreOf(tier, c, ctx).total : null;
  const v = localFieldValue(k.field, ctx.subject(c.emp));
  return typeof v === 'boolean' ? (v ? 1 : 0) : v;
}

function scoreOf(tier: Tier, c: Cand, ctx: ProcessContext): NonNullable<Placement['score']> {
  const parts = (tier.score?.parts ?? []).map((p) => {
    const raw = localFieldValue(p.field, ctx.subject(c.emp));
    const v = typeof raw === 'number' ? raw : raw === true ? 1 : 0;
    const share = p.dir === 'desc' ? Math.min(1, Math.max(0, v / p.full)) : Math.min(1, Math.max(0, 1 - v / p.full));
    return { field: p.field, points: Math.round(share * p.weight * 10) / 10, max: p.weight };
  });
  return { total: Math.round(parts.reduce((a, p) => a + p.points, 0) * 10) / 10, parts };
}

function compare(a: Key, b: Key, dir: 'asc' | 'desc'): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const s = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
  return dir === 'asc' ? s : -s;
}

const showKey = (k: Key): number | string => (typeof k === 'number' ? Math.round(k * 100) / 100 : (k ?? '–'));

/** The general pool of a round: yearly spaces for permits, occasional spaces for a daily round. */
export function generalPools(round: Round, pools: SpacePool[]): SpacePool[] {
  const cat = round.kind === 'daily' ? 'occasional' : 'yearly';
  return pools.filter((p) => round.carParkIds.includes(p.carParkId) && p.category === cat);
}

interface TieredOpts {
  capacity: number;
  /** Spaces each pool other than the general one has for this round. */
  ownFree: (pool: SpacePool) => number;
}

function tiered(round: Round, requests: ParkingRequest[], ctx: ProcessContext, o: TieredOpts): RoundResult {
  const policy = round.policy;
  const offer = ctx.offers.find((x) => x.id === round.offerId);
  const general = new Set(generalPools(round, ctx.pools).map((p) => p.id));
  const poolById = new Map(ctx.pools.map((p) => [p.id, p]));
  let generalLeft = o.capacity;
  const ownLeft = new Map<string, number>();
  const ownPools: Record<string, number> = {};
  const overrides = new Map(round.overrides.map((x) => [x.employeeId, x]));

  // One live request per employee: the latest.
  const byEmp = new Map<EmployeeId, ParkingRequest>();
  for (const r of requests) if (LIVE.includes(r.status) && (!byEmp.has(r.employeeId) || byEmp.get(r.employeeId)!.createdAt < r.createdAt)) byEmp.set(r.employeeId, r);

  const draws: RoundResult['lottery']['draws'] = [];
  const results: TierResult[] = policy.tiers.map((t) => ({ tierId: t.id, candidates: 0, granted: 0, cutOffRank: null, placements: [] }));
  const pending: Cand[][] = policy.tiers.map(() => []);
  const noTier: Cand[] = [];
  const pinnedOut: Cand[] = [];
  const ineligible: Cand[] = [];

  const take = (tier: Tier | null, emp: EmployeeId): string | undefined => {
    for (const pid of tier?.poolIds ?? [...general]) {
      if (general.has(pid)) {
        if (generalLeft > 0) {
          generalLeft--;
          return pid;
        }
        continue;
      }
      const pool = poolById.get(pid);
      if (!pool) continue;
      if (!ownLeft.has(pid)) ownLeft.set(pid, o.ownFree(pool));
      if (ownLeft.get(pid)! > 0) {
        ownLeft.set(pid, ownLeft.get(pid)! - 1);
        ownPools[pid] = (ownPools[pid] ?? 0) + 1;
        return pid;
      }
    }
    void emp;
    return undefined;
  };

  const carParkOf = (c: Cand, poolId?: string) => {
    const ov = overrides.get(c.emp);
    if (ov?.action === 'moveCarPark' && ov.carParkId) return ov.carParkId;
    return (poolId && poolById.get(poolId)?.carParkId) || c.req.carParkId || round.carParkIds[0];
  };

  const placed: Placement[] = [];
  for (const req of byEmp.values()) {
    const subject = ctx.subject(req.employeeId);
    const c: Cand = {
      req,
      emp: req.employeeId,
      qualifies: policy.tiers.map((t) => localEvaluate(t.who, subject).pass),
      fellFrom: [],
      lottery: hash(`${policy.lotterySeed}:${req.employeeId}`),
    };
    const ov = overrides.get(c.emp);
    if (ov?.action === 'pinOut') {
      c.note = `pinned out by the desk: ${ov.reason}`;
      pinnedOut.push(c);
      continue;
    }
    if (offer && !localEvaluate(offer.eligibility, subject).pass && ov?.action !== 'pinIn') {
      c.note = 'does not meet the offer’s rules';
      ineligible.push(c);
      continue;
    }
    const first = c.qualifies.indexOf(true);
    if (ov?.action === 'pinIn') {
      const ti = Math.max(0, first);
      const poolId = take(policy.tiers[ti] ?? null, c.emp);
      const p: Placement = { employeeId: c.emp, requestId: req.id, tierId: policy.tiers[ti]?.id ?? null, rank: 0, key: '–', granted: true, ...(poolId ? { poolId } : {}), carParkId: carParkOf(c, poolId), note: `pinned in by the desk: ${ov.reason}`, sentence: L('', '') };
      results[ti]?.placements.push(p);
      continue;
    }
    if (first < 0) noTier.push(c);
    else pending[first]!.push(c);
  }

  const rankSort = (list: Cand[], keys: RankKey[], tier: Tier, tierId: string) => {
    const vals = new Map(list.map((c) => [c.emp, keys.map((k) => keyValue(k, c, ctx, tier))]));
    list.sort((a, b) => {
      for (let i = 0; i < keys.length; i++) {
        const d = compare(vals.get(a.emp)![i]!, vals.get(b.emp)![i]!, keys[i]!.dir);
        if (d) return d;
      }
      return a.lottery - b.lottery;
    });
    // Log each group that only the lottery split.
    for (let i = 0; i < list.length; ) {
      let j = i + 1;
      while (j < list.length && keys.every((_, k) => vals.get(list[i]!.emp)![k] === vals.get(list[j]!.emp)![k])) j++;
      if (j - i > 1) draws.push({ tierId, employeeIds: list.slice(i, j).map((c) => c.emp) });
      i = j;
    }
    return vals;
  };

  policy.tiers.forEach((tier, ti) => {
    const list = pending[ti]!;
    const vals = rankSort(list, tier.rankedBy, tier, tier.id);
    const res = results[ti]!;
    const capLimit = tier.cap?.spaces ?? tier.cap?.crews ?? (tier.cap?.pct ? Math.floor((o.capacity * tier.cap.pct) / 100) : Infinity);
    let grantedHere = res.placements.length; // pinned in
    for (const c of list) {
      let poolId: string | undefined;
      if (tier.grantAll) poolId = take(tier, c.emp) ?? tier.poolIds[0];
      else if (grantedHere < capLimit) poolId = take(tier, c.emp);
      const key = showKey(vals.get(c.emp)![0] ?? null);
      if (poolId) {
        grantedHere++;
        res.placements.push({ employeeId: c.emp, requestId: c.req.id, tierId: tier.id, rank: 0, key, granted: true, poolId, carParkId: carParkOf(c, poolId), ...(c.fellFrom.length ? { fellFrom: c.fellFrom } : {}), sentence: L('', '') });
        continue;
      }
      const next = tier.ifNotGranted === 'nextTier' ? c.qualifies.findIndex((q, k) => q && k > ti) : -1;
      if (next > 0) {
        c.fellFrom.push(tier.id);
        pending[next]!.push(c);
        continue;
      }
      res.placements.push({ employeeId: c.emp, requestId: c.req.id, tierId: tier.id, rank: 0, key, granted: false, carParkId: carParkOf(c), ...(c.fellFrom.length ? { fellFrom: c.fellFrom } : {}), sentence: L('', '') });
    }
    res.placements.forEach((p, i) => (p.rank = i + 1));
    res.candidates = res.placements.length;
    res.granted = res.placements.filter((p) => p.granted).length;
    res.cutOffRank = res.granted > 0 && res.granted < res.candidates ? res.granted : null;
    placed.push(...res.placements);
  });

  // Final waitlist: tier by tier, then those in no tier, then pinned out, then not eligible.
  const waitlist: Placement[] = [];
  for (const res of results) for (const p of res.placements) if (!p.granted) waitlist.push({ ...p });
  const fakeTier: Tier = { id: 'waitlist', name: L('Waitlist', 'Liste d’attente'), who: { all: [] }, rankedBy: policy.waitlistRankedBy, poolIds: [], ifNotGranted: 'waitlist' };
  const wvals = rankSort(noTier, policy.waitlistRankedBy, fakeTier, 'waitlist');
  for (const c of [...noTier, ...pinnedOut, ...ineligible]) {
    waitlist.push({ employeeId: c.emp, requestId: c.req.id, tierId: null, rank: 0, key: showKey(wvals.get(c.emp)?.[0] ?? null), granted: false, carParkId: carParkOf(c), ...(c.note ? { note: c.note } : {}), sentence: L('', '') });
  }
  waitlist.forEach((p, i) => (p.rank = i + 1));

  const result: RoundResult = { roundId: round.id, ranAt: ctx.now, capacity: o.capacity, ownPools, tiers: results, waitlist, lottery: { seed: policy.lotterySeed, draws } };
  const withResult = { ...round, result };
  const commuteOf = (emp: EmployeeId) => ctx.subject(emp).commute;
  for (const p of [...placed, ...waitlist]) p.sentence = localPlacementSentence(p, withResult, commuteOf(p.employeeId));
  return result;
}

export function localRunTieredRound(round: Round, requests: ParkingRequest[], ctx: ProcessContext): RoundResult {
  return tiered(round, requests, ctx, { capacity: round.capacity, ownFree: (p) => p.spaces });
}

/** Free spaces of a daily round: occasional spaces left plus days released and not rebooked. */
export function dailyCapacity(date: IsoDate, round: Round, ctx: ProcessContext): number {
  let n = 0;
  for (const p of generalPools(round, ctx.pools)) n += poolFreeOn(p, date, ctx);
  for (const cp of round.carParkIds) n += freeReleases(cp, date, ctx).length;
  return n;
}

export function localRunDailyRound(date: IsoDate, round: Round, requests: ParkingRequest[], ctx: ProcessContext): RoundResult {
  const forDay = requests.filter((r) => r.dates?.includes(date));
  return tiered(round, forDay, ctx, { capacity: dailyCapacity(date, round, ctx), ownFree: (p) => poolFreeOn(p, date, ctx) });
}

export function localPlacementSentence(p: Placement, round: Round, commute: CommuteRecord | null): Localized {
  const ti = round.policy.tiers.findIndex((t) => t.id === p.tierId);
  const tierNo = ti + 1;
  const res = round.result?.tiers.find((t) => t.tierId === p.tierId);
  const wl = round.result?.waitlist.find((w) => w.employeeId === p.employeeId);
  const pt = commute?.modes.pt?.minutes;
  const car = commute?.modes.car?.minutes;
  const ratio = commute?.ptCarRatio;
  const why = pt && car && ratio ? L(`by PT you need ${pt} min vs ${car} by car (ratio ${ratio.toFixed(1)})`, `en TP il vous faut ${pt} min contre ${car} en voiture (ratio ${ratio.toFixed(1).replace('.', ',')})`) : null;
  if (round.kind === 'daily') {
    if (p.granted) return L('Granted for the day.', 'Accordé pour la journée.');
    return L(`On the waitlist for the day, number ${wl?.rank ?? p.rank}.`, `En liste d’attente pour la journée, numéro ${wl?.rank ?? p.rank}.`);
  }
  if (p.granted) {
    if (p.note?.startsWith('pinned')) return L('Granted by the mobility desk.', 'Accordé par le bureau de la mobilité.');
    const where = ti >= 0 ? L(` Tier ${tierNo}, rank ${p.rank}.`, ` Palier ${tierNo}, rang ${p.rank}.`) : L('', '');
    return why ? L(`Granted: ${why.en}.${where.en}`, `Accordé : ${why.fr}.${where.fr}`) : L(`Granted.${where.en}`, `Accordé.${where.fr}`);
  }
  const num = wl ? L(` You are number ${wl.rank} on the waitlist.`, ` Vous êtes numéro ${wl.rank} sur la liste d’attente.`) : L('', '');
  if (p.tierId && ti >= 0) {
    const cut = res?.cutOffRank ?? res?.granted ?? 0;
    return L(`You are in tier ${tierNo}, rank ${p.rank}; the cut-off was rank ${cut}.${num.en}`, `Vous êtes au palier ${tierNo}, rang ${p.rank} ; la limite était le rang ${cut}.${num.fr}`);
  }
  if (p.note?.startsWith('does not meet')) return L(`You do not meet the rules of this offer.${num.en}`, `Vous ne remplissez pas les conditions de cette offre.${num.fr}`);
  return L(`You are in no priority tier.${num.en}`, `Vous n’êtes dans aucun palier prioritaire.${num.fr}`);
}

function allPlacements(r: RoundResult): Map<EmployeeId, Placement> {
  const m = new Map<EmployeeId, Placement>();
  for (const t of r.tiers) for (const p of t.placements) m.set(p.employeeId, p);
  for (const p of r.waitlist) if (!m.has(p.employeeId)) m.set(p.employeeId, p);
  return m;
}

export function localDiffResults(before: RoundResult, after: RoundResult): RoundDiff {
  const a = allPlacements(before);
  const b = allPlacements(after);
  const changed: RoundDiff['changed'] = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(id) ?? null;
    const y = b.get(id) ?? null;
    if (!x || !y || x.granted !== y.granted || x.tierId !== y.tierId || x.carParkId !== y.carParkId) changed.push({ employeeId: id, before: x, after: y });
  }
  const gain = changed.filter((c) => c.after?.granted && !c.before?.granted).length;
  const lose = changed.filter((c) => c.before?.granted && !c.after?.granted).length;
  return {
    changed,
    summary: L(
      `${changed.length} ${changed.length === 1 ? 'person changes' : 'people change'}: ${gain} gain a space, ${lose} lose one`,
      `${changed.length} ${changed.length === 1 ? 'personne change' : 'personnes changent'} : ${gain} obtiennent une place, ${lose} la perdent`,
    ),
  };
}

const priceFor = (offer: Offer | undefined, carParkId?: string) => (offer?.price ? (carParkId ? offer.price.byCarPark?.[carParkId] : undefined) ?? offer.price.chf : undefined);

/**
 * A booking for a granted day: an occasional space while there is one, else a day a holder
 * released (the booking then sits in the holder's pool and points at the release).
 */
export function placeBooking(b: Omit<Booking, 'poolId' | 'releaseId'>, poolHint: string | undefined, ctx: ProcessContext, taken: Set<string>): Booking {
  const pools = ctx.pools.filter((p) => p.carParkId === b.carParkId && p.category === (b.visitor ? 'visitor' : 'occasional'));
  const hint = poolHint ? ctx.pools.find((p) => p.id === poolHint) : undefined;
  const ordered = hint && hint.category !== 'yearly' ? [hint, ...pools.filter((p) => p.id !== hint.id)] : pools;
  for (const p of ordered) {
    const used = [...taken].filter((k) => k.startsWith(`${p.id}|${b.date}|`)).length;
    if (poolFreeOn(p, b.date, ctx) - used > 0) {
      taken.add(`${p.id}|${b.date}|${b.id}`);
      return { ...b, poolId: p.id };
    }
  }
  if (!b.visitor) {
    const rel = freeReleases(b.carParkId, b.date, ctx).find((r) => !taken.has(`rel|${r.id}`));
    if (rel) {
      taken.add(`rel|${rel.id}`);
      const g = ctx.grants.find((x) => x.id === rel.grantId);
      return { ...b, ...(g?.poolId ? { poolId: g.poolId } : {}), releaseId: rel.id };
    }
  }
  return { ...b, status: 'waitlisted' };
}

export function localPublishRound(round: Round, requests: ParkingRequest[], ctx: ProcessContext): ProcessResult[] {
  const result = round.result ?? (round.kind === 'daily' ? localRunDailyRound(round.covers.from, round, requests, ctx) : localRunTieredRound(round, requests, ctx));
  const offer = ctx.offers.find((o) => o.id === round.offerId);
  const reqById = new Map(requests.map((r) => [r.id, r]));
  const out: ProcessResult[] = [];
  const seen = new Set<string>();
  const taken = new Set<string>();
  const final = [...result.tiers.flatMap((t) => t.placements), ...result.waitlist.filter((w) => w.tierId === null)];
  for (const p of final) {
    if (seen.has(p.requestId)) continue;
    seen.add(p.requestId);
    const r = reqById.get(p.requestId);
    if (!r) continue;
    const wl = result.waitlist.find((w) => w.requestId === p.requestId);
    const outcome = p.granted ? 'granted' : 'waitlisted';
    const request: ParkingRequest = {
      ...r,
      status: outcome,
      placement: p,
      // A grant settles an appeal; a waitlist keeps it, and any proof still to check, in the inbox.
      inbox: p.granted ? [] : r.inbox.filter((x) => x === 'appeal' || x === 'proofToCheck'),
      decision: { at: ctx.now, by: 'system', outcome, sentence: p.sentence },
      history: [...r.history, { at: ctx.now, by: 'system', kind: 'placed', status: outcome, text: p.sentence.en ?? p.sentence.fr }],
    };
    if (wl && !p.granted) request.placement = { ...p, note: p.note ?? `waitlist ${wl.rank}` };
    const grants: Grant[] = [];
    const bookings: Booking[] = [];
    if (round.kind === 'daily') {
      const base = { id: `B-${round.id}-${r.id}`, employeeId: r.employeeId, carParkId: p.carParkId ?? r.carParkId ?? round.carParkIds[0]!, date: round.covers.from, part: (r.part ?? 'full') as DayPart, requestId: r.id, roundId: round.id, createdAt: ctx.now };
      bookings.push(p.granted ? placeBooking({ ...base, status: 'granted' }, p.poolId, ctx, taken) : { ...base, poolId: generalPools(round, ctx.pools)[0]?.id, status: 'waitlisted' } as Booking);
      if (bookings[0]!.status === 'waitlisted' && p.granted) {
        request.status = 'waitlisted';
        request.decision = { at: ctx.now, by: 'system', outcome: 'waitlisted', sentence: L('No space left for the day: on the waitlist.', 'Plus de place pour la journée : en liste d’attente.') };
      }
    } else if (p.granted) {
      const carParkId = p.carParkId ?? r.carParkId ?? round.carParkIds[0]!;
      const pool = ctx.pools.find((x) => x.id === p.poolId);
      const price = priceFor(offer, carParkId);
      grants.push({ id: `G-${round.id}-${r.employeeId}`, requestId: r.id, employeeId: r.employeeId, offerId: round.offerId, kind: pool?.category === 'carpool' ? 'carpoolPermit' : 'permit', carParkId, ...(p.poolId ? { poolId: p.poolId } : {}), from: round.covers.from, to: round.covers.to, ...(price !== undefined ? { priceChf: price } : {}) });
    }
    out.push({ request, grants, bookings });
  }
  return out;
}

/** A space came free: the first person waiting for it gets it. */
export function localPromoteWaitlist(
  freed: { carParkId: string; poolId?: string; date?: IsoDate; part?: DayPart },
  requests: ParkingRequest[],
  ctx: ProcessContext,
): ProcessResult | null {
  if (freed.date) {
    const waiting = ctx.bookings
      .filter((b) => b.status === 'waitlisted' && b.carParkId === freed.carParkId && b.date === freed.date && !b.visitor)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!waiting) return null;
    const booking = placeBooking({ ...waiting, status: 'granted' }, undefined, ctx, new Set());
    if (booking.status !== 'granted') return null;
    const r = requests.find((x) => x.id === waiting.requestId);
    const sentence = L(`A space came free: you have a space on ${freed.date}.`, `Une place s’est libérée : vous avez une place le ${freed.date}.`);
    const request: ParkingRequest = r
      ? { ...r, status: 'granted', decision: { at: ctx.now, by: 'system', outcome: 'granted', sentence }, history: [...r.history, { at: ctx.now, by: 'system', kind: 'decided', status: 'granted', text: sentence.en ?? sentence.fr }] }
      : ({ id: `R-none-${waiting.id}`, employeeId: waiting.employeeId, offerId: 'occasional', status: 'granted', createdAt: waiting.createdAt, declared: {}, proofs: [], inbox: [], history: [] } as ParkingRequest);
    return { request, grants: [], bookings: [booking] };
  }
  // A permit came back: the best placed on the waitlist of that car park's yearly permits.
  const today = localDate(ctx.now);
  const waiting = requests
    .filter((r) => r.status === 'waitlisted' && (r.carParkId ?? r.placement?.carParkId) === freed.carParkId && r.period && r.period.to >= today)
    .sort((a, b) => (a.placement?.tierId === null ? 1 : 0) - (b.placement?.tierId === null ? 1 : 0) || (a.placement?.rank ?? 1e9) - (b.placement?.rank ?? 1e9) || a.createdAt.localeCompare(b.createdAt))[0];
  if (!waiting) return null;
  const offer = ctx.offers.find((o) => o.id === waiting.offerId);
  const price = priceFor(offer, freed.carParkId);
  const from = waiting.period!.from > today ? waiting.period!.from : today;
  const sentence = L('A permit came back: it is yours.', 'Un macaron s’est libéré : il est à vous.');
  return {
    request: { ...waiting, status: 'granted', decision: { at: ctx.now, by: 'system', outcome: 'granted', sentence }, history: [...waiting.history, { at: ctx.now, by: 'system', kind: 'decided', status: 'granted', text: sentence.en ?? sentence.fr }] },
    grants: [{ id: `G-promo-${waiting.id}`, requestId: waiting.id, employeeId: waiting.employeeId, offerId: waiting.offerId, kind: 'permit', carParkId: freed.carParkId, ...(freed.poolId ? { poolId: freed.poolId } : {}), from, to: waiting.period!.to, ...(price !== undefined ? { priceChf: price } : {}) }],
    bookings: [],
  };
}

