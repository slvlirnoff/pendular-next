/**
 * M1 (Cyprien, 11 Dec): a yearly subsidy pays the same amount every month, so the payroll month's
 * "Fixed amounts" lists real changes only (joiners, leavers, starts, ends), not rappen of rounding.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import type { PayrollMonthView } from '@pareto/parking/contract';
import { openApp } from '../src/app.js';

describe('M1 payroll fixed amounts', () => {
  it('November and December list no subsidy change made of rounding', async () => {
    const p = await openApp(loadFixtures());
    for (const m of ['2026-11', '2026-12']) {
      const res = await p.app.request(`/api/payroll/${m}`, { headers: { 'X-Demo-User': 'desk-hr' } });
      expect(res.status).toBe(200);
      const v = (await res.json()) as PayrollMonthView;
      const fixed = v.changes.filter((c) => !['occasionalFee', 'releaseCredit'].includes(c.kind));
      expect(fixed.length).toBeLessThan(15);
      expect(fixed.filter((c) => Math.abs(Math.abs(c.chf) - Math.abs(c.previousChf)) < 0.1)).toEqual([]);
    }
  });
});
