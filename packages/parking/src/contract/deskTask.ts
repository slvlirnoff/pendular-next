/**
 * What the desk does with a request, by inbox reason (T1): the actions that fit, what to check,
 * and the one-line summary of what was asked. Pure functions shared by the parking API and the
 * fixture API so both answer the same `expectedActions`; T1 owns the buttons and texts.
 *
 * Texts are i18n keys (`TextRef`), translated by the screen:
 *   inbox.why.<reason>          params per reason, see `whyText`
 *   inbox.check.<reason>.<n>    one line of the checklist, n from 1
 *   inbox.standing.<kind>       tier | tierCut | waitlist | instant | firstCome | deskReview | pending
 *   desk.done.<action>[.<v>]    the Saved message of a decision (variants: round, decide, granted, refused, reserve, waitlist, held, partly)
 *   prepublish.<kind>           openAppeal | carpoolPending | proofToCheck | addressToFix | notInRound | lateRequest
 */
import type { Booking, CarpoolCrew, DeskAction, Grant, HomeAddress, InboxGroup, InboxReason, Localized, Offer, ParkingRequest, Placement, Round, SpacePool, TextRef } from '../types.js';
import { isTemporaryOffer } from '../engine/temporary.js';
import { INBOX_GROUPS } from '../types.js';
import { formatToday } from '../format.js';
import { appealOf, appealDaysOf } from '../config.js';
import type { AskedSummary, GrantAppeal, RequestRound } from './dto.js';
import { quotaDaysRefusal } from './quota.js';
import { QUOTA_INCREASE_ACTIONS, quotaIncreaseRefusal } from './quotaIncrease.js';

/** The actions that fit one reason, the usual one first. */
export const ACTIONS_BY_REASON: Record<InboxReason, DeskAction[]> = {
  proofToCheck: ['proofValid', 'proofInvalid', 'askDocument'],
  spotCheck: ['receiptOk', 'withdraw', 'askDocument'],
  appeal: ['upholdAppeal', 'rejectAppeal'],
  addressFailed: ['fixAddress'],
  addressChange: ['keepAfterMove', 'refuse'],
  // AG4: a published result that would differ from the corrected home: give what an upheld appeal gives, or keep it.
  addressCorrected: ['upholdAppeal', 'keepResult'],
  carpoolPartner: ['remindPartner'],
  quota: ['allowOverQuota', 'refuseDays'],
  tieAtCutOff: ['grant', 'waitlist'],
  manualProcess: ['grant', 'refuse', 'askDocument'],
  // Cyprien 13 Dec: asked after its yearly round, the policy lets the desk decide (a joiner, someone who moved).
  lateRequest: ['waitlist', 'grant', 'refuse'],
  // JM task 2 (O6): reception or the desk books the taxi outside the tool, then enters the cost after the ride.
  taxiToBook: ['taxiBooked', 'refuse'],
  taxiCost: ['taxiDone'],
};

/** Actions that need a reason the employee reads. */
// Cyprien 13 Dec: upholding an appeal also says why (the new fact it brought); the reason is kept.
export const ACTIONS_NEEDING_REASON: DeskAction[] = ['refuse', 'proofInvalid', 'withdraw', 'rejectAppeal', 'upholdAppeal', 'refuseDays'];

/** Lines of the checklist per reason; the screen translates `inbox.check.<reason>.<n>`. */
export const CHECK_LINES: Record<InboxReason, number> = {
  proofToCheck: 3,
  spotCheck: 3,
  appeal: 3,
  addressFailed: 2,
  addressChange: 2,
  addressCorrected: 2,
  carpoolPartner: 2,
  quota: 2,
  tieAtCutOff: 2,
  manualProcess: 2,
  lateRequest: 2,
  taxiToBook: 2,
  taxiCost: 1,
};

const CHECK_FALLBACK: Record<InboxReason, string[]> = {
  proofToCheck: ['The document is readable and in the person’s name', 'It is valid on the dates asked', 'It proves what the request declares'],
  spotCheck: ['The receipt is in the person’s name', 'The pass costs at least the pass priced for the commute and covers the subsidy period', 'The pass is valid now'],
  appeal: ['What the appeal says that the decision did not know', 'Proofs attached to the appeal', 'What upholding gives for this offer (under Uphold)'],
  addressFailed: ['Where the address really is', 'Move the pin, the commute is computed again'],
  addressChange: ['Which rule the new address no longer meets', 'Keep it as it is, or refuse it (a parking space is withdrawn from today)'],
  addressCorrected: ['What the round would have given from the corrected home', 'Give what an upheld appeal gives, or keep the result'],
  carpoolPartner: ['Partners who have not answered', 'Remind them; only they can confirm'],
  quota: ['Days over the monthly quota', 'Free spaces on each day'],
  tieAtCutOff: ['The tie-breakers of the tier', 'Spaces left at the cut-off'],
  manualProcess: ['The offer’s rules', 'What the person declared'],
  lateRequest: ['Spaces the round left free', 'Where they go on the waitlist: top, ranked or end'],
  taxiToBook: ['Pick-up place, time and guest', 'Book with the taxi company, then note the company and the reference'],
  taxiCost: ['The cost on the invoice or the receipt'],
};

/**
 * The actions that fit every reason of a request, in reason order, without repeats. A quota
 * increase (P4, `kind`) is granted or refused, not decided day by day.
 */
export function expectedActions(reasons: InboxReason[], kind?: ParkingRequest['kind']): DeskAction[] {
  if (kind === 'quotaIncrease') return [...QUOTA_INCREASE_ACTIONS];
  if (kind === 'suspension') return ['grant', 'refuse', 'askDocument'];
  const out: DeskAction[] = [];
  for (const r of reasons) for (const a of ACTIONS_BY_REASON[r] ?? []) if (!out.includes(a)) out.push(a);
  return out.length ? out : ['grant', 'refuse'];
}

/** Actions a bulk decision may offer: those every picked item has. */
export function sharedActions(items: { expectedActions: DeskAction[] }[]): DeskAction[] {
  if (!items.length) return [];
  return items[0]!.expectedActions.filter((a) => items.every((i) => i.expectedActions.includes(a)));
}

const CHECK_QUOTA_INCREASE = ['How many days a month they use now, and how many they ask for', 'Why, and for how long'];

export function whatToCheck(reasons: InboxReason[], kind?: ParkingRequest['kind']): TextRef[] {
  if (kind === 'quotaIncrease') return CHECK_QUOTA_INCREASE.map((fallback, i) => ({ key: `inbox.check.quotaIncrease.${i + 1}`, fallback }));
  // P9: a long leave: the dates and why, and whether someone else should use the space meanwhile.
  if (kind === 'suspension') return ['The dates and the reason', 'Nothing else is planned on the space'].map((fallback, i) => ({ key: `inbox.check.suspension.${i + 1}`, fallback }));
  return reasons.flatMap((r) => CHECK_FALLBACK[r]?.map((fallback, i) => ({ key: `inbox.check.${r}.${i + 1}`, fallback })) ?? []);
}

export function groupsOf(reasons: InboxReason[]): InboxGroup[] {
  return (Object.keys(INBOX_GROUPS) as InboxGroup[]).filter((g) => INBOX_GROUPS[g].some((r) => reasons.includes(r)));
}

export function countGroups(items: { groups: InboxGroup[] }[]): Record<InboxGroup, number> {
  const out = Object.fromEntries(Object.keys(INBOX_GROUPS).map((g) => [g, 0])) as Record<InboxGroup, number>;
  for (const i of items) for (const g of i.groups) out[g]++;
  return out;
}

/** Why the request is here, as a key with parameters. */
export function whyText(r: ParkingRequest, fallback: string, crew?: Pick<CarpoolCrew, 'passengers'>): TextRef {
  const reason = r.inbox[0] ?? 'manualProcess';
  const params: Record<string, string | number> = {};
  // P4: a quota increase says from how many to how many, for which dates, and why.
  if (r.kind === 'quotaIncrease' && r.quotaIncrease) {
    const q = r.quotaIncrease;
    return { key: 'inbox.why.quotaIncrease', params: { current: q.currentPerMonth, asked: q.askedPerMonth, from: q.period.from, to: q.period.to, excerpt: q.reason }, fallback: `Asks ${q.askedPerMonth} days a month instead of ${q.currentPerMonth}: ${q.reason}` };
  }
  // The whole text: the desk cuts it at a word and offers "more" (R6).
  if (reason === 'appeal') params.excerpt = r.appeal?.text.trim() ?? '';
  if (reason === 'proofToCheck') params.files = r.proofs.map((p) => p.fileName).join(', ');
  if (reason === 'carpoolPartner') {
    // K2 crews (K4): invited and confirmed passengers of the driver's crew.
    const ps = crew?.passengers.filter((p) => p.state === 'confirmed' || p.state === 'invited') ?? [];
    params.confirmed = ps.filter((p) => p.state === 'confirmed').length;
    params.total = ps.length;
  }
  // P9: a long leave reads as what it asks, not as an offer the desk decides.
  if (r.kind === 'suspension' && r.suspension && reason === 'manualProcess') {
    const d = (x: string) => `${x.slice(8, 10)}.${x.slice(5, 7)}.${x.slice(0, 4)}`;
    return { key: 'inbox.why.suspension', params: { from: d(r.suspension.from), to: d(r.suspension.to), reason: r.suspension.reason }, fallback: `Long leave ${r.suspension.from} to ${r.suspension.to}: suspend the attribution` };
  }
  return { key: `inbox.why.${reason}`, params, fallback };
}

/** Rank against the cut-off, or the process, as a key. */
export function standingText(r: ParkingRequest, offer: Offer | undefined, fallback: string, place?: { tier?: number; rank: number; cutOff?: number | null; waitlist?: boolean }): TextRef {
  if (place?.waitlist) return { key: 'inbox.standing.waitlist', params: { rank: place.rank }, fallback: fallback || `waitlist ${place.rank}` };
  if (place) return { key: place.cutOff ? 'inbox.standing.tierCut' : 'inbox.standing.tier', params: { tier: place.tier ?? 0, rank: place.rank, ...(place.cutOff ? { cutOff: place.cutOff } : {}) }, fallback: fallback || `tier ${place.tier ?? 0}, rank ${place.rank}${place.cutOff ? ` (cut-off ${place.cutOff})` : ''}` };
  const kind = offer?.process === 'instant' ? 'instant' : offer?.process === 'firstCome' ? 'firstCome' : offer?.process === 'deskReview' ? 'deskReview' : 'pending';
  return { key: `inbox.standing.${kind}`, fallback: fallback || { instant: 'instant', firstCome: 'first come', deskReview: 'desk review', pending: 'pending' }[kind] };
}

/** What was asked, in one line: offer type, dates or period, car park, amount, partners. */
export function askedOf(r: ParkingRequest, offer: Offer, nameOf: (id: string) => string, amountChf?: number, crew?: Pick<CarpoolCrew, 'passengers'>): AskedSummary {
  const proofAmount = r.proofs.find((p) => p.amountChf !== undefined)?.amountChf;
  const amount = amountChf ?? proofAmount;
  return {
    offerType: offer.type,
    ...(isTemporaryOffer(offer) ? { temporary: true } : {}),
    ...(r.period ? { period: r.period } : {}),
    ...(r.dates?.length ? { dates: r.dates } : {}),
    ...(r.part ? { part: r.part } : {}),
    ...(r.slotId ? { slotId: r.slotId } : {}),
    ...(r.carParkId ? { carParkId: r.carParkId } : offer.carParkIds.length === 1 ? { carParkId: offer.carParkIds[0]! } : {}),
    ...(amount !== undefined && !(isTemporaryOffer(offer) && amount === 0) ? { amountChf: amount } : {}),
    // K4: a crew request lists its crew's passengers.
    ...(r.crewId && crew
      ? { partners: crew.passengers.filter((p) => p.state === 'invited' || p.state === 'confirmed' || p.state === 'declined').map((p) => ({ employeeId: p.employeeId, name: nameOf(p.employeeId), confirmed: p.state === 'confirmed', declined: p.state === 'declined' })) }
      : {}),
  };
}

// --- T1: decisions ------------------------------------------------------------------------------

/** The inbox reason a task verb answers; the four older decisions fit any request. */
export const REASON_OF_ACTION: Partial<Record<DeskAction, InboxReason>> = {
  proofValid: 'proofToCheck',
  proofInvalid: 'proofToCheck',
  receiptOk: 'spotCheck',
  withdraw: 'spotCheck',
  upholdAppeal: 'appeal',
  rejectAppeal: 'appeal',
  allowOverQuota: 'quota',
  refuseDays: 'quota',
  remindPartner: 'carpoolPartner',
  fixAddress: 'addressFailed',
  keepAfterMove: 'addressChange',
  keepResult: 'addressCorrected',
  taxiBooked: 'taxiToBook',
  taxiDone: 'taxiCost',
};

/**
 * Whether this action on this request needs a reason the employee reads. AG4: upholding the result of
 * an address correction needs none (the correction is the reason). The desk screen asks the same.
 */
export function reasonNeeded(action: DeskAction, r?: Pick<ParkingRequest, 'inbox'>): boolean {
  if (!ACTIONS_NEEDING_REASON.includes(action)) return false;
  return !(action === 'upholdAppeal' && r && r.inbox.includes('addressCorrected') && !r.inbox.includes('appeal'));
}

/** Why a desk action cannot apply to a request, or null when it can. Same answer in both APIs. */
export function actionRefusal(r: ParkingRequest, action: DeskAction, body: { reason?: string; days?: string[]; location?: { lat: number; lon: number }; grantedPerMonth?: number; terms?: unknown; preview?: boolean }, bookings?: Booking[]): string | null {
  if (r.status === 'cancelled' || r.status === 'expired') return `The request is ${r.status}`;
  if (reasonNeeded(action, r) && !body.reason?.trim()) return `${action} needs a reason the employee reads`;
  // P4: a quota increase is granted (all or part) or refused, once.
  const qi = quotaIncreaseRefusal(r, action, body.grantedPerMonth);
  if (qi) return qi;
  if (r.kind === 'quotaIncrease' && r.status !== 'needsCheck') return 'Already decided';
  if (r.kind === 'quotaIncrease' && (body.terms || body.preview)) return 'A quota increase takes no attribution terms';
  const needs = REASON_OF_ACTION[action];
  // AG4: upholding also answers a result to review after an address correction.
  if (action === 'upholdAppeal' && r.inbox.includes('addressCorrected')) return null;
  if (needs && !r.inbox.includes(needs)) return `${action} answers ${needs}, which this request is not waiting for`;
  if (action === 'grant' && r.status === 'granted' && !r.inbox.length) return 'Already attributed';
  // P9: a long leave is granted (the grant is suspended) or refused; nothing else applies.
  if (r.kind === 'suspension' && !['grant', 'refuse', 'askDocument'].includes(action)) return 'A long leave is attributed or refused';
  // The desk never confirms for a passenger (B2-04): the crew is granted once one passenger said yes (K2: inbox carpoolPartner until then).
  if (action === 'grant' && r.inbox.includes('carpoolPartner')) return 'Carpool partners have not confirmed yet: only they can confirm. Remind them instead.';
  if ((action === 'allowOverQuota' || action === 'refuseDays') && body.days?.some((d) => !(r.dates ?? []).includes(d))) return 'days must be days of the request';
  // R1: a day is decided once (A5-02); withdraw a granted day through Withdraw.
  if ((action === 'allowOverQuota' || action === 'refuseDays') && bookings) {
    const why = quotaDaysRefusal(r, bookings, body.days);
    if (why) return why;
  }
  if (action === 'fixAddress' && !(body.location && body.location.lat >= 45.7 && body.location.lat <= 47.9 && body.location.lon >= 5.9 && body.location.lon <= 10.6)) return 'fixAddress needs a location in Switzerland, { lat, lon }';
  return null;
}

/** Free spaces of the reserve pools (of one car park, or all) on a day: what upholding an appeal can give. */
export function reserveFree(pools: SpacePool[], grants: Grant[], on: string, carParkId?: string): { free: number; poolId?: string } {
  let free = 0;
  let poolId: string | undefined;
  for (const p of pools.filter((x) => x.category === 'reserve' && (!carParkId || x.carParkId === carParkId))) {
    const used = grants.filter((g) => g.poolId === p.id && g.from <= on && on <= (g.endedOn ?? g.to)).length;
    const left = Math.max(0, p.spaces - used);
    if (left > 0 && !poolId) poolId = p.id;
    free += left;
  }
  return poolId ? { free, poolId } : { free };
}

/** The most permits a pool holds on any day of a period (a day a permit starts is where the count can rise). */
export function peakHeld(grants: readonly Grant[], poolId: string, from: string, to: string): number {
  const inPool = grants.filter((g) => g.poolId === poolId && (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.from <= to && (g.endedOn ?? g.to) >= from && !(g.endedOn && g.endedOn < g.from));
  const days = [from, ...inPool.map((g) => g.from).filter((d) => d > from && d <= to)];
  return Math.max(0, ...days.map((d) => inPool.filter((g) => g.from <= d && d <= (g.endedOn ?? g.to)).length));
}

/**
 * Cyprien 13 Dec: a permit the desk grants by hand takes a free space, never one over capacity: its
 * pool when a space is free over the whole period, else a free reserve space of the car park, else
 * null (the desk waitlists it). Both APIs; reduced mobility included (Cyprien 14 Dec: never over capacity).
 */
export function freePermitPool(pools: readonly SpacePool[], grants: readonly Grant[], poolId: string | undefined, carParkId: string, from: string, to: string): string | null {
  const own = poolId ? pools.find((p) => p.id === poolId) : undefined;
  if (own && peakHeld(grants, own.id, from, to) < own.spaces) return own.id;
  return pools.find((p) => p.carParkId === carParkId && p.category === 'reserve' && peakHeld(grants, p.id, from, to) < p.spaces)?.id ?? null;
}

/** Where a request stands in its round: tier number (1-based) and rank against the cut-off, or its waitlist rank. */
export function placeOf(r: ParkingRequest, round: Round | undefined): { tier?: number; rank: number; cutOff?: number | null; waitlist?: boolean } | undefined {
  const p = r.placement;
  if (!p) return undefined;
  if (p.tierId === null) return { rank: p.rank, waitlist: true };
  const ti = round?.policy.tiers.findIndex((t) => t.id === p.tierId) ?? -1;
  const cut = round?.result?.tiers.find((t) => t.tierId === p.tierId)?.cutOffRank ?? null;
  return { tier: ti >= 0 ? ti + 1 : 0, rank: p.rank, cutOff: cut };
}

/** Moves a request to the top of its waitlist (an upheld appeal with no reserve space): everyone else moves down one. */
export function topOfWaitlist(r: ParkingRequest, others: ParkingRequest[], sentence: Localized): { request: ParkingRequest; shifted: ParkingRequest[] } {
  const sameQueue = (x: ParkingRequest) => x.id !== r.id && x.status === 'waitlisted' && x.placement?.tierId === null && (r.roundId ? x.roundId === r.roundId : x.offerId === r.offerId && x.carParkId === r.carParkId);
  const shifted = others.filter(sameQueue).map((x) => ({ ...x, placement: { ...x.placement!, rank: x.placement!.rank + 1 } }));
  const base = r.placement ?? { employeeId: r.employeeId, requestId: r.id, key: '–', granted: false, rank: 1, tierId: null, sentence };
  const placement = { ...base, tierId: null, rank: 1, granted: false, note: 'top of the waitlist on appeal', sentence, ...(r.placement?.tierId ? { fellFrom: [...(r.placement.fellFrom ?? []), r.placement.tierId] } : {}) };
  return { request: { ...r, status: 'waitlisted', placement }, shifted };
}

/**
 * Cyprien 13 Dec: the desk puts a request on a round's waitlist at a place it picks (a joiner, someone
 * who moved): `rank` 1 = top. The others from that place move one lower.
 */
export function placeOnWaitlist(r: ParkingRequest, others: ParkingRequest[], rank: number, sentence: Localized): { request: ParkingRequest; shifted: ParkingRequest[] } {
  const sameQueue = (x: ParkingRequest) => x.id !== r.id && x.status === 'waitlisted' && x.placement?.tierId === null && (r.roundId ? x.roundId === r.roundId : x.offerId === r.offerId && x.carParkId === r.carParkId);
  const shifted = others.filter(sameQueue).filter((x) => x.placement!.rank >= rank).map((x) => ({ ...x, placement: { ...x.placement!, rank: x.placement!.rank + 1 } }));
  const base = r.placement ?? { employeeId: r.employeeId, requestId: r.id, key: '–', granted: false, rank, tierId: null, sentence };
  return { request: { ...r, status: 'waitlisted', placement: { ...base, tierId: null, rank, granted: false, sentence } }, shifted };
}

/** The round's own waitlist with the request at its place and the others from there one lower. */
export function roundWaitlistWithAt(round: Round, at: Placement): Round {
  if (!round.result) return round;
  const rest = round.result.waitlist.filter((p) => p.requestId !== at.requestId).map((p) => (p.rank >= at.rank ? { ...p, rank: p.rank + 1 } : p));
  return { ...round, result: { ...round.result, waitlist: [...rest, at].sort((a, b) => a.rank - b.rank) } };
}

/** The round's own waitlist with the request first and the others one lower (the employee app reads this order). */
export function roundWaitlistWithTop(round: Round, top: Placement): Round {
  if (!round.result) return round;
  const rest = round.result.waitlist.filter((p) => p.requestId !== top.requestId).map((p) => ({ ...p, rank: p.rank + 1 }));
  return { ...round, result: { ...round.result, waitlist: [top, ...rest] } };
}

/** A grant still running on a day: `endedOn` is its last day when set (inclusive). */
export const grantRunsOn = (g: Pick<Grant, 'to' | 'endedOn'>, on: string) => (g.endedOn ?? g.to) >= on;

/** The Saved message of one decision, as a key: `desk.done.<action>[.<variant>]`. */
export function doneText(action: DeskAction, variant?: string, params?: Record<string, string | number>, fallback?: string): TextRef {
  return { key: `desk.done.${action}${variant ? `.${variant}` : ''}`, ...(params ? { params } : {}), fallback: fallback ?? `Saved: ${action}` };
}

/** Permit offers: a space in a car park (a grant takes a space of a pool). */
export const isPermitOffer = (o: Pick<Offer, 'type'>) => o.type === 'yearlyPermit' || o.type === 'monthlyPermit' || o.type === 'temporaryPermit';

/**
 * What upholding an appeal does here (C2): the offer's `appeal.onUphold` (X0, default by type in
 * `appealOf`), resolved against what is free now. One rule for the API, the mock and the desk card.
 * - `grant`: the offer is granted (a permit takes a space of its own pools);
 * - `subsidy`: the subsidy (or budget) of the offer is granted; on a permit offer, which has no
 *   subsidy of its own, it is the grant;
 * - `reserve`: a reserve space of the request's car park, when one is free;
 * - `waitlistTop`: first on the waitlist (`topOfWaitlist`, or `reserveSpace` with no reserve free).
 */
export type UpholdOutcome = 'grant' | 'subsidy' | 'reserve' | 'waitlistTop';

export function upholdOutcomeOf(offer: Pick<Offer, 'type' | 'appeal'>, cap?: { reserveFree: number; carParkId?: string }): UpholdOutcome {
  switch (appealOf(offer).onUphold) {
    case 'grant':
      return 'grant';
    case 'subsidy':
      return isPermitOffer(offer) ? 'grant' : 'subsidy';
    case 'topOfWaitlist':
      return 'waitlistTop';
    case 'reserveSpace':
      return cap && cap.reserveFree > 0 && cap.carParkId ? 'reserve' : 'waitlistTop';
  }
}

/** The status sentence the employee reads after an upheld appeal, per outcome. */
export function upholdSentence(outcome: UpholdOutcome, offer: Pick<Offer, 'type' | 'appeal'>, carParkName?: string): Localized {
  switch (outcome) {
    case 'grant':
      return DECIDED.grantedOnAppeal;
    case 'subsidy':
      return DECIDED.subsidyOnAppeal;
    case 'reserve':
      return carParkName ? DECIDED.reserve(carParkName) : DECIDED.grantedOnAppeal;
    case 'waitlistTop':
      // "no reserve space is free" only when a reserve space was what the offer gives.
      return appealOf(offer).onUphold === 'reserveSpace' ? DECIDED.appealTop : DECIDED.appealTopOnly;
  }
}

/** The day a request's appealable decision was published: the desk's decision, else its round placement. */
export function decidedOn(r: Pick<ParkingRequest, 'decision' | 'history'>): string | undefined {
  if (r.decision?.at) return r.decision.at.slice(0, 10);
  const e = [...r.history].reverse().find((x) => x.kind === 'decided' || x.kind === 'placed');
  return e?.at.slice(0, 10);
}

/**
 * Whether the appeal time of the offer is still open on `today` (C2): `appeal.withinDays` after the
 * decision; no limit when absent. The API, the mock and the employee app use it.
 */
export function appealStillOpen(offer: Pick<Offer, 'type' | 'appeal'>, r: Pick<ParkingRequest, 'decision' | 'history'>, today: string): boolean {
  const within = appealOf(offer).withinDays;
  if (within === undefined) return true;
  const on = decidedOn(r);
  if (!on || !/^\d{4}-\d{2}-\d{2}$/.test(on)) return true;
  const last = new Date(Date.parse(`${on}T12:00:00Z`) + within * 86_400_000).toISOString().slice(0, 10);
  return today <= last;
}

const byDeskUser = (by: string): boolean => by !== 'system' && !by.startsWith('E-');
const plusDays = (d: string, n: number): string => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Q4 (process flows, Cyprien 11 Dec): the desk's last end or move of a request's permit, while its
 * holder can still appeal it (the offer's appeal window from the day of the change). Null when the
 * offer has no appeal, the change was undone, or the person already appealed it.
 */
export function grantChangeToAppeal(r: Pick<ParkingRequest, 'id' | 'status' | 'appeal'>, grants: Grant[], offer: Pick<Offer, 'type' | 'appeal'>, today: string): GrantAppeal | null {
  if (r.status !== 'granted' || !appealOf(offer).allowed) return null;
  let best: { g: Grant; action: 'end' | 'move'; at: string } | undefined;
  for (const g of grants) {
    if (g.requestId !== r.id) continue;
    for (const c of g.changes ?? []) {
      if ((c.action !== 'end' && c.action !== 'move') || !byDeskUser(c.by)) continue;
      // The revert of an upheld appeal is not a new change to appeal.
      if (r.appeal?.decidedAt && c.at <= r.appeal.decidedAt) continue;
      // A move shows on the grant it ended and on the one it started: the appeal is against the one still running.
      if (c.action === 'move' && g.replacedBy) continue;
      if (c.action === 'end' && g.endReason !== 'withdrawn') continue;
      if (!best || c.at > best.at) best = { g, action: c.action, at: c.at };
    }
  }
  if (!best) return null;
  if (r.appeal && r.appeal.at >= best.at) return null;
  const until = plusDays(best.at.slice(0, 10), appealDaysOf(offer));
  if (today > until) return null;
  return { grantId: best.g.id, action: best.action, at: best.at, until };
}

/**
 * Where a request goes when its appeal is rejected: the decision appealed against stands. Granted
 * if it holds something; else the outcome of its last decision; else back to its open round; else
 * what the round placement says, refused without one.
 */
export function statusAfterRejectedAppeal(r: ParkingRequest, holds: boolean, roundOpen: boolean): 'granted' | 'refused' | 'waitlisted' | 'submitted' {
  if (holds) return 'granted';
  const o = r.decision?.outcome;
  if (o === 'granted' || o === 'refused' || o === 'waitlisted') return o;
  if (roundOpen) return 'submitted';
  if (r.placement) return r.placement.granted ? 'granted' : 'waitlisted';
  return 'refused';
}

/** What the person reads when an upheld appeal puts the request back in a round that has not run. */
export const BACK_IN_ROUND = {
  en: 'Appeal upheld: your request is back in the round, ranked like the others.',
  fr: 'Recours admis : votre demande revient dans le tour, classée comme les autres.',
  de: 'Einsprache gutgeheissen: Ihr Antrag ist wieder in der Runde, gereiht wie die anderen.',
  it: 'Ricorso accolto: la sua richiesta torna nel turno, classificata come le altre.',
};

/**
 * The status sentence of a desk decision (R3). It never carries the desk's reason: the reason
 * is `decision.reason`, shown once on the card as "The desk wrote: …". The API and the mock
 * use the same words.
 */
export const DECIDED = {
  granted: { en: 'Attributed by the mobility desk.', fr: 'Accordé par le bureau de la mobilité.', de: 'Vom Mobilitätsbüro bewilligt.', it: 'Concesso dall’ufficio mobilità.' },
  grantedProofOk: { en: 'Attributed: your document is checked.', fr: 'Accordé : votre justificatif est vérifié.', de: 'Bewilligt: Ihr Nachweis ist geprüft.', it: 'Concesso: il suo documento è verificato.' },
  refused: { en: 'Not attributed by the mobility desk.', fr: 'Pas accordé par le bureau de la mobilité.', de: 'Vom Mobilitätsbüro nicht bewilligt.', it: 'Non concesso dall’ufficio mobilità.' },
  withdrawn: { en: 'Withdrawn by the mobility desk.', fr: 'Retiré par le bureau de la mobilité.', de: 'Vom Mobilitätsbüro zurückgezogen.', it: 'Ritirato dall’ufficio mobilità.' },
  /** Something held, taken back from a day (R2 picks the day: today or the desk's date, never before the request). The screens write the ISO date in the page's language. */
  withdrawnOn: (on: string): Localized => ({ en: `Withdrawn on ${on}.`, fr: `Retiré le ${on}.`, de: `Zurückgezogen am ${on}.`, it: `Ritirato il ${on}.` }),
  overQuota: { en: 'Not attributed: over your monthly quota.', fr: 'Pas accordé : au-delà de votre quota mensuel.', de: 'Nicht bewilligt: über Ihrem Monatskontingent.', it: 'Non concesso: oltre la sua quota mensile.' },
  waitlisted: { en: 'On the waitlist.', fr: 'En liste d’attente.', de: 'Auf der Warteliste.', it: 'In lista d’attesa.' },
  grantedOnAppeal: { en: 'Attributed on appeal.', fr: 'Accordé sur recours.', de: 'Auf Einsprache hin bewilligt.', it: 'Concesso su ricorso.' },
  appealTop: {
    en: 'Appeal upheld: no reserve space is free, you are first on the waitlist.',
    fr: 'Recours admis : aucune place de réserve libre, vous êtes premier·ère en liste d’attente.',
    de: 'Einsprache gutgeheissen: kein Reserveplatz frei, Sie sind zuoberst auf der Warteliste.',
    it: 'Ricorso accolto: nessun posto di riserva libero, è in cima alla lista d’attesa.',
  },
  appealTopOnly: {
    en: 'Appeal upheld: you are first on the waitlist.',
    fr: 'Recours admis : vous êtes premier·ère en liste d’attente.',
    de: 'Einsprache gutgeheissen: Sie sind zuoberst auf der Warteliste.',
    it: 'Ricorso accolto: è in cima alla lista d’attesa.',
  },
  subsidyOnAppeal: { en: 'Appeal upheld: the subsidy is attributed.', fr: 'Recours admis : la subvention est accordée.', de: 'Einsprache gutgeheissen: der Beitrag wird bewilligt.', it: 'Ricorso accolto: il sussidio è concesso.' },
  reserve: (carPark: string): Localized => ({ en: `Attributed on appeal: a reserve space at ${carPark}.`, fr: `Accordé sur recours : une place de réserve à ${carPark}.`, de: `Auf Einsprache hin bewilligt: ein Reserveplatz in ${carPark}.`, it: `Concesso su ricorso: un posto di riserva a ${carPark}.` }),
  /** R6 (N-15): a proof checked after the round published, its tier fully granted: a reserve space, else first on the waitlist. */
  proofReserve: (carPark: string): Localized => ({ en: `Attributed: your document is checked, a reserve space at ${carPark}.`, fr: `Accordé : votre justificatif est vérifié, une place de réserve à ${carPark}.`, de: `Bewilligt: Ihr Nachweis ist geprüft, ein Reserveplatz in ${carPark}.`, it: `Concesso: il suo documento è verificato, un posto di riserva a ${carPark}.` }),
  proofTop: {
    en: 'Your document is checked. No reserve space is free: you are first on the waitlist.',
    fr: 'Votre justificatif est vérifié. Aucune place de réserve libre : vous êtes premier·ère en liste d’attente.',
    de: 'Ihr Nachweis ist geprüft. Kein Reserveplatz frei: Sie sind zuoberst auf der Warteliste.',
    it: 'Il suo documento è verificato. Nessun posto di riserva libero: è in cima alla lista d’attesa.',
  },
  /** R1: a quota request with some days allowed and some refused. */
  daysSome: (allowed: string[], refused: string[]): Localized => ({ en: `Attributed: ${dayList(allowed, 'en')}. Not attributed: ${dayList(refused, 'en')}.`, fr: `Accordé : ${dayList(allowed, 'fr')}. Pas accordé : ${dayList(refused, 'fr')}.`, de: `Bewilligt: ${dayList(allowed, 'de')}. Nicht bewilligt: ${dayList(refused, 'de')}.`, it: `Concesso: ${dayList(allowed, 'it')}. Non concesso: ${dayList(refused, 'it')}.` }),
  /** Cyprien 13 Dec: days the desk allowed over the quota that found no free space wait on that day's waitlist. */
  daysWaiting: (granted: string[], waiting: string[], refused: string[]): Localized => ({
    en: [granted.length ? `Attributed: ${dayList(granted, 'en')}.` : '', `On the waitlist: ${dayList(waiting, 'en')}.`, refused.length ? `Not attributed: ${dayList(refused, 'en')}.` : ''].filter(Boolean).join(' '),
    fr: [granted.length ? `Accordé : ${dayList(granted, 'fr')}.` : '', `En liste d’attente : ${dayList(waiting, 'fr')}.`, refused.length ? `Pas accordé : ${dayList(refused, 'fr')}.` : ''].filter(Boolean).join(' '),
    de: [granted.length ? `Bewilligt: ${dayList(granted, 'de')}.` : '', `Auf der Warteliste: ${dayList(waiting, 'de')}.`, refused.length ? `Nicht bewilligt: ${dayList(refused, 'de')}.` : ''].filter(Boolean).join(' '),
    it: [granted.length ? `Concesso: ${dayList(granted, 'it')}.` : '', `In lista d’attesa: ${dayList(waiting, 'it')}.`, refused.length ? `Non concesso: ${dayList(refused, 'it')}.` : ''].filter(Boolean).join(' '),
  }),
  days: (dates: string[]): Localized => ({ en: `Attributed: ${dayList(dates, 'en')}.`, fr: `Accordé : ${dayList(dates, 'fr')}.`, de: `Bewilligt: ${dayList(dates, 'de')}.`, it: `Concesso: ${dayList(dates, 'it')}.` }),
  /** The decision appealed against stands: its own sentence, else a plain one. */
  stands: (r: ParkingRequest): Localized => r.decision?.sentence ?? { en: 'The decision stands.', fr: 'La décision est maintenue.', de: 'Der Entscheid bleibt.', it: 'La decisione resta valida.' },
} satisfies Record<string, Localized | ((...a: never[]) => Localized)>;

/** Refusing something the person already holds withdraws it, dated with the day it ends (R2, A9-04) when given; anything else is not granted. */
export const refusedSentence = (r: ParkingRequest, action: DeskAction, on?: string): Localized => (action === 'withdraw' || r.status === 'granted' ? (on ? DECIDED.withdrawnOn(on) : DECIDED.withdrawn) : DECIDED.refused);


/**
 * The street, number, postcode and town of a label picked in the address search ("Rue de Bourg
 * 27, 1003 Lausanne"), sent as `DecideBody.address` / `LocationBody.address` with the pin so the
 * full address is kept (R2, B2-03; T8). Null when the label is not a street address.
 */
export function addressOfLabel(label: string | undefined): Pick<HomeAddress, 'address' | 'postcode' | 'town'> | null {
  const m = label?.trim().match(/^(.+?),\s*(\d{4})\s+(.+)$/);
  if (!m) return null;
  return { address: m[1]!.trim(), postcode: m[2]!, town: m[3]!.trim() };
}

/** U5: days in a sentence, "Fri 11 December, Mon 14 December" in the language (never ISO dates). */
export function dayList(dates: string[], lang: 'fr' | 'en' | 'de' | 'it'): string {
  // W2: the year when a day is not in the demo clock's year ("Fri 1 January 2027").
  const year = formatToday().slice(0, 4);
  const f = (d: string) => new Intl.DateTimeFormat(`${lang}-CH`, { weekday: 'short', day: 'numeric', month: 'long', ...(d.slice(0, 4) !== year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
  return dates.map((d) => (/^\d{4}-\d\d-\d\d$/.test(d) ? f(d).replace(/,/g, '') : d)).join(', ');
}

/** A request's round as its page shows it (perf H): name, status, tier names and cut-offs. */
export function requestRound(round: Round, employeeId?: string): RequestRound {
  const cut = new Map((round.result?.tiers ?? []).map((t) => [t.tierId, t.cutOffRank ?? null]));
  // R5 (N-03): the person's tie was decided by the round's seeded lottery.
  const lot = round.result?.lottery;
  const drawn = employeeId && lot?.draws.some((d) => d.employeeIds.includes(employeeId)) ? { drawn: { seed: lot.seed } } : {};
  return { id: round.id, name: round.name, status: round.status, tiers: round.policy.tiers.map((t) => ({ id: t.id, name: t.name, cutOffRank: cut.get(t.id) ?? null })), ...drawn };
}

/** Longest reason the desk writes on a decision. */
export const DECISION_REASON_MAX = 1000;

/**
 * Sim run 3 (Claire, R-01146: "audit" for client visits): the desk corrects the wording of a decided
 * request's reason. The decision (outcome, sentence, date, grants) stays; the history keeps the old
 * and the new wording. A problem in words for a 400/409, else the request to save.
 */
export function correctedReason(r: ParkingRequest, body: unknown, by: string, at: string): { problem: string; status: 400 | 409 } | { request: ParkingRequest } {
  const reason = typeof (body as { reason?: unknown } | null)?.reason === 'string' ? (body as { reason: string }).reason.trim() : '';
  if (!reason) return { problem: 'reason: the corrected wording', status: 400 };
  if (reason.length > DECISION_REASON_MAX) return { problem: `reason: at most ${DECISION_REASON_MAX} characters`, status: 400 };
  if (!r.decision || r.decision.outcome === 'needsCheck') return { problem: 'The request has no decision to correct', status: 409 };
  const was = r.decision.reason ?? '';
  if (was === reason) return { request: r };
  return {
    request: {
      ...r,
      decision: { ...r.decision, reason },
      history: [...r.history, { at, by, kind: 'note', status: r.status, text: `Reason corrected: "${was}" → "${reason}"`, say: { key: 'reasonCorrected', params: { was, now: reason } } }],
    },
  };
}
