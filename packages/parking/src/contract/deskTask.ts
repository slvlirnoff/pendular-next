/**
 * What the desk does with a request, by inbox reason (T1): the actions that fit, what to check,
 * and the one-line summary of what was asked. Pure functions shared by the parking API and the
 * fixture API so both answer the same `expectedActions`; T1 owns the buttons and texts.
 *
 * Texts are i18n keys (`TextRef`), translated by the screen:
 *   inbox.why.<reason>          params per reason, see `whyText`
 *   inbox.check.<reason>.<n>    one line of the checklist, n from 1
 *   inbox.standing.<kind>       tier | waitlist | instant | firstCome | deskReview | pending
 *   prepublish.<kind>           openAppeal | carpoolPending | proofToCheck | lateRequest
 */
import type { DeskAction, InboxGroup, InboxReason, Offer, ParkingRequest, TextRef } from '../types.js';
import { INBOX_GROUPS } from '../types.js';
import type { AskedSummary } from './dto.js';

/** The actions that fit one reason, the usual one first. */
export const ACTIONS_BY_REASON: Record<InboxReason, DeskAction[]> = {
  proofToCheck: ['proofValid', 'proofInvalid', 'askDocument'],
  spotCheck: ['receiptOk', 'withdraw', 'askDocument'],
  appeal: ['upholdAppeal', 'rejectAppeal'],
  addressFailed: ['fixAddress'],
  carpoolPartner: ['remindPartner'],
  quota: ['allowOverQuota', 'refuseDays'],
  tieAtCutOff: ['grant', 'waitlist'],
  manualProcess: ['grant', 'refuse', 'askDocument'],
};

/** Actions that need a reason the employee reads. */
export const ACTIONS_NEEDING_REASON: DeskAction[] = ['refuse', 'proofInvalid', 'withdraw', 'rejectAppeal', 'refuseDays'];

/** Lines of the checklist per reason; the screen translates `inbox.check.<reason>.<n>`. */
export const CHECK_LINES: Record<InboxReason, number> = {
  proofToCheck: 3,
  spotCheck: 3,
  appeal: 3,
  addressFailed: 2,
  carpoolPartner: 2,
  quota: 2,
  tieAtCutOff: 2,
  manualProcess: 2,
};

const CHECK_FALLBACK: Record<InboxReason, string[]> = {
  proofToCheck: ['The document is readable and in the person’s name', 'It is valid on the dates asked', 'It proves what the request declares'],
  spotCheck: ['The receipt is in the person’s name', 'Amount and period match the subsidy paid', 'The pass is valid now'],
  appeal: ['What the appeal says that the decision did not know', 'Proofs attached to the appeal', 'Free reserve spaces, else the waitlist'],
  addressFailed: ['Where the address really is', 'Move the pin, the commute is computed again'],
  carpoolPartner: ['Partners who have not answered', 'Remind them; only they can confirm'],
  quota: ['Days over the monthly quota', 'Free spaces on each day'],
  tieAtCutOff: ['The tie-breakers of the tier', 'Spaces left at the cut-off'],
  manualProcess: ['The offer’s rules', 'What the person declared'],
};

/** The actions that fit every reason of a request, in reason order, without repeats. */
export function expectedActions(reasons: InboxReason[]): DeskAction[] {
  const out: DeskAction[] = [];
  for (const r of reasons) for (const a of ACTIONS_BY_REASON[r] ?? []) if (!out.includes(a)) out.push(a);
  return out.length ? out : ['grant', 'refuse'];
}

/** Actions a bulk decision may offer: those every picked item has. */
export function sharedActions(items: { expectedActions: DeskAction[] }[]): DeskAction[] {
  if (!items.length) return [];
  return items[0]!.expectedActions.filter((a) => items.every((i) => i.expectedActions.includes(a)));
}

export function whatToCheck(reasons: InboxReason[]): TextRef[] {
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
export function whyText(r: ParkingRequest, fallback: string): TextRef {
  const reason = r.inbox[0] ?? 'manualProcess';
  const params: Record<string, string | number> = {};
  if (reason === 'appeal') params.excerpt = r.appeal?.text.slice(0, 110) ?? '';
  if (reason === 'proofToCheck') params.files = r.proofs.map((p) => p.fileName).join(', ');
  if (reason === 'carpoolPartner') {
    params.confirmed = r.carpool?.partners.filter((p) => p.confirmed).length ?? 0;
    params.total = r.carpool?.partners.length ?? 0;
  }
  return { key: `inbox.why.${reason}`, params, fallback };
}

/** Rank against the cut-off, or the process, as a key. */
export function standingText(r: ParkingRequest, offer: Offer | undefined, fallback: string, place?: { tier?: number; rank: number; cutOff?: number | null; waitlist?: boolean }): TextRef {
  if (place) return place.waitlist ? { key: 'inbox.standing.waitlist', params: { rank: place.rank }, fallback } : { key: 'inbox.standing.tier', params: { tier: place.tier ?? 0, rank: place.rank, ...(place.cutOff ? { cutOff: place.cutOff } : {}) }, fallback };
  const kind = offer?.process === 'instant' ? 'instant' : offer?.process === 'firstCome' ? 'firstCome' : offer?.process === 'deskReview' ? 'deskReview' : 'pending';
  return { key: `inbox.standing.${kind}`, fallback };
}

/** What was asked, in one line: offer type, dates or period, car park, amount, partners. */
export function askedOf(r: ParkingRequest, offer: Offer, nameOf: (id: string) => string, amountChf?: number): AskedSummary {
  const proofAmount = r.proofs.find((p) => p.amountChf !== undefined)?.amountChf;
  const amount = amountChf ?? proofAmount;
  return {
    offerType: offer.type,
    ...(r.period ? { period: r.period } : {}),
    ...(r.dates?.length ? { dates: r.dates } : {}),
    ...(r.part ? { part: r.part } : {}),
    ...(r.slotId ? { slotId: r.slotId } : {}),
    ...(r.carParkId ? { carParkId: r.carParkId } : offer.carParkIds.length === 1 ? { carParkId: offer.carParkIds[0]! } : {}),
    ...(amount !== undefined ? { amountChf: amount } : {}),
    ...(r.carpool ? { partners: r.carpool.partners.map((p) => ({ employeeId: p.employeeId, name: nameOf(p.employeeId), confirmed: p.confirmed, declined: !!p.declinedAt })) } : {}),
  };
}
