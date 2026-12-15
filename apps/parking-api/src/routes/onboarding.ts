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
  roundsAfterPolicySave,
  policyProblems,
  profileProblems,
  siteOf,
  siteProblems,
  withProfile,
  type CompanyConfigView,
  type CreateRoundBody,
} from '@pareto/parking/contract';
import { companyConfigOf, hiddenRuleFields } from '@pareto/parking';
import type { CompanyConfig, ExclusivityGroup, Lang, RoundPolicy, SettingsLock } from '@pareto/parking/types';
import { reasonIn, settingsLockOf } from '@pareto/parking/contract';
import { COLLECTIONS, type Snapshot } from '../state.js';
import { badRequest, conflict, HttpError, notFound, type Service } from '../service.js';
import { at, previousWorkingDay } from '../util.js';
import type { Handlers } from './router.js';
import { createYearlyRound, ensureYearlyRounds, nextRoundFor } from '../domain/yearlyRounds.js';

const check = (problems: string[]) => {
  if (problems.length) badRequest(problems.join('; '));
};

/** The configuration as GET /api/company/config answers it. */
const configView = (svc: Service): CompanyConfigView => ({ config: companyConfigOf(svc.db.meta.company), source: svc.db.meta.company.config ? 'company' : 'derived' });

/** An empty company to onboard: desk users, clock and counters kept, every list empty. */
/** U9: only the desk user who emptied the company stays (the demo company's desk users went with it). */
export function blankSnapshot(svc: Service, name: string, id: string, keepUser?: string, lang?: Lang): Snapshot {
  const m = svc.db.meta;
  const snapshot: Snapshot = {
    meta: { company: blankCompany(name, id, lang), sites: [], deskUsers: keepUser ? m.deskUsers.filter((u) => u.id === keepUser) : m.deskUsers, demoToday: m.demoToday, now: m.now, counters: {}, uploadMapping: {}, holidays: [], seed: { generator: 'blank company (T16 onboarding)', at: m.now } },
    collections: {} as Snapshot['collections'],
  };
  for (const k of COLLECTIONS) (snapshot.collections as Record<string, unknown[]>)[k] = [];
  return snapshot;
}

/**
 * Open daily rounds run at their policy's time after a configuration or policy change (the round
 * of a day runs the working day before, at that time).
 */
export function retimeDailyRounds(svc: Service): void {
  const cal = svc.holidays;
  for (const r of [...(svc.db.by('rounds', 'status', (x) => x.status).get('open') ?? [])]) {
    if (r.kind !== 'daily' || r.status !== 'open') continue;
    const runsAt = at(previousWorkingDay(r.covers.from, cal), svc.dailyTimes(r.carParkIds[0]).runsAt);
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
      rounds: svc.roundsNotDaily(), // yearly ones only are read
      deskUsers: svc.db.meta.deskUsers,
      today: svc.today(),
      employees: svc.db.all('employees').map((e) => ({ siteId: e.siteId, geocoded: (e.home.quality === 'exact' || e.home.quality === 'street') && !e.home.farFromTownKm })),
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
  // Q11 settings lock (Cyprien 10 Dec): open with a reason, change several settings, freeze.
  'GET /api/settings/lock': ({ svc, who }) => {
    svc.deskRead(who);
    return settingsLockOf(svc.db.meta.company, svc.roundsForLock());
  },
  'POST /api/settings/open': ({ svc, who, body }) => {
    const by = svc.deskWrite(who, 'config');
    const reason = reasonIn(body);
    if (!reason) throw new HttpError(400, 'reasonRequired', 'Say why the settings are opened');
    const lock: SettingsLock = { state: 'open', at: svc.now, by, reason };
    svc.db.meta.company = { ...svc.db.meta.company, settingsLock: lock };
    svc.db.touchMeta();
    return lock;
  },
  'POST /api/settings/freeze': ({ svc, who, body }) => {
    const by = svc.deskWrite(who, 'config');
    const reason = reasonIn(body);
    const lock: SettingsLock = { state: 'frozen', at: svc.now, by, ...(reason ? { reason } : {}) };
    svc.db.meta.company = { ...svc.db.meta.company, settingsLock: lock };
    svc.db.touchMeta();
    return lock;
  },
  'PUT /api/company/config': ({ svc, who, body }) => {
    svc.deskWrite(who);
    if (!body || typeof body !== 'object' || Array.isArray(body)) badRequest('A configuration object is required');
    const next: CompanyConfig = mergeConfig(svc.db.meta.company, body);
    check(configProblemsFor(next, { sites: svc.db.meta.sites, carParks: svc.db.all('carParks') }));
    // C1 README: the configuration's values are put on the served offers; rewrite them in place, never as a new version.
    const res = applyConfig(svc.db.meta.company, next, svc.db.all('offers'), svc.db.all('roundPolicies'));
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
    const rounds = svc.roundsNotDaily().filter((r) => r.kind !== 'daily' && r.carParkIds.includes(cp.id)).length;
    if (grants || bookings || rounds) conflict('carParkInUse', `${cp.name} has ${grants} running spaces, ${bookings} booked days and ${rounds} rounds: it cannot be removed`);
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
    const before = svc.db.get('roundPolicies', params.id);
    const p = { ...(body as RoundPolicy), id: params.id, lotterySeed: body?.lotterySeed ?? before?.lotterySeed ?? 1 };
    if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(params.id)) badRequest('A policy id is lower case letters, digits and dashes');
    check(policyProblems(p, svc.db.all('pools'), hiddenRuleFields(svc.config)));
    svc.db.put('roundPolicies', p);
    // Rounds built from it and not published yet follow, unless the desk changed their tiers by hand
    // (10 Dec); a published round never changes.
    for (const r of roundsAfterPolicySave(svc.db.all('rounds'), before, p)) svc.db.put('rounds', r);
    // A daily policy's time: the occasional offer says it, open daily rounds run at it.
    const res = applyConfig(svc.db.meta.company, companyConfigOf(svc.db.meta.company), svc.db.all('offers'), svc.db.all('roundPolicies'));
    for (const o of res.changedOffers) svc.db.put('offers', o);
    retimeDailyRounds(svc);
    // An offer that now has its policy gets its next yearly round.
    ensureYearlyRounds(svc);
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
    return createYearlyRound(svc, body as CreateRoundBody);
  },
  'GET /api/sites/:id/next-round': ({ svc, who, params, query }) => {
    svc.deskRead(who);
    return nextRoundFor(svc, params.id, query.get('offerId') ?? undefined);
  },
};
