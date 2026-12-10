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

describe.skipIf(!url)('Postgres audit log (A2)', () => {
  it('saves lines with their write, continues the chain after a restart, and refuses changes to a line', async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query('drop schema if exists parking cascade');
    await admin.query('drop schema if exists audit cascade');
    const s1 = await postgresStore(url!);
    const a = await openApp(fx, { store: s1 });
    const ok = await a.app.request('/api/me/bookings', { method: 'POST', headers: { ...H, 'X-Demo-User': 'E-0010' }, body: JSON.stringify({ carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' }) });
    expect(ok.status).toBeLessThan(300);
    const n1 = await s1.pool.query<{ n: string }>("select count(*) n from audit.lines where stream = 'changes'");
    expect(Number(n1.rows[0]!.n)).toBeGreaterThan(0);
    const subj = await s1.pool.query<{ n: string }>("select count(*) n from audit.subjects where employee_id = 'E-0010'");
    expect(Number(subj.rows[0]!.n)).toBeGreaterThan(0);
    await s1.close();

    // A restart reads the tails back: the next line follows the last one.
    const s2 = await postgresStore(url!);
    const b = await openApp(fx, { store: s2 });
    await b.app.request('/api/me/bookings', { method: 'POST', headers: { ...H, 'X-Demo-User': 'E-0010' }, body: JSON.stringify({ carParkId: 'lhq-garage', dates: ['2026-12-11'], part: 'full' }) });
    const st = await (await b.app.request('/api/audit/status', { headers: { ...H, 'X-Demo-User': 'desk-audit' } })).json();
    expect(st.ok).toBe(true);
    await expect(s2.pool.query("update audit.lines set hash = 'x' where stream = 'changes'")).rejects.toThrow(/append-only/);
    await expect(s2.pool.query('delete from audit.lines')).rejects.toThrow(/append-only/);
    // A5: erasure and retention redact in place (same place and hash), only through the store.
    const er = await b.app.request('/api/audit/people/E-0010/erase', { method: 'POST', headers: { ...H, 'X-Demo-User': 'desk-audit' }, body: JSON.stringify({ reason: 'nFADP request' }) });
    expect(er.status).toBe(200);
    const red = await s2.pool.query<{ n: string }>("select count(*) n from audit.lines where doc->'redacted'->>'employeeId' = 'E-0010'");
    expect(Number(red.rows[0]!.n)).toBe((await er.json()).lines);
    const later = await openApp(fx, { store: s2, auditClock: () => new Date('2028-06-01T00:00:00Z') });
    const st2 = await (await later.app.request('/api/audit/status', { headers: { ...H, 'X-Demo-User': 'desk-audit' } })).json();
    expect(st2.ok).toBe(true);
    const gone = await s2.pool.query<{ n: string }>("select count(*) n from audit.lines l join audit.subjects s using (company, stream, seq) where l.doc->'redacted'->'fields' ? 'body'");
    expect(Number(gone.rows[0]!.n)).toBe(0);
    await expect(s2.pool.query("update audit.lines set doc = doc || '{\"redacted\":{}}'::jsonb")).rejects.toThrow(/append-only/);
    await s2.close();
    await admin.end();
  }, 120_000);
});
