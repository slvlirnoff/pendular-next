/**
 * Performance profile of the parking API (perf thread, 10 Dec 2026): times every GET route of the
 * contract, plus a few writes, in process (app.request, no network), on the demo data or on data
 * scaled up.
 *
 *   pnpm tsx apps/parking-api/bench/profile.ts                       # demo data
 *   pnpm tsx apps/parking-api/bench/profile.ts --staff 10 --years 10  # 10x staff, 10 years of history
 *   options: --runs 5 --out file.json --only <substring>
 */
import { writeFileSync } from 'node:fs';
import { loadFixtures } from '@pareto/parking/node';
import { ROUTES } from '@pareto/parking/contract';
import { openScaled } from './scale.js';

const arg = (n: string, d?: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i < 0 ? d : process.argv[i + 1];
};
const STAFF = Number(arg('staff', '1'));
const YEARS = Number(arg('years', '1'));
const RUNS = Number(arg('runs', '5'));
const ONLY = arg('only');
const OUT = arg('out');

const t = () => performance.now();
const mem = () => Math.round(process.memoryUsage().heapUsed / 1e6);

const t0 = t();
const fx = loadFixtures();
const tLoad = t() - t0;
const { app, service: svc, seedMs: tSeed } = await openScaled(fx, STAFF, YEARS);
const tOpen = 0;
const snap = svc.db.snapshot();
const counts = Object.fromEntries(Object.entries(snap.collections).map(([k, v]) => [k, (v as unknown[]).length]).filter(([, n]) => (n as number) > 0));
console.error(`load ${tLoad.toFixed(0)} ms, seed ${tSeed.toFixed(0)} ms, open ${tOpen.toFixed(0)} ms, heap ${mem()} MB`);
console.error(JSON.stringify(counts));

// Sample ids for path params.
const db = svc.db;
const first = <T>(xs: T[], f: (x: T) => boolean = () => true) => xs.find(f);
const today = db.meta.demoToday ?? '2026-12-09';
const P: Record<string, string> = {};
const rounds = db.all('rounds');
const sample = {
  employee: 'E-0001',
  round: (first(rounds, (r) => r.status !== 'published' && r.kind === 'yearly') ?? rounds[0])!.id,
  grant: db.all('grants').find((g) => g.employeeId === 'E-0001')?.id ?? db.all('grants')[0]!.id,
  request: db.all('requests').find((r) => r.employeeId === 'E-0004')?.id ?? db.all('requests')[0]!.id,
  offer: db.all('offers')[0]!.id,
  site: db.all('carParks')[0]!.siteId,
  vehicle: db.all('fleetVehicles')[0]?.id ?? 'x',
  fleetBooking: db.all('fleetBookings')[0]?.id ?? 'x',
  trip: db.all('businessTrips').find((x) => x.employeeId === 'E-0001')?.id ?? db.all('businessTrips')[0]?.id ?? 'x',
};
void P;
function fill(path: string): string | null {
  const p = path
    .replace('/api/employees/:id', `/api/employees/${sample.employee}`)
    .replace('/api/desk/people/:id', `/api/desk/people/${sample.employee}`)
    .replace('/api/desk/notes/:kind/:id', `/api/desk/notes/person/${sample.employee}`)
    .replace('/api/rounds/:id', `/api/rounds/${sample.round}`)
    .replace('/api/grants/:id', `/api/grants/${sample.grant}`)
    .replace('/api/requests/:id', `/api/requests/${sample.request}`)
    .replace('/api/offers/:id', `/api/offers/${sample.offer}`)
    .replace('/api/sites/:id', `/api/sites/${sample.site}`)
    .replace(':siteId', sample.site)
    .replace('/api/fleet/vehicles/:id', `/api/fleet/vehicles/${sample.vehicle}`)
    .replace('/api/fleet/bookings/:id', `/api/fleet/bookings/${sample.fleetBooking}`)
    .replace('/api/me/fleet-bookings/:id', `/api/me/fleet-bookings/${sample.fleetBooking}`)
    .replace('/api/me/trips/:id', `/api/me/trips/${sample.trip}`)
    .replace('/api/travel/trips/:id', `/api/travel/trips/${sample.trip}`)
    .replace('/api/payroll/year/:year', '/api/payroll/year/2026')
    .replace('/api/payroll/:month', '/api/payroll/2026-11');
  return p.includes(':') ? null : p;
}
const QUERY: Record<string, string> = {
  '/api/desk/search': '?q=mar',
  '/api/reception/plate': '?plate=VD',
  '/api/occupancy/gate': '',
  '/api/fleet/calendar': '',
};
QUERY[`/api/desk/people/${sample.employee}/check`] = `?offerId=${db.all('offers').find((o) => o.type === 'occasional')?.id ?? sample.offer}`;

interface Row { key: string; url: string; status: number; bytes: number; ms: number[]; median: number; min: number; cold?: number }
/** A cheap write before a call: every cache keyed on the state version is stale, as after any desk or employee action. */
let bump = 0;
async function touch() {
  await app.request(`/api/desk/notes/person/E-0002`, { method: 'PUT', headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility' }, body: JSON.stringify({ text: `bench ${++bump}` }) });
}
const rows: Row[] = [];
async function time(key: string, url: string, user: string, method = 'GET', body?: unknown): Promise<Row> {
  const ms: number[] = [];
  let status = 0;
  let bytes = 0;
  for (let i = 0; i < RUNS + 1; i++) {
    const s = t();
    const res = await app.request(url, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const buf = await res.arrayBuffer();
    const e = t() - s;
    status = res.status;
    bytes = buf.byteLength;
    if (i > 0 || RUNS === 0) ms.push(e); // first run is warm-up
  }
  const sorted = [...ms].sort((a, b) => a - b);
  let cold: number | undefined;
  if (method === 'GET') {
    const c: number[] = [];
    for (let i = 0; i < Math.max(1, Math.min(RUNS, 3)); i++) {
      await touch();
      const s = t();
      await (await app.request(url, { headers: { 'X-Demo-User': user } })).arrayBuffer();
      c.push(t() - s);
    }
    cold = c.sort((a, b) => a - b)[Math.floor(c.length / 2)];
  }
  const row = { key, url, status, bytes, ms, median: sorted[Math.floor(sorted.length / 2)]!, min: sorted[0]!, ...(cold !== undefined ? { cold } : {}) };
  rows.push(row);
  return row;
}

for (const r of ROUTES) {
  if (r.method !== 'GET') continue;
  if (ONLY && !r.key.includes(ONLY)) continue;
  const path = fill(r.path);
  if (!path) {
    console.error(`skip ${r.key}`);
    continue;
  }
  const user = path.startsWith('/api/me') ? 'E-0001' : path.startsWith('/api/reception') ? 'desk-reception' : 'desk-mobility';
  const url = path + (QUERY[path] ?? '');
  const row = await time(r.key, url, user);
  console.error(`${row.median.toFixed(1).padStart(9)} ms ${(row.cold ?? 0).toFixed(1).padStart(9)} cold ${String(row.bytes).padStart(9)} B ${row.status} ${r.key}`);
}

// Writes: one write route each, timed once on a fresh state each time is too slow at scale; time a
// cheap write (note) to see the per-write overhead (afterWrite + settleGrants), then the round runs.
const writes: [string, string, string, unknown][] = [
  ['PUT note (per-write overhead)', `/api/desk/notes/person/${sample.employee}`, 'desk-mobility', { text: 'bench' }],
  ['POST round simulate', `/api/rounds/${sample.round}/simulate`, 'desk-mobility', {}],
];
if (!ONLY || ONLY === 'POST') {
  for (const [key, url, user, body] of writes) {
    const row = await time(key, url, user, key.split(' ')[0]!, body);
    console.error(`${row.median.toFixed(1).padStart(9)} ms ${String(row.bytes).padStart(9)} B ${row.status} ${key}`);
  }
}

const out = { staff: STAFF, years: YEARS, runs: RUNS, setup: { loadMs: tLoad, seedMs: tSeed, openMs: tOpen, heapMB: mem() }, counts, rows: rows.map(({ ms: _m, ...r }) => r) };
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1));
process.exit(0);
