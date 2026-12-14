/**
 * pnpm world:run --from 2026-12-09 --to 2026-12-18 [--seed 7] [--out out/world]
 *
 * Runs the world over the dates against an in-process tool loaded with the demo data, then writes
 * days.jsonl (one line a day), log.json (writes by route, refusals) and state.json (the tool's db).
 */
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { addDays } from '@pareto/parking/dates';
import { overCapacity, tzOffset } from '@pareto/parking';
import { loadFixtures } from '@pareto/parking/node';
import { Tool } from './api.js';
import { buildWorld } from './model.js';
import { defaultSteps, runWorld } from './run.js';
import { CAST, setPool, startOn } from './start.js';
import { addLocalPlaces, followPlaces, holdNextRoundOpen, setUp, turnover } from './year.js';
import { slimSnapshot, writeJsonGz, type Snapshot } from './snapshot.js';
import type { AuditEvent } from '@pareto/parking/contract';
import { cleanAudit } from './audit.js';
import { useCompany } from './company.js';

const arg = (k: string, d?: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const from = arg('from', '2026-12-09')!;
const to = arg('to', '2026-12-18')!;
const seed = Number(arg('seed', '7'));
const out = arg('out', 'out/world')!;
const pools: string[] = [];

mkdirSync(out, { recursive: true });
const fmt = (u?: { capacity: number; cars: number; permits: number; released: number; rebooked: number; dayGranted: number; dayWaitlisted: number }) => (u ? `cars ${u.cars}/${u.capacity} permits ${u.permits} rel ${u.released} reb ${u.rebooked} day ${u.dayGranted} wait ${u.dayWaitlisted}` : '');
// --demo-dir data/demo/companies/<id>/fixtures: another demo company (default: Demo SA in data/demo).
const demoDir = arg('demo-dir');
const fx = demoDir ? loadFixtures(demoDir) : loadFixtures();
const company = useCompany(fx);
const t0 = Date.now();
// --state <state.json>: go on from a saved state (a world run's end) instead of the seed.
// Year mode: staff turnover and the places near the sites, before the company is set up.
const turn = process.argv.includes('--year') ? turnover(fx, seed, CAST) : null;
// Demo SA's places around Lausanne (other demo companies bring their own in fleet.json).
if (process.argv.includes('--year') && company.demoSa) addLocalPlaces(fx);
const tool = await Tool.open(fx, arg('state'));
const scenario = arg('scenario');
if (scenario) {
  const r = await tool.call('POST', '/api/demo/scenario', 'desk-mobility', { name: scenario });
  if (r.status !== 200) throw new Error(`scenario ${scenario}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
}
// W4: --year sets Demo SA up from an empty company on 5 Jan 2026 and lives from there.
const year = process.argv.includes('--year');
const poolArgs = process.argv.flatMap((a, i) => (a === '--pool' ? [process.argv[i + 1]!] : []));
// Year mode: HQ sized so the year has some friction (run 4, 13 Dec: day waitlist on ~1 day in 5, half the releases taken again).
const YEAR_POOLS: Record<string, number> = company.demoSa ? { 'lhq-garage-yearly': 170, 'lhq-garage-occasional': 10 } : {};
if (year) console.log('setup:', JSON.stringify(await setUp(tool, fx, undefined, { ...YEAR_POOLS, ...Object.fromEntries(poolArgs.map((p) => [p.split('=')[0]!, Number(p.split('=')[1])])) })));
// W4: --start drops the seed's synthetic daily layer from `from` on and starts the clock there.
const leave = new Set<string>();
if (process.argv.includes('--start')) {
  console.log('start:', JSON.stringify(await startOn(tool, from)));
  for (const id of CAST) leave.add(id);
}
// --pool lhq-garage-occasional=20 (repeatable): the desk sets a pool's size first.
if (!year) pools.push(...poolArgs);
for (const p of pools) {
  const [id, n] = p.split('=');
  await setPool(tool, id!, Number(n));
}
const world = buildWorld(fx, seed, { from, to });
for (const [id, end] of turn?.leavers ?? []) world.people.get(id)!.employment.to = end;
if (turn) console.log(`turnover: ${turn.joiners.length} joiners, ${turn.leavers.size} leavers`);
followPlaces(tool, world);
console.log(`world: ${world.people.size} people, ${world.customers.size} customers, tool at ${tool.now} (${Date.now() - t0} ms)`);
const days = join(out, 'days.jsonl');
writeFileSync(days, '');
// --quiet-from 2026-12-03: from that day the desk leaves new things open (work waiting on the demo morning).
const quietFrom = arg('quiet-from', year ? '2026-12-03' : undefined);
const steps = await defaultSteps(tool, world, leave, { from, to, ...(quietFrom ? { quietFrom } : {}) });
if (year) {
  steps.unshift({ at: '06:30', name: 'year', run: async (t) => ({ held: (await holdNextRoundOpen(t)).length }) });
}
await runWorld(tool, world, from, to, steps, (log) => {
  appendFileSync(days, `${JSON.stringify(log)}\n`);
  const a = log.arrive;
  const s = log.steps.plan as { released?: number; asked?: number } | undefined;
  console.log(
    `${log.date} ${log.working ? '' : '(off) '}` +
      (a ? `present ${a.present} car ${a.byMode.car} pt ${a.byMode.pt} bike ${a.byMode.bike} home ${a.byMode.home} sick ${a.byMode.sick} cars ${JSON.stringify(a.carsByPark)} away ${a.turnedAway}` : '') +
      (s ? ` | released ${s.released} asked ${s.asked}` : '') +
      (log.steps.ask && Object.keys(log.steps.ask).length ? ` | ask ${JSON.stringify(log.steps.ask)}` : '') +
      (log.bookings ? ` | days ${JSON.stringify(log.bookings)}` : '') +
      (log.ran.length ? ` | ran ${log.ran.join(',')}` : '') +
      (['go', 'go2', 'go3', 'trips', 'back', 'travelDesk', 'life', 'deskLife', 'facilities'].map((k) => (log.steps[k] && Object.keys(log.steps[k]!).length ? ` | ${k} ${JSON.stringify(log.steps[k])}` : '')).join('')) +
      (log.steps.desk ? ` | desk ${JSON.stringify(log.steps.desk)}` : '') +
      (log.usage ? Object.entries(company.park).map(([site, park]) => ` | ${site} ${fmt(log.usage![park])}`).join('') : '') +
      ` | ${Math.round((Date.now() - t0) / 1000)} s`,
  );
});
// --wake 07:00: the demo opens on the morning after the last day (the day itself is left to people).
const wake = arg('wake', '');
if (wake) await tool.clock(`${addDays(to, 1)}T${wake}:00${tzOffset(addDays(to, 1), wake, 'Europe/Zurich')}`);
// Other demo companies: the people on the sign-in cards (Demo SA's come from its fixtures).
if (!company.demoSa && Object.keys(fx.employees.personas ?? {}).length) tool.db.meta.cast = { ...fx.employees.personas };
writeFileSync(join(out, 'log.json'), JSON.stringify(tool.log, null, 1));
// The tool's whole state at the end (what POST /api/demo/restore can load, W4).
// Other demo companies: gzipped, as the API loads them (PARKING_DEMO_COMPANIES/<id>/state.json.gz).
// Slimmed like data/demo/world (src/snapshot.ts) and streamed: the hospital group's state is past one string.
if (demoDir) await writeJsonGz(join(out, 'state.json.gz'), slimSnapshot(tool.db.snapshot() as unknown as Snapshot));
else writeFileSync(join(out, 'state.json'), JSON.stringify(tool.db.snapshot()));
// The audit trail of the run (the API loads audit.json.gz from beside its start state).
// The run's audit trail, without the world's own marks (src/audit.ts).
const audit = await cleanAudit((await tool.auditLines()) as AuditEvent[]);
await writeJsonGz(join(out, 'audit.json.gz'), audit);
console.log(`audit lines: ${audit.length}`);
console.log(`writes: ${JSON.stringify(tool.log.calls)}`);
console.log(`refusals: ${tool.log.refusals.length}`);
// Cyprien 14 Dec: never over capacity. Any pool-day over its spaces fails the run (--allow-over to keep it).
{
  const until = addDays(to, 40);
  const ctx = tool.service.ctxWindow(from, until);
  const over = overCapacity(tool.db.all('carParks').map((c) => c.id), from, until, ctx);
  console.log(`over capacity: ${over.length} pool-days`);
  for (const o of over.slice(0, 20)) console.log(`  ${o.date} ${o.poolId} ${o.used}/${o.capacity}`);
  if (over.length && !process.argv.includes('--allow-over')) process.exitCode = 1;
}
