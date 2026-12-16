/**
 * P3 (M4): grant terms when the desk grants, and actions on a grant later (vehicle, move, suspend,
 * resume, end early, review, condition, terms). The rules are in `@pareto/parking`
 * (engine/grantActions.ts), shared with the fixture API.
 */
import { applyGrantAction, isPeriodGrant, revertEnd, grantDateRanges, conditionMessage, grantNews, grantPreviewOf, conditionsDue, extensionTerms, requestWithTerms, grantActionProblem, grantActionsOf, grantText, grantedChange, termsProblem, termsSentence, withTerms, type ActionEnv, type TermsEnv } from '@pareto/parking';
import { grantActionAllowed, grantList, grantListQuery, grantPage, type GrantActionBody, type GrantActionResult, type GrantPreview, type GrantSource, type GrantTerms } from '@pareto/parking/contract';
import { personSource } from './people.js';
import { engine } from '../domain/engine.js';
import type { Grant, Localized, ParkingRequest } from '@pareto/parking/types';
import { HttpError, badRequest, conflict, notFound, type Service } from '../service.js';
import { addDays } from '../util.js';
import type { Handlers } from './router.js';
import { notifyEmployee } from '../notify.js';

/** The offer's price at a car park, for the request's offer version (T7). */
const priceAt = (svc: Service, x: { offerId: string; offerVersion?: number }) => (cp: string | undefined) => {
  const offer = svc.offerOf(x);
  return offer.price ? (cp ? offer.price.byCarPark?.[cp] : undefined) ?? offer.price.chf : undefined;
};

export function termsEnv(svc: Service, x: { offerId: string; offerVersion?: number; employeeId?: string }): TermsEnv {
  // Sites (10 Dec): the desk places or moves a person only within their own site's car parks.
  const site = x.employeeId ? svc.db.get('employees', x.employeeId)?.siteId : undefined;
  return {
    today: svc.today(),
    now: svc.now,
    carParks: svc.db.all('carParks').filter((c) => !site || c.siteId === site).map((c) => ({ id: c.id, name: c.name })),
    pools: svc.db.all('pools'),
    grants: svc.db.all('grants'),
    priceFor: priceAt(svc, x),
  };
}

const cpName = (svc: Service, id: string | undefined) => (id ? (svc.db.get('carParks', id)?.name ?? id) : undefined);
const needsAccessible = (svc: Service, r: ParkingRequest) => !!(r.declared.reducedMobility || svc.employee(r.employeeId).declared.reducedMobility);

/** Why the desk's terms cannot be used on this request, or null. */
export function requestTermsProblem(svc: Service, r: ParkingRequest, t: GrantTerms | undefined): string | null {
  if (!t) return null;
  const today = svc.today();
  const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
  return termsProblem(t, { from: period.from > today ? period.from : today, to: period.to, ...(r.carParkId ? { carParkId: r.carParkId } : {}), employeeId: r.employeeId }, termsEnv(svc, r));
}

/** Grants made by a decision, with the terms on them (space, review, condition) and their first change line. */
export function grantsWithTerms(svc: Service, r: ParkingRequest, grants: Grant[], t: GrantTerms | undefined, by: string): Grant[] {
  if (!t) return grants;
  const env = termsEnv(svc, r);
  // R1 (D-16): an extension keeps the grant's first day and space; its change line is "Extended to …".
  const tt = extensionTerms(r, t);
  return grants.map((g) => {
    const x = withTerms(g, tt, env, { needsAccessible: needsAccessible(svc, r) });
    return g.id === r.extendsGrantId ? x : { ...x, changes: [...(x.changes ?? []), grantedChange(x, by, svc.now, cpName(svc, x.carParkId))] };
  });
}

/** What the person reads when granted with these terms. */
export function sentenceOf(svc: Service, r: ParkingRequest, g: Grant): Localized {
  return termsSentence(g, cpName(svc, g.carParkId), svc.offerOf(r).name, svc.today());
}

/** The decide preview (M4): nothing saved, what the person would read and what follows. */
export function grantPreview(svc: Service, r: ParkingRequest, t: GrantTerms | undefined, made: Grant[]): GrantPreview {
  const g = grantsWithTerms(svc, r, made, t, 'preview').find((x) => x.employeeId === r.employeeId) ?? made[0];
  return grantPreviewOf(r.id, g, t, cpName(svc, g?.carParkId), svc.offerOf(r).name, svc.today());
}

function grantOf(svc: Service, id: string): Grant {
  return svc.db.get('grants', id) ?? notFound(`attribution ${id}`);
}

/** The person page's source, with crews and the grants that carry a desk note. */
function grantSource(svc: Service, lazy = false): GrantSource {
  return { ...personSource(svc, lazy), crews: svc.db.all('crews'), notedGrants: new Set(svc.db.all('deskNotes').filter((n) => n.kind === 'grant' && n.text).map((n) => n.subjectId)) };
}

/** Runs one action on a grant: saves, gives a freed space to the waitlist, notes it on the request. */
export function runGrantAction(svc: Service, g: Grant, body: GrantActionBody, by: string, opts: { quiet?: boolean } = {}): GrantActionResult {
  const req = svc.db.get('requests', g.requestId);
  const base = termsEnv(svc, req ?? g);
  const problem = grantActionProblem(g, body, base);
  if (problem) badRequest(problem);
  const env: ActionEnv = { ...base, by, offerName: svc.offerOf(req ?? g).name };
  const out = applyGrantAction(g, body, env);
  if (!body.dryRun) {
    for (const x of out.save) svc.db.put('grants', x);
    if (req) svc.db.put('requests', { ...req, history: [...req.history, { at: svc.now, by, kind: 'note', text: out.sentence.en }] });
    if (out.freed) svc.promote(out.freed);
    // P5: the holder hears of it (the desk's own review dates excepted).
    const news = grantNews(out.grant, body.action, out.sentence, { byDesk: by !== 'system' && !by.startsWith('E-'), effects: out.effects, today: svc.today() });
    if (news && !opts.quiet) notifyEmployee(svc, news);
  }
  return { grant: out.grant, dryRun: !!body.dryRun, change: out.change, effects: out.effects, sentence: out.sentence };
}

/**
 * Q4 (process flows, Cyprien 11 Dec): an upheld appeal against the desk ending or moving a permit
 * reverts it. An end: the permit runs again to the end it had (from today when the end has passed).
 * A move: the permit moves back to the car park and pool it had, from today (or from the move date
 * when the move has not started). The holder hears of it with the appeal's decision.
 */
export function revertGrantChange(svc: Service, appealed: { id: string; action: 'end' | 'move'; changeAt: string }, by: string): { sentence: Localized } {
  const g = svc.db.get('grants', appealed.id) ?? notFound(`attribution ${appealed.id}`);
  if (appealed.action === 'end') {
    const out = revertEnd(g, svc.db.all('grants'), { today: svc.today(), now: svc.now, by });
    if (!out.save.length) conflict('cannotRevert', 'The space’s period is over: there is nothing to run again');
    for (const x of out.save) svc.db.put('grants', x);
    return { sentence: out.sentence };
  }
  const c = [...(g.changes ?? [])].reverse().find((x) => x.action === 'move' && x.at === appealed.changeAt);
  const back = c?.before?.carParkId;
  if (typeof back !== 'string') conflict('cannotRevert', 'The car park before the move is not known: move the space by hand');
  const from = g.from > svc.today() ? g.from : svc.today();
  const poolId = typeof c!.before!.poolId === 'string' ? c!.before!.poolId : undefined;
  try {
    const out = runGrantAction(svc, g, { action: 'move', carParkId: back as string, ...(poolId ? { poolId } : {}), from }, by, { quiet: true });
    return { sentence: out.sentence };
  } catch (e) {
    if (e instanceof HttpError) conflict('cannotRevert', e.message);
    throw e;
  }
}

/**
 * Conditions whose end date came without the document (ifMissing remindThenEnd): the grant ends on
 * that day and its space goes to the waitlist. Runs when the demo clock moves.
 */
export function settleConditions(svc: Service): void {
  for (const g of conditionsDue(svc.db.all('grants'), svc.today())) {
    const lastDay = g.condition!.endOn!;
    if (lastDay < addDays(svc.today(), -1)) {
      // Past already (the clock jumped): end it then, without the yesterday rule of the desk's action.
      svc.db.put('grants', { ...g, endedOn: lastDay < g.from ? addDays(g.from, -1) : lastDay, endReason: 'conditionUnmet', endedAt: svc.now, changes: [...(g.changes ?? []), { at: svc.now, by: 'system', action: 'end', from: addDays(lastDay, 1), text: { key: 'grant.change.end', params: { lastDay, reason: 'no document' }, fallback: `Ends on ${lastDay} (no document).` } }] });
      if (g.carParkId) svc.promote({ carParkId: g.carParkId, ...(g.poolId ? { poolId: g.poolId } : {}), from: svc.today() });
      continue;
    }
    runGrantAction(svc, g, { action: 'end', lastDay, reason: 'no document' }, 'system');
  }
}

/** B6 (Y3): five days before a temporary grant ends, its holder is reminded once (with "Extend"). */
export function remindEnds(svc: Service): string[] {
  const out: string[] = [];
  for (const g of engine.endRemindersDue(svc.db.all('grants'), svc.db.all('offers'), svc.today())) {
    if (!svc.db.get('employees', g.employeeId)) continue;
    svc.db.put('grants', { ...g, endReminderAt: svc.now });
    notifyEmployee(svc, engine.endReminderNews(g));
    out.push(g.id);
  }
  return out;
}

export const grantRoutes: Handlers = {
  'GET /api/grants': ({ svc, who, query }) => {
    svc.deskRead(who);
    const q = grantListQuery(query);
    // ST10b: with the grants in the store, the list reads the period grants only (day grants are never
    // listed but under "days") and their requests; years and offers come from the store in one query each.
    if (svc.db.isExternal('grants') && q.kind !== 'days') {
      const grants = svc.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? [];
      const requests = svc.db.getMany('requests', grants.map((g) => g.requestId));
      const years = svc.db.aggregate('grantYears');
      const offerIds = svc.db.aggregate('grantOffers');
      const out = grantList({ ...grantSource(svc, true), grants, requests }, q);
      return { ...out, years, offers: offerIds.map((id) => ({ id, name: svc.db.get('offers', id) ? svc.offerOf({ offerId: id } as never).name : { fr: id, en: id } })) };
    }
    return grantList(grantSource(svc), q);
  },
  'GET /api/grants/:id': ({ svc, who, params }) => {
    svc.deskRead(who);
    const g = grantOf(svc, params.id);
    if (!svc.db.isExternal('grants')) return grantPage(grantSource(svc), g);
    // ST10b: the grant's own person, request and round.
    const req = svc.db.getMany('requests', [g.requestId]);
    return grantPage({ ...grantSource(svc, true), grants: svc.grantsOf(g.employeeId), requests: req, rounds: svc.db.getMany('rounds', req.map((r) => r.roundId).filter((x): x is string => !!x)) }, g);
  },
  'POST /api/grants/:id/actions': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    // B5 (Q2): HR sets long leaves (suspend, resume); the other actions stay with the mobility manager.
    if (who.kind === 'desk' && !grantActionAllowed(who.user.role, body?.action)) throw new HttpError(403, 'readOnly', `Only the mobility manager can ${String(body?.action)} an attribution; HR sets long leaves (suspend, resume)`);
    const g = grantOf(svc, params.id);
    return runGrantAction(svc, g, body, by);
  },
};

export { conditionMessage, grantText, requestWithTerms };
