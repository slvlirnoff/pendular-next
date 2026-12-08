/**
 * Prisme: the drives at rush hour between the 1 km squares around every car park and it, which
 * the reach engine reads instead of asking for them with every site (packages/reach).
 *
 *   pnpm tsx data/scripts/build-prisme-drives.ts [--fresh] [--parallel 3]
 *
 * Needs data/build/parking.json and the Valhalla service of data/scripts/build-valhalla.sh
 * (VALHALLA_URL, default http://127.0.0.1:8002). Writes data/build/prisme-drives.json:
 * { "rail:<id>": { <square>: minutes } }. Car parks already in the file are kept unless --fresh;
 * run it again after new road data. About 5 minutes on 4 cores.
 *
 * How: one search towards each car park, as the engine does towards a site (the road sections
 * reached, each with its time: packages/reach/src/sections.ts); a square reads the time at the
 * road nearest to its busiest hectare. A station car park is searched as far as its drive
 * counts, a city one as far as the drive to a site.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { REACH_RULES, loadGrid, loadParkSites, roadMinutes, valhallaSections, wgs84ToLv95, type ParkSite } from '../../packages/reach/src/index.js';

const root = resolve(import.meta.dirname, '../..');
const OUT = process.env.PRISME_DRIVES_PATH ?? resolve(root, 'data/build/prisme-drives.json');
const VALHALLA = process.env.VALHALLA_URL ?? 'http://127.0.0.1:8002';
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? '');
};
const fresh = process.argv.includes('--fresh');
const parallel = Number(arg('parallel') ?? 3);

/** Squares read around a station car park (its drive counts up to railMaxDriveMin) and a city one. */
const RAIL_KM = 30;
const RIDE_KM = REACH_RULES.carMaxKm;

const grid = loadGrid();
const { parkRail, cityParkRide } = loadParkSites(process.env.PARKING_PATH ?? resolve(root, 'data/build/parking.json'));
const drives: Record<string, Record<string, number>> = !fresh && existsSync(OUT) ? (JSON.parse(readFileSync(OUT, 'utf8')) as Record<string, Record<string, number>>) : {};
// A city car park is searched as far as a site: 150 MB of road sections, so one at a time.
const todo = (j: { site: ParkSite }): boolean => !drives[j.site.id];
// A drive to a station car park counts up to railMaxDriveMin: longer ones are not written.
const cityJobs = cityParkRide.map((site) => ({ site, km: RIDE_KM, maxMin: REACH_RULES.keepMin, keepMin: Infinity })).filter(todo);
const jobs = parkRail.map((site) => ({ site, km: RAIL_KM, maxMin: REACH_RULES.railMaxDriveMin, keepMin: REACH_RULES.railMaxDriveMin })).filter(todo);
// Car parks no longer in the list leave the file.
const known = new Set([...parkRail, ...cityParkRide].map((s) => s.id));
for (const id of Object.keys(drives)) if (!known.has(id)) delete drives[id];
console.log(`${parkRail.length} station car parks, ${cityParkRide.length} city car parks; ${jobs.length + cityJobs.length} to compute`);

const save = (): void => {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(`${OUT}.part`, JSON.stringify(drives));
  renameSync(`${OUT}.part`, OUT);
};

let next = 0;
let done = 0;
let failed = 0;
const t0 = Date.now();
const total = jobs.length + cityJobs.length;
const run = async (j: { site: ParkSite; km: number; maxMin: number; keepMin: number }): Promise<void> => {
  const p = wgs84ToLv95(j.site.lat, j.site.lon);
  const around = grid.km.filter((q) => Math.hypot(q.e - p.e, q.n - p.n) <= j.km * 1000);
  try {
    const r = await valhallaSections(VALHALLA, j.site, true, 'car', j.maxMin);
    const out: Record<string, number> = {};
    for (const q of around) {
      const m = roadMinutes(r, q.lat, q.lon);
      if (m != null && m <= j.keepMin) out[q.key] = Math.round(m * 10) / 10;
    }
    drives[j.site.id] = out;
  } catch (e) {
    failed++;
    console.error(`${j.site.id} ${j.site.name}: ${(e as Error).message}`);
  }
  if (++done % 50 === 0) {
    console.log(`${done}/${total} (${Math.round((Date.now() - t0) / 1000)} s)`);
    save();
  }
};
const worker = async (): Promise<void> => {
  for (;;) {
    const j = jobs[next++];
    if (!j) return;
    await run(j);
  }
};
// No await at the top: the data image runs this outside a package (deploy/update-data.sh).
void (async () => {
  for (const j of cityJobs) await run(j);
  await Promise.all(Array.from({ length: parallel }, worker));
  save();
  console.log(`${Object.keys(drives).length} car parks in ${OUT}${failed ? `; ${failed} failed, run again` : ''}; ${Math.round((Date.now() - t0) / 1000)} s`);
  if (failed) process.exitCode = 1;
})();
