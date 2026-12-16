/**
 * P4 (X0, Cyprien Q1): an employee asks for a higher monthly quota for a period; the desk grants
 * it (possibly less than asked) or refuses it. A granted increase raises `perMonth` for every month
 * its period touches, for the quota it names (the offer's own, or the shared group's). Shared by the
 * parking API and the fixture API so both check, decide and count the same way.
 *
 * The request: `kind: 'quotaIncrease'`, the quota's offer as `offerId`, inbox reason `quota`,
 * decided with `grant` (optional `DecideBody.grantedPerMonth`) or `refuse` (reason required).
 */
import type { CompanyConfig, DeskAction, EmployeeId, IsoDate, IsoMonth, Localized, Offer, ParkingRequest } from '../types.js';
import { quotaRuleOf } from '../config.js';
import { addDays } from '../engine/dates.js';
import type { QuotaIncreaseBody, QuotaStatus } from './dto.js';

/** The longest period one increase may cover. */
export const QUOTA_INCREASE_MAX_DAYS = 366;
/** The desk answers within this many days (the request's `dueOn`). */
export const QUOTA_INCREASE_DUE_DAYS = 3;
/** The desk verbs of a quota increase: grant (all or part) or refuse. */
export const QUOTA_INCREASE_ACTIONS: DeskAction[] = ['grant', 'refuse'];

export const isQuotaIncrease = (r: Pick<ParkingRequest, 'kind'>): boolean => r.kind === 'quotaIncrease';

/** The quota an increase applies to: the group id when the offer shares one, else the offer id. */
export function increaseKey(r: Pick<ParkingRequest, 'offerId' | 'quotaIncrease'>): string {
  return r.quotaIncrease?.groupId ?? r.quotaIncrease?.offerId ?? r.offerId;
}

const monthsOverlap = (period: { from: IsoDate; to: IsoDate }, month: IsoMonth) => period.from.slice(0, 7) <= month && month <= period.to.slice(0, 7);

/** The granted increase running in a month for one quota, the highest when several overlap. */
export function increaseFor(requests: ParkingRequest[], employeeId: EmployeeId, countKey: string, month: IsoMonth): QuotaStatus['increase'] | undefined {
  let best: QuotaStatus['increase'] | undefined;
  for (const r of requests) {
    if (r.employeeId !== employeeId || !isQuotaIncrease(r) || r.status !== 'granted' || !r.quotaIncrease) continue;
    if (increaseKey(r) !== countKey || !monthsOverlap(r.quotaIncrease.period, month)) continue;
    const perMonth = r.quotaIncrease.grantedPerMonth ?? r.quotaIncrease.askedPerMonth;
    if (!best || perMonth > best.perMonth) best = { perMonth, until: r.quotaIncrease.period.to, requestId: r.id };
  }
  return best;
}

/** `perMonth` with a granted increase: never below the plain quota. */
export function withIncrease(perMonth: number | null, increase: QuotaStatus['increase'] | undefined): number | null {
  if (perMonth === null || !increase) return perMonth;
  return Math.max(perMonth, increase.perMonth);
}

/** The offer and quota key an increase body names, or why it cannot be asked. */
export function quotaIncreaseTarget(body: Pick<QuotaIncreaseBody, 'offerId' | 'groupId'>, offers: Offer[], config: Pick<CompanyConfig, 'quotaGroups'> | null): { offer: Offer; countKey: string; groupId?: string } | { problem: string } {
  if (!body.offerId && !body.groupId) return { problem: 'offerId or groupId is required' };
  const offer = body.offerId ? offers.find((o) => o.id === body.offerId) : offers.find((o) => quotaRuleOf(o, config).countKey === body.groupId && o.quota);
  if (!offer) return { problem: `No offer with this quota (${body.offerId ?? body.groupId})` };
  const rule = quotaRuleOf(offer, config);
  if (body.groupId && rule.countKey !== body.groupId) return { problem: `${offer.id} does not count under ${body.groupId}` };
  if (rule.perMonth === null) return { problem: 'This offer has no monthly quota' };
  return { offer, countKey: rule.countKey, ...(rule.countKey !== offer.id ? { groupId: rule.countKey } : {}) };
}

/** Why an increase body cannot be sent, or null. `current` = the person's quota now (with any increase). */
export function quotaIncreaseProblem(body: QuotaIncreaseBody, current: number, today: IsoDate, open: ParkingRequest[], countKey: string): string | null {
  const n = body.askedPerMonth;
  if (!Number.isInteger(n) || n < 1 || n > 31) return 'askedPerMonth is a whole number of days, 1 to 31';
  if (n <= current) return `askedPerMonth must be more than your quota now (${current})`;
  const p = body.period;
  if (!p || !/^\d{4}-\d{2}-\d{2}$/.test(p.from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(p.to ?? '')) return 'period { from, to } is required';
  if (p.to < p.from) return 'period.to is before period.from';
  if (p.to < today) return 'The period is over';
  if (p.to > addDays(p.from, QUOTA_INCREASE_MAX_DAYS - 1)) return `At most ${QUOTA_INCREASE_MAX_DAYS} days`;
  if (!body.reason?.trim()) return 'Say why you need more days';
  if (open.some((r) => isQuotaIncrease(r) && (r.status === 'needsCheck' || r.status === 'submitted') && increaseKey(r) === countKey)) return 'You already asked for more days; the desk has not answered yet';
  return null;
}

/** A new increase request, waiting for the desk. */
export function quotaIncreaseRequest(id: string, employeeId: EmployeeId, body: QuotaIncreaseBody, target: { offer: Offer; groupId?: string }, current: number, now: string, today: IsoDate): ParkingRequest {
  const from = body.period.from < today ? today : body.period.from;
  const qi = { offerId: target.offer.id, ...(target.groupId ? { groupId: target.groupId } : {}), currentPerMonth: current, askedPerMonth: body.askedPerMonth, period: { from, to: body.period.to }, reason: body.reason.trim() };
  return {
    id,
    employeeId,
    offerId: target.offer.id,
    kind: 'quotaIncrease',
    quotaIncrease: qi,
    status: 'needsCheck',
    createdAt: now,
    period: qi.period,
    declared: {},
    proofs: [],
    inbox: ['quota'],
    dueOn: addDays(today, QUOTA_INCREASE_DUE_DAYS),
    history: [{ at: now, by: employeeId, kind: 'submitted', status: 'submitted', text: `Asked for ${qi.askedPerMonth} days a month instead of ${current}, ${from} to ${qi.period.to}` }],
    decision: { at: now, by: 'system', outcome: 'needsCheck', sentence: QUOTA_SENTENCES.asked(qi.askedPerMonth) },
  };
}

/** Why the desk cannot decide an increase this way, or null. */
export function quotaIncreaseRefusal(r: ParkingRequest, action: DeskAction, grantedPerMonth?: number): string | null {
  if (!isQuotaIncrease(r)) return grantedPerMonth !== undefined ? 'grantedPerMonth is only for a quota increase' : null;
  if (!QUOTA_INCREASE_ACTIONS.includes(action)) return `A quota increase is attributed or refused, not ${action}`;
  if (action === 'grant' && grantedPerMonth !== undefined) {
    const qi = r.quotaIncrease!;
    if (!Number.isInteger(grantedPerMonth) || grantedPerMonth <= qi.currentPerMonth || grantedPerMonth > qi.askedPerMonth) return `grantedPerMonth is between ${qi.currentPerMonth + 1} and ${qi.askedPerMonth}`;
  }
  return null;
}

/** The request once the desk granted it: no grant or booking, only the new quota. */
export function grantedIncrease(r: ParkingRequest, by: string, now: string, grantedPerMonth: number | undefined, reason?: string, left?: { month: IsoMonth; used: number }): ParkingRequest {
  const qi = r.quotaIncrease!;
  const n = grantedPerMonth ?? qi.askedPerMonth;
  // U10: say how many days are left this month after the increase (days already allowed over the
  // quota count, so a +1 can leave none).
  const sentence = QUOTA_SENTENCES.granted(n, qi.period.to);
  const tail = left ? QUOTA_SENTENCES.left(Math.max(0, n - left.used), left.month) : undefined;
  const part = n < qi.askedPerMonth;
  return {
    ...r,
    status: 'granted',
    inbox: [],
    quotaIncrease: { ...qi, ...(part ? { grantedPerMonth: n } : {}) },
    decision: { at: now, by, outcome: 'granted', ...(reason ? { reason } : {}), sentence: tail ? joinLocalized(sentence, tail) : sentence },
    history: [...r.history, { at: now, by, kind: 'decided', action: 'grant', status: 'granted', text: `${n} days a month until ${qi.period.to}${reason ? `: ${reason}` : ''}` }],
  };
}

/** U5: "31 December 2026" in the language (the sentence's dates were the third format on screen). */
const joinLocalized = (a: Localized, b: Localized): Localized => ({ fr: `${a.fr} ${b.fr}`, en: `${a.en} ${b.en}`, de: `${a.de} ${b.de}`, it: `${a.it} ${b.it}` });
const longDay = (d: IsoDate, lang: 'fr' | 'en' | 'de' | 'it') => new Intl.DateTimeFormat(`${lang}-CH`, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));

export const QUOTA_SENTENCES = {
  asked: (n: number): Localized => ({
    fr: `Vous demandez ${n} jours par mois : le bureau de la mobilité décide.`,
    en: `You asked for ${n} days a month: the mobility desk decides.`,
    de: `Sie beantragen ${n} Tage pro Monat: Das Mobilitätsbüro entscheidet.`,
    it: `Ha chiesto ${n} giorni al mese: decide l’ufficio mobilità.`,
  }),
  granted: (n: number, to: IsoDate): Localized => ({
    fr: `Accordé : ${n} jours par mois jusqu’au ${longDay(to, 'fr')}.`,
    en: `Attributed: ${n} days a month until ${longDay(to, 'en')}.`,
    de: `Bewilligt: ${n} Tage pro Monat bis ${longDay(to, 'de')}.`,
    it: `Concesso: ${n} giorni al mese fino al ${longDay(to, 'it')}.`,
  }),
  /** U10: "1 day left to book in December." / "No day left to book in December: …" */
  left: (n: number, month: IsoMonth): Localized => {
    const m = (lang: 'fr' | 'en' | 'de' | 'it') => new Intl.DateTimeFormat(`${lang}-CH`, { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`));
    if (n === 0)
      return {
        fr: `Plus aucun jour à réserver en ${m('fr')} : les jours déjà accordés au-delà du quota comptent.`,
        en: `No day left to book in ${m('en')}: days already allowed above the quota count.`,
        de: `Im ${m('de')} bleibt kein Tag zu buchen: bereits über das Kontingent bewilligte Tage zählen mit.`,
        it: `Nessun giorno da prenotare a ${m('it')}: contano i giorni già concessi oltre la quota.`,
      };
    return {
      fr: `${n} ${n === 1 ? 'jour' : 'jours'} à réserver en ${m('fr')}.`,
      en: `${n} ${n === 1 ? 'day' : 'days'} left to book in ${m('en')}.`,
      de: `Im ${m('de')} ${n === 1 ? 'bleibt 1 Tag' : `bleiben ${n} Tage`} zu buchen.`,
      it: `${n} ${n === 1 ? 'giorno' : 'giorni'} da prenotare a ${m('it')}.`,
    };
  },
  refused: (n: number): Localized => ({
    fr: `Refusé : votre quota reste de ${n} jours par mois.`,
    en: `Refused: your quota stays at ${n} days a month.`,
    de: `Abgelehnt: Ihr Kontingent bleibt bei ${n} Tagen pro Monat.`,
    it: `Rifiutato: la sua quota resta di ${n} giorni al mese.`,
  }),
};
