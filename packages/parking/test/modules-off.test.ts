/**
 * Modules (14 Dec 2026): what a switched-off module leaves out of the contract's answers: the setup
 * checklist, the person page's actions, the welcome news, ledger lines, configuration values, desk areas.
 */
import { describe, expect, it } from 'vitest';
import { areaOn, configKeyOn, ledgerKindShown, onboardingReview, personActions, ROLE_MODULE, welcomeNews, type OnboardingInput } from '../src/contract/index.js';
import { blankCompany, defaultCompanyConfig } from '../src/contract/onboarding.js';
import type { CompanyModules, Employee } from '../src/types.js';

const ALL: CompanyModules = { parking: true, fleet: true, travelExpense: true, carpool: true, survey: true, operations: true };
const TRAVEL: CompanyModules = { parking: false, fleet: false, travelExpense: true, carpool: false, survey: false, operations: false };
const FLEET: CompanyModules = { parking: false, fleet: true, travelExpense: false, carpool: false, survey: false, operations: false };

const input = (modules: CompanyModules): OnboardingInput => ({
  company: { ...blankCompany('Alpina', 'alpina', 'en'), legalEntities: ['Alpina SA'], config: { ...defaultCompanyConfig(), modules } },
  sites: [{ id: 'cully', name: 'Cully', shifts: [] } as unknown as OnboardingInput['sites'][0]],
  carParks: [],
  pools: [],
  offers: [],
  exclusivityGroups: [],
  roundPolicies: [],
  rounds: [],
  employees: [{ siteId: 'cully', geocoded: true }],
  deskUsers: [{ role: 'mobilityManager' }, { role: 'hr' }],
});
const ids = (v: ReturnType<typeof onboardingReview>) => v.steps.map((s) => s.id);

describe('setup checklist and modules', () => {
  it('with parking on, a company with no car park and no offer is not ready', () => {
    const v = onboardingReview(input(ALL));
    expect(ids(v)).toEqual(expect.arrayContaining(['carParks', 'slots', 'offers', 'tiers', 'travel']));
    expect(v.ready).toBe(false);
  });
  // The HR mapping step stays to do in this bare company, whatever the modules.
  const todo = (v: ReturnType<typeof onboardingReview>) => v.steps.filter((x) => x.state === 'todo' || x.state === 'fix').map((x) => x.id);
  it('a travel-only company has no car park, slot, offer or tier step and nothing parking left to do', () => {
    const v = onboardingReview(input(TRAVEL));
    for (const gone of ['carParks', 'slots', 'offers', 'tiers']) expect(ids(v), gone).not.toContain(gone);
    expect(ids(v)).toContain('travel');
    expect(v.steps.flatMap((s) => s.problems.map((p) => p.key))).not.toContain('noExclusionZone');
    expect(todo(v)).toEqual(['hr']);
    expect(todo(onboardingReview(input(ALL)))).toEqual(expect.arrayContaining(['carParks', 'offers', 'tiers']));
  });
  it('a fleet-only company keeps the car parks step (fleet car spaces) but needs no car park', () => {
    const v = onboardingReview(input(FLEET));
    expect(ids(v)).toContain('carParks');
    expect(v.steps.find((s) => s.id === 'carParks')!.state).toBe('done');
    expect(ids(v)).not.toContain('offers');
    expect(todo(v)).toEqual(['hr']);
  });
  it('with neither travel expenses nor fleet vehicles there is no travel step', () => {
    expect(ids(onboardingReview(input({ parking: true, fleet: false, travelExpense: false, carpool: true, survey: true, operations: true })))).not.toContain('travel');
  });
});

describe('person actions and welcome news without parking', () => {
  const e = { id: 'E-1', firstName: 'Ana', employment: {} } as unknown as Employee;
  it('nothing new to start; contact, message and address stay', () => {
    expect(personActions(e, [], '2026-12-09', [], false)).toEqual(['logContact', 'message', 'changeAddress']);
    expect(personActions(e, [], '2026-12-09')).toEqual(expect.arrayContaining(['newRequest', 'book', 'visitor', 'grant']));
  });
  it('the welcome names no space, subsidy or occasional days', () => {
    for (const when of ['upload', 'soon'] as const) {
      const n = welcomeNews(e, '2027-02-01', when, '2026-12-09', false);
      for (const text of Object.values(n.body)) expect(text).not.toMatch(/space|place|Platz|posto|subsid|abonnement|occasion|Gelegenheit/i);
      expect(welcomeNews(e, '2027-02-01', when, '2026-12-09').body.en).toMatch(/space/);
    }
  });
});

describe('module maps', () => {
  it('ledger lines of a switched-off module show only with an amount', () => {
    expect(ledgerKindShown('permitFee', TRAVEL)).toBe(false);
    expect(ledgerKindShown('permitFee', TRAVEL, true)).toBe(true);
    expect(ledgerKindShown('travelRefund', TRAVEL)).toBe(true);
    expect(ledgerKindShown('fleetUsage', TRAVEL)).toBe(false);
  });
  it('configuration values, desk areas and roles follow their module', () => {
    expect(configKeyOn('carpool', TRAVEL)).toBe(false);
    expect(configKeyOn('exclusionZone', TRAVEL)).toBe(false);
    expect(configKeyOn('payroll', TRAVEL)).toBe(true);
    expect(areaOn('occupancy', TRAVEL)).toBe(false);
    expect(areaOn('setup', FLEET)).toBe(true);
    expect(areaOn('setup', TRAVEL)).toBe(false);
    expect(areaOn('travel', FLEET)).toBe(true);
    expect(ROLE_MODULE.reception).toBe('parking');
  });
});
