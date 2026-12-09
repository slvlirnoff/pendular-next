/** Shell (health, demo users and clock), company and car parks (A4), offers and eligibility (A5). */
import type { CarParkInput, EligibilityCount } from '@pareto/parking/contract';
import type { CarPark, Condition, Offer, OfferType, PersonaId, PoolCategory, ProcessKind, RuleField, SpacePool } from '@pareto/parking/types';
import { RULE_FIELDS } from '@pareto/parking/types';
import { engine } from '../domain/engine.js';
import { HttpError, badRequest, notFound, type Service } from '../service.js';
import type { Handlers } from './router.js';
import { carpool } from '../domain/carpool.js';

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
  }
  if (b.totalSpaces !== undefined && (!Number.isInteger(b.totalSpaces) || b.totalSpaces < 0)) badRequest('totalSpaces must be a whole number, 0 or more');
  const sum = b.pools.reduce((a, p) => a + p.spaces, 0);
  if (b.totalSpaces !== undefined && sum > b.totalSpaces) badRequest(`The pools hold ${sum} spaces, more than the car park's ${b.totalSpaces}`);
  return b;
}

const POOL_CATEGORIES: PoolCategory[] = ['yearly', 'occasional', 'visitor', 'carpool', 'reducedMobility', 'ev', 'motorbike', 'bike', 'reserve'];
const OFFER_TYPES: OfferType[] = ['yearlyPermit', 'monthlyPermit', 'occasional', 'carpool', 'visitor', 'release', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget'];
const PROCESSES: ProcessKind[] = ['instant', 'firstCome', 'tieredRound', 'deskReview'];

/** An offer from the desk: known type, process, sites and car parks; missing lists default to empty. */
function checkOffer(svc: Service, body: Partial<Offer> | undefined, id: string): Offer {
  if (!body || typeof body !== 'object') return badRequest('An offer is required');
  if (!OFFER_TYPES.includes(body.type!)) badRequest(`type must be one of ${OFFER_TYPES.join(', ')}`);
  if (!body.name?.fr) badRequest('name.fr is required');
  if (!PROCESSES.includes(body.process!)) badRequest(`process must be one of ${PROCESSES.join(', ')}`);
  const siteIds = body.siteIds ?? [];
  const carParkIds = body.carParkIds ?? [];
  if (!Array.isArray(siteIds) || !Array.isArray(carParkIds)) badRequest('siteIds and carParkIds are lists');
  for (const s of siteIds) svc.site(s);
  for (const c of carParkIds) if (!svc.db.get('carParks', c)) badRequest(`${c} is not a known car park`);
  const calendar = body.calendar ?? { period: 'oneOff' };
  if (typeof calendar !== 'object' || typeof calendar.period !== 'string') badRequest('calendar.period is required');
  const eligibility = body.eligibility ?? null;
  if (eligibility !== null && typeof eligibility !== 'object') badRequest('eligibility is a condition or null');
  return {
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
}

function personalOnly(c: Condition): boolean {
  if ('all' in c) return c.all.length > 0 && c.all.every(personalOnly);
  if ('any' in c) return c.any.length > 0 && c.any.every(personalOnly);
  if ('not' in c) return personalOnly(c.not);
  return RULE_FIELDS[c.field as RuleField] === 'personal';
}

export const setupRoutes: Handlers = {
  'GET /api/demo/users': ({ svc }) => {
    const personas = Object.entries(svc.fx.employees.personas).map(([p, id]) => ({ p: p as PersonaId, e: svc.db.get('employees', id) })).filter((x) => x.e);
    const others = svc.db.all('employees').filter((e) => !e.persona).slice(0, 12);
    return {
      desk: svc.db.meta.deskUsers,
      employees: [
        ...personas.map(({ p, e }) => ({ id: e!.id, name: svc.nameOf(e!), persona: p, siteId: e!.siteId, department: e!.department })),
        ...others.map((e) => ({ id: e.id, name: svc.nameOf(e), siteId: e.siteId, department: e.department })),
      ],
    };
  },
  'GET /api/demo/clock': ({ svc }) => ({ now: svc.now }),
  'POST /api/demo/clock': ({ svc, body }) => {
    if (typeof body?.now !== 'string') badRequest('now is required');
    const ran = svc.setClock(body.now);
    // K2: a carpool grace period that ran out moves the driver to the standard price.
    carpool(svc).settle();
    return { now: svc.now, ran };
  },
  'GET /api/me': ({ who }) => {
    if (who.kind === 'desk') return { kind: 'desk', user: who.user };
    if (who.kind === 'employee') return { kind: 'employee', employee: who.employee };
    throw new HttpError(401, 'noUser', 'No X-Demo-User header');
  },

  'GET /api/company': ({ svc }) => ({ company: svc.db.meta.company, sites: svc.db.meta.sites, carParks: svc.db.all('carParks'), pools: svc.db.all('pools') }),
  'POST /api/carparks': ({ svc, who, body }) => {
    svc.deskWrite(who);
    const b = checkCarPark(body);
    svc.site(b.siteId);
    let id = slug(b.name);
    for (let i = 2; svc.db.get('carParks', id); i++) id = `${slug(b.name)}-${i}`;
    const { pools, ...rest } = b;
    const cp: CarPark = { ...rest, id };
    svc.db.put('carParks', cp);
    for (const p of pools) svc.db.put('pools', { ...p, id: `${id}-${p.category}`, carParkId: id } as SpacePool);
    return cp;
  },
  'PUT /api/carparks/:id': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    const old = svc.db.get('carParks', params.id) ?? notFound(`car park ${params.id}`);
    const b = checkCarPark(body);
    svc.site(b.siteId);
    const { pools, ...rest } = b;
    const cp: CarPark = { ...old, ...rest, id: old.id };
    const keep = new Set(pools.map((p) => `${cp.id}-${p.category}`));
    const drop = svc.db.all('pools').filter((x) => x.carParkId === cp.id && !keep.has(x.id));
    // Checked before any write.
    for (const p of drop) if (svc.db.all('grants').some((g) => g.poolId === p.id && (g.endedOn ?? g.to) >= svc.today())) badRequest(`Pool ${p.id} still has permits: move them before removing it`);
    svc.db.put('carParks', cp);
    for (const p of drop) svc.db.remove('pools', p.id);
    for (const p of pools) svc.db.put('pools', { ...p, id: `${cp.id}-${p.category}`, carParkId: cp.id } as SpacePool);
    return cp;
  },

  'GET /api/offers': ({ svc }) => ({ offers: svc.db.all('offers'), exclusivityGroups: svc.db.all('exclusivityGroups'), savedRules: svc.db.all('savedRules') }),
  'GET /api/offers/:id': ({ svc, params }) => svc.offer(params.id),
  'POST /api/offers': ({ svc, who, body }) => {
    svc.deskWrite(who);
    if (!body?.name?.fr) badRequest('name.fr is required');
    let id = slug(body.name.en ?? body.name.fr);
    for (let i = 2; svc.db.get('offers', id); i++) id = `${slug(body.name.en ?? body.name.fr)}-${i}`;
    return svc.db.put('offers', checkOffer(svc, body, id));
  },
  'PUT /api/offers/:id': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    svc.offer(params.id);
    return svc.db.put('offers', checkOffer(svc, body, params.id));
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
