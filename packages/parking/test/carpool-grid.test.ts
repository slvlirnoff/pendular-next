/** Perf D (10 Dec): crews found by the area grid are exactly those of the full comparison. */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { buildContext } from '../src/insights/people.js';
import { carpoolCrews } from '../src/insights/carpool.js';
import { companyConfigOf } from '../src/config.js';

const fx = loadFixtures();

describe('carpool crews by area', () => {
  it('match the full comparison on the demo staff, and a second call gives the kept answer', () => {
    const ctx = buildContext({
      config: companyConfigOf(fx.company.company),
      employees: fx.employees.employees,
      commutes: fx.commutes.records,
      grants: fx.seed.grants,
      survey: fx.seed.survey ?? [],
      sites: fx.company.sites,
      offers: fx.company.offers,
      today: fx.company.demoToday,
    });
    const full = carpoolCrews(ctx, { exhaustive: true });
    const grid = carpoolCrews(ctx);
    expect(full.length).toBeGreaterThan(5);
    expect(grid).toEqual(full);
    expect(carpoolCrews(ctx)).toBe(grid);
  });
});
