/**
 * pnpm world:run --from 2026-12-09 --to 2026-12-18 [--seed 7] [--out out/world]
 *
 * Runs the world over the dates against an in-process tool loaded with the demo data, then writes
 * days.jsonl (one line a day), log.json (writes by route, refusals) and state.json (the tool's db).
 */
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFixtures } from '@pareto/parking/node';
import { Tool } from './api.js';
import { buildWorld } from './model.js';
import { runWorld } from './run.js';

const arg = (k: string, d?: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const from = arg('from', '2026-12-09')!;
const to = arg('to', '2026-12-18')!;
const seed = Number(arg('seed', '7'));
const out = arg('out', 'out/world')!;

mkdirSync(out, { recursive: true });
const fx = loadFixtures();
const t0 = Date.now();
const tool = await Tool.open(fx);
const scenario = arg('scenario');
if (scenario) {
  const r = await tool.call('POST', '/api/demo/scenario', 'desk-mobility', { name: scenario });
  if (r.status !== 200) throw new Error(`scenario ${scenario}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
}
const world = buildWorld(fx, seed, { from, to });
console.log(`world: ${world.people.size} people, ${world.customers.size} customers, tool at ${tool.now} (${Date.now() - t0} ms)`);
const days = join(out, 'days.jsonl');
writeFileSync(days, '');
await runWorld(tool, world, from, to, undefined, (log) => {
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
      (['go', 'go2', 'go3', 'trips', 'back', 'travelDesk'].map((k) => (log.steps[k] && Object.keys(log.steps[k]!).length ? ` | ${k} ${JSON.stringify(log.steps[k])}` : '')).join('')) +
      (log.steps.desk ? ` | desk ${JSON.stringify(log.steps.desk)}` : '') +
      ` | ${Math.round((Date.now() - t0) / 1000)} s`,
  );
});
writeFileSync(join(out, 'log.json'), JSON.stringify(tool.log, null, 1));
console.log(`writes: ${JSON.stringify(tool.log.calls)}`);
console.log(`refusals: ${tool.log.refusals.length}`);
