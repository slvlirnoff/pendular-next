/**
 * The Postgres store, against a real database. Runs only when PARKING_TEST_DATABASE_URL is set,
 * e.g. postgres://parking:parking@localhost:5432/parking_test (the tests empty its parking schema).
 */
import { afterAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { MIGRATIONS, postgresStore } from '../src/store/postgres.js';

const url = process.env.PARKING_TEST_DATABASE_URL;
const fx = loadFixtures();
const H = { 'X-Demo-User': 'desk-mobility', 'content-type': 'application/json' };

describe.skipIf(!url)('Postgres store', () => {
  const opened: { close(): Promise<void> }[] = [];
  afterAll(async () => {
    for (const s of opened) await s.close();
  });

  it('migrates, seeds, keeps writes across a restart, and resets', async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query('drop schema if exists parking cascade');
    await admin.end();

    const s1 = await postgresStore(url!);
    opened.push(s1);
    const a = await openApp(fx, { store: s1 });
    expect(await (await a.app.request('/api/health')).json()).toMatchObject({ store: 'postgres' });
    const counts = await s1.pool.query<{ n: string }>('select count(*) n from parking.bookings');
    expect(Number(counts.rows[0]!.n)).toBeGreaterThan(10000);

    await a.app.request('/api/me/bookings', { method: 'POST', headers: { ...H, 'X-Demo-User': 'E-0010' }, body: JSON.stringify({ carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' }) });
    await a.app.request('/api/demo/clock', { method: 'POST', headers: H, body: JSON.stringify({ now: '2026-12-09T15:00:00+01:00' }) });
    const published = await (await a.app.request('/api/rounds/round-daily-2026-12-10', { headers: H })).json();
    expect(published.status).toBe('published');

    // A second process on the same database sees the same state.
    const s2 = await postgresStore(url!);
    opened.push(s2);
    const b = await openApp(fx, { store: s2 });
    expect((await (await b.app.request('/api/demo/clock')).json()).now).toBe('2026-12-09T15:00:00+01:00');
    expect(await (await b.app.request('/api/rounds/round-daily-2026-12-10', { headers: H })).json()).toEqual(published);
    const mine = await (await b.app.request('/api/me/requests', { headers: { 'X-Demo-User': 'E-0010' } })).json();
    expect(mine[0].request.status).toMatch(/granted|waitlisted/);
    // Migrations run once.
    expect((await s2.pool.query('select id from parking.migrations')).rows).toEqual(MIGRATIONS.map((m) => ({ id: m.id })));

    await b.app.request('/api/demo/reset', { method: 'POST', headers: H });
    const s3 = await postgresStore(url!);
    opened.push(s3);
    const c = await openApp(fx, { store: s3 });
    expect((await (await c.app.request('/api/demo/clock')).json()).now).toBe('2026-12-09T10:00:00+01:00');
  }, 60_000);
});
