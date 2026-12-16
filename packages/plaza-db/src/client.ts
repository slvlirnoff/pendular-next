/**
 * One SQL client for the Plaza database: a Postgres server (PLAZA_DATABASE_URL, e.g.
 * postgres://plaza:plaza@localhost:5432/plaza) or PGlite in process (tests and a quick start).
 * Queries take `$1` parameters on both.
 */
import pg from 'pg';
import { MIGRATIONS } from './schema.js';

export interface Queryable {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: R[] }>;
}
export interface SqlClient extends Queryable {
  kind: 'pg' | 'pglite';
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// numeric comes back as a string from node-postgres; Plaza amounts fit a double.
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(20, (v) => Number(v));

export function pgClient(url: string): SqlClient {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  return {
    kind: 'pg',
    query: (text, params) => pool.query(text, params as unknown[]) as never,
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const out = await fn({ query: (t, p) => c.query(t, p as unknown[]) as never });
        await c.query('commit');
        return out;
      } catch (e) {
        await c.query('rollback');
        throw e;
      } finally {
        c.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function pgliteClient(dataDir?: string): Promise<SqlClient> {
  const { PGlite, types } = await import('@electric-sql/pglite');
  const db = new PGlite(dataDir, { parsers: { [types.NUMERIC]: (v: string) => Number(v), [types.INT8]: (v: string) => Number(v) } });
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };
  const q: Queryable = { query: (t, p) => db.query(t, p) as never };
  return {
    kind: 'pglite',
    query: (t, p) => serial(() => q.query(t, p)) as never,
    tx: (fn) =>
      serial(async () => {
        await db.query('begin');
        try {
          const out = await fn(q);
          await db.query('commit');
          return out;
        } catch (e) {
          await db.query('rollback');
          throw e;
        }
      }),
    close: () => db.close(),
  };
}

/** Runs the migrations not yet recorded in plaza_migrations. */
export async function migrate(db: SqlClient): Promise<void> {
  await db.query('create table if not exists plaza_migrations (id text primary key, at timestamptz not null default now())');
  const done = new Set((await db.query<{ id: string }>('select id from plaza_migrations')).rows.map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await db.tx(async (q) => {
      for (const stmt of m.sql.split(';').map((s) => s.trim()).filter(Boolean)) await q.query(stmt);
      await q.query('insert into plaza_migrations (id) values ($1)', [m.id]);
    });
  }
}

/** PLAZA_DATABASE_URL when set, else PGlite (PLAZA_PGLITE_DIR on disk, absent = in memory). */
export async function openDb(env: Record<string, string | undefined> = process.env): Promise<SqlClient> {
  const db = env.PLAZA_DATABASE_URL ? pgClient(env.PLAZA_DATABASE_URL) : await pgliteClient(env.PLAZA_PGLITE_DIR);
  await migrate(db);
  return db;
}
