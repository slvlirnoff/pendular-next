/**
 * Plaza Admin API on :8792 (PLAZA_ADMIN_PORT). Database: PLAZA_DATABASE_URL, else PGlite
 * (PLAZA_PGLITE_DIR, absent = in memory). An empty shop is filled with demo data unless
 * PLAZA_ADMIN_SEED=0 (also after the #/demo full reset). PLAZA_ADMIN_DEMO=0 hides the demo accounts on the
 * login page and turns the full reset off; it needs PLAZA_API_URL and DEMO_ADMIN_TOKEN.
 */
import { serve } from '@hono/node-server';
import { randomBytes } from 'node:crypto';
import { openDb, seedShop } from '@pareto/plaza-db';
import { createApp, seedStaff } from './app.js';

const env = process.env;
const db = await openDb(env);
await seedStaff(db);
const empty = (await db.query<{ n: number }>('select count(*)::int n from basket')).rows[0]!.n === 0;
if (empty && env.PLAZA_ADMIN_SEED !== '0') console.log('seeded', await seedShop(db));
const hub = env.PARTNERS_HUB_URL;
const app = createApp({
  db,
  secret: env.PLAZA_ADMIN_SECRET ?? randomBytes(32).toString('hex'),
  demo: env.PLAZA_ADMIN_DEMO !== '0',
  plazaApi: env.PLAZA_API_URL,
  demoToken: env.DEMO_ADMIN_TOKEN,
  reseed: env.PLAZA_ADMIN_SEED !== '0',
  secure: env.PLAZA_ADMIN_SECURE === '1',
  partners: hub && env.DEMO_ADMIN_TOKEN ? {
    hub,
    token: env.DEMO_ADMIN_TOKEN,
    mocks: { swisspass: env.SWISSPASS_MOCK_URL ?? 'http://localhost:8801', stripe: env.STRIPE_MOCK_URL ?? 'http://localhost:8802', smapi: env.SMAPI_MOCK_URL ?? 'http://localhost:8803', ondemand: env.ONDEMAND_MOCK_URL ?? 'http://localhost:8804' },
  } : undefined,
});
const port = Number(env.PLAZA_ADMIN_PORT ?? 8792);
serve({ fetch: app.fetch, port, hostname: env.PLAZA_ADMIN_HOST ?? '127.0.0.1' });
console.log(`Plaza Admin API on http://127.0.0.1:${port}/admin/api`);
