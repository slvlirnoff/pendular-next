/**
 * Starts the parking API on :8789. Memory store by default (reset with POST /api/demo/reset);
 * Postgres when PARKING_DATABASE_URL is set, e.g. postgres://parking:parking@localhost:5432/parking
 * (its own database; tables in the schema "parking", migrated at start).
 * PARKING_LIVE_API_URL (e.g. http://127.0.0.1:8787, the PathWorks API of scripts/dev.sh) turns on
 * the live sources: missing Paths trips, Pareto comparisons and commutes are fetched and saved,
 * and Refresh works (T9). Without it the API runs on the recorded data only.
 * PARKING_AUDIT_KEY: key of the audit log's nightly seals (A2).
 */
import { serve } from '@hono/node-server';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from './app.js';
import { memoryStore } from './store/store.js';
import { recordedCommutes, recordedGeocoder } from './sources.js';
import { liveBusinessTrips, liveCommutes, liveGeocoder, livePlaces } from './live.js';
import { diskBlobs } from './files/disk.js';

const port = Number(process.env.PARKING_API_PORT ?? 8789);
const url = process.env.PARKING_DATABASE_URL;
const store = url ? await (await import('./store/postgres.js')).postgresStore(url) : memoryStore();
const fixtures = loadFixtures(process.env.PARKING_DEMO_DIR);
const live = process.env.PARKING_LIVE_API_URL;
const sources = live ? { commutes: liveCommutes({ apiUrl: live }, recordedCommutes(fixtures)), geocoder: liveGeocoder({ apiUrl: live }, recordedGeocoder(fixtures)), businessTrips: liveBusinessTrips({ apiUrl: live }), placeSuggest: livePlaces({ apiUrl: live, timeoutMs: 4000 }) } : {};
const files = await diskBlobs();
// A2: PARKING_AUDIT_KEY signs the nightly audit seals (without it, a demo key, and the seals say so).
const auditKey = process.env.PARKING_AUDIT_KEY;
const { app, service } = await openApp(fixtures, { store, files, ...sources, ...(auditKey ? { auditKey } : {}) });
// The nightly seal and chain check: every hour, sealing the finished days not sealed yet.
setInterval(() => void service.auditLog?.sealDue(service.db.meta.company.id).catch((err) => console.error('audit seal', err)), 60 * 60 * 1000).unref();
serve({ fetch: app.fetch, port, hostname: process.env.PARKING_API_HOST ?? '127.0.0.1' }, (info) => {
  console.log(`parking API on http://${info.address}:${info.port} (${store.kind} store, data from data/demo${live ? `, live data from ${live}` : ', recorded data only'}, proof files in ${files.dir})`);
});
