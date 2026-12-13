/**
 * Starts the parking API on :8789. Memory store by default (reset with POST /api/demo/reset);
 * Postgres when PARKING_DATABASE_URL is set, e.g. postgres://parking:parking@localhost:5432/parking
 * (its own database; tables in the schema "parking", migrated at start).
 * PARKING_LIVE_API_URL (e.g. http://127.0.0.1:8787, the PathWorks API of scripts/dev.sh) turns on
 * the live sources: missing Paths trips, Pareto comparisons and commutes are fetched and saved,
 * and Refresh works (T9). Without it the API runs on the recorded data only.
 * PARKING_AUDIT_KEY: key of the audit log's nightly seals (A2).
 * PARKING_REGISTER_FILE: swisstopo's building address directory as CSV (default data/register/building-addresses.csv).
 */
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from './app.js';
import { memoryStore } from './store/store.js';
import { recordedCommutes, recordedGeocoder } from './sources.js';
import { liveBusinessTrips, liveCommutes, liveGeocoder, livePlaces } from './live.js';
import { diskBlobs } from './files/disk.js';
import { fileRegister, registerGeocoder } from './register.js';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { exportWorker } from './exportWorker.js';

const port = Number(process.env.PARKING_API_PORT ?? 8789);
const url = process.env.PARKING_DATABASE_URL;
const store = url ? await (await import('./store/postgres.js')).postgresStore(url) : memoryStore();
const fixtures = loadFixtures(process.env.PARKING_DEMO_DIR);
const live = process.env.PARKING_LIVE_API_URL;
// W4 (Cyprien 13 Dec): the demo starts from the world's year run when its state is there; PARKING_DEMO_STATE=classic
// keeps the seed built from data/demo (the demo before 13 Dec), or names another saved state file.
const worldState = fileURLToPath(new URL('../../../data/demo/world/state.json.gz', import.meta.url));
const demoState = process.env.PARKING_DEMO_STATE;
const startState = demoState === 'classic' ? undefined : demoState || (existsSync(worldState) ? worldState : undefined);
// The world run's audit trail, saved next to its state (audit.json.gz).
const startAudit = startState ? [join(dirname(startState), 'audit.json.gz'), join(dirname(startState), 'audit.json')].find((f) => existsSync(f)) : undefined;
const sources = live ? { commutes: liveCommutes({ apiUrl: live }, recordedCommutes(fixtures)), geocoder: liveGeocoder({ apiUrl: live }, recordedGeocoder(fixtures)), businessTrips: liveBusinessTrips({ apiUrl: live }), placeSuggest: livePlaces({ apiUrl: live, timeoutMs: 4000 }) } : {};
// Q6: the building address directory (scripts/register-update.sh) is geocoder step one; text checks always.
const registerFile = process.env.PARKING_REGISTER_FILE ?? fileURLToPath(new URL('../../../data/register/building-addresses.csv', import.meta.url));
const register = fileRegister(registerFile, (m) => console.log(m));
// Read a minute after start, not during it (about 10 s for two cantons); the first geocode would wait for it.
setTimeout(() => void register.ready?.(), 60_000).unref();
const geocoder = registerGeocoder(sources.geocoder ?? recordedGeocoder(fixtures), { register, sites: fixtures.company.sites.map((x) => x.location) });
const files = await diskBlobs();
// A2: PARKING_AUDIT_KEY signs the nightly audit seals (without it, a demo key, and the seals say so).
const auditKey = process.env.PARKING_AUDIT_KEY;
// Perf E: reports and exports in a worker thread (PARKING_EXPORT_WORKER=0 keeps them here).
const offload = process.env.PARKING_EXPORT_WORKER === '0' ? undefined : exportWorker({ demoDir: process.env.PARKING_DEMO_DIR });
let svcRef: { db: { meta: import('./state.js').Snapshot['meta'] } } | null = null;
const { app, service } = await openApp(fixtures, { store: offload ? offload.tee(store, () => svcRef!.db.meta) : store, files, ...sources, geocoder, ...(offload ? { offload } : {}), ...(auditKey ? { auditKey } : {}), auditHistory: !startState, ...(startState ? { startState } : {}), ...(startAudit ? { startAudit } : {}) });
// The nightly seal and chain check: every hour, sealing the finished days not sealed yet.
setInterval(() => void service.auditLog?.sealDue(service.db.meta.company.id).catch((err) => console.error('audit seal', err)), 60 * 60 * 1000).unref();
svcRef = service;
// The worker starts from the state as the API holds it now (seeded or loaded).
if (offload) await (offload.tee(memoryStore(), () => service.db.meta)).replace(service.db.snapshot());
// Perf G: gzip JSON and text (a round simulation at 12k staff is 5 MB raw, about 0.4 MB gzipped).
const root = new Hono();
root.use(compress());
root.route('/', app);
serve({ fetch: root.fetch, port, hostname: process.env.PARKING_API_HOST ?? '127.0.0.1' }, (info) => {
  console.log(`parking API on http://${info.address}:${info.port} (${store.kind} store, ${startState ? `start state ${startState}` : 'seed from data/demo'}${live ? `, live data from ${live}` : ', recorded data only'}, proof files in ${files.dir})`);
});
