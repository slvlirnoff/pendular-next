// Reports on a real Postgres server: PGlite accepts some SQL that Postgres refuses (the settlement
// report failed on the demo server only). Skipped without PLAZA_TEST_DATABASE_URL; the test works in
// its own schema and drops it at the end, so any database you can create schemas in will do.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, pgClient, seedShop, type SqlClient } from '@pareto/plaza-db';
import { REPORTS, customers, orders, report } from '../src/queries.js';

const url = process.env.PLAZA_TEST_DATABASE_URL;
const schema = `plaza_test_${Date.now()}`;
let db: SqlClient;
let admin: SqlClient;

describe.skipIf(!url)('plaza admin reports on Postgres', () => {
  beforeAll(async () => {
    admin = pgClient(url!);
    await admin.query(`create schema ${schema}`);
    const u = new URL(url!);
    u.searchParams.set('options', `-c search_path=${schema}`);
    db = pgClient(u.toString());
    await migrate(db);
    await seedShop(db, { now: new Date('2026-12-16T15:00:00Z') });
  }, 60_000);
  afterAll(async () => {
    await db?.close();
    await admin?.query(`drop schema if exists ${schema} cascade`);
    await admin?.close();
  });

  for (const name of REPORTS) {
    it(`runs ${name}, for everyone and for one operator`, async () => {
      const range = { from: '2026-11-01', to: '2026-12-16' };
      expect(await report(db, { operator: null }, name, range)).toBeTruthy();
      expect(await report(db, { operator: 'mybuxi' }, name, range)).toBeTruthy();
    });
  }

  it('settles per month and operator', async () => {
    const r = (await report(db, { operator: null }, 'settlement', { from: '2026-11-01', to: '2026-11-30' })) as { rows: { operator: string; gross: number; refunds: number; due: number }[] };
    expect(r.rows.map((x) => x.operator).sort()).toEqual(['SBB', 'mybuxi']);
    for (const x of r.rows) expect(x.due).toBeCloseTo(x.gross - x.refunds, 2);
    const direct = (await db.query<{ s: string }>(
      `select sum(amount_chf) s from refund where created_at >= timestamp '2026-11-01' at time zone 'Europe/Zurich' and created_at < timestamp '2026-12-01' at time zone 'Europe/Zurich'`)).rows[0]!.s;
    expect(Number(direct)).toBeGreaterThan(0);
    expect(r.rows.reduce((t, x) => t + x.refunds, 0)).toBeCloseTo(Number(direct), 2);
  });

  it('shows a month with refunds and no bookings', async () => {
    const bk = (await db.query<{ id: string; order_id: string; operator: string }>(`select id, order_id, operator from booking order by id limit 1`)).rows[0]!;
    await db.query(`insert into refund (id, order_id, booking_id, amount_chf, reason, created_by, created_at) values ('R-PGTEST', $1, $2, 7.5, 'late goodwill', 'admin@plaza.demo', '2027-02-10T10:00:00Z')`, [bk.order_id, bk.id]);
    const r = (await report(db, { operator: null }, 'settlement', { from: '2027-02-01', to: '2027-02-28' })) as { rows: { month: string; operator: string; bookings: number; gross: number; refunds: number; due: number }[] };
    expect(r.rows).toEqual([{ month: '2027-02', operator: bk.operator, bookings: 0, gross: 0, refunds: 7.5, due: -7.5 }]);
    const other = bk.operator === 'SBB' ? 'mybuxi' : 'SBB';
    expect(((await report(db, { operator: other }, 'settlement', { from: '2027-02-01', to: '2027-02-28' })) as { rows: unknown[] }).rows).toEqual([]);
  });

  it('an operator cannot find a customer or order by e-mail', async () => {
    const { email } = (await db.query<{ email: string }>(`select email from customer where email is not null limit 1`)).rows[0]!;
    expect((await customers(db, { operator: null }, { q: email })).total).toBeGreaterThan(0);
    expect((await customers(db, { operator: 'SBB' }, { q: email })).total).toBe(0);
    expect((await orders(db, { operator: 'mybuxi' }, { q: email })).total).toBe(0);
  });
});
