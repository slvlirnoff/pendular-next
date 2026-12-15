/**
 * ST10b: a statement reads one person's grants, bookings and releases (payrollInputsFor), not the
 * whole company. Its lines must be the company-wide ones filtered to that person, for every person.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { statementOf } from '@pareto/parking';
import { openApp } from '../src/app.js';

describe('statement on one person’s data (ST10b)', () => {
  it('matches the company-wide statement for every employee, this year and last', async () => {
    const { service: svc } = await openApp(loadFixtures());
    await svc.withData(() => {
      const all = svc.payrollInputs();
      const year = Number(svc.today().slice(0, 4));
      let compared = 0;
      for (const e of svc.db.all('employees')) {
        for (const y of [year - 1, year]) {
          const whole = statementOf(e.id, y, all);
          expect(statementOf(e.id, y, svc.payrollInputsFor(e.id)), `${e.id} ${y}`).toEqual(whole);
          if (whole.months.length) compared++;
        }
      }
      expect(compared).toBeGreaterThan(50);
    });
  }, 120_000);
});
