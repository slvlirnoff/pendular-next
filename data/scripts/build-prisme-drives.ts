/**
 * Prisme: the drives at rush hour between the 1 km squares around every car park and it, which
 * the reach engine reads instead of asking for them with every site (packages/reach).
 *
 *   pnpm tsx data/scripts/build-prisme-drives.ts [--fresh] [--parallel 3]
 *
 * Needs data/build/parking.json and the two Valhalla services of data/scripts/build-valhalla.sh:
 * VALHALLA_NEAR_URL (default http://127.0.0.1:8003, searches up to 36 km) for the station car
 * parks, VALHALLA_URL (default http://127.0.0.1:8002) for the car parks of a city's park and ride,
 * reached from further. Writes data/build/prisme-drives.json: { "rail:<id>": { <square>: minutes } }.
 * Car parks already in the file are kept unless --fresh; run it again after new road data.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadGrid, loadParkSites, valhallaMatrix, wgs84ToLv95, type ParkSite } from '../../packages/reach/src/index.js';

const root = resolve(import.meta.dirname, '../..');
const OUT = process.env.PRISME_DRIVES_PATH ?? resolve(root, 'data/build/prisme-drives.json');
const NEAR = process.env.VALHALLA_NEAR_URL ?? 'http://127.0.0.1:8003';
const FAR = process.env.VALHALLA_URL ?? 'http://127.0.0.1:8002';
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? '');
};
const fresh = process.argv.includes('--fresh');
const parallel = Number(arg('parallel') ?? 3);

/** Squares asked around a station car park (its drive counts up to 35 minutes) and a city one. */
const RAIL_KM = 30;
const RIDE_KM = 90;

const grid = loadGrid();
const { parkRail, cityParkRide } = loadParkSites(process.env.PARKING_PATH ?? resolve(root, 'data/build/parking.json'));
const drives: Record<string, Record<string, number>> = !fresh && existsSync(OUT) ? (JSON.parse(readFileSync(OUT, 'utf8')) as Record<string, Record<string, number>>) : {};
const jobs: { site: ParkSite; base: string; km: number }[] = [
  ...parkRail.map((site) => ({ site, base: NEAR, km: RAIL_KM })),
  ...cityParkRide.map((site) => ({ site, base: FAR, km: RIDE_KM })),
].filter((j) => !drives[j.site.id]);
// Car parks no longer in the list leave the file.
const known = new Set([...parkRail, ...cityParkRide].map((s) => s.id));
for (const id of Object.keys(drives)) if (!known.has(id)) delete drives[id];
console.log(`${parkRail.length} station car parks, ${cityParkRide.length} city car parks; ${jobs.length} to compute`);

const save = (): void => {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(`${OUT}.part`, JSON.stringify(drives));
  renameSync(`${OUT}.part`, OUT);
};

let next = 0;
let done = 0;
let failed = 0;
const t0 = Date.now();
const worker = async (): Promise<void> => {
  for (;;) {
    const j = jobs[next++];
    if (!j) return;
    const p = wgs84ToLv95(j.site.lat, j.site.lon);
    const around = grid.km.filter((q) => Math.hypot(q.e - p.e, q.n - p.n) <= j.km * 1000);
    try {
      const r = await valhallaMatrix(j.base, j.site, around, true);
      const out: Record<string, number> = {};
      around.forEach((q, i) => {
        if (r[i] != null) out[q.key] = Math.round(r[i]! * 10) / 10;
      });
      drives[j.site.id] = out;
    } catch (e) {
      failed++;
      console.error(`${j.site.id} ${j.site.name}: ${(e as Error).message}`);
    }
    if (++done % 50 === 0) {
      console.log(`${done}/${jobs.length} (${Math.round((Date.now() - t0) / 1000)} s)`);
      save();
    }
  }
};
// No await at the top: the data image runs this outside a package (deploy/update-data.sh).
void Promise.all(Array.from({ length: parallel }, worker)).then(() => {
  save();
  console.log(`${Object.keys(drives).length} car parks in ${OUT}${failed ? `; ${failed} failed, run again` : ''}`);
  if (failed) process.exitCode = 1;
});
