/**
 * ST10b: a statement reads one person's grants, bookings and releases (payrollInputsFor), not the
 * whole company. Its lines must be the company-wide ones filtered to that person, for every person.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { isPeriodGrant, payrollMonthView, payrollYear, statementOf } from '@pareto/parking';
import { openApp } from '../src/app.js';

describe('statement on one person’s data (ST10b)', () => {
  it('matches the company-wide statement for every employee, this year and last', async () => {
    const { service: svc } = await openApp(loadFixtures());
    const year = Number(svc.today().slice(0, 4));
    let compared = 0;
    // One read per person (a read may load and run again; the store can drop what it loaded in between).
    // With nothing kept in memory (PARKING_TEST_EXTERNAL=1) every read loads: one person in eight there.
    const step = process.env.PARKING_TEST_EXTERNAL === '1' ? 8 : 1;
    for (const id of await svc.withData(() => svc.db.all('employees').map((e) => e.id).filter((_, i) => i % step === 0))) {
      for (const y of [year - 1, year]) {
        const [whole, mine] = await svc.withData(() => [statementOf(id, y, svc.payrollInputs()), statementOf(id, y, svc.payrollInputsFor(id))] as const);
        expect(mine, `${id} ${y}`).toEqual(whole);
        if (whole.months.length) compared++;
      }
    }
    expect(compared).toBeGreaterThan(50 / step);
  }, 300_000);

  it('payroll month and year need only the period attributions (what the SQL store reads)', async () => {
    const { service: svc } = await openApp(loadFixtures());
    await svc.withData(() => {
      const all = svc.payrollInputs();
      const copies = new Map<string, ReturnType<typeof all.ledger>>();
      // Own ledger arrays: payroll keeps lines per ledger array, the lean run must not reuse the full run's.
      const lean = { ...all, grants: all.grants.filter(isPeriodGrant), bookings: [], ledger: (m: string) => copies.get(m) ?? (copies.set(m, [...all.ledger(m)]), copies.get(m)!) };
      const year = Number(svc.today().slice(0, 4));
      for (const m of ['01', '06', '11', '12']) expect(payrollMonthView(`${year}-${m}`, lean), m).toEqual(payrollMonthView(`${year}-${m}`, all));
      expect(payrollYear(year, lean)).toEqual(payrollYear(year, all));
    });
  }, 120_000);
});
