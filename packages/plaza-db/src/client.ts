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
/** Inside a transaction: `exec` runs a whole SQL script (several statements, no parameters). */
export interface TxQueryable extends Queryable {
  exec(sql: string): Promise<void>;
}
export interface SqlClient extends Queryable {
  kind: 'pg' | 'pglite';
  tx<T>(fn: (q: TxQueryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// numeric and bigint come back as strings from node-postgres; Plaza amounts and ids fit a double.
// Note: setTypeParser is process wide, so importing this package changes it for every pg client
// in the process (fine for the Plaza apps, which use no other Postgres).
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
        const out = await fn({
          query: (t, p) => c.query(t, p as unknown[]) as never,
          // No parameters = simple query protocol, which takes several statements.
          exec: async (sql) => { await c.query(sql); },
        });
        await c.query('commit');
        return out;
      } catch (e) {
        // A failing rollback must not hide the error that caused it.
        await c.query('rollback').catch(() => undefined);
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
  const q: TxQueryable = { query: (t, p) => db.query(t, p) as never, exec: async (sql) => { await db.exec(sql); } };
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
          await db.query('rollback').catch(() => undefined);
          throw e;
        }
      }),
    close: () => db.close(),
  };
}

/** Advisory lock key held while migrating: the webshop and the admin may start at the same time on one database. */
const MIGRATE_LOCK = 72_616_001;

/**
 * Runs the migrations not yet recorded in plaza_migrations. Each one runs in its own transaction that
 * first takes a transaction-level advisory lock and then re-checks plaza_migrations, so two apps
 * starting together on one database apply each migration once. A migration's SQL runs as one script.
 */
export async function migrate(db: SqlClient): Promise<void> {
  await db.tx(async (q) => {
    await q.query('select pg_advisory_xact_lock($1)', [MIGRATE_LOCK]);
    await q.query('create table if not exists plaza_migrations (id text primary key, at timestamptz not null default now())');
  });
  for (const m of MIGRATIONS) {
    await db.tx(async (q) => {
      await q.query('select pg_advisory_xact_lock($1)', [MIGRATE_LOCK]);
      if ((await q.query('select 1 from plaza_migrations where id = $1', [m.id])).rows.length) return;
      await q.exec(m.sql);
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
