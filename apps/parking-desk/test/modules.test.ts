/** Company modules: a switched-off module's screens leave the desk menu; a group left empty goes. */
import { describe, expect, it } from 'vitest';
import { ROLE_ACCESS } from '@pareto/parking/contract';
import { flatMenu, menuFor } from '../src/lib/menu.js';
import { configGroupsFor, modulePart } from '../src/screens/CompanyConfig.js';
import { configTabsFor } from '../src/screens/Onboarding.js';

const see = ROLE_ACCESS.mobilityManager.see;
const paths = (m: ReturnType<typeof menuFor>) => flatMenu(m).map((i) => i.path);

describe('menu and modules', () => {
  it('everything shows when the modules are on (or unknown yet)', () => {
    expect(paths(menuFor(see, 'mobilityManager'))).toEqual(paths(menuFor(see, 'mobilityManager', { parking: true, fleet: true, travelExpense: true, carpool: true, survey: true })));
    expect(paths(menuFor(see, 'mobilityManager'))).toEqual(expect.arrayContaining(['crews', 'fleet', 'travel', 'business-setup', 'operations', 'fleet-report']));
    // SV0: the survey module hides the Survey screen.
    expect(paths(menuFor(see, 'mobilityManager', { parking: true, fleet: true, travelExpense: true, carpool: true, survey: false }))).not.toContain('survey');
  });
  it('hides each module on its own, and the travel group when both travel modules are off', () => {
    const p = paths(menuFor(see, 'mobilityManager', { parking: true, fleet: false, travelExpense: true, carpool: false }));
    expect(p).not.toContain('crews');
    expect(p).not.toContain('fleet');
    expect(p).not.toContain('fleet-report');
    expect(p).toContain('travel');
    // Trips and claims also holds pool car approvals and damage: it stays while fleet is on.
    expect(paths(menuFor(see, 'mobilityManager', { parking: true, fleet: true, travelExpense: false, carpool: true }))).toEqual(expect.arrayContaining(['travel', 'fleet']));
    // JM task 2 (O2, 15 Dec): Business setup holds the request types (a new place needs no module) and the travel policy tabs.
    expect(paths(menuFor(see, 'mobilityManager', { parking: true, fleet: true, travelExpense: false, carpool: true }))).toContain('business-setup');
    const none = menuFor(see, 'mobilityManager', { parking: true, fleet: false, travelExpense: false, carpool: true });
    expect(none.groups.find((g) => g.id === 'travel')?.items.map((i) => i.path)).toEqual(['business-setup']);
    expect(paths(menuFor(see, 'mobilityManager', { parking: true, fleet: true, travelExpense: true, carpool: true, operations: false }))).not.toContain('operations');
    expect(paths(none)).toContain('crews');
  });
  it('a travel-only company (parking off, 14 Dec): no parking screen, travel and people stay', () => {
    const p = paths(menuFor(see, 'mobilityManager', { parking: false, fleet: false, travelExpense: true, carpool: false }));
    for (const gone of ['requests', 'grants', 'rounds', 'occupancy', 'crews', 'offers', 'processes', 'setup', 'parking-use']) expect(p, gone).not.toContain(gone);
    expect(p).toEqual(expect.arrayContaining(['inbox', 'travel', 'business-setup', 'employees', 'users', 'onboarding']));
  });
});

describe('company configuration and modules (14 Dec)', () => {
  const travel = { parking: false, fleet: false, travelExpense: true, carpool: false };
  const all = { parking: true, fleet: true, travelExpense: true, carpool: true };
  it('a fleet-only company keeps the car parks screen (fleet car spaces)', () => {
    expect(paths(menuFor(see, 'mobilityManager', { parking: false, fleet: true, travelExpense: false, carpool: false }))).toEqual(expect.arrayContaining(['setup', 'fleet', 'business-setup']));
  });
  it('tabs and values of a switched-off module go', () => {
    expect(configTabsFor(all)).toContain('carpool');
    expect(configTabsFor(travel)).not.toContain('carpool');
    expect(configTabsFor(travel)).toEqual(expect.arrayContaining(['general', 'sites', 'calendar', 'eligibility', 'money', 'hr', 'values', 'checklist']));
    const keys = configGroupsFor(travel).flatMap((g) => g.keys);
    for (const gone of ['exclusionZone', 'spaceYearlyChf', 'releaseCredit', 'visitor', 'closureCompensation', 'carpool']) expect(keys, gone).not.toContain(gone);
    expect(keys).toEqual(expect.arrayContaining(['payroll', 'badPt', 'notifications']));
  });
  it('payroll wage codes of a switched-off module go', () => {
    const v = modulePart('payroll', { cutOffDay: 18, wageCodes: { permitFee: '5410', travelRefund: '6200', fleetUsage: '7000' } }, travel) as { wageCodes: Record<string, string> };
    expect(Object.keys(v.wageCodes)).toEqual(['travelRefund']);
  });
});
