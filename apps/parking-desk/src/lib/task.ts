/**
 * The desk's task logic (T1), without React: translating the API's text keys, the one-line
 * summary of what was asked, which actions a page or a bulk bar offers, the hint on each button,
 * and the order of the evidence cards per reason.
 */
import { appealOf, type DeskAction, type InboxReason, type Lang, type Offer, type TextRef } from '@pareto/parking';
import { BACK_IN_ROUND, reasonNeeded, DECIDED, sharedActions, upholdOutcomeOf, upholdSentence, type AskedSummary, type DeskTask, type InboxItem, type RequestDetail } from '@pareto/parking/contract';
import type { T } from '@pareto/parking-ui';
import { fmtDate, fmtPeriod } from './format.js';

/** A key from the API in the page's language; its English fallback when the desk has no words for it. */
export function tr(t: T, ref: TextRef | undefined): string {
  if (!ref) return '';
  const s = t(ref.key, ref.params);
  return s === ref.key ? (ref.fallback ?? ref.key) : s;
}

/** The older four decisions, behind "Other decision". */
export const OTHER_DECISIONS: DeskAction[] = ['grant', 'refuse', 'waitlist', 'askDocument'];

export const needsReason = (a: DeskAction, r?: Pick<RequestDetail['request'], 'inbox'>) => reasonNeeded(a, r);

/** Decisions that ask "Are you sure?" with what follows before they are sent (R5: both appeal outcomes). */
export const CONFIRM_ACTIONS: DeskAction[] = ['upholdAppeal', 'rejectAppeal'];
export const needsConfirm = (a: DeskAction) => CONFIRM_ACTIONS.includes(a);

/** Actions that take something only a single page can give (a pin, days picked one by one). */
const SINGLE_ONLY: DeskAction[] = ['fixAddress'];

/** What the bulk bar offers: the actions every picked item expects, minus those that need a single page. */
export function bulkActions(items: Pick<InboxItem, 'expectedActions'>[]): DeskAction[] {
  return sharedActions(items).filter((a) => !SINGLE_ONLY.includes(a));
}

/** "Yearly permit · 1 Jan – 31 Dec 2027 · Lausanne HQ garage · CHF 1,200" in the page's words. */
export function askedLine(a: AskedSummary, t: T, lang: Lang, carParkName: (id: string) => string, chf: (n: number) => string): string {
  const parts: string[] = [a.temporary ? t('d.b8.offerType.temporary') : t(`d.offerType.${a.offerType}`)];
  if (a.period) parts.push(fmtPeriod(a.period.from, a.period.to, lang));
  if (a.dates?.length) parts.push(a.dates.map((d) => fmtDate(d, lang)).join(', ') + (a.part && a.part !== 'full' ? ` (${t(`d.part.${a.part}`)})` : ''));
  if (a.carParkId) parts.push(carParkName(a.carParkId));
  if (a.amountChf !== undefined) parts.push(chf(a.amountChf));
  if (a.partners?.length) parts.push(t('d.task.with', { names: a.partners.map((p) => `${p.name}${p.confirmed ? ' ✓' : p.declined ? ' ✗' : ''}`).join(', ') }));
  return parts.join(' · ');
}

/** Days until due: highlighted from two days ahead, and when late. */
export function dueState(dueOn: string | undefined, today: string): 'late' | 'soon' | null {
  if (!dueOn) return null;
  const days = Math.round((Date.parse(`${dueOn}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  return days < 0 ? 'late' : days <= 2 ? 'soon' : null;
}

/** The context that changes what a button does: in an open round, permit offer, appeal capacity. */
export interface ActionContext {
  inOpenRound: boolean;
  permitOffer: boolean;
  task?: Pick<DeskTask, 'appealCapacity' | 'asked'>;
  carParkName?: string;
  /** The offer asked for: what upholding an appeal gives follows it (C2). */
  offer?: Pick<Offer, 'type' | 'appeal'>;
  /** Q4: the appeal is against the desk ending or moving the permit. */
  grantAppeal?: boolean;
}

/** The line under a button that says what it does here (a key and its params). */
export function actionHint(a: DeskAction, c: ActionContext): { key: string; params?: Record<string, string | number> } | null {
  switch (a) {
    case 'proofValid':
      return { key: c.inOpenRound ? 'd.actHint.proofValid.round' : c.permitOffer ? 'd.actHint.proofValid.decide' : 'd.actHint.proofValid.grant' };
    case 'proofInvalid':
      return { key: c.inOpenRound ? 'd.actHint.proofInvalid.round' : 'd.actHint.proofInvalid.refuse' };
    case 'upholdAppeal': {
      if (c.grantAppeal) return { key: 'd.actHint.upholdAppeal.revert' };
      // Before the round runs, upholding puts the request back in it (as the API).
      if (c.inOpenRound) return { key: 'd.actHint.upholdAppeal.round' };
      // C2: the outcome follows the offer (Offer.appeal.onUphold), resolved against free reserve spaces.
      const cap = c.task?.appealCapacity;
      const outcome = c.offer ? upholdOutcomeOf(c.offer, cap) : c.permitOffer ? (cap && cap.reserveFree > 0 ? 'reserve' : 'waitlistTop') : 'grant';
      if (outcome === 'grant') return { key: 'd.actHint.upholdAppeal.grant' };
      if (outcome === 'subsidy') return { key: 'd.actHint.upholdAppeal.subsidy' };
      if (outcome === 'reserve' && cap) return { key: 'd.actHint.upholdAppeal.reserve', params: { n: cap.reserveFree, carPark: c.carParkName ?? cap.carParkId ?? '' } };
      const onlyTop = !!c.offer && appealOf(c.offer).onUphold === 'topOfWaitlist';
      return { key: onlyTop ? 'd.actHint.upholdAppeal.waitlistTop' : 'd.actHint.upholdAppeal.waitlist', params: { n: (cap?.waitlistLength ?? 0) + 1 } };
    }
    case 'remindPartner': {
      const waiting = c.task?.asked.partners?.filter((p) => !p.confirmed && !p.declined) ?? [];
      return { key: 'd.actHint.remindPartner', params: { names: waiting.map((p) => p.name).join(', ') } };
    }
    case 'receiptOk':
    case 'withdraw':
    case 'rejectAppeal':
    case 'allowOverQuota':
    case 'refuseDays':
    case 'fixAddress':
    case 'keepAfterMove':
    case 'keepResult':
    case 'askDocument':
    case 'grant':
    case 'refuse':
    case 'waitlist':
    case 'taxiBooked':
    case 'taxiDone':
      return { key: `d.actHint.${a}` };
  }
}

/** Evidence cards of A2, most useful first for the reason (a bike invoice does not start with the commute table). */
export type CardId = 'proofs' | 'appeal' | 'placement' | 'evidence' | 'pareto' | 'paths';
export function cardOrder(reason: InboxReason | undefined): CardId[] {
  switch (reason) {
    case 'appeal':
      return ['appeal', 'placement', 'evidence', 'paths', 'pareto', 'proofs'];
    case 'proofToCheck':
    case 'spotCheck':
      return ['proofs', 'placement', 'evidence', 'pareto', 'paths'];
    case 'carpoolPartner':
      return ['proofs', 'evidence', 'pareto', 'paths'];
    case 'tieAtCutOff':
      return ['placement', 'evidence', 'pareto', 'paths', 'proofs'];
    case 'quota':
      return ['evidence', 'paths', 'proofs', 'pareto'];
    default:
      return ['evidence', 'pareto', 'paths', 'placement', 'proofs', 'appeal'];
  }
}

/**
 * The status sentence the employee will read after an appeal decision: the same DECIDED words
 * the API writes (R3), so the confirm (R5, A1-09) shows exactly what follows.
 */
export function appealSentence(a: DeskAction, d: Pick<RequestDetail, 'request' | 'offer'>, reserveFree: number, carParkName?: string, carParkId?: string, inOpenRound = false) {
  if (a === 'rejectAppeal') return DECIDED.stands(d.request);
  // Before the round runs, upholding puts the request back in it (as the API).
  if (inOpenRound && !d.request.appeal?.grant) return BACK_IN_ROUND;
  const outcome = upholdOutcomeOf(d.offer, { reserveFree, ...(carParkId ?? carParkName ? { carParkId: carParkId ?? carParkName } : {}) });
  return upholdSentence(outcome, d.offer, carParkName);
}

/**
 * Sim run 5 (T-001, Claire: "Enregistré" but the status still read "À vérifier"): what A2 shows right
 * after a decision. The decide answer carries the request as saved; until the page's reload lands
 * (the data is still the object the decision was taken on), the request is the saved one, so the
 * status chip, the steps and the "Status now" line agree with the decision at once.
 */
export interface SavedDecision {
  id: string;
  lines: string[];
  /** The request as the decide answer returned it. */
  request?: RequestDetail['request'];
  /** The page data the decision was taken on. */
  base?: RequestDetail;
}

export function shownDetail(data: RequestDetail, saved: SavedDecision | null): RequestDetail {
  if (!saved?.request || saved.id !== data.request.id || saved.base !== data) return data;
  return { ...data, request: saved.request };
}
