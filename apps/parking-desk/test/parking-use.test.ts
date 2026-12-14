/** Reports review U2 (14 Dec): Parking use sits under Reports for the mobility manager, HR, finance and the auditor (Q6). */
import { describe, expect, it } from 'vitest';
import { ROLE_ACCESS } from '@pareto/parking/contract';
import { menuFor } from '../src/lib/menu.js';

const paths = (role: keyof typeof ROLE_ACCESS) => menuFor(ROLE_ACCESS[role].see, role).groups.flatMap((g) => g.items.map((i) => i.path));

describe('Parking use in the menu (U2)', () => {
  it('shows for mobility manager, HR, finance and the auditor, not reception or the fleet manager', () => {
    for (const r of ['mobilityManager', 'hr', 'finance', 'auditor'] as const) expect(paths(r), r).toContain('parking-use');
    for (const r of ['reception', 'fleetManager'] as const) expect(paths(r), r).not.toContain('parking-use');
  });
  it('goes with the parking module', () => {
    expect(menuFor(ROLE_ACCESS.mobilityManager.see, 'mobilityManager', { parking: false } as never).groups.flatMap((g) => g.items.map((i) => i.path))).not.toContain('parking-use');
  });
});
