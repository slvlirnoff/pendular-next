/**
 * pnpm --filter @pareto/parking-world exec tsx src/report.ts out/world
 * Month by month from days.jsonl: who came and how, and per car park how full it got, permits,
 * releases and how many were taken again, day requests granted and waiting.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DayLog } from './run.js';

const dir = process.argv[2] ?? 'out/world';
const days = readFileSync(join(dir, 'days.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as DayLog).filter((d) => d.working && d.arrive && d.usage);
const months = new Map<string, DayLog[]>();
for (const d of days) (months.get(d.date.slice(0, 7)) ?? months.set(d.date.slice(0, 7), []).get(d.date.slice(0, 7))!).push(d);
const avg = (ds: DayLog[], f: (d: DayLog) => number) => Math.round(ds.reduce((s, d) => s + f(d), 0) / ds.length);
const parks = Object.keys(days[0]?.usage ?? {});
const head = ['month', 'office', 'car', 'pt', 'bike', 'home', ...parks.flatMap((p) => [`${p} cars`, 'max', 'cap', 'permits', 'rel', 'reb', 'day', 'wait'])];
console.log(head.join('\t'));
for (const [m, ds] of months) {
  const row: (string | number)[] = [m, avg(ds, (d) => d.arrive!.present), avg(ds, (d) => d.arrive!.byMode.car), avg(ds, (d) => d.arrive!.byMode.pt), avg(ds, (d) => d.arrive!.byMode.bike), avg(ds, (d) => d.arrive!.byMode.home)];
  for (const p of parks) {
    const u = (k: keyof NonNullable<DayLog['usage']>[string]) => avg(ds, (d) => d.usage![p]![k]);
    row.push(u('cars'), Math.max(...ds.map((d) => d.usage![p]!.cars)), u('capacity'), u('permits'), u('released'), u('rebooked'), u('dayGranted'), u('dayWaitlisted'));
  }
  console.log(row.join('\t'));
}
