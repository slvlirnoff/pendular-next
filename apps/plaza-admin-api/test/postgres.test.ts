// Reports on a real Postgres server: PGlite accepts some SQL that Postgres refuses (the settlement
// report failed on the demo server only). Skipped without PLAZA_TEST_DATABASE_URL; the test works in
// its own schema and drops it at the end, so any database you can create schemas in will do.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, pgClient, seedShop, type SqlClient } from '@pareto/plaza-db';
import { REPORTS, report } from '../src/queries.js';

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
  });
});
