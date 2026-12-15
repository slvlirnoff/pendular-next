/**
 * B2 (run 4 setup tests, Y15 + Y16): offer defaults per kind, text checks, the id that follows the
 * name, the new setup checklist flags, tier policies and unmapped HR fields, upload checks, and
 * pool vehicle duplicates and delete.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { hrFieldsFromUpload, mappingProblems, onboardingReview, policyProblems, renamedOfferId, slugOf, textProblems, uploadWarnings, withKindDefaults, type OnboardingInput } from '../src/contract/index.js';
import type { CarPark, Company, Offer, RoundPolicy, SpacePool } from '../src/types.js';
import { blankCompany } from '../src/contract/onboarding.js';
import { apiFetch, apiHandler, type ApiHandler } from '../../../apps/parking-api/test/support/handler.js';

const fx = loadFixtures();

const base = fx.company.carParks[0]!;
const carParks: CarPark[] = [
  { ...base, id: 'yv-garage', siteId: 'yverdon', name: 'Garage', totalSpaces: 10 },
  { ...base, id: 'other', siteId: 'payerne', name: 'Other', totalSpaces: 5 },
];
const pools: SpacePool[] = [
  { id: 'yv-garage-yearly', carParkId: 'yv-garage', category: 'yearly', spaces: 7 } as SpacePool,
  { id: 'yv-garage-occasional', carParkId: 'yv-garage', category: 'occasional', spaces: 2 } as SpacePool,
  { id: 'yv-garage-visitor', carParkId: 'yv-garage', category: 'visitor', spaces: 1 } as SpacePool,
  { id: 'other-yearly', carParkId: 'other', category: 'yearly', spaces: 5 } as SpacePool,
];
const blank: Omit<Offer, 'id'> = { type: 'occasional', name: { fr: 'x' }, description: { fr: '' }, siteIds: ['yverdon', 'payerne'], carParkIds: [], eligibility: null, process: 'firstCome', calendar: { period: 'day' }, documents: [], declaredFields: [], active: true };

describe('offer kind defaults (Y15, S5a/S9)', () => {
  it('a yearly permit is a round by tiers, per month, for one site, with its yearly car parks', () => {
    const o = withKindDefaults({ ...blank, price: { unit: 'day', chf: 90 } }, 'yearlyPermit', { carParks, pools });
    expect(o.process).toBe('tieredRound');
    expect(o.calendar.period).toBe('calendarYear');
    expect(o.price).toEqual({ unit: 'month', chf: 90 });
    expect(o.siteIds).toEqual(['yverdon']);
    expect(o.carParkIds).toEqual(['yv-garage']);
    expect(o.declaredFields).toContain('hasPlate');
  });
  it('occasional and visitor offers tick the car parks with their own pool', () => {
    expect(withKindDefaults(blank, 'occasional', { carParks, pools }).carParkIds).toEqual(['yv-garage']);
    expect(withKindDefaults(blank, 'visitor', { carParks, pools })).toMatchObject({ process: 'firstCome', carParkIds: ['yv-garage'], price: { unit: 'day' } });
  });
  it('subsidies drop the price, the quota and the car parks; the bike subsidy is once in 3 years', () => {
    const pt = withKindDefaults({ ...blank, quota: { perMonth: 8 }, price: { unit: 'day', chf: 8 } }, 'ptSubsidy', { carParks, pools });
    expect(pt).toMatchObject({ process: 'instant', calendar: { period: 'calendarYear' }, carParkIds: [], documents: ['ptReceipt'], subsidy: { per: 'year' } });
    expect(pt.price).toBeUndefined();
    expect(pt.quota).toBeUndefined();
    const bike = withKindDefaults(pt, 'bikeSubsidy', { carParks, pools });
    expect(bike.subsidy).toEqual({ per: 'purchase', everyYears: 3 });
    expect(bike.calendar.period).toBe('oneOff');
    expect(bike.documents).toEqual(['bikeInvoice']);
  });
});

describe('texts and ids', () => {
  it('flags a name copied from another language, not a short one', () => {
    expect(textProblems({ name: { fr: 'Yearly parking permit', en: 'Yearly parking permit' } }, ['fr', 'en'])).toEqual([{ kind: 'copied', lang: 'fr', from: 'en', field: 'name' }]);
    expect(textProblems({ name: { fr: 'TP', en: 'TP' } }, ['fr', 'en'])).toEqual([]);
    expect(textProblems({ name: { fr: 'Abonnement' } }, ['fr'])).toEqual([]);
  });
  it('the id follows the name until the offer is used', () => {
    const ctx = { used: false, taken: (id: string) => id === 'yearly-permit-yverdon', slug: (s: string) => slugOf(s, 'offer') };
    expect(renamedOfferId({ id: 'x', name: { fr: 'x' } }, { name: { fr: 'Abonnement', en: 'Yearly permit Yverdon' } }, ctx)).toBe('yearly-permit-yverdon-2');
    expect(renamedOfferId({ id: 'x', name: { fr: 'x' } }, { name: { fr: 'Abonnement' } }, { ...ctx, used: true })).toBeNull();
    // A desk-chosen id stays.
    expect(renamedOfferId({ id: 'my-id', name: { fr: 'x' } }, { name: { fr: 'Abonnement' } }, ctx)).toBeNull();
  });
  it('a blank company speaks the desk language', () => {
    expect(blankCompany('Alpina', 'alpina', 'en').languages).toEqual(['en']);
    expect(blankCompany('Alpina', 'alpina').languages).toEqual(['fr']);
  });
});

describe('setup checklist flags (Y15)', () => {
  const company: Company = { ...blankCompany('Alpina', 'alpina', 'en'), languages: ['fr', 'en'] };
  const policy: RoundPolicy = { id: 'yv', name: { fr: 'Paliers' }, tiers: [{ id: 'open', name: { fr: 'Tous' }, who: { all: [] }, rankedBy: [{ field: 'seniorityYears', dir: 'desc' }], poolIds: ['yv-garage-yearly'], ifNotGranted: 'waitlist' }], waitlistRankedBy: [], renewalTier: false, departmentFloorPct: null, lotterySeed: 1 } as RoundPolicy;
  const input = (over: Partial<OnboardingInput>): OnboardingInput => ({
    company,
    sites: [{ id: 'yverdon', name: 'Yverdon', shifts: [] } as unknown as OnboardingInput['sites'][0]],
    carParks: [carParks[0]!],
    pools: pools.slice(0, 3),
    offers: [],
    exclusivityGroups: [],
    roundPolicies: [policy],
    rounds: [],
    employees: [],
    ...over,
  });
  const keys = (v: ReturnType<typeof onboardingReview>) => v.steps.flatMap((s) => s.problems.map((p) => p.key));

  it('a yearly round covering from 9 Jan, an offer with no dates, a copied name', () => {
    const offer = { ...withKindDefaults({ ...blank, siteIds: ['yverdon'], name: { fr: 'Yearly permit', en: 'Yearly permit' } }, 'yearlyPermit', { carParks, pools }), id: 'yp', roundPolicyId: 'yv' } as Offer;
    const v = onboardingReview(input({ offers: [offer], rounds: [{ id: 'R', kind: 'yearly', siteId: 'yverdon', carParkIds: ['yv-garage'], status: 'open', policy, covers: { from: '2027-01-09', to: '2027-12-31' }, offerId: 'yp' }] }));
    expect(keys(v)).toEqual(expect.arrayContaining(['roundStart', 'offerNoDates', 'textCopied']));
    expect(v.steps.find((s) => s.id === 'tiers')!.state).toBe('fix');
  });
  it('an occasional offer by tiers with no daily policy, and an offer with no car park', () => {
    const occ = { ...blank, id: 'occ', siteIds: ['yverdon'], process: 'tieredRound', carParkIds: [] } as Offer;
    const v = onboardingReview(input({ offers: [occ], roundPolicies: [] }));
    expect(keys(v)).toEqual(expect.arrayContaining(['offerNoDaily', 'offerNoParks']));
  });
  it('the travel step no longer says "no travel policy yet" when the tool defaults apply (R10)', () => {
    const v = onboardingReview(input({ pools: [...pools.slice(0, 3), { id: 'f', carParkId: 'yv-garage', category: 'fleet', spaces: 2 } as SpacePool] }));
    expect(keys(v)).not.toContain('travelDefaults');
  });
  it('the demo company stays ready', () => {
    const v = onboardingReview({ company: fx.company.company, sites: fx.company.sites, carParks: fx.company.carParks, pools: fx.company.pools, offers: fx.company.offers, exclusivityGroups: fx.company.exclusivityGroups, roundPolicies: fx.company.roundPolicies, rounds: fx.seed.rounds, deskUsers: fx.company.deskUsers, today: '2026-12-09', employees: fx.employees.employees.map((e) => ({ siteId: e.siteId, geocoded: true })) });
    expect(v.ready).toBe(true);
    expect(keys(v)).not.toContain('roundStart');
  });
  it('a tier policy may not rank by an HR field the company does not have (Y16, R13)', () => {
    expect(policyProblems(policy, pools, new Set(['seniorityYears']))).toEqual([expect.stringContaining('seniorityYears is not in your HR data')]);
    expect(policyProblems(policy, pools)).toEqual([]);
  });
});

describe('upload checks (Y16, S11/R11/R13)', () => {
  it('one column per field', () => {
    expect(mappingProblems({ 'Usual start': 'hiredOn', 'Hired on': 'hiredOn', a: 'ignore', b: 'ignore' })).toEqual([{ column: 'hiredOn', headers: ['Usual start', 'Hired on'] }]);
  });
  it('duplicate e-mails, ids and plates, odd e-mails', () => {
    const w = uploadWarnings(
      [
        { line: 2, id: 'A-001', email: 'emma.vuille@alpina.ch', plate: 'VD 1' },
        { line: 3, id: 'A-026', email: 'Emma.Vuille@alpina.ch', plate: 'vd1' },
        { line: 4, id: 'A-001', email: 'rémi.michaud@alpina.ch', plate: '' },
        { line: 5, id: 'A-030', email: 'x@y.ch', plate: 'VD 999' },
      ],
      [{ id: 'E-9', email: 'x@y.ch', plates: ['VD-999'] }],
    );
    expect(w.map((x) => [x.line, x.kind])).toEqual([
      [3, 'duplicateEmail'],
      [3, 'duplicatePlate'],
      [4, 'duplicateId'],
      [4, 'oddEmail'],
      [5, 'emailTaken'],
      [5, 'plateTaken'],
    ]);
  });
  it('the upload mapping fills the HR mapping, keeping what the desk set', () => {
    expect(hrFieldsFromUpload({ Département: 'department', 'Hired on': 'hiredOn', Nom: 'lastName' }, { department: { source: 'ldap', column: 'ou' } })).toEqual({ department: { source: 'ldap', column: 'ou' }, hiredOn: { source: 'upload', column: 'Hired on' }, seniorityYears: { source: 'upload', column: 'Hired on' } });
    expect(hrFieldsFromUpload({ Nom: 'lastName' }, {})).toBeNull();
  });
});

describe('pool vehicles (Y16, R9)', () => {
  const desk = { 'X-Demo-User': 'desk-mobility' };
  it('refuses the same plate or space twice, deletes an unused vehicle, not a used one', async () => {
    const api = apiHandler(fx);
    const zoe = (await api.handle({ method: 'GET', url: '/api/fleet/vehicles/FV-02', headers: desk, body: undefined })).body as { vehicle?: Record<string, unknown> } & Record<string, unknown>;
    const v = (zoe.vehicle ?? zoe) as Record<string, unknown>;
    const { id: _id, odometerKm: _o, energyPct: _e, bookableByText: _b, ...body } = v;
    const twice = await api.handle({ method: 'POST', url: '/api/fleet/vehicles', headers: desk, body: { ...body, name: 'Zoe again' } });
    expect(twice.status).toBe(409);
    const made = await api.handle({ method: 'POST', url: '/api/fleet/vehicles', headers: desk, body: { ...body, name: 'New car', plate: 'VD 777 777', space: 'F42' } });
    expect(made.status).toBe(200);
    const id = (made.body as { id: string }).id;
    expect((await api.handle({ method: 'DELETE', url: `/api/fleet/vehicles/${id}`, headers: desk, body: undefined })).status).toBe(200);
    expect((await api.handle({ method: 'GET', url: `/api/fleet/vehicles/${id}`, headers: desk, body: undefined })).status).toBe(404);
    expect((await api.handle({ method: 'DELETE', url: '/api/fleet/vehicles/FV-02', headers: desk, body: undefined })).status).toBe(409);
  });
});
