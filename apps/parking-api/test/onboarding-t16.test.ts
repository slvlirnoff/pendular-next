import { describe, expect, it } from 'vitest';
import { companyConfigOf, offersWithConfig } from '@pareto/parking';
import { createFixtureApi, demoOnboardingCalls, fillPath, onboardingReview, type OnboardingView } from '@pareto/parking/contract';
import { seedFileOf } from '../src/seed.js';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

function client() {
  const app = createApp(fx);
  const call = async <T = any>(method: string, path: string, body?: unknown, user: string | null = DESK): Promise<{ status: number; body: T }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers['X-Demo-User'] = user;
    headers['X-Audit-Reason'] = 'test';
    const res = await app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  return { app, call };
}

describe('company onboarding (T16)', () => {
  it('rebuilds the demo company from an empty one through the wizard routes', async () => {
    const { call } = client();
    for (const c of demoOnboardingCalls(fx)) {
      const [method, path] = c.key.split(' ') as [string, string];
      const r = await call(method, fillPath(path, c.params), c.body);
      expect(r.status, `${c.key} ${JSON.stringify(r.body).slice(0, 300)}`).toBe(200);
      // The demo has two people on a shift their site lacks (E-0008 and one more): reported, kept.
      if (c.key === 'POST /api/employees/upload') for (const e of r.body.errors) expect(e.message).toMatch(/is not a shift of .*kept without a shift/);
    }
    const company = (await call('GET', '/api/company')).body;
    expect(company.company).toEqual(fx.company.company);
    expect(company.sites).toEqual(fx.company.sites);
    expect(company.carParks).toEqual(fx.company.carParks);
    expect([...company.pools].sort((a: any, b: any) => a.id.localeCompare(b.id))).toEqual([...fx.company.pools].sort((a, b) => a.id.localeCompare(b.id)));
    const offers = (await call('GET', '/api/offers')).body;
    expect(offers.offers).toEqual(offersWithConfig(fx.company.offers, companyConfigOf(fx.company.company)));
    expect(offers.exclusivityGroups).toEqual(fx.company.exclusivityGroups);
    expect((await call('GET', '/api/round-policies')).body).toEqual(fx.company.roundPolicies);
    const seeded = fx.seed.rounds.find((r) => r.kind === 'yearly')!;
    const round = (await call('GET', `/api/rounds/${seeded.id}`)).body;
    for (const k of ['offerId', 'name', 'carParkIds', 'opensAt', 'closesAt', 'runsAt', 'covers', 'capacity', 'policy'] as const) expect(round[k], k).toEqual(seeded[k]);
    // Staff: everything HR gives (declared fields, vehicles and carpool profiles are the employees' own).
    const hr = (e: any) => ({ id: e.id, firstName: e.firstName, lastName: e.lastName, email: e.email, language: e.language, siteId: e.siteId, department: e.department, costCentre: e.costCentre, contractPct: e.contractPct, workPattern: e.workPattern, home: e.home, hr: e.hr });
    const shiftOk = (e: (typeof fx.employees.employees)[number]) => !e.workPattern.shiftId || fx.company.sites.find((s) => s.id === e.siteId)!.shifts.some((x) => x.id === e.workPattern.shiftId);
    for (const want of fx.employees.employees.filter((e, i) => (i % 37 === 0 || i < 8) && shiftOk(e))) {
      const got = (await call('GET', `/api/employees/${want.id}`)).body;
      expect(hr(got.employee ?? got), want.id).toEqual(hr(want));
    }
    const review = (await call<OnboardingView>('GET', '/api/onboarding')).body;
    // U9: the rounds rebuilt with the seed's dates (closed 31 Oct, one per site) are still open with a
    // past closing date, the one thing the review must flag; everything else holds.
    const open = review.steps.filter((s) => s.state === 'fix' || s.state === 'todo');
    expect(open.map((s) => s.id)).toEqual(['tiers']);
    expect(open[0]!.problems.filter((p) => p.level === 'fix').map((p) => p.key)).toEqual(['roundPast', 'roundPast']);
    expect(review.ready).toBe(false);
  }, 120_000);

  it('starts blank: every step to do, nothing ready', async () => {
    const { call } = client();
    expect((await call('POST', '/api/demo/blank', { name: 'Acme Sàrl' })).status).toBe(200);
    const v = (await call<OnboardingView>('GET', '/api/onboarding')).body;
    expect(v.companyName).toBe('Acme Sàrl');
    expect(v.ready).toBe(false);
    expect(v.steps.find((s) => s.id === 'sites')!.state).toBe('todo');
    expect((await call('GET', '/api/company')).body.company.id).toBe('acme-sarl');
    // U9: the demo company's desk users went with it; only the person who emptied it stays, and the
    // desk users step says nobody runs payroll.
    const users = (await call<{ id: string }[]>('GET', '/api/desk-users')).body;
    expect(users.map((u) => u.id)).toEqual(['desk-mobility']);
    expect(v.steps.find((s) => s.id === 'users')!.problems.map((p) => p.key)).toEqual(['noHr']);
    // Screens still answer on an empty company.
    for (const p of ['/api/desk/inbox', '/api/rounds', '/api/offers', '/api/employees', '/api/company/config', '/api/demo/users']) expect((await call('GET', p)).status, p).toBe(200);
    // Back to the seed.
    await call('POST', '/api/demo/reset');
    expect((await call('GET', '/api/company')).body.company.name).toBe(fx.company.company.name);
  });

  it('the review flags a subsidy with no amount, a past round and no mobility manager (U9)', () => {
    const c = fx.company;
    const input = {
      company: c.company, sites: c.sites, carParks: c.carParks, pools: c.pools,
      offers: c.offers.map((o) => (o.type === 'ptSubsidy' ? { ...o, subsidy: { per: 'year' as const } } : o)),
      exclusivityGroups: c.exclusivityGroups, roundPolicies: c.roundPolicies,
      rounds: [{ ...fx.seed.rounds.find((r) => r.kind === 'yearly')!, status: 'open' as const }],
      employees: [], deskUsers: [{ role: 'hr' }], today: '2026-12-09',
    };
    const v = onboardingReview(input);
    const keys = (id: string) => v.steps.find((s) => s.id === id)!.problems.map((p) => p.key);
    expect(keys('offers')).toContain('noAmount');
    expect(keys('tiers')).toContain('roundPast');
    expect(keys('users')).toEqual(['noManager']);
    expect(v.ready).toBe(false);
  });

  it('saving the configuration or the daily policy rewrites the served offers in place, not as a version', async () => {
    const { call } = client();
    const before = (await call('GET', '/api/offers')).body;
    const r = await call('PUT', '/api/company/config', { releaseCredit: { chf: 5, onlyWhenRebooked: false } });
    expect(r.status).toBe(200);
    // 10 Dec: the daily round's time is its policy's.
    const dailyPolicy = fx.company.roundPolicies.find((p) => p.kind === 'daily')!;
    expect((await call('PUT', `/api/round-policies/${dailyPolicy.id}`, { ...dailyPolicy, runsAt: '14:00' })).status).toBe(200);
    const after = (await call('GET', '/api/offers')).body;
    const occ = after.offers.find((o: any) => o.type === 'occasional');
    expect(occ.calendar.runsAt).toBe('14:00');
    expect(after.offers.find((o: any) => o.type === 'release').subsidy.fixedChf).toBe(5);
    expect(after.versions.length).toBe(before.versions.length);
    expect(after.offers.find((o: any) => o.type === 'occasional').version).toBe(before.offers.find((o: any) => o.type === 'occasional').version);
    // Open daily rounds move to the new time.
    const daily = (await call('GET', '/api/rounds?kind=daily')).body.filter((x: any) => x.status === 'open');
    for (const d of daily) expect(d.runsAt.slice(11, 16)).toBe('14:00');
  });

  it('refuses a bad configuration, site, policy or removal with a reason', async () => {
    const { call } = client();
    expect((await call('PUT', '/api/company/config', { dailyRoundAt: '25:00' })).status).toBe(400);
    expect((await call('PUT', '/api/company/config', { mainCarParkId: 'nowhere' })).status).toBe(400);
    expect((await call('PUT', '/api/company/config', { hrFields: { grade: { source: 'upload' } } })).body.message).toMatch(/column/);
    expect((await call('PUT', '/api/company/config', { timezone: 'Mars/Olympus' })).status).toBe(400);
    expect((await call('POST', '/api/sites', { name: 'X', address: 'Y', location: { lat: 0, lon: 0 }, openingHours: { from: '06:00', to: '20:00' }, arrivalWindow: { from: '08:00', to: '08:30' }, shifts: [] })).status).toBe(400);
    expect((await call('DELETE', '/api/sites/lausanne-hq')).status).toBe(409);
    expect((await call('DELETE', '/api/carparks/lhq-garage')).status).toBe(409);
    const pol = fx.company.roundPolicies[0]!;
    expect((await call('PUT', `/api/round-policies/${pol.id}`, { ...pol, tiers: [{ ...pol.tiers[0]!, poolIds: ['no-such-pool'] }] })).status).toBe(400);
    expect((await call('PUT', '/api/exclusivity-groups', [{ id: 'g', name: { fr: 'G' }, rule: 'oneOf', offerIds: ['yearly-permit-lhq', 'nope'] }])).status).toBe(400);
    // HR and finance read only.
    expect((await call('PUT', '/api/company/config', { dailyRoundAt: '14:00' }, 'desk-hr')).status).toBe(403);
  });

  it('a tier policy saved in onboarding reaches the rounds not yet published', async () => {
    const { call } = client();
    const pol = (await call('GET', '/api/round-policies')).body.find((p: any) => p.id.includes('yearly'));
    const renamed = { ...pol, tiers: pol.tiers.map((t: any, i: number) => (i === 0 ? { ...t, name: { ...t.name, en: 'Need first' } } : t)) };
    expect((await call('PUT', `/api/round-policies/${pol.id}`, renamed)).status).toBe(200);
    const rounds = (await call('GET', '/api/rounds?kind=yearly')).body;
    for (const r of rounds) {
      const full = (await call('GET', `/api/rounds/${r.id}`)).body;
      if (full.policy.id === pol.id && full.status !== 'published') expect(full.policy.tiers[0].name.en).toBe('Need first');
    }
  });
});

describe('company onboarding in mock mode (T16): same answers as the API', () => {
  it('rebuilds the demo company setup through the same calls', async () => {
    const mock = createFixtureApi(fx, { seed: seedFileOf(fx) });
    const { call } = client();
    for (const c of demoOnboardingCalls(fx)) {
      if (c.key === 'POST /api/employees/upload') continue; // mock mode checks uploads, never stores them
      const [method, path] = c.key.split(' ') as [string, string];
      const url = fillPath(path, c.params);
      const m = await mock.handle({ method, url, headers: { 'X-Demo-User': DESK, 'X-Audit-Reason': 'test' }, body: c.body });
      const a = await call(method, url, c.body);
      expect(m.status, `${c.key} ${JSON.stringify(m.body).slice(0, 300)}`).toBe(200);
      expect(a.status).toBe(200);
    }
    const get = async (url: string) => [(await mock.handle({ method: 'GET', url, headers: { 'X-Demo-User': DESK, 'X-Audit-Reason': 'test' } })).body as any, (await call('GET', url)).body];
    const [mc, ac] = await get('/api/company');
    expect(mc).toEqual(ac);
    const [mo, ao] = await get('/api/offers');
    expect(mo.offers).toEqual(ao.offers);
    expect(mo.exclusivityGroups).toEqual(ao.exclusivityGroups);
    const [mp, ap] = await get('/api/round-policies');
    expect(mp).toEqual(ap);
    const [mr, ar] = await get('/api/onboarding');
    // Staff differ (the mock stores no upload): compare every other step.
    expect(mr.steps.filter((s: any) => s.id !== 'employees')).toEqual(ar.steps.filter((s: any) => s.id !== 'employees'));
    // Refusals match too.
    for (const [method, url, body] of [
      ['PUT', '/api/company/config', { dailyRoundAt: '25:00' }],
      ['DELETE', '/api/sites/lausanne-hq', undefined],
    ] as const) {
      const m = await mock.handle({ method, url, headers: { 'X-Demo-User': DESK, 'X-Audit-Reason': 'test' }, body });
      expect(m.status, url).toBe((await call(method, url, body)).status);
    }
  });
});
