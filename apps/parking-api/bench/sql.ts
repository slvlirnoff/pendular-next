/**
 * ST10b bench: the same state served from memory (everything loaded, as before) or from Postgres with
 * the six big collections left in the database. Times every GET route of the contract (first call and
 * the median of the next ones) and a few actions, with the faults (loads from the database) and memory.
 *
 *   pnpm tsx apps/parking-api/bench/sql.ts --state data/demo/world/state.json.gz --db $URL --prepare
 *   node --expose-gc --import tsx apps/parking-api/bench/sql.ts --state … --db $URL --mode sql --out sql.json
 *   … --mode memory --out memory.json   (or --mode sqlfull: Postgres, everything loaded at start, as before)
 *   options: --fixtures <dir> (the company's fixtures, default data/demo), --runs 3, --only <substring>
 */
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadFixtures } from '@pareto/parking/node';
import { ROUTES } from '@pareto/parking/contract';
import { openApp } from '../src/app.js';
import { warmUp } from '../src/warm.js';
import { postgresStore } from '../src/store/postgres.js';
import { TRACE } from '../src/state.js';

const arg = (n: string, d?: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i < 0 ? d : process.argv[i + 1];
};
const STATE = arg('state')!;
const URL_ = arg('db', process.env.PARKING_DATABASE_URL);
const MODE = arg('mode', 'sql') as 'sql' | 'sqlfull' | 'memory';
const RUNS = Number(arg('runs', '3'));
const ONLY_LIST = arg('only')?.split(',');
const ONLY = ONLY_LIST?.[0];
const picked = (key: string) => !ONLY_LIST || ONLY_LIST.some((o) => key.includes(o));
const OUT = arg('out');
const fx = arg('fixtures') ? loadFixtures(arg('fixtures')) : loadFixtures();
const t = () => performance.now();
const gc = () => (globalThis as { gc?: () => void }).gc?.();
const mem = () => {
  gc();
  const m = process.memoryUsage();
  return { heapMB: Math.round(m.heapUsed / 1e6), rssMB: Math.round(m.rss / 1e6) };
};

if (process.argv.includes('--prepare')) {
  const admin = new pg.Pool({ connectionString: URL_ });
  await admin.query('drop schema if exists parking cascade');
  await admin.end();
  const s = t();
  const store = await postgresStore(URL_!, { external: false });
  await openApp(fx, { store, startState: STATE, background: false });
  console.error(`prepared ${STATE} in ${Math.round(t() - s)} ms`);
  const sizes = await store.db.query<{ t: string; n: string; mb: string }>(
    `select relname t, n_live_tup n, round(pg_total_relation_size(relid) / 1e6) mb from pg_stat_user_tables where schemaname = 'parking' order by pg_total_relation_size(relid) desc limit 8`,
  );
  console.error(sizes.rows.map((r) => `${r.t} ${r.n} rows ${r.mb} MB`).join('\n'));
  await store.close();
  process.exit(0);
}

const before = mem();
const s0 = t();
// sqlfull = Postgres as before ST10b (everything loaded at start), sql = the big collections stay in Postgres.
const store = MODE !== 'memory' ? await postgresStore(URL_!, { external: MODE === 'sql' }) : undefined;
const api = MODE !== 'memory' ? await openApp(fx, { store, background: false }) : await openApp(fx, { startState: STATE, background: false });
const openMs = t() - s0;
// --warm: the server's start-up warm-up (warm.ts) before the routes are timed.
if (process.argv.includes('--warm')) {
  const w = t();
  await warmUp(api.service, console.error);
  console.error(`warm-up ${Math.round(t() - w)} ms, rss ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
}
const svc = api.service;
const app = api.app;
const opened = mem();
console.error(`${MODE}: open ${Math.round(openMs)} ms, heap ${opened.heapMB} MB, rss ${opened.rssMB} MB (before ${before.heapMB}/${before.rssMB})`);

// Sample ids for path params, read through the API's own state (loaded for this only, then dropped).
const sample = await svc.withData(() => {
  const db = svc.db;
  const rounds = db.all('rounds');
  const emp = db.all('employees').find((e) => db.all('grants').some((g) => g.employeeId === e.id && g.kind === 'permit'))!;
  return {
    employee: emp.id,
    round: (rounds.find((r) => r.status !== 'published' && r.kind === 'yearly') ?? rounds.find((r) => r.kind === 'yearly') ?? rounds[0])!.id,
    grant: db.all('grants').find((g) => g.employeeId === emp.id)!.id,
    request: db.all('requests').find((r) => r.employeeId === emp.id)?.id ?? db.all('requests')[0]!.id,
    offer: db.all('offers')[0]!.id,
    site: db.all('carParks')[0]!.siteId,
    carPark: db.all('carParks')[0]!.id,
    vehicle: db.all('fleetVehicles')[0]?.id ?? 'x',
    fleetBooking: db.all('fleetBookings')[0]?.id ?? 'x',
    trip: db.all('businessTrips')[0]?.id ?? 'x',
  };
});
svc.db.evict();
const month = svc.today().slice(0, 7);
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
    .replace('/api/payroll/year/:year', `/api/payroll/year/${month.slice(0, 4)}`)
    .replace('/api/payroll/:month', `/api/payroll/${month}`);
  return p.includes(':') ? null : p;
}
const QUERY: Record<string, string> = { '/api/desk/search': '?q=mar', '/api/reception/plate': '?plate=VD' };

interface Row { key: string; status: number; bytes: number; first: number; median: number; faults: number; loadMs: number; rssMB: number; heapMB: number; peakHeapMB: number }
const rows: Row[] = [];
let peakRss = 0;
async function time(key: string, url: string, user: string, method = 'GET', body?: unknown, runs = RUNS): Promise<Row> {
  const ms: number[] = [];
  let status = 0;
  let bytes = 0;
  const f0 = svc.faults.all + svc.faults.ids + svc.faults.slice;
  const t0 = new Map(TRACE ?? []);
  const l0 = svc.faults.ms;
  let first = 0;
  let peakHeap = 0;
  const sampler = setInterval(() => (peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed)), 20);
  for (let i = 0; i < runs + 1; i++) {
    const s = t();
    const res = await app.request(url, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'bench' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const buf = await res.arrayBuffer();
    const e = t() - s;
    status = res.status;
    bytes = buf.byteLength;
    if (i === 0) first = e;
    else ms.push(e);
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
    peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
  }
  clearInterval(sampler);
  const sorted = [...ms].sort((a, b) => a - b);
  const row = { key, status, bytes, first, median: sorted.length ? sorted[Math.floor(sorted.length / 2)]! : first, faults: (svc.faults.all + svc.faults.ids + svc.faults.slice - f0) / (runs + 1), loadMs: (svc.faults.ms - l0) / (runs + 1), rssMB: Math.round(process.memoryUsage().rss / 1e6), heapMB: mem().heapMB, peakHeapMB: Math.round(peakHeap / 1e6) };
  rows.push(row);
  // PARKING_FAULT_TRACE=1: the whole-table loads (and repeated small ones) this route made, under its line.
  const traced = TRACE ? [...TRACE].filter(([k, n]) => n > (t0.get(k) ?? 0) && (k.startsWith('all ') || n - (t0.get(k) ?? 0) > runs + 1)) : [];
  console.error(`${row.first.toFixed(0).padStart(7)} ${row.median.toFixed(0).padStart(7)} ms ${row.faults.toFixed(1).padStart(5)} loads ${String(row.peakHeapMB).padStart(5)}/${String(row.heapMB).padStart(5)} MB ${String(row.bytes).padStart(9)} B ${row.status} ${key}`);
  for (const [k, n] of traced) console.error(`          whole: ${k} (x${n - (t0.get(k) ?? 0)})`);
  return row;
}

console.error('  first  median');
for (const r of ROUTES) {
  if (r.method !== 'GET') continue;
  if (!picked(r.key)) continue;
  const path = fill(r.path);
  if (!path || path.endsWith('.pdf') || path.endsWith('.xlsx') || path.endsWith('.csv')) continue;
  const user = path.startsWith('/api/me') ? sample.employee : path.startsWith('/api/reception') ? 'desk-reception' : 'desk-mobility';
  await time(r.key, path + (QUERY[path] ?? ''), user);
}

// Actions, each once (a write changes the state).
const tomorrow = await svc.withData(() => svc.db.all('rounds').find((r) => r.kind === 'daily' && r.status !== 'published')?.covers.from ?? svc.today());
const acts: [string, string, string, string, unknown][] = [
  ['desk note', 'PUT', `/api/desk/notes/person/${sample.employee}`, 'desk-mobility', { text: 'bench' }],
  ['release a day', 'POST', '/api/me/releases', sample.employee, { dates: [tomorrow] }],
  ['book a day', 'POST', '/api/me/bookings', 'E-0002', { carParkId: sample.carPark, dates: [tomorrow], part: 'full' }],
  ['round simulate', 'POST', `/api/rounds/${sample.round}/simulate`, 'desk-mobility', {}],
  ['clock +1 day', 'POST', '/api/demo/clock', 'desk-mobility', { now: new Date(Date.parse(svc.now) + 86_400_000).toISOString().replace('Z', '+00:00') }],
];
if (!ONLY || ONLY === 'POST') for (const [k, m, u, who, b] of acts) await time(`ACT ${k}`, u, who, m, b, 0);

const end = mem();
const out = { mode: MODE, state: STATE, openMs, opened, end, peakRssMB: Math.round(peakRss / 1e6), faults: svc.faults, rows };
console.error(`${MODE}: end heap ${end.heapMB} MB rss ${end.rssMB} MB, peak rss ${out.peakRssMB} MB, faults ${JSON.stringify(svc.faults)}`);
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1));
if (TRACE) for (const [k, n] of [...TRACE].sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(String(n).padStart(5), k);
await svc.auditLog?.flush();
await store?.close();
process.exit(0);
