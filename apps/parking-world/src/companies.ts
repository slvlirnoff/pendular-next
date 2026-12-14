/**
 * Demo companies built without a year of use (14 Dec 2026), written where the API loads them
 * (data/demo/companies/<id>/state.json.gz + audit.json.gz, PARKING_DEMO_COMPANIES):
 *
 *   new-company           an empty company with one desk user: the onboarding wizard from the start
 *   atelier-nord-day-one  Atelier Nord on the morning of its first upload (Wed 9 Dec 2026): sites, car
 *                         park, offers and tiers set, 50 people uploaded, addresses and commutes still
 *                         queued (the data jobs run when the API loads it, with the live services)
 *
 *   pnpm --filter @pareto/parking-world exec tsx src/companies.ts [new-company] [atelier-nord-day-one]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { demoOnboardingCalls, fillPath } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Fixtures } from '@pareto/parking/fixtures';
import type { AuditEvent } from '@pareto/parking/contract';
import { Tool } from './api.js';
import { cleanAudit } from './audit.js';
import { at } from './run.js';

const ROOT = resolve(import.meta.dirname, '../../..');
const OUT = resolve(ROOT, 'data/demo/companies');
const TODAY = '2026-12-09';

async function save(tool: Tool, id: string): Promise<void> {
  const dir = join(OUT, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json.gz'), gzipSync(JSON.stringify(tool.db.snapshot())));
  const audit = await cleanAudit((await tool.auditLines()) as AuditEvent[]);
  writeFileSync(join(dir, 'audit.json.gz'), gzipSync(JSON.stringify(audit)));
  console.log(`${id}: ${tool.db.all('employees').length} people, ${audit.length} audit lines, clock ${tool.now}`);
}

const must = async (tool: Tool, method: string, path: string, who: string, body?: unknown) => {
  const r = await tool.call(method, path, who, body);
  if (r.status !== 200) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
};

/** D5: nothing but a desk user, on the demo's today. */
async function newCompany(): Promise<void> {
  const tool = await Tool.open(loadFixtures(resolve(OUT, 'atelier-nord/fixtures')), undefined, { background: false });
  await tool.clock(at(TODAY, '07:30'));
  await must(tool, 'POST', '/api/demo/blank', 'desk-mobility', { name: 'Nouvelle entreprise SA', id: 'new-company' });
  await must(tool, 'PUT', '/api/desk-users', 'desk-mobility', [{ id: 'desk-mobility', name: 'Alex Morel', role: 'mobilityManager', readOnly: false, email: 'alex.morel@new-company.ch' }]);
  await save(tool, 'new-company');
}

/** D7: Atelier Nord set up and its staff uploaded this morning; the data jobs have not run. */
async function dayOne(): Promise<void> {
  const fx = loadFixtures(resolve(OUT, 'atelier-nord/fixtures'));
  const domain = 'day-one.atelier-nord.ch';
  const mail = (e?: string) => (e ? e.replace(/@.*$/, `@${domain}`) : e);
  const day: Fixtures = {
    ...fx,
    company: { ...fx.company, company: { ...fx.company.company, id: 'atelier-nord-day-one' }, deskUsers: fx.company.deskUsers.map((u) => ({ ...u, email: mail(u.email) })) },
    // As HR exports it: no coordinates yet (the address job geocodes them).
    employees: { ...fx.employees, employees: fx.employees.employees.map(({ vehicles: _v, carpool: _c, ...e }) => ({ ...e, email: mail(e.email)!, home: { address: e.home.address, postcode: e.home.postcode, town: e.home.town } })) as Fixtures['employees']['employees'] },
  };
  const tool = await Tool.open(day, undefined, { background: false });
  await tool.clock(at(TODAY, '07:30'));
  for (const c of demoOnboardingCalls(day)) {
    const [method, path] = c.key.split(' ') as [string, string];
    if (c.key === 'POST /api/rounds') continue;
    await must(tool, method, fillPath(path, c.params), 'desk-mobility', c.body);
  }
  await must(tool, 'PUT', '/api/desk-users', 'desk-mobility', day.company.deskUsers);
  await tool.clock(at(TODAY, '08:10'));
  const queue = (tool.db.meta as { dataQueue?: unknown }).dataQueue;
  console.log('data queue:', JSON.stringify(queue).slice(0, 300));
  await save(tool, 'atelier-nord-day-one');
}

const want = process.argv.slice(2);
if (!want.length || want.includes('new-company')) await newCompany();
if (!want.length || want.includes('atelier-nord-day-one')) await dayOne();
