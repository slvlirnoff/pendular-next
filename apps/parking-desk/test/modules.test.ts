/** Company modules: a switched-off module's screens leave the desk menu; a group left empty goes. */
import { describe, expect, it } from 'vitest';
import { ROLE_ACCESS } from '@pareto/parking/contract';
import { flatMenu, menuFor } from '../src/lib/menu.js';

const see = ROLE_ACCESS.mobilityManager.see;
const paths = (m: ReturnType<typeof menuFor>) => flatMenu(m).map((i) => i.path);

describe('menu and modules', () => {
  it('everything shows when the modules are on (or unknown yet)', () => {
    expect(paths(menuFor(see, 'mobilityManager'))).toEqual(paths(menuFor(see, 'mobilityManager', { fleet: true, travelExpense: true, carpool: true })));
    expect(paths(menuFor(see, 'mobilityManager'))).toEqual(expect.arrayContaining(['crews', 'fleet', 'travel', 'travel-policy', 'fleet-report']));
  });
  it('hides each module on its own, and the travel group when both travel modules are off', () => {
    const p = paths(menuFor(see, 'mobilityManager', { fleet: false, travelExpense: true, carpool: false }));
    expect(p).not.toContain('crews');
    expect(p).not.toContain('fleet');
    expect(p).not.toContain('fleet-report');
    expect(p).toContain('travel');
    // Trips and claims also holds pool car approvals and damage: it stays while fleet is on.
    expect(paths(menuFor(see, 'mobilityManager', { fleet: true, travelExpense: false, carpool: true }))).toEqual(expect.arrayContaining(['travel', 'fleet']));
    expect(paths(menuFor(see, 'mobilityManager', { fleet: true, travelExpense: false, carpool: true }))).not.toContain('travel-policy');
    const none = menuFor(see, 'mobilityManager', { fleet: false, travelExpense: false, carpool: true });
    expect(none.groups.some((g) => g.id === 'travel')).toBe(false);
    expect(paths(none)).toContain('crews');
  });
});
