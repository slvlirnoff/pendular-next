import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { DEMO_ADDRESS_CHECKS_MAX } from '../../../data/demo/synth.js';

// Cyprien 11 Dec: the demo dashboard shows at most four addresses to check.
describe('demo addresses to check', () => {
  it('keeps the address stories and no more than four rows', async () => {
    const { app } = await openApp(loadFixtures());
    const r = await app.request('/api/desk/address-checks', { headers: { 'X-Demo-User': 'desk-mobility' } });
    const rows = (await r.json()) as { employeeId: string; source: string; level: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(DEMO_ADDRESS_CHECKS_MAX);
    expect(rows.find((x) => x.employeeId === 'E-0408')?.source).toBe('employee');
  });
});
