/**
 * ST10a/b: the SQL store in process (PGlite): migrations, typed columns as the Drizzle schema says, the
 * repositories' slices returning what the JS index would, and the API answering with the six big
 * collections left in the database (one schema per company).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTableColumns } from 'drizzle-orm';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { MIGRATIONS, postgresStore, sqlSource } from '../src/store/postgres.js';
import { pgliteClient, schemaOf, type SqlClient } from '../src/store/sql.js';
import { TYPED } from '../src/store/schema.js';
import { SLICE_KEY } from '../src/store/backing.js';
import type { ParkingRequest } from '@pareto/parking/types';
import { AGGS, EXTERNAL, IN_RANGE, SLICES, lightRequest, type CollectionName } from '../src/state.js';

const fx = loadFixtures();
const H = { 'X-Demo-User': 'desk-mobility', 'content-type': 'application/json' };

describe('SQL store on PGlite (ST10)', () => {
  let db: SqlClient;
  beforeAll(async () => {
    db = await pgliteClient('parking');
  }, 60_000);
  afterAll(async () => {
    await db?.close();
  });

  it('migrates once, the typed columns are the Drizzle schema, the slices match the JS indexes', async () => {
    const store = await postgresStore(db);
    const api = await openApp(fx, { store });
    expect((await db.query<{ id: string }>('select id from parking.migrations order by id')).rows.map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
    for (const [name, t] of Object.entries(TYPED)) {
      const cols = (await db.query<{ column_name: string }>(`select column_name from information_schema.columns where table_schema = 'parking' and table_name = $1`, [name])).rows.map((r) => r.column_name);
      for (const c of Object.values(getTableColumns(t))) expect(cols, `${name}.${c.name}`).toContain(c.name);
    }
    // Every slice: the rows SQL picks are the documents the JS key picks, for a few keys each.
    const src = sqlSource(db);
    for (const coll of EXTERNAL) {
      const all = (await src.all(coll)) as Record<string, unknown>[];
      for (const [slice, col] of Object.entries(SLICES[coll as CollectionName] ?? {})) {
        const f = SLICE_KEY[col]!;
        const keys = [...new Set(all.map((d) => f(d)).filter((k): k is string => typeof k === 'string'))].slice(0, 5);
        for (const k of keys) {
          const sql = ((await src.slice(coll, slice, [k])) as { id: string }[]).map((d) => d.id).sort();
          const js = all.filter((d) => f(d) === k).map((d) => d.id as string).sort();
          expect(sql, `${coll}.${slice}=${k}`).toEqual(js);
        }
      }
    }
    // Every range: the rows SQL picks are those IN_RANGE picks (ST10c: requests by their days too).
    for (const coll of Object.keys(IN_RANGE) as (keyof typeof IN_RANGE)[]) {
      const all = (await src.all(coll)) as { id: string }[];
      for (const [from, to] of [['2026-03-01', '2026-03-31'], ['2026-12-09', '2026-12-09'], ['2025-01-01', '2025-12-31']]) {
        const sql = ((await src.range(coll, from!, to!)) as { id: string }[]).map((d) => d.id).sort();
        const js = all.filter((d) => (IN_RANGE[coll] as (d: unknown, a: string, b: string) => boolean)(d, from!, to!)).map((d) => d.id).sort();
        expect(sql, `${coll} ${from}..${to}`).toEqual(js);
      }
    }
    // ST10c: light copies of requests and one field plucked: the SQL builds what the JS builds.
    {
      const all = (await src.all('requests')) as ParkingRequest[];
      for (const [from, to] of [['2026-03-01', '2026-03-31'], ['2026-12-01', '2026-12-31']]) {
        const sql = ((await src.light(from!, to!)) as { id: string }[]).sort((a, b) => (a.id < b.id ? -1 : 1));
        const js = all.filter((d) => (IN_RANGE.requests as (d: unknown, a: string, b: string) => boolean)(d, from!, to!)).map(lightRequest).sort((a, b) => (a.id < b.id ? -1 : 1));
        expect(sql, `light ${from}`).toEqual(js);
      }
      const ids = all.slice(0, 40).map((r) => r.id);
      const plucked = (await src.pluck('requests', 'offerVersion', [...ids, 'R-nope'])) as { id: string; v?: unknown }[];
      expect(new Map(plucked.map((p) => [p.id, p.v]))).toEqual(new Map(all.slice(0, 40).map((r) => [r.id, r.offerVersion])));
    }
    // Every aggregate: the SQL answer is the JS one (offers as a set: the order of first sight may differ).
    for (const [name, a] of Object.entries(AGGS)) {
      const [sql] = await src.aggregate(a.coll, name as keyof typeof AGGS);
      const others = new Map<string, unknown[]>();
      for (const c of (a as { deps?: readonly CollectionName[] }).deps ?? []) others.set(c, await src.all(c));
      const js = (a.js as (d: unknown[], other: (c: string) => unknown[]) => unknown)(await src.all(a.coll), (c) => others.get(c)!);
      if (name === 'grantOffers') expect(new Set(sql as string[]), name).toEqual(new Set(js as string[]));
      else expect(sql, name).toEqual(js);
    }
    // The API answers with nothing of those collections loaded at start, and drops what a request loaded.
    const svc = api.service;
    svc.db.evict();
    expect(svc.db.loadedCount()).toBe(0);
    const me = await api.app.request('/api/me/requests', { headers: { 'X-Demo-User': 'E-0001' } });
    expect(me.status).toBe(200);
    expect(svc.faults.slice + svc.faults.ids).toBeGreaterThan(0);
    const booked = await api.app.request('/api/me/bookings', { method: 'POST', headers: { ...H, 'X-Demo-User': 'E-0010' }, body: JSON.stringify({ carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' }) });
    expect(booked.status).toBeLessThan(300);
    const row = await db.query<{ status: string; date: string }>("select status, date from parking.bookings where employee_id = 'E-0010' and date = '2026-12-10'");
    expect(row.rows.length).toBeGreaterThan(0);
  }, 120_000);

  it('keeps another company in its own schema', async () => {
    const other = await pgliteClient(schemaOf('atelier-nord'));
    try {
      expect(other.schema).toBe('parking_atelier_nord');
      const store = await postgresStore(other);
      await openApp(fx, { store });
      const n = await other.query<{ n: number }>('select count(*)::int n from parking_atelier_nord.employees');
      expect(n.rows[0]!.n).toBeGreaterThan(0);
      const none = await other.query<{ n: number }>("select count(*)::int n from information_schema.tables where table_schema = 'parking'");
      expect(none.rows[0]!.n).toBe(0);
    } finally {
      await other.close();
    }
  }, 120_000);
});
