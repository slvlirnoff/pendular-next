/**
 * Company onboarding (T16): the company and its sites, the company configuration (every company
 * rule, C1), car park removal, tier policies, exclusivity groups, the yearly round of a site, and
 * the review page. Checks are shared with the mock (`@pareto/parking/contract` onboarding.ts).
 */
import {
  applyConfig,
  blankCompany,
  configProblemsFor,
  groupProblems,
  idProblem,
  mergeConfig,
  newId,
  onboardingReview,
  policyIntoRound,
  policyProblems,
  profileProblems,
  siteOf,
  siteProblems,
  withProfile,
  type CompanyConfigView,
  type CreateRoundBody,
} from '@pareto/parking/contract';
import { companyConfigOf, poolPurposeOf, roundSite } from '@pareto/parking';
import type { CompanyConfig, ExclusivityGroup, Round, RoundPolicy } from '@pareto/parking/types';
import { COLLECTIONS, type Snapshot } from '../state.js';
import { badRequest, conflict, notFound, type Service } from '../service.js';
import { L, at, previousWorkingDay } from '../util.js';
import type { Handlers } from './router.js';

const check = (problems: string[]) => {
  if (problems.length) badRequest(problems.join('; '));
};

/** The configuration as GET /api/company/config answers it. */
const configView = (svc: Service): CompanyConfigView => ({ config: companyConfigOf(svc.db.meta.company), source: svc.db.meta.company.config ? 'company' : 'derived' });

/** An empty company to onboard: desk users, clock and counters kept, every list empty. */
/** U9: only the desk user who emptied the company stays (the demo company's desk users went with it). */
export function blankSnapshot(svc: Service, name: string, id: string, keepUser?: string): Snapshot {
  const m = svc.db.meta;
  const snapshot: Snapshot = {
    meta: { company: blankCompany(name, id), sites: [], deskUsers: keepUser ? m.deskUsers.filter((u) => u.id === keepUser) : m.deskUsers, demoToday: m.demoToday, now: m.now, counters: {}, uploadMapping: {}, holidays: [], seed: { generator: 'blank company (T16 onboarding)', at: m.now } },
    collections: {} as Snapshot['collections'],
  };
  for (const k of COLLECTIONS) (snapshot.collections as Record<string, unknown[]>)[k] = [];
  return snapshot;
}

/**
 * Open daily rounds run at the new `dailyRoundAt` after a configuration change (the round of a
 * day runs the working day before, at that time).
 */
function retimeDailyRounds(svc: Service): void {
  const cal = svc.holidays;
  for (const r of svc.db.all('rounds')) {
    if (r.kind !== 'daily' || r.status !== 'open') continue;
    const runsAt = at(previousWorkingDay(r.covers.from, cal), svc.config.dailyRoundAt);
    if (runsAt !== r.runsAt) svc.db.put('rounds', { ...r, runsAt, closesAt: runsAt });
  }
}

export const onboardingRoutes: Handlers = {
  'GET /api/onboarding': ({ svc, who }) => {
    svc.deskRead(who);
    return onboardingReview({
      company: svc.db.meta.company,
      sites: svc.db.meta.sites,
      carParks: svc.db.all('carParks'),
      pools: svc.db.all('pools'),
      offers: svc.db.all('offers'),
      exclusivityGroups: svc.db.all('exclusivityGroups'),
      roundPolicies: svc.db.all('roundPolicies'),
      rounds: svc.db.all('rounds'),
      deskUsers: svc.db.meta.deskUsers,
      today: svc.today(),
      employees: svc.db.all('employees').map((e) => ({ siteId: e.siteId, geocoded: e.home.quality === 'exact' || e.home.quality === 'street' })),
    });
  },

  'PUT /api/company': ({ svc, who, body }) => {
    svc.deskWrite(who);
    check(profileProblems(body));
    svc.db.meta.company = withProfile(svc.db.meta.company, body);
    svc.db.touchMeta();
    return { company: svc.db.meta.company, sites: svc.db.meta.sites, carParks: svc.db.all('carParks'), pools: svc.db.all('pools') };
  },

  'GET /api/company/config': ({ svc }) => configView(svc),
  'PUT /api/company/config': ({ svc, who, body }) => {
    svc.deskWrite(who);
    if (!body || typeof body !== 'object' || Array.isArray(body)) badRequest('A configuration object is required');
    const next: CompanyConfig = mergeConfig(svc.db.meta.company, body);
    check(configProblemsFor(next, { sites: svc.db.meta.sites, carParks: svc.db.all('carParks') }));
    // C1 README: the configuration's values are put on the served offers; rewrite them in place, never as a new version.
    const res = applyConfig(svc.db.meta.company, next, svc.db.all('offers'));
    svc.db.meta.company = res.company;
    svc.db.touchMeta();
    for (const o of res.changedOffers) svc.db.put('offers', o);
    retimeDailyRounds(svc);
    return configView(svc);
  },

  'POST /api/sites': ({ svc, who, body }) => {
    svc.deskWrite(who);
    check(siteProblems(body));
    const taken = (id: string) => svc.db.meta.sites.some((s) => s.id === id);
    if (body.id) check([idProblem(body.id, taken)].filter((x): x is string => !!x));
    const site = siteOf(body, body.id ?? newId(body.name, taken, 'site'));
    svc.db.meta.sites = [...svc.db.meta.sites, site];
    // The first site is where screens start.
    const c = svc.db.meta.company;
    if (!companyConfigOf(c).defaultSiteId && c.config) svc.db.meta.company = { ...c, config: { ...c.config, defaultSiteId: site.id } };
    svc.db.touchMeta();
    return site;
  },
  'PUT /api/sites/:id': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    svc.site(params.id);
    check(siteProblems(body));
    const site = siteOf(body, params.id);
    svc.db.meta.sites = svc.db.meta.sites.map((s) => (s.id === params.id ? site : s));
    svc.db.touchMeta();
    return site;
  },
  'DELETE /api/sites/:id': ({ svc, who, params }) => {
    svc.deskWrite(who);
    const site = svc.site(params.id);
    const parks = svc.db.all('carParks').filter((c) => c.siteId === site.id).length;
    const staff = svc.db.all('employees').filter((e) => e.siteId === site.id).length;
    if (parks || staff) conflict('siteInUse', `${site.name} still has ${parks} car parks and ${staff} employees: move or remove them first`);
    svc.db.meta.sites = svc.db.meta.sites.filter((s) => s.id !== site.id);
    const c = svc.db.meta.company;
    if (c.config?.defaultSiteId === site.id) {
      const { defaultSiteId: _gone, ...rest } = c.config;
      svc.db.meta.company = { ...c, config: rest as CompanyConfig };
    }
    svc.db.touchMeta();
    return { ok: true as const };
  },

  'DELETE /api/carparks/:id': ({ svc, who, params }) => {
    svc.deskWrite(who);
    const cp = svc.db.get('carParks', params.id) ?? notFound(`car park ${params.id}`);
    const today = svc.today();
    const pools = svc.db.all('pools').filter((p) => p.carParkId === cp.id);
    const ids = new Set(pools.map((p) => p.id));
    const grants = svc.db.all('grants').filter((g) => g.poolId && ids.has(g.poolId) && (g.endedOn ?? g.to) >= today).length;
    const bookings = svc.db.all('bookings').filter((b) => b.carParkId === cp.id && b.date >= today && b.status === 'granted').length;
    const rounds = svc.db.all('rounds').filter((r) => r.kind !== 'daily' && r.carParkIds.includes(cp.id)).length;
    if (grants || bookings || rounds) conflict('carParkInUse', `${cp.name} has ${grants} running permits, ${bookings} booked days and ${rounds} rounds: it cannot be removed`);
    for (const p of pools) svc.db.remove('pools', p.id);
    for (const r of svc.db.all('rounds').filter((r) => r.kind === 'daily' && r.status === 'open' && r.carParkIds.includes(cp.id))) svc.db.remove('rounds', r.id);
    svc.db.remove('carParks', cp.id);
    for (const o of svc.db.all('offers')) if (o.carParkIds.includes(cp.id)) svc.db.put('offers', { ...o, carParkIds: o.carParkIds.filter((x) => x !== cp.id) });
    return { ok: true as const };
  },

  'GET /api/round-policies': ({ svc, who }) => {
    svc.deskRead(who);
    return svc.db.all('roundPolicies');
  },
  'PUT /api/round-policies/:id': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    const p = { ...(body as RoundPolicy), id: params.id, lotterySeed: body?.lotterySeed ?? svc.db.get('roundPolicies', params.id)?.lotterySeed ?? 1 };
    if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(params.id)) badRequest('A policy id is lower case letters, digits and dashes');
    check(policyProblems(p, svc.db.all('pools')));
    svc.db.put('roundPolicies', p);
    // Rounds built from it and not published yet follow (a published round never changes).
    for (const r of svc.db.all('rounds')) if (r.policy.id === p.id && r.status !== 'published') svc.db.put('rounds', policyIntoRound(r, p));
    return p;
  },

  'PUT /api/exclusivity-groups': ({ svc, who, body }) => {
    svc.deskWrite(who);
    const groups = body as ExclusivityGroup[];
    check(groupProblems(groups, svc.db.all('offers')));
    const keep = new Set(groups.map((g) => g.id));
    for (const g of svc.db.all('exclusivityGroups')) if (!keep.has(g.id)) svc.db.remove('exclusivityGroups', g.id);
    for (const g of groups) svc.db.put('exclusivityGroups', g);
    // An offer points at its group (Offer.exclusivityGroupId): follow the new lists.
    for (const o of svc.db.all('offers')) {
      const g = groups.find((x) => x.offerIds.includes(o.id))?.id;
      if (g !== o.exclusivityGroupId) {
        const { exclusivityGroupId: _old, ...rest } = o;
        svc.db.put('offers', g ? { ...rest, exclusivityGroupId: g } : rest);
      }
    }
    return svc.db.all('exclusivityGroups');
  },

  'POST /api/rounds': ({ svc, who, body }) => {
    svc.deskWrite(who);
    const b = body as CreateRoundBody;
    if (!b || b.kind !== 'yearly') badRequest('Only the yearly round of a site is created here (daily rounds are made by the clock)');
    const site = svc.site(b.siteId);
    const policy = svc.db.get('roundPolicies', b.policyId) ?? badRequest(`policy ${b.policyId} does not exist`);
    const offer = b.offerId ? svc.offer(b.offerId) : svc.db.all('offers').find((o) => o.type === 'yearlyPermit' && o.active && o.siteIds.includes(site.id));
    if (!offer) badRequest(`No active yearly permit offer at ${site.name}: add one first`);
    // Sites (10 Dec): the round of a site decides that site's yearly offer.
    if (!offer!.siteIds.includes(site.id)) badRequest(`${offer!.name.en ?? offer!.name.fr} is not an offer of ${site.name}`);
    for (const k of ['opensAt', 'closesAt', 'runsAt'] as const) if (typeof b[k] !== 'string' || Number.isNaN(Date.parse(b[k]))) badRequest(`${k} is a date and time`);
    if (!(Date.parse(b.opensAt) < Date.parse(b.closesAt) && Date.parse(b.closesAt) <= Date.parse(b.runsAt))) badRequest('opensAt before closesAt, and closesAt no later than runsAt');
    if (!b.covers?.from || !b.covers?.to || b.covers.from > b.covers.to) badRequest('covers needs from and to, from first');
    const yearlyPools = svc.db.all('pools').filter((p) => poolPurposeOf(p) === 'yearly');
    const parks = b.carParkIds ?? svc.db.all('carParks').filter((c) => c.siteId === site.id && (!offer!.carParkIds.length || offer!.carParkIds.includes(c.id)) && yearlyPools.some((p) => p.carParkId === c.id)).map((c) => c.id);
    for (const c of parks) if (svc.db.get('carParks', c)?.siteId !== site.id) badRequest(`${c} is not a car park of ${site.name}`);
    if (!parks.length) badRequest(`${site.name} has no car park with a yearly pool`);
    // Sites (10 Dec): one yearly round per site and period.
    const allParks = svc.db.all('carParks');
    const twin = svc.db.all('rounds').find((r) => r.kind === 'yearly' && roundSite(r, allParks) === site.id && r.covers.from <= b.covers.to && r.covers.to >= b.covers.from);
    if (twin) conflict('roundExists', `${site.name} already has a yearly round for this period (${twin.id})`);
    const year = b.covers.from.slice(0, 4);
    const taken = (id: string) => !!svc.db.get('rounds', id);
    if (b.id) check([idProblem(b.id, taken)].filter((x): x is string => !!x));
    const id = b.id ?? newId(`round-yearly-${year}-${site.id}`, taken, 'round');
    const capacity = b.capacity ?? yearlyPools.filter((p) => parks.includes(p.carParkId)).reduce((a, p) => a + p.spaces, 0);
    if (!(Number.isInteger(capacity) && capacity >= 0)) badRequest('capacity is a whole number, 0 or more');
    const round: Round = {
      id,
      kind: 'yearly',
      offerId: offer!.id,
      name: b.name ?? L(`Yearly permits ${year}, ${site.name}`, `Abonnements annuels ${year}, ${site.name}`, `Jahresbewilligungen ${year}, ${site.name}`, `Permessi annuali ${year}, ${site.name}`),
      carParkIds: parks,
      siteId: site.id,
      opensAt: b.opensAt,
      closesAt: b.closesAt,
      runsAt: b.runsAt,
      covers: { ...b.covers },
      status: 'open',
      policy: structuredClone(policy),
      capacity,
      overrides: [],
    };
    return svc.db.put('rounds', round);
  },
};
