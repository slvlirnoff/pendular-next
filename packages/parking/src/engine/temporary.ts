/**
 * B6 (Y3, Cyprien 10 Dec Q4): temporary parking (a medical certificate). The offer sets the longest
 * stay (`Offer.maxStayDays`, demo 90 days); the person picks From and Until; the desk checks the
 * certificate covers those dates; the grant ends on Until, with a reminder five days before and an
 * "extend" ask (a new request for the days after, `ParkingRequest.extendsGrantId`).
 */
import type { Grant, IsoDate, IsoDateTime, Lang, Offer, ParkingRequest, Proof, SpacePool } from '../types.js';
import { addDays, daysBetween } from './dates.js';
import { L, each } from './text.js';
import { fmtDate } from '../format.js';

/** Days before the end the holder is reminded. */
export const END_REMINDER_DAYS = 5;

/** An offer with a longest stay: the person picks From and Until. */
export const isTemporaryOffer = (o: Pick<Offer, 'maxStayDays'>): boolean => typeof o.maxStayDays === 'number' && o.maxStayDays > 0;

/** Days from `from` to `to`, both counted. */
export const stayDays = (p: { from: IsoDate; to: IsoDate }): number => daysBetween(p.from, p.to) + 1;

/** The last Until a stay from `from` may ask. */
export const latestUntil = (o: Pick<Offer, 'maxStayDays'>, from: IsoDate): IsoDate => addDays(from, (o.maxStayDays ?? 1) - 1);

export type StayProblem = 'noDates' | 'startPast' | 'untilBeforeFrom' | 'tooLong';

/** What is wrong with a stay asked (null when it fits): dates set, from today, Until after From, not over the longest stay. */
export function stayProblem(o: Pick<Offer, 'maxStayDays'>, period: { from: IsoDate; to: IsoDate } | undefined, today: IsoDate): StayProblem | null {
  if (!period?.from || !period.to) return 'noDates';
  if (period.from < today) return 'startPast';
  if (period.to < period.from) return 'untilBeforeFrom';
  if (isTemporaryOffer(o) && stayDays(period) > o.maxStayDays!) return 'tooLong';
  return null;
}

/** The API's sentence for a stay problem (English, as other 400s; screens show their own words). */
export function stayProblemText(p: StayProblem, o: Pick<Offer, 'maxStayDays'>): string {
  switch (p) {
    case 'noDates':
      return 'Pick From and Until';
    case 'startPast':
      return 'From is today at the earliest';
    case 'untilBeforeFrom':
      return 'Until is on or after From';
    case 'tooLong':
      return `The longest stay is ${o.maxStayDays} days`;
  }
}

/** The certificate of a request: a medical certificate, else any document with the dates it covers. */
export const certificateOf = (proofs: Pick<Proof, 'kind' | 'coversPeriod' | 'ok'>[]) => proofs.find((p) => p.kind === 'medicalCertificate') ?? proofs.find((p) => p.coversPeriod);

/**
 * Y3: whether the certificate covers the stay asked. `unknown` until the desk (or the person) wrote
 * the dates the certificate covers; `partial` names the days it leaves out.
 */
export function certificateCover(
  proofs: Pick<Proof, 'kind' | 'coversPeriod' | 'ok'>[],
  period: { from: IsoDate; to: IsoDate } | undefined,
): { state: 'none' | 'unknown' | 'covers' | 'partial'; covers?: { from: IsoDate; to: IsoDate }; uncovered?: { from: IsoDate; to: IsoDate }[] } {
  const cert = certificateOf(proofs);
  if (!cert) return { state: 'none' };
  if (!cert.coversPeriod || !period) return { state: 'unknown' };
  const c = cert.coversPeriod;
  const out: { from: IsoDate; to: IsoDate }[] = [];
  if (period.from < c.from) out.push({ from: period.from, to: addDays(c.from, -1) < period.to ? addDays(c.from, -1) : period.to });
  if (period.to > c.to) out.push({ from: addDays(c.to, 1) > period.from ? addDays(c.to, 1) : period.from, to: period.to });
  return out.length ? { state: 'partial', covers: c, uncovered: out } : { state: 'covers', covers: c };
}

/**
 * R1 (D-16): the dates the desk grants by default: the stay asked, cut to what the certificate covers
 * when it covers less (null when the certificate covers none of it).
 */
export function certifiedPeriod(
  proofs: Pick<Proof, 'kind' | 'coversPeriod' | 'ok'>[],
  period: { from: IsoDate; to: IsoDate },
): { from: IsoDate; to: IsoDate; cut: boolean } | null {
  const c = certificateCover(proofs, period);
  if (c.state !== 'partial' || !c.covers) return { ...period, cut: false };
  const from = period.from > c.covers.from ? period.from : c.covers.from;
  const to = period.to < c.covers.to ? period.to : c.covers.to;
  return from <= to ? { from, to, cut: true } : null;
}

/** Grants of temporary offers ending within five days that have not had their reminder. */
export function endRemindersDue(grants: Grant[], offers: Pick<Offer, 'id' | 'maxStayDays'>[], today: IsoDate): Grant[] {
  const temp = new Set(offers.filter(isTemporaryOffer).map((o) => o.id));
  return grants.filter((g) => {
    if (!temp.has(g.offerId) || g.endReminderAt || g.endedOn) return false;
    const left = daysBetween(today, g.to);
    return left >= 0 && left <= END_REMINDER_DAYS;
  });
}

/** The first day an extension of a grant starts: the day after it ends. */
export const extensionStart = (g: Pick<Grant, 'to' | 'endedOn'>): IsoDate => addDays(g.endedOn ?? g.to, 1);

/** Why an extension cannot be asked for this grant (null when it can). */
export function extensionProblem(g: Pick<Grant, 'employeeId' | 'offerId' | 'endedOn' | 'to'> | undefined, employeeId: string, offerId: string, today: IsoDate): string | null {
  if (!g || g.employeeId !== employeeId) return 'No such attribution of yours';
  if (g.offerId !== offerId) return 'The extension is for the same offer as the attribution';
  if (g.endedOn && g.endedOn < g.to) return 'This attribution has ended';
  if (g.to < addDays(today, -1)) return 'This attribution has ended';
  return null;
}

/**
 * B8 (B6 review): the first day after the old Until on which the grant's pool has no space left for
 * it (the other permits held that day fill it), or null when the space stays free to the new Until.
 */
export function extensionClash(g: Pick<Grant, 'id' | 'poolId' | 'to' | 'endedOn'>, until: IsoDate, grants: readonly Grant[], pools: readonly Pick<SpacePool, 'id' | 'spaces'>[]): IsoDate | null {
  const pool = g.poolId ? pools.find((p) => p.id === g.poolId) : undefined;
  if (!pool) return null;
  const others = grants.filter((x) => x.id !== g.id && x.poolId === pool.id && (x.kind === 'permit' || x.kind === 'carpoolPermit'));
  for (let d = extensionStart(g); d <= until; d = addDays(d, 1)) {
    const held = new Set(others.filter((x) => x.from <= d && (x.endedOn ?? x.to) >= d).map((x) => (x.crew?.length ? [...x.crew].sort().join('+') : x.id)));
    if (held.size >= pool.spaces) return d;
  }
  return null;
}

/**
 * The grant once its extension is granted: the same space, `to` moved to the extension's Until,
 * the reminder cleared, and one change in its history.
 */
export function extendedGrant(g: Grant, r: Pick<ParkingRequest, 'id' | 'period'>, now: IsoDateTime, by: string): Grant {
  const to = r.period!.to;
  const { endReminderAt: _r, ...rest } = g;
  return {
    ...rest,
    to,
    changes: [...(g.changes ?? []), { at: now, by, action: 'terms', from: extensionStart(g), text: { key: 'grant.change.extended', params: { to, requestId: r.id }, fallback: `Extended to ${to}.` }, before: { to: g.to } }],
  };
}

/** The reminder five days before the end (P5 news), in the person's words: no greeting, dates in words. */
export function endReminderNews(g: Pick<Grant, 'id' | 'employeeId' | 'requestId' | 'to'>) {
  const d = (l: Lang) => fmtDate(g.to, l, { weekday: 'short', year: true }).replace(/,/g, '');
  return {
    employeeId: g.employeeId,
    kind: 'reminder' as const,
    // Sent by the tool on a date, not by the desk (B4 senderOf).
    from: 'pendular' as const,
    title: L('Votre parking temporaire se termine', 'Your temporary parking ends', 'Ihr befristetes Parkieren endet', 'Il suo parcheggio temporaneo termina'),
    body: each((l) =>
      ({
        fr: `Votre place s’arrête après le ${d(l)}. Pour la garder plus longtemps, demandez une prolongation avec un nouveau certificat (Prestations).`,
        en: `Your space stops after ${d(l)}. To keep it longer, ask to extend it with a new certificate (Benefits).`,
        de: `Ihr Platz endet nach dem ${d(l)}. Um ihn länger zu behalten, beantragen Sie eine Verlängerung mit einem neuen Zeugnis (Leistungen).`,
        it: `Il suo posto termina dopo il ${d(l)}. Per tenerlo più a lungo, chieda una proroga con un nuovo certificato (Prestazioni).`,
      })[l],
    ),
    requestId: g.requestId,
    grantId: g.id,
    action: { kind: 'open' as const, requestId: g.requestId, label: L('Prolonger', 'Extend', 'Verlängern', 'Prorogare') },
  };
}
