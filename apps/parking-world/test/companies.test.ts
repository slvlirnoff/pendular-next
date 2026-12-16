import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { modulesOfOffer } from '@pareto/parking/contract';
import type { CompanyFile } from '@pareto/parking/fixtures';
import { generateCompany } from '../../../data/demo/companies/make.js';
import { PROFILES, profileOf } from '../../../data/demo/companies/profiles.js';
import { serialize } from '../../../data/demo/synth.js';
import { Tool } from '../src/api.js';
import { shape, useCompany } from '../src/company.js';
import { buildWorld } from '../src/model.js';
import { defaultSteps, runWorld } from '../src/run.js';
import { followPlaces, setUp } from '../src/year.js';

/** A demo company's fixtures in a temporary folder (as make.ts writes them). */
function fixturesOf(id: string): string {
  const dir = mkdtempSync(join(tmpdir(), `company-${id}-`));
  for (const [name, data] of Object.entries(generateCompany(profileOf(id)))) writeFileSync(join(dir, name), serialize(name, data));
  return dir;
}

describe('other demo companies (data/demo/companies)', () => {
  it('every profile makes a company whose ids hold together', () => {
    for (const p of PROFILES.filter((x) => x.staff <= 200)) {
      const c = generateCompany(p)['company.json'] as CompanyFile;
      const parks = new Set(c.carParks.map((x) => x.id));
      const sites = new Set(c.sites.map((x) => x.id));
      const pools = new Set(c.pools.map((x) => x.id));
      for (const x of c.pools) expect(parks.has(x.carParkId)).toBe(true);
      for (const o of c.offers) {
        for (const id of o.carParkIds) expect(parks.has(id), `${p.id} ${o.id} ${id}`).toBe(true);
        for (const id of o.siteIds) expect(sites.has(id), `${p.id} ${o.id} ${id}`).toBe(true);
        if (o.roundPolicyId) expect(c.roundPolicies.some((r) => r.id === o.roundPolicyId)).toBe(true);
      }
      for (const r of c.roundPolicies) for (const t of r.tiers) for (const id of t.poolIds) expect(pools.has(id), `${p.id} ${r.id} ${id}`).toBe(true);
      expect(c.company.config?.modules?.parking).toBe(p.modules.parking);
      // No module: no offer of that kind.
      // JM task 2 (O7): with parking off only the request types that need no parking (a new place, a business request).
      if (!p.modules.parking) expect(c.offers.filter((o) => modulesOfOffer(o).includes('parking'))).toEqual([]);
      for (const u of c.deskUsers) expect(u.email?.endsWith(`@${p.domain}`)).toBe(true);
    }
  });

  it.each([
    ['atelier-nord', 'POST /api/me/bookings 200'],
    ['broye-services', 'POST /api/me/fleet-bookings/:id/checkout 200'],
    ['conseil-lavaux', 'POST /api/me/trips/:id/choose 200'],
  ])('%s is set up through the API and lives two weeks', async (id, busy) => {
    const fx = loadFixtures(fixturesOf(id));
    expect(useCompany(fx).demoSa).toBe(false);
    const tool = await Tool.open(fx);
    const setup = await setUp(tool, fx);
    expect(setup.employees).toBe(profileOf(id).staff);
    const w = buildWorld(fx, 7, { from: '2026-01-06', to: '2026-01-23' });
    followPlaces(tool, w);
    // Nobody of Demo SA's stories: the facts are this company's.
    expect([...w.customers.values()].some((c) => /EPFL|CHUV|Prilly/.test(c.name))).toBe(false);
    await runWorld(tool, w, '2026-01-06', '2026-01-23', await defaultSteps(tool, w, new Set(), { from: '2026-01-06', to: '2026-01-23' }));
    const calls = tool.log.calls;
    expect(Object.keys(calls).filter((k) => / 5\d\d$/.test(k))).toEqual([]);
    expect(calls[busy] ?? 0).toBeGreaterThan(0);
    // A company without parking: nobody asked for a space.
    if (!shape.parking) expect(Object.keys(calls).filter((k) => k.startsWith('POST /api/me/bookings') || k.startsWith('POST /api/me/requests'))).toEqual([]);
    expect(tool.log.refusals.length).toBeLessThan(5);
  }, 60_000);
});
