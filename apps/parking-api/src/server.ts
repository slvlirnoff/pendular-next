/**
 * Starts the parking API on :8789. Memory store by default (reset with POST /api/demo/reset);
 * Postgres when PARKING_DATABASE_URL is set, e.g. postgres://parking:parking@localhost:5432/parking
 * (its own database; tables in the schema "parking", migrated at start).
 */
import { serve } from '@hono/node-server';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from './app.js';
import { memoryStore } from './store/store.js';
import { diskBlobs } from './files/disk.js';

const port = Number(process.env.PARKING_API_PORT ?? 8789);
const url = process.env.PARKING_DATABASE_URL;
const store = url ? await (await import('./store/postgres.js')).postgresStore(url) : memoryStore();
const files = await diskBlobs();
const { app } = await openApp(loadFixtures(process.env.PARKING_DEMO_DIR), { store, files });
serve({ fetch: app.fetch, port, hostname: process.env.PARKING_API_HOST ?? '127.0.0.1' }, (info) => {
  console.log(`parking API on http://${info.address}:${info.port} (${store.kind} store, data from data/demo, proof files in ${files.dir})`);
});
