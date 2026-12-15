/**
 * Starts the parking API on :8789. Memory store by default (reset with POST /api/demo/reset);
 * Postgres when PARKING_DATABASE_URL is set, e.g. postgres://parking:parking@localhost:5432/parking
 * (its own database; tables in the schema "parking", migrated at start).
 * PARKING_LIVE_API_URL (e.g. http://127.0.0.1:8787, the PathWorks API of scripts/dev.sh) turns on
 * the live sources: missing Paths trips, Pareto comparisons and commutes are fetched and saved,
 * and Refresh works (T9). Without it the API runs on the recorded data only.
 * PARKING_AUDIT_KEY: key of the audit log's nightly seals (A2).
 * PARKING_REGISTER_FILE: swisstopo's building address directory as CSV (default data/register/building-addresses.csv).
 * PARKING_MODE=production (14 Dec 2026): one real company. Password sign-in with a session cookie
 * (PARKING_SESSION_SECRET, 32+ characters), no demo route, real clock, an empty store starts blank
 * (no demo seed), no recorded data. PARKING_ADMIN_TOKEN (24+ characters) opens /api/admin/* for
 * scripts/bootstrap.mjs. PARKING_TRUST_PROXY=1 behind a TLS proxy; PARKING_PUBLIC_URL for set-password links.
 * See apps/parking-api/PRODUCTION.md.
 * PARKING_STATS_WEBSITE: the Umami site id the apps count usage for (PARKING_STATS_SEND, default /_s/api/send);
 * unset = no statistics. GET /api/health/services: store and live API, for the status page. See STATS.md.
 */
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from './app.js';
import { warmUp } from './warm.js';
import { memoryStore } from './store/store.js';
import { noRecordings, recordedCommutes, recordedGeocoder } from './sources.js';
import { authKit } from './auth.js';
import { liveBusinessTrips, liveCommutes, liveGeocoder, livePlaces } from './live.js';
import { diskBlobs } from './files/disk.js';
import { fileRegister, registerGeocoder } from './register.js';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { exportWorker } from './exportWorker.js';
import { readdirSync } from 'node:fs';
import { workspaces } from './workspaces.js';

const port = Number(process.env.PARKING_API_PORT ?? 8789);
const production = process.env.PARKING_MODE === 'production';
if (process.env.PARKING_MODE && !['production', 'demo'].includes(process.env.PARKING_MODE)) throw new Error('PARKING_MODE is production or demo');
if (production && !process.env.PARKING_DATABASE_URL) console.warn('PARKING_MODE=production without PARKING_DATABASE_URL: the company lives in memory and is lost on restart');
// Production fails at start without a good session secret (authKit throws), not at the first sign-in.
const auth = production ? authKit(process.env) : undefined;
const url = process.env.PARKING_DATABASE_URL;
const store = url ? await (await import('./store/postgres.js')).postgresStore(url) : memoryStore();
const fixtures = loadFixtures(process.env.PARKING_DEMO_DIR);
const live = process.env.PARKING_LIVE_API_URL;
// W4 (Cyprien 13 Dec): the demo starts from the world's year run when its state is there; PARKING_DEMO_STATE=classic
// keeps the seed built from data/demo (the demo before 13 Dec), or names another saved state file.
const worldState = fileURLToPath(new URL('../../../data/demo/world/state.json.gz', import.meta.url));
const demoState = process.env.PARKING_DEMO_STATE;
const startState = production || demoState === 'classic' ? undefined : demoState || (existsSync(worldState) ? worldState : undefined);
// The world run's audit trail, saved next to its state (audit.json.gz).
const startAudit = startState ? [join(dirname(startState), 'audit.json.gz'), join(dirname(startState), 'audit.json')].find((f) => existsSync(f)) : undefined;
const fallback = production ? noRecordings() : recordedCommutes(fixtures);
const sources = live ? { commutes: liveCommutes({ apiUrl: live }, fallback), geocoder: liveGeocoder({ apiUrl: live }, recordedGeocoder(fixtures)), businessTrips: liveBusinessTrips({ apiUrl: live }), placeSuggest: livePlaces({ apiUrl: live, timeoutMs: 4000 }) } : production ? { commutes: fallback } : {};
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
// Usage statistics (STATS.md): the apps learn the Umami site from GET /api/health.
const statsWebsite = process.env.PARKING_STATS_WEBSITE?.trim();
if (statsWebsite && !/^[0-9a-f-]{36}$/i.test(statsWebsite)) throw new Error('PARKING_STATS_WEBSITE is a Umami website id (a UUID)');
const stats = statsWebsite ? { website: statsWebsite, send: process.env.PARKING_STATS_SEND?.trim() || '/_s/api/send' } : undefined;
// GET /api/health/services: the live PathWorks API answers its own /api/health.
// The same service as packages/parking-ui/src/geosearch.ts (SWISSTOPO_SEARCH).
const SWISSTOPO_SEARCH = 'https://api3.geo.admin.ch/rest/services/api/SearchServer';
const healthChecks = {
  live: live
    ? async () => {
        const r = await fetch(`${live.replace(/\/$/, '')}/api/health`, { signal: AbortSignal.timeout(4000) });
        if (!r.ok) throw new Error(`live ${r.status}`);
      }
    : null,
};
// Lines that do not make the API "down" (outside this server, or a part only some screens need).
const infoChecks = {
  // The address search of both apps (packages/parking-ui/src/geosearch.ts): swisstopo's search service, asked by
  // the browsers; checked from here with one known address.
  addressSearch: async () => {
    const r = await fetch(`${SWISSTOPO_SEARCH}?searchText=${encodeURIComponent('Rue de Bourg 27 Lausanne')}&type=locations&origins=address&limit=1&sr=4326`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error(`swisstopo ${r.status}`);
    const body = (await r.json()) as { results?: unknown[] };
    if (!body.results?.length) throw new Error('swisstopo no result');
  },
  // The building address directory (PARKING_REGISTER_FILE) behind the address checks: read, with addresses.
  // No file: off. Being read (about 15 s after a start; first read a minute after start): starting.
  register: existsSync(registerFile)
    ? async () => {
        const ix = register.index();
        if (ix?.size) return 'up';
        if (ix === null) return 'starting';
        throw new Error('register empty');
      }
    : null,
};
let svcRef: { db: { meta: import('./state.js').Snapshot['meta'] } } | null = null;
const { app, service } = await openApp(fixtures, { store: offload ? offload.tee(store, () => svcRef?.db.meta) : store, files, ...sources, geocoder, ...(offload ? { offload } : {}), ...(auditKey ? { auditKey } : {}), ...(stats ? { stats } : {}), healthChecks, infoChecks, auditHistory: !startState && !production, ...(production ? { auth, realClock: true, blank: { name: process.env.PARKING_COMPANY_NAME ?? 'New company', id: process.env.PARKING_COMPANY_ID ?? 'new-company' } } : {}), ...(startState ? { startState } : {}), ...(startAudit ? { startAudit } : {}) });
// The nightly seal and chain check: every hour, sealing the finished days not sealed yet.
setInterval(() => void service.auditLog?.sealDue(service.db.meta.company.id).catch((err) => console.error('audit seal', err)), 60 * 60 * 1000).unref();
svcRef = service;
// ST10c (Cyprien 15 Dec): the heavy reports' months, computed in the background after start (warm.ts).
if (store.source && process.env.PARKING_WARM !== '0') setTimeout(() => void warmUp(service).catch((err) => console.error('warm-up', err)), 2000).unref();
// The worker starts from the state as the API holds it now (seeded or loaded).
if (offload) await (offload.tee(memoryStore(), () => service.db.meta)).replace(await service.snapshotAll());
// Perf G: gzip JSON and text (a round simulation at 12k staff is 5 MB raw, about 0.4 MB gzipped).
// Z1 (14 Dec 2026): the demo's other companies, one workspace each, from PARKING_DEMO_COMPANIES (default
// data/demo/companies): <dir>/<company id>/state.json.gz (+ audit.json.gz), built by the world on the WSL.
const companiesDir = process.env.PARKING_DEMO_COMPANIES ?? fileURLToPath(new URL('../../../data/demo/companies', import.meta.url));
const companyDirs = production || !existsSync(companiesDir) ? [] : readdirSync(companiesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(companiesDir, d.name)).filter((d) => existsSync(join(d, 'state.json.gz')) || existsSync(join(d, 'state.json')));
if (companyDirs.length && url) console.warn('demo companies run in memory; PARKING_DATABASE_URL holds the main company only');
const ws = companyDirs.length
  ? workspaces(
      { app, service, store },
      companyDirs.map((dir) => ({
        id: dir.split('/').pop()!,
        open: async () => {
          const state = [join(dir, 'state.json.gz'), join(dir, 'state.json')].find((f) => existsSync(f))!;
          const audit = [join(dir, 'audit.json.gz'), join(dir, 'audit.json')].find((f) => existsSync(f));
          const api = await openApp(fixtures, { store: memoryStore(), files: await diskBlobs(join(files.dir, 'companies', dir.split('/').pop()!)), ...sources, geocoder, ...(auditKey ? { auditKey } : {}), ...(stats ? { stats } : {}), healthChecks, infoChecks, startState: state, ...(audit ? { startAudit: audit } : {}) });
          setInterval(() => void api.service.auditLog?.sealDue(api.service.db.meta.company.id).catch((err) => console.error('audit seal', err)), 60 * 60 * 1000).unref();
          console.log(`demo company ${api.service.db.meta.company.id} open (${api.service.db.all('employees').length} staff)`);
          return api;
        },
      })),
    )
  : null;
if (ws) console.log(`demo companies: ${ws.ids.join(', ')}`);
const root = new Hono();
root.use(compress());
root.route('/', ws ? ws.app : app);
serve({ fetch: root.fetch, port, hostname: process.env.PARKING_API_HOST ?? '127.0.0.1' }, (info) => {
  console.log(`parking API on http://${info.address}:${info.port} (${production ? 'PRODUCTION, ' : ''}${store.kind} store, ${production ? 'real company' : startState ? `start state ${startState}` : 'seed from data/demo'}${live ? `, live data from ${live}` : ', recorded data only'}, proof files in ${files.dir})`);
});
