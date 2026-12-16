/**
 * ST10a (storage review, 15 Dec 2026): one small SQL client for the Postgres store, on a server
 * (node-postgres) or in process (PGlite: Postgres compiled to WebAssembly, for tests and a quick start
 * without a server). Raw queries take `$1` parameters on both; `tx` runs a function in one transaction.
 * Each company has its own schema (`parking` for the main one, `parking_<id>` for other workspaces);
 * the connection's search_path names it, so the queries use plain table names.
 */
import pg from 'pg';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type { PGlite } from '@electric-sql/pglite';

export interface Queryable {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

export interface SqlClient extends Queryable {
  kind: 'pg' | 'pglite';
  /** The company's schema (search_path). */
  schema: string;
  /** Typed queries (Drizzle) on the same connection(s). */
  orm: PgDatabase<any>;
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** A schema name for a company id: `parking` for the main company, else `parking_<id>` (letters, digits, _). */
export function schemaOf(companyId: string | null): string {
  if (!companyId) return 'parking';
  return `parking_${companyId.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`.slice(0, 60);
}

const SAFE = /^[a-z_][a-z0-9_]*$/;

/** node-postgres on a server: a pool whose connections search the company's schema first. */
export function pgClient(url: string, schema = 'parking', max = 4): SqlClient {
  if (!SAFE.test(schema)) throw new Error(`bad schema name ${schema}`);
  const pool = new pg.Pool({ connectionString: url, max, options: `-c search_path=${schema},public` });
  return {
    kind: 'pg',
    schema,
    orm: drizzlePg(pool),
    query: (text, params) => pool.query(text, params as unknown[]) as never,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await fn({ query: (t, p) => client.query(t, p as unknown[]) as never });
        await client.query('commit');
        return out;
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** PGlite in process (tests, a server-less start); `dataDir` keeps it on disk, absent = in memory. */
export async function pgliteClient(schema = 'parking', opts: { dataDir?: string; loadDataDir?: Blob } = {}): Promise<SqlClient & { db: PGlite }> {
  if (!SAFE.test(schema)) throw new Error(`bad schema name ${schema}`);
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite(opts.dataDir, opts.loadDataDir ? { loadDataDir: opts.loadDataDir } : {});
  await db.exec(`create schema if not exists ${schema}; set search_path to ${schema}, public`);
  // One connection: a transaction holds it, so queries wait their turn instead of running inside it.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };
  return {
    kind: 'pglite',
    schema,
    db,
    orm: drizzlePglite(db),
    query: (text, params) => serial(() => db.query(text, params as unknown[])) as never,
    tx: (fn) => serial(() => db.transaction((t) => fn({ query: (q, p) => t.query(q, p as unknown[]) as never }))),
    close: () => db.close(),
  };
}
