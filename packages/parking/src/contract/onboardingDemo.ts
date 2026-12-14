/**
 * The demo company as the onboarding wizard builds it (T16): the calls, in wizard order, that
 * turn an empty company (POST /api/demo/blank) into Demo SA as data/demo describes it. Used by
 * the API test that checks the wizard reproduces the demo, and by `pnpm demo:onboard` against a
 * running API. Pure: no I/O.
 *
 * What it does not make: requests, grants, bookings and the year of history (employees and the
 * desk make those), nor what employees declare themselves (vehicles, carpool profiles, needs).
 */
import type { Fixtures } from '../fixtures.js';
import type { CompanyConfig, Employee, Round } from '../types.js';
import type { CarParkInput } from './dto.js';
import type { Api, RouteKey } from './routes.js';

export interface OnboardingCall<K extends RouteKey = RouteKey> {
  /** The wizard step it belongs to. */
  step: string;
  key: K;
  params?: Record<string, string>;
  body?: Api[K]['body'];
}

/** CSV cell, quoted when needed. */
const cell = (v: string | number | boolean | undefined | null) => {
  const s = v === undefined || v === null ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * The staff file an HR export of the demo company gives: one row per person, the columns the
 * company's HR mapping names (`hrFields[...].column`), plus identity, site and home.
 */
export function demoStaffCsv(employees: Employee[], config: CompanyConfig, siteName: (id: string) => string): string {
  const col = (k: keyof CompanyConfig['hrFields'], fallback: string) => {
    const m = config.hrFields[k];
    return m && m.source !== 'none' && m.column ? m.column : fallback;
  };
  const cols: [string, (e: Employee) => string | number | boolean | undefined][] = [
    ['Employee ID', (e) => e.id],
    ['First name', (e) => e.firstName],
    ['Last name', (e) => e.lastName],
    ['Email', (e) => e.email],
    ['Language', (e) => e.language],
    ['Site', (e) => siteName(e.siteId)],
    [col('department', 'Department'), (e) => e.department],
    [col('costCentre', 'Cost centre'), (e) => e.costCentre],
    [col('contractPct', 'Contract %'), (e) => e.contractPct],
    [col('grade', 'Grade'), (e) => e.hr.grade],
    [col('hiredOn', 'Hired on'), (e) => e.hr.hiredOn],
    [col('workPattern', 'Shift'), (e) => e.workPattern.shiftId ?? ''],
    ['Workdays', (e) => (e.workPattern.shiftId ? '' : e.workPattern.weekdays.join(' '))],
    ['Start', (e) => (e.workPattern.shiftId ? '' : e.workPattern.start)],
    ['End', (e) => (e.workPattern.shiftId ? '' : e.workPattern.end)],
    [col('onCall', 'On call'), (e) => e.hr.onCall],
    [col('shiftWork', 'Shift work'), (e) => e.hr.shiftWork],
    [col('companyCar', 'Company car'), (e) => e.hr.companyCar],
    ['Address', (e) => e.home.address],
    ['Postcode', (e) => e.home.postcode],
    ['Town', (e) => e.home.town],
  ];
  // "hiredOn" may be named twice (seniority from the hire date): one column is enough.
  const seen = new Set<string>();
  const used = cols.filter(([h]) => (seen.has(h) ? false : (seen.add(h), true)));
  return [used.map(([h]) => cell(h)).join(';'), ...employees.map((e) => used.map(([, f]) => cell(f(e))).join(';'))].join('\n') + '\n';
}

/** The calls that rebuild the demo company from an empty one, in wizard order. */
export function demoOnboardingCalls(fx: Pick<Fixtures, 'company' | 'employees' | 'seed'>): OnboardingCall[] {
  const c = fx.company;
  const config = c.company.config!;
  // Ids of car parks the configuration names come after the car parks exist.
  // Modules come last: a company without parking still gets its car parks first (pool car bays).
  const { mainCarParkId, defaultSiteId, modules, ...early } = config;
  const calls: OnboardingCall[] = [];
  const add = <K extends RouteKey>(step: string, key: K, body?: Api[K]['body'], params?: Record<string, string>) => calls.push({ step, key, ...(params ? { params } : {}), ...(body !== undefined ? { body } : {}) } as OnboardingCall);

  add('company', 'POST /api/demo/blank', { name: c.company.name, id: c.company.id });
  add('company', 'PUT /api/company', { name: c.company.name, legalEntities: c.company.legalEntities, fiscalYearStartMonth: c.company.fiscalYearStartMonth, languages: c.company.languages });
  for (const s of c.sites) add('sites', 'POST /api/sites', s);
  add('rules', 'PUT /api/company/config', early as CompanyConfig);
  for (const cp of c.carParks) {
    const pools = c.pools.filter((p) => p.carParkId === cp.id).map(({ id: _id, carParkId: _cp, ...p }) => p);
    add('carParks', 'POST /api/carparks', { ...cp, pools } as CarParkInput);
  }
  add('rules', 'PUT /api/company/config', { ...(defaultSiteId ? { defaultSiteId } : {}), ...(mainCarParkId ? { mainCarParkId } : {}) } as CompanyConfig);
  // Cyprien 10 Dec: slots ride on each car park and release rules on the release offer; only what the company itself still stores goes here.
  const raw = (c.company.config ?? {}) as Partial<CompanyConfig>;
  add('slots', 'PUT /api/company/config', { slotTypes: config.slotTypes, ...(raw.release ? { release: raw.release } : {}), ...(raw.shiftSlotsOpenToAll !== undefined ? { shiftSlotsOpenToAll: raw.shiftSlotsOpenToAll } : {}) } as CompanyConfig);
  for (const p of c.roundPolicies) add('tiers', 'PUT /api/round-policies/:id', p, { id: p.id });
  for (const o of c.offers) add('offers', 'POST /api/offers', o);
  add('offers', 'PUT /api/exclusivity-groups', c.exclusivityGroups);
  for (const r of fx.seed.rounds.filter((x): x is Round => x.kind === 'yearly')) {
    const site = c.carParks.find((x) => x.id === r.carParkIds[0])?.siteId ?? r.siteId ?? c.sites[0]!.id;
    add('tiers', 'POST /api/rounds', { kind: 'yearly', id: r.id, siteId: site, policyId: r.policy.id, offerId: r.offerId, name: r.name, covers: r.covers, opensAt: r.opensAt, closesAt: r.closesAt, runsAt: r.runsAt, capacity: r.capacity, carParkIds: r.carParkIds });
  }
  add('hr', 'PUT /api/company/config', { hrFields: config.hrFields } as CompanyConfig);
  if (config.travel) add('travel', 'PUT /api/company/config', { travel: config.travel } as CompanyConfig);
  const siteName = (id: string) => c.sites.find((s) => s.id === id)?.name ?? id;
  add('employees', 'POST /api/employees/upload', { csv: demoStaffCsv(fx.employees.employees, config, siteName) });
  if (modules) add('rules', 'PUT /api/company/config', { modules } as CompanyConfig);
  return calls;
}
