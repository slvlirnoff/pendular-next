/** Shell (health, demo users and clock), company and car parks (A4), offers and eligibility (A5). */
import type { CarParkInput, EligibilityCount } from '@pareto/parking/contract';
import type { CarPark, Condition, Offer, OfferType, PersonaId, PoolCategory, ProcessKind, RuleField, SpacePool } from '@pareto/parking/types';
import { RULE_FIELDS } from '@pareto/parking/types';
import { addDays } from '../util.js';
import { engine } from '../domain/engine.js';
import { HttpError, badRequest, conflict, notFound, type Service } from '../service.js';
import { surveyTick } from './survey.js';
import type { Handlers } from './router.js';
import { carpool } from '../domain/carpool.js';
import { applyDueMoves } from '../domain/address.js';
import { remindAsks } from '../domain/correction.js';
import { remindEnds } from './grants.js';
import { expireOffers } from './messages.js';
import { closeNoShows } from './fleet.js';
import { remindLateVisitors } from './reception.js';
import { ensureYearlyRounds } from '../domain/yearlyRounds.js';
import { yearlyRoundSpaces, slotListProblems, withDailyPolicy, offersWithConfig, editInPlace, isPeriodGrant, holderPriceChanges, holdersFromProblem, makeVersion, validFromProblem, versionId, versionStatus, versionsOf } from '@pareto/parking';
import { notifyEmployee } from '../notify.js';
import { demoCompanies, openDemoCompany, sessionInfo, waitlistClosedNews } from '@pareto/parking/contract';
import { accessOf, idProblem, payrollAfterRename, renamedOfferId, poolFeatureProblem, priceChangeNews, type OfferVersionInfo } from '@pareto/parking/contract';

/** Every offer's versions with how many requests and running grants each has (T7). */
function versionInfos(svc: Service): OfferVersionInfo[] {
  const records = svc.db.all('offerVersions');
  const today = svc.today();
  // ST10b: the request counts come from one SQL count; only grants still running and days still to come are read.
  const reqs = new Map(Object.entries(svc.db.aggregate('requestVersions')));
  const grantsNow = svc.db.range('grants', today, '9999-12-31').filter((g) => isPeriodGrant(g) && !(g.endedOn !== undefined && g.endedOn < g.from));
  const daysAhead = svc.db.range('bookings', today, '9999-12-31').filter((b) => b.requestId && b.status === 'granted');
  const versionOfRequest = new Map<string, string>();
  const asked = [...new Set([...grantsNow.filter((g) => !g.offerVersion).map((g) => g.requestId), ...daysAhead.map((b) => b.requestId!)])];
  for (const r of svc.db.getMany('requests', asked)) versionOfRequest.set(r.id, versionId(r.offerId, r.offerVersion ?? 1));
  const grants = new Map<string, number>();
  const now = new Map<string, number>();
  for (const g of grantsNow) {
    // Day grants count as their days (below), not as grants.
    const k = g.offerVersion ? versionId(g.offerId, g.offerVersion) : (versionOfRequest.get(g.requestId) ?? versionId(g.offerId, 1));
    grants.set(k, (grants.get(k) ?? 0) + 1);
    if (g.from <= today) now.set(k, (now.get(k) ?? 0) + 1);
  }
  const days = new Map<string, number>();
  for (const b of daysAhead) {
    const k = versionOfRequest.get(b.requestId!);
    if (k) days.set(k, (days.get(k) ?? 0) + 1);
  }
  return svc.db.all('offers').flatMap((o) =>
    versionsOf(o, records).map(({ offer, ...rec }) => ({ ...rec, status: versionStatus(rec, o), requests: reqs.get(rec.id) ?? 0, grants: grants.get(rec.id) ?? 0, holdersNow: now.get(rec.id) ?? 0, days: days.get(rec.id) ?? 0, offer })),
  );
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'car-park';

function checkCarPark(b: CarParkInput | undefined): CarParkInput {
  if (!b || typeof b !== 'object') return badRequest('A car park is required');
  if (!b.name?.trim()) badRequest('name is required');
  if (!b.siteId) badRequest('siteId is required');
  if (!Array.isArray(b.pools)) badRequest('pools is required (may be empty)');
  const seen = new Set<string>();
  for (const p of b.pools) {
    if (!p || !POOL_CATEGORIES.includes(p.category)) badRequest(`pool category must be one of ${POOL_CATEGORIES.join(', ')}`);
    if (seen.has(p.category)) badRequest(`Two pools of category ${p.category}: a car park has one pool per category`);
    seen.add(p.category);
    if (!Number.isInteger(p.spaces) || p.spaces < 0) badRequest(`pool ${p.category}: spaces must be a whole number, 0 or more`);
    const over = poolFeatureProblem(p);
    if (over) badRequest(over);
  }
  if (b.totalSpaces !== undefined && (!Number.isInteger(b.totalSpaces) || b.totalSpaces < 0)) badRequest('totalSpaces must be a whole number, 0 or more');
  const sum = b.pools.reduce((a, p) => a + p.spaces, 0);
  if (b.totalSpaces !== undefined && sum > b.totalSpaces) badRequest(`The pools have ${sum} spaces, more than the car park's ${b.totalSpaces}`);
  // 10 Dec: the slots a car park sells are checked like the company list was (full slot, HH:MM, access hours).
  if (b.slots !== undefined && b.slots.length) {
    const bad = slotListProblems(b.slots.map(({ carParkIds: _c, ...x }) => x), [{ id: 'this', accessHours: b.accessHours ?? '24h' }]);
    if (bad.length) badRequest(bad.join('; '));
  }
  return b;
}

const POOL_CATEGORIES: PoolCategory[] = ['yearly', 'occasional', 'visitor', 'carpool', 'reducedMobility', 'ev', 'motorbike', 'bike', 'reserve', 'fleet'];
const OFFER_TYPES: OfferType[] = ['yearlyPermit', 'monthlyPermit', 'temporaryPermit', 'occasional', 'carpool', 'visitor', 'motorbike', 'release', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget', 'workDay', 'placeRequest', 'taxi', 'genericRequest'];
const PROCESSES: ProcessKind[] = ['instant', 'firstCome', 'tieredRound', 'deskReview'];

/** An offer from the desk: known type, process, sites and car parks; missing lists default to empty. */
function checkOffer(svc: Service, body: Partial<Offer> | undefined, id: string): Offer {
  if (!body || typeof body !== 'object') return badRequest('An offer is required');
  if (!OFFER_TYPES.includes(body.type!)) badRequest(`type must be one of ${OFFER_TYPES.join(', ')}`);
  if (!body.name?.fr) badRequest('name.fr is required');
  if (!PROCESSES.includes(body.process!)) badRequest(`process must be one of ${PROCESSES.join(', ')}`);
  // G14 (process flows): a carpool permit is granted when a passenger confirms (K2), never by a round or the desk.
  if (body.type === 'carpool' && body.process !== 'firstCome') badRequest('A carpool offer is attributed when a passenger confirms: process is firstCome');
  const siteIds = body.siteIds ?? [];
  const carParkIds = body.carParkIds ?? [];
  if (!Array.isArray(siteIds) || !Array.isArray(carParkIds)) badRequest('siteIds and carParkIds are lists');
  for (const s of siteIds) svc.site(s);
  for (const c of carParkIds) if (!svc.db.get('carParks', c)) badRequest(`${c} is not a known car park`);
  const calendar = body.calendar ?? { period: 'oneOff' };
  if (typeof calendar !== 'object' || typeof calendar.period !== 'string') badRequest('calendar.period is required');
  // Sites (10 Dec): a yearly-round offer is for one site; car parks only of the offer's sites.
  const siteProblem = engine.offerSiteProblems({ siteIds, carParkIds, process: body.process!, calendar, type: body.type! }, svc.db.all('carParks'))[0];
  if (siteProblem) badRequest(siteProblem[0]!.toUpperCase() + siteProblem.slice(1));
  const eligibility = body.eligibility ?? null;
  if (eligibility !== null && typeof eligibility !== 'object') badRequest('eligibility is a condition or null');
  // B6 (Y3): a temporary offer's longest stay, in whole days.
  if (body.maxStayDays !== undefined && body.maxStayDays !== null && (!Number.isInteger(body.maxStayDays) || body.maxStayDays < 1 || body.maxStayDays > 730)) badRequest('maxStayDays is a whole number of days, 1 to 730');
  const offer = {
    ...body,
    id,
    type: body.type!,
    name: body.name!,
    description: body.description ?? { fr: '' },
    siteIds,
    carParkIds,
    eligibility,
    process: body.process!,
    calendar,
    documents: Array.isArray(body.documents) ? body.documents : [],
    declaredFields: Array.isArray(body.declaredFields) ? body.declaredFields : [],
    active: body.active === true,
  } as Offer;
  // T16: values the company configuration owns (daily round time, release credit) as on every served offer.
  return offersWithConfig([offer], svc.config, svc.db.all('roundPolicies'))[0]!;
}

function personalOnly(c: Condition): boolean {
  if ('all' in c) return c.all.length > 0 && c.all.every(personalOnly);
  if ('any' in c) return c.any.length > 0 && c.any.every(personalOnly);
  if ('not' in c) return personalOnly(c.not);
  return RULE_FIELDS[c.field as RuleField] === 'personal';
}

export const setupRoutes: Handlers = {
  'GET /api/demo/users': ({ svc }) => {
    // The persona labels belong to the company the fixtures are of (Demo SA); another demo company's
    // workspace reads the same fixtures, so its people with those ids get no label (14 Dec).
    const own = svc.fx.company.company.id === svc.db.meta.company.id;
    const personas = own ? Object.entries(svc.fx.employees.personas).map(([p, id]) => ({ p: p as PersonaId, e: svc.db.get('employees', id) })).filter((x) => x.e) : [];
    // A start state made through uploads (the world's year run) keeps no persona field: the ids decide.
    const cast = new Set(own ? Object.values(svc.fx.employees.personas) : []);
    const others = svc.db.all('employees').filter((e) => !e.persona && !cast.has(e.id)).slice(0, 12);
    return {
      desk: svc.db.meta.deskUsers,
      employees: [
        ...personas.map(({ p, e }) => ({ id: e!.id, name: svc.nameOf(e!), persona: p, siteId: e!.siteId, department: e!.department })),
        ...others.map((e) => ({ id: e.id, name: svc.nameOf(e), siteId: e.siteId, department: e.department })),
      ],
    };
  },
  // S1: the sign-in page's demo picker (no user needed; lists names like the role switcher).
  'GET /api/demo/companies': ({ svc }) =>
    demoCompanies(
      openDemoCompany({
        company: svc.db.meta.company,
        sites: svc.db.meta.sites.length,
        deskUsers: svc.db.meta.deskUsers,
        employees: svc.db.all('employees'),
        personas: svc.db.meta.cast ?? (svc.db.meta.company.id === svc.fx.company.company.id ? svc.fx.employees.personas : {}),
        nameOf: (e) => svc.nameOf(e),
      }),
    ),
  'GET /api/demo/clock': ({ svc }) => ({ now: svc.now }),
  'POST /api/demo/clock': async ({ svc, body }) => {
    if (typeof body?.now !== 'string') badRequest('now is required');
    return advanceClock(svc, body.now);
  },  'GET /api/auth/session': ({ svc, who }) => sessionInfo(who, svc.db.meta.deskUsers, (e) => svc.nameOf(e)) ?? (() => {
    throw new HttpError(401, 'noUser', 'Nobody is signed in');
  })(),
  'GET /api/me': ({ who }) => {
    if (who.kind === 'desk') return { kind: 'desk', user: who.user, access: accessOf(who.user) };
    if (who.kind === 'employee') return { kind: 'employee', employee: who.employee };
    throw new HttpError(401, 'noUser', 'No X-Demo-User header');
  },

  'GET /api/company': ({ svc }) => ({ company: svc.db.meta.company, sites: svc.db.meta.sites, carParks: svc.db.all('carParks'), pools: svc.db.all('pools') }),
  'POST /api/carparks': ({ svc, who, body }) => {
    svc.deskWrite(who);
    const b = checkCarPark(body);
    svc.site(b.siteId);
    // T16: the desk may name the id (onboarding reproduces a company with its own ids).
    let id = slug(b.name);
    for (let i = 2; svc.db.get('carParks', id); i++) id = `${slug(b.name)}-${i}`;
    if (b.id) {
      const bad = idProblem(b.id, (x) => !!svc.db.get('carParks', x));
      if (bad) badRequest(bad);
      id = b.id;
    }
    const { pools, id: _asked, ...rest } = b;
    const cp: CarPark = { ...rest, id };
    svc.db.put('carParks', cp);
    for (const p of pools) svc.db.put('pools', { ...p, id: `${id}-${p.category}`, carParkId: id } as SpacePool);
    // 10 Dec: a site's first yearly pool makes its yearly round possible.
    ensureYearlyRounds(svc);
    return cp;
  },
  'PUT /api/carparks/:id': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    const old = svc.db.get('carParks', params.id) ?? notFound(`car park ${params.id}`);
    const b = checkCarPark(body);
    svc.site(b.siteId);
    const { pools, id: _ignored, ...rest } = b;
    const cp: CarPark = { ...old, ...rest, id: old.id };
    const keep = new Set(pools.map((p) => `${cp.id}-${p.category}`));
    const drop = svc.db.all('pools').filter((x) => x.carParkId === cp.id && !keep.has(x.id));
    // Checked before any write.
    for (const p of drop) if (svc.db.all('grants').some((g) => g.poolId === p.id && (g.endedOn ?? g.to) >= svc.today())) badRequest(`Pool ${p.id} still has spaces: move them before removing it`);
    // World run (13 Dec): a yearly round not yet run hands out the car park's yearly spaces as they are
    // now; it kept the figure from when it was drafted (236 permits for 200 spaces). A figure the desk
    // typed itself (differs from the old pools) stays.
    const notRun = svc.db.all('rounds').filter((r) => r.kind === 'yearly' && r.status === 'open' && r.carParkIds.includes(cp.id));
    const before = new Map(notRun.map((r) => [r.id, yearlyRoundSpaces(svc.db.all('pools'), r.carParkIds)]));
    svc.db.put('carParks', cp);
    for (const p of drop) svc.db.remove('pools', p.id);
    for (const p of pools) svc.db.put('pools', { ...p, id: `${cp.id}-${p.category}`, carParkId: cp.id } as SpacePool);
    for (const r of notRun) if (r.capacity === before.get(r.id)) svc.db.put('rounds', { ...r, capacity: yearlyRoundSpaces(svc.db.all('pools'), r.carParkIds) });
    ensureYearlyRounds(svc);
    return cp;
  },

  'GET /api/offers': ({ svc }) => ({ offers: svc.db.all('offers'), exclusivityGroups: svc.db.all('exclusivityGroups'), savedRules: svc.db.all('savedRules'), versions: versionInfos(svc) }),
  'GET /api/offers/:id': ({ svc, params }) => svc.offer(params.id),
  'POST /api/offers': ({ svc, who, body }) => {
    svc.deskWrite(who);
    if (!body?.name?.fr) badRequest('name.fr is required');
    let id = slug(body.name.en ?? body.name.fr);
    for (let i = 2; svc.db.get('offers', id); i++) id = `${slug(body.name.en ?? body.name.fr)}-${i}`;
    // T16: the desk may name the id (onboarding reproduces a company with its own ids).
    if (typeof body.id === 'string' && body.id) {
      const bad = idProblem(body.id, (x) => !!svc.db.get('offers', x));
      if (bad) badRequest(bad);
      id = body.id;
    }
    // B1 (Y14): a tier-based occasional offer comes with a daily policy (the company's, else a starter one).
    const d = withDailyPolicy(checkOffer(svc, body, id), svc.db.all('roundPolicies'));
    if (d.add) svc.db.put('roundPolicies', d.add);
    const saved = svc.db.put('offers', d.offer);
    // Cyprien 10 Dec: an offer decided by rounds gets its next round as soon as it has a policy.
    ensureYearlyRounds(svc);
    return saved;
  },
  'PUT /api/offers/:id': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const cur = svc.offer(params.id);
    // T7: an offer with requests keeps its terms; only texts and open/closed change in place.
    const daily = withDailyPolicy({ ...checkOffer(svc, body, params.id), ...(cur.version ? { version: cur.version } : {}), ...(cur.validFrom ? { validFrom: cur.validFrom } : {}) } as Offer, svc.db.all('roundPolicies'));
    const next: Offer = daily.offer;
    const used = svc.db.all('requests').some((r) => r.offerId === cur.id);
    const res = editInPlace(cur, svc.db.all('offerVersions'), next, used, { now: svc.now, by });
    if (res.blocked.length) conflict('versionNeeded', `This offer has requests: ${res.blocked.join(', ')} can only change in a new version (POST /api/offers/${cur.id}/versions)`);
    if (res.record) svc.db.put('offerVersions', res.record);
    // B2 (Y15): until the offer is used, its id follows its name; groups and draft rounds follow it.
    const usedOffer = used || svc.db.all('grants').some((g) => g.offerId === cur.id) || svc.db.all('offerVersions').some((v) => v.offerId === cur.id);
    const newId = renamedOfferId(cur, next, { used: usedOffer, taken: (x) => !!svc.db.get('offers', x), slug });
    if (newId) {
      svc.db.remove('offers', cur.id);
      next.id = newId;
      for (const g of svc.db.all('exclusivityGroups')) if (g.offerIds.includes(cur.id)) svc.db.put('exclusivityGroups', { ...g, offerIds: g.offerIds.map((x) => (x === cur.id ? newId : x)) });
      for (const r of svc.db.all('rounds')) if (r.offerId === cur.id) svc.db.put('rounds', { ...r, offerId: newId });
      // Review B2: an offer's own payroll wage type follows the id too.
      const c = svc.db.meta.company;
      const payroll = payrollAfterRename(c.config?.payroll, cur.id, newId);
      if (payroll) {
        svc.db.meta.company = { ...c, config: { ...c.config!, payroll } };
        svc.db.touchMeta();
      }
    }
    if (daily.add) svc.db.put('roundPolicies', daily.add);
    const saved = svc.db.put('offers', next);
    ensureYearlyRounds(svc);
    return saved;
  },
  'POST /api/offers/:id/versions': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const cur = svc.offer(params.id);
    const today = svc.today();
    // U8 (run 3, M-04): the first day has no default (it took today without the desk saying so).
    if (body?.validFrom === undefined) badRequest('validFrom is required: the first day the version takes new requests');
    const validFrom = body.validFrom!;
    const problem = validFromProblem(validFrom, today);
    if (problem) badRequest(problem);
    const { holders, ...offerBody } = body as typeof body & { holders?: { from?: unknown } };
    const made = makeVersion(cur, svc.db.all('offerVersions'), checkOffer(svc, offerBody, cur.id), { validFrom, today, now: svc.now, by });
    if (!made.changes.length) badRequest('Nothing changed from the version in force');
    // U8 (Q1): optionally, current holders pay the new price from a date, and are told.
    let changed: ReturnType<typeof holderPriceChanges> = [];
    if (holders !== undefined) {
      const bad = holdersFromProblem(holders?.from, validFrom, today, made.offer);
      if (bad) badRequest(bad);
      changed = holderPriceChanges(made.offer, svc.db.all('grants'), holders.from as string);
    }
    for (const r of made.put) svc.db.put('offerVersions', holders !== undefined && r.version === made.offer.version ? { ...r, holdersFrom: holders.from as string, holdersChanged: changed.length } : r);
    if (made.inForce) svc.db.put('offers', made.offer);
    for (const c of changed) {
      svc.db.put('grants', c.grant);
      notifyEmployee(svc, priceChangeNews(c.grant.employeeId, made.offer.name, c.before, c.after, holders!.from as string, c.grant.requestId, today));
    }
    return made.offer;
  },
  'POST /api/eligibility/count': ({ svc, who, body }) => {
    svc.deskRead(who);
    const cond = body?.condition ?? null;
    const pool = svc.db.all('employees').filter((e) => !body?.siteIds?.length || body.siteIds.includes(e.siteId));
    const subjects = pool.map((e) => svc.subject(e.id));
    const top: Condition[] = !cond ? [] : 'all' in cond ? cond.all : [cond];
    const out: EligibilityCount = {
      employees: pool.length,
      eligible: subjects.filter((s) => engine.evaluate(cond, s).pass).length,
      perRule: top.map((x) => (personalOnly(x) ? null : subjects.filter((s) => engine.evaluate(x, s).pass).length)),
    };
    return out;
  },
};

/** Moves the clock and runs what is due (demo clock route; the real clock's ticker in production). */
export async function advanceClock(svc: Service, now: string): Promise<{ now: string; ran: string[] }> {
  const ran = svc.setClock(now);
  // ST1: waiting lists past their close time: the day requests expire; people whose day just closed hear it.
  const closed = svc.closeWaitlists();
  const recent = addDays(svc.today(), -1);
  for (const c of closed) if (c.dates.some((d) => d >= recent)) notifyEmployee(svc, waitlistClosedNews(c, svc.db.get('carParks', svc.db.get('requests', c.requestId)?.carParkId ?? '')?.name));
  // T8: an approved address change takes effect on its move date.
  await applyDueMoves(svc);
  // AG3: the one reminder of an ask to confirm an address, once its answer date has passed.
  remindAsks(svc);
  // K2: a carpool grace period that ran out moves the driver to the standard price.
  carpool(svc).settle();
  // B6 (Y3): temporary grants ending within five days remind their holder once.
  remindEnds(svc);
  // Process flows Q2: a space the desk offered and nobody answered in time is withdrawn.
  expireOffers(svc);
  // T-012: a pool-car booking nobody took out by its end reads "Not picked up", no longer "Booked".
  closeNoShows(svc);
  // Cyprien 14 Dec: the host hears when a visitor is 30 minutes late.
  remindLateVisitors(svc);
  // Survey work package: the survey's opening news, reminders and closing; week checks after a change.
  surveyTick(svc);
  return { now: svc.now, ran };
}
