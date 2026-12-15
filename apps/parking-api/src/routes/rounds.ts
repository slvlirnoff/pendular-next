/** A3 allocation rounds: list, policy, simulate, overrides, compare, run, pre-publish check, publish (T2). */
import { roundYears, type RoundSummary } from '@pareto/parking/contract';
import type { Round, RoundOverride } from '@pareto/parking/types';
import { engine } from '../domain/engine.js';
import { type Service, badRequest, conflict } from '../service.js';
import { L, clone } from '../util.js';
import type { Handlers } from './router.js';
import { draftFollowingRound, moveRoundDates } from '../domain/yearlyRounds.js';

const noDiff = () => ({ changed: [], summary: L('Nothing to compare with yet', 'Rien à comparer pour l’instant', 'Noch nichts zum Vergleichen', 'Ancora nulla da confrontare') });
const editable = (r: Round) => {
  if (r.status === 'published') conflict('published', 'A published round cannot change');
};

/** R5 (N-03): requests of a round not yet published that the desk granted outside it (they hold spaces). */
function grantedOutside(svc: Service, r: Round): number {
  if (r.status === 'published' || r.kind === 'daily') return 0;
  return svc.db.all('requests').filter((x) => x.roundId === r.id && x.status === 'granted' && x.decision && x.decision.by !== 'system' && x.decision.at >= (r.result?.ranAt ?? '')).length;
}

export const roundRoutes: Handlers = {
  // Rounds hold every candidate's placement and sentence: desk only (privacy between employees).
  // U3 (reports review): yearly rounds over the years.
  'GET /api/rounds/years': ({ svc, who, query }) => {
    svc.deskRead(who);
    const siteId = query.get('siteId') || undefined;
    if (siteId) svc.site(siteId);
    // ST10b: the yearly rounds, their requests and the refusals of their offers only (not every day request).
    const rounds = svc.roundsNotDaily().filter((r) => r.kind === 'yearly');
    const ofRounds = svc.db.sliceMany('requests', 'round', (r) => r.roundId, rounds.map((r) => r.id));
    const refused = svc.db.sliceMany('requests', 'offer', (r) => r.offerId, [...new Set(rounds.map((r) => r.offerId))]).filter((q) => !q.roundId && q.status === 'refused');
    const people = svc.db.getMany('employees', [...new Set(refused.map((q) => q.employeeId))]);
    return roundYears({ rounds, requests: [...ofRounds, ...refused], today: svc.today(), siteId, siteOf: new Map(people.map((e) => [e.id, e.siteId])) });
  },
  'GET /api/rounds': ({ svc, who, query }) => {
    svc.deskRead(who);
    const kind = query.get('kind');
    const carParks = svc.db.all('carParks');
    // ST10b: one SQL query gives the lines (no ranking is loaded).
    return svc.db
      .aggregate('roundSummaries')
      .filter((r) => !kind || r.kind === kind)
      .sort((a, b) => (a.kind === b.kind ? b.runsAt.localeCompare(a.runsAt) : a.kind === 'yearly' ? -1 : b.kind === 'yearly' ? 1 : a.kind.localeCompare(b.kind)))
      .map((r): RoundSummary => {
        const siteId = engine.roundSite({ ...(r.siteId ? { siteId: r.siteId } : {}), carParkIds: r.carParkId ? [r.carParkId] : [] }, carParks);
        return {
          id: r.id,
          kind: r.kind as RoundSummary['kind'],
          name: r.name as RoundSummary['name'],
          ...(siteId ? { siteId } : {}),
          status: r.status as RoundSummary['status'],
          runsAt: r.runsAt,
          covers: r.covers,
          capacity: r.capacity,
          requests: r.requests,
          ...(r.afterPublish ? { afterPublish: r.afterPublish } : {}),
          granted: r.granted,
          waitlisted: r.waitlisted,
          policyId: r.policyId,
        };
      });
  },
  'GET /api/rounds/:id': ({ svc, who, params }) => {
    svc.deskRead(who);
    return svc.round(params.id);
  },
  'PUT /api/rounds/:id/policy': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    const r = svc.round(params.id);
    editable(r);
    if (!body || !Array.isArray(body.tiers)) badRequest('A policy with tiers is required');
    const ids = new Set<string>();
    for (const t of body.tiers) {
      if (!t.id || ids.has(t.id)) badRequest(`Each tier needs its own id (${t.id})`);
      ids.add(t.id);
      if (!Array.isArray(t.rankedBy) || !t.who) badRequest(`Tier ${t.id}: who and rankedBy are required`);
    }
    return svc.db.put('rounds', { ...r, policy: { ...body, id: r.policy.id } });
  },
  'PUT /api/rounds/:id/dates': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    const r = svc.round(params.id);
    return moveRoundDates(svc, r, body);
  },
  'POST /api/rounds/:id/simulate': ({ svc, who, params, body }) => {
    svc.deskRead(who);
    const r = svc.round(params.id);
    // A daily round not run yet: the spaces it would hand out now, as the clock's run will.
    const base: Round = r.kind === 'daily' && r.status === 'open' ? { ...clone(r), capacity: svc.dailyPoolFree(r) } : clone(r);
    const trial: Round = { ...base, ...(body?.capacity !== undefined ? { capacity: body.capacity } : {}), ...(body?.policy ? { policy: body.policy } : {}), ...(body?.overrides ? { overrides: body.overrides } : {}) };
    if (!(trial.capacity >= 0)) badRequest('capacity must be 0 or more');
    const result = svc.computeRound(trial);
    // Against what the round holds now (the stored run, or the published result), else the run before it.
    const against = r.result ?? svc.db.get('roundHistory', r.id)?.previous ?? null;
    return { round: { ...trial, result, status: r.status === 'published' ? 'published' : 'simulated' }, diff: against ? engine.diffResults(against, result, { grantedOutside: grantedOutside(svc, r) }) : null, simulationId: result.simulationId! };
  },
  'POST /api/rounds/:id/overrides': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const r = svc.round(params.id);
    editable(r);
    if (!body?.employeeId || !['pinIn', 'pinOut', 'moveCarPark'].includes(body.action)) badRequest('employeeId and action (pinIn, pinOut, moveCarPark) are required');
    svc.employee(body.employeeId);
    if (body.action === 'moveCarPark' && !svc.db.get('carParks', body.carParkId ?? '')) badRequest('moveCarPark needs a known carParkId');
    // Sites (10 Dec): a round moves people only between car parks of its own site.
    const allParks = svc.db.all('carParks');
    if (body.action === 'moveCarPark' && engine.siteOfCarPark(body.carParkId, allParks) !== engine.roundSite(r, allParks)) conflict('otherSite', `${body.carParkId} is not at the site of this round`);
    if (!body.reason?.trim()) badRequest('A reason is required: it is shown in the round log');
    const o: RoundOverride = { employeeId: body.employeeId, action: body.action, ...(body.carParkId ? { carParkId: body.carParkId } : {}), reason: body.reason.trim(), by, at: svc.now };
    return svc.db.put('rounds', { ...r, overrides: [...r.overrides.filter((x) => x.employeeId !== o.employeeId), o] });
  },
  'DELETE /api/rounds/:id/overrides/:employeeId': ({ svc, who, params }) => {
    svc.deskWrite(who);
    const r = svc.round(params.id);
    editable(r);
    return svc.db.put('rounds', { ...r, overrides: r.overrides.filter((x) => x.employeeId !== params.employeeId) });
  },
  'GET /api/rounds/:id/compare': ({ svc, who, params, query }) => {
    svc.deskRead(who);
    const r = svc.round(params.id);
    if (!r.result) return noDiff();
    if (query.get('with') === 'published') {
      // The published result of the same offer's previous round (last year), else nothing.
      const prev = svc.db
        .all('rounds')
        .filter((x) => x.id !== r.id && x.kind === r.kind && x.offerId === r.offerId && x.status === 'published' && x.result && x.covers.from < r.covers.from)
        .sort((a, b) => b.covers.from.localeCompare(a.covers.from))[0];
      return prev?.result ? engine.diffResults(prev.result, r.result) : noDiff();
    }
    const previous = svc.db.get('roundHistory', r.id)?.previous;
    return previous ? engine.diffResults(previous, r.result) : noDiff();
  },
  'POST /api/rounds/:id/run': ({ svc, who, params }) => {
    svc.deskWrite(who);
    dataReady(svc);
    return svc.runRound(svc.round(params.id));
  },
  'GET /api/rounds/:id/prepublish': ({ svc, who, params }) => {
    svc.deskRead(who);
    const r = svc.round(params.id);
    // Run 4 (Claire): the check reads the round as it would run now (requests may have changed since the
    // stored run), so its places and counts match the simulation that publish applies.
    return svc.prepublish(r, r.status === 'published' || r.kind === 'daily' ? r.result : svc.computeRound(r));
  },
  'POST /api/rounds/:id/publish': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const r = svc.round(params.id);
    if (r.status === 'published') conflict('published', 'The round is already published');
    // The clock publishes daily rounds at their run time (15:00 the working day before).
    if (r.kind === 'daily') conflict('dailyByClock', 'A daily round is published by the clock at its run time');
    dataReady(svc);
    const check = svc.prepublish(r);
    if (!check.clear && !body?.confirmOpenItems) conflict('openItems', `${check.items.length} open item(s) in the pre-publish check: clear them or confirm to publish anyway`);
    // Yearly rounds publish only a simulation the desk saw (the screen sends its id).
    if (!body?.simulationId) badRequest('simulationId is required: publish the simulation shown on screen');
    const published = svc.publishRound(r, body ?? {}, by);
    // Cyprien 10 Dec: the site's next yearly round is drafted as this one is published.
    draftFollowingRound(svc, published);
    return published;
  },
};

/** Cyprien 10 Dec: no round runs or publishes while addresses or commutes are still being looked up. */
function dataReady(svc: Service): void {
  const left = svc.dataJobs?.holdsRounds();
  if (left) conflict('dataComputing', `Employee data is still being computed (${left.addresses} addresses and ${left.commutes} commutes left). Rounds run once it is done.`);
}
