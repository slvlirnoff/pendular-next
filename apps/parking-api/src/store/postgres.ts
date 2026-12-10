/**
 * The Postgres 16 store: one table per collection in the schema `parking` (id, employee_id,
 * the document as jsonb) and one row per singleton in parking.meta. Migrations run at start and
 * are recorded in parking.migrations. Node only: the browser build never imports this file.
 *
 * Use its own database, e.g. PARKING_DATABASE_URL=postgres://parking:parking@localhost:5432/parking.
 */
import pg from 'pg';
import { COLLECTIONS, docEmployee, docId, type ChangeSet, type CollectionName, type Snapshot } from '../state.js';
import type { Store } from './store.js';

const table = (c: CollectionName) => `parking.${c.replace(/[A-Z]/g, (x) => `_${x.toLowerCase()}`)}`;

/** Ordered migrations; never edit one that shipped, add the next. */
export const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: '001_init',
    sql: [
      'create schema if not exists parking',
      'create table if not exists parking.meta (key text primary key, value jsonb not null)',
      ...COLLECTIONS.flatMap((c) => [
        `create table if not exists ${table(c)} (id text primary key, employee_id text, doc jsonb not null)`,
        `create index if not exists ${table(c).replace('parking.', '')}_employee on ${table(c)} (employee_id)`,
      ]),
    ].join(';\n'),
  },
  {
    // T11: uploaded proof files (the records; the bytes stay on the API's disk).
    id: '002_files',
    sql: ['create table if not exists parking.files (id text primary key, employee_id text, doc jsonb not null)', 'create index if not exists files_employee on parking.files (employee_id)'].join(';\n'),
  },
  {
    // T9: Paths trips and Pareto comparisons fetched live, kept with when they were fetched.
    id: '003_saved',
    sql: (['savedTrips', 'savedPareto'] as const).flatMap((c) => [`create table if not exists ${table(c)} (id text primary key, employee_id text, doc jsonb not null)`, `create index if not exists ${table(c).replace('parking.', '')}_employee on ${table(c)} (employee_id)`]).join(';\n'),
  },
  {
    // T7: offer versions (the whole offer per version).
    id: '004_offer_versions',
    sql: `create table if not exists ${table('offerVersions')} (id text primary key, employee_id text, doc jsonb not null)`,
  },
  {
    // K2: carpool crews (driver, vehicle, passengers and their answers).
    id: '005_crews',
    sql: [`create table if not exists ${table('crews')} (id text primary key, employee_id text, doc jsonb not null)`, `create index if not exists crews_employee on ${table('crews')} (employee_id)`].join(';\n'),
  },
  {
    // T8: address changes asked by employees, approved or refused by the desk.
    id: '006_address_changes',
    sql: [`create table if not exists ${table('addressChanges')} (id text primary key, employee_id text, doc jsonb not null)`, `create index if not exists address_changes_employee on ${table('addressChanges')} (employee_id)`].join(';\n'),
  },
  {
    // T18: messages on a request (no employee id on the document: the request names the person).
    id: '007_messages',
    sql: ['create table if not exists parking.messages (id text primary key, employee_id text, doc jsonb not null)', 'create index if not exists messages_employee on parking.messages (employee_id)'].join(';\n'),
  },
  {
    // D0: collections of the daily-task screens (P2 contacts, P5 notifications and outbox, P6 closures,
    // P7 payroll months, P8 incidents, P9 desk threads), made once here so the P tasks add no migration.
    id: '008_daily_tasks',
    sql: (['contacts', 'notifications', 'outbox', 'closures', 'payrollMonths', 'incidents', 'deskThread'] as const)
      .flatMap((c) => [`create table if not exists ${table(c)} (id text primary key, employee_id text, doc jsonb not null)`, `create index if not exists ${table(c).replace('parking.', '')}_employee on ${table(c)} (employee_id)`])
      .join(';\n'),
  },
  {
    // F0: fleet and business trips (F5 fleet, F6 trips and bookings, F7 claims), made once here.
    id: '009_fleet',
    sql: (['fleetVehicles', 'places', 'vehicleBlocks', 'fleetBookings', 'damageReports', 'businessTrips', 'expenseClaims'] as const)
      .flatMap((c) => [`create table if not exists ${table(c)} (id text primary key, employee_id text, doc jsonb not null)`, `create index if not exists ${table(c).replace('parking.', '')}_employee on ${table(c)} (employee_id)`])
      .join(';\n'),
  },
  {
    // Desk note (Cyprien 10 Dec): internal notes on a person, request or grant.
    id: '010_desk_notes',
    sql: [`create table if not exists ${table('deskNotes')} (id text primary key, employee_id text, doc jsonb not null)`, `create index if not exists desk_notes_employee on ${table('deskNotes')} (employee_id)`].join(';\n'),
  },
];

export async function migrate(pool: pg.Pool): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query('create schema if not exists parking');
    await client.query('create table if not exists parking.migrations (id text primary key, at timestamptz not null default now())');
    const done = new Set((await client.query<{ id: string }>('select id from parking.migrations')).rows.map((r) => r.id));
    const ran: string[] = [];
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await client.query('begin');
      try {
        await client.query(m.sql);
        await client.query('insert into parking.migrations (id) values ($1)', [m.id]);
        await client.query('commit');
        ran.push(m.id);
      } catch (err) {
        await client.query('rollback');
        throw err;
      }
    }
    return ran;
  } finally {
    client.release();
  }
}

const CHUNK = 2000;

async function insertDocs(client: pg.PoolClient, coll: CollectionName, rows: { id: string; doc: unknown }[]) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK).map((r) => ({ id: r.id, e: docEmployee(r.doc), doc: r.doc }));
    await client.query(
      `insert into ${table(coll)} (id, employee_id, doc)
       select x->>'id', x->>'e', x->'doc' from jsonb_array_elements($1::jsonb) x
       on conflict (id) do update set employee_id = excluded.employee_id, doc = excluded.doc`,
      [JSON.stringify(part)],
    );
  }
}

export async function postgresStore(url: string): Promise<Store & { pool: pg.Pool }> {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  await migrate(pool);
  const tx = async (fn: (c: pg.PoolClient) => Promise<void>) => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await fn(client);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  };
  return {
    kind: 'postgres',
    pool,
    async load() {
      const meta = await pool.query<{ value: Snapshot['meta'] }>("select value from parking.meta where key = 'meta'");
      if (!meta.rows[0]) return null;
      const collections = {} as Snapshot['collections'];
      for (const c of COLLECTIONS) {
        const rows = await pool.query<{ doc: unknown }>(`select doc from ${table(c)} order by id`);
        (collections as Record<string, unknown[]>)[c] = rows.rows.map((r) => r.doc);
      }
      return { meta: meta.rows[0].value, collections };
    },
    async replace(snapshot) {
      await tx(async (client) => {
        await client.query(`truncate ${COLLECTIONS.map(table).join(', ')}`);
        for (const c of COLLECTIONS) {
          const docs = snapshot.collections[c] as unknown[];
          await insertDocs(client, c, docs.map((d) => ({ id: docId(c, d as never), doc: d })));
        }
        await client.query("insert into parking.meta (key, value) values ('meta', $1) on conflict (key) do update set value = excluded.value", [JSON.stringify(snapshot.meta)]);
      });
    },
    async apply(changes: ChangeSet) {
      if (!changes.meta && !changes.put.length && !changes.remove.length) return;
      await tx(async (client) => {
        const byColl = new Map<CollectionName, { id: string; doc: unknown }[]>();
        for (const p of changes.put) byColl.set(p.coll, [...(byColl.get(p.coll) ?? []), { id: p.id, doc: p.doc }]);
        for (const [c, rows] of byColl) await insertDocs(client, c, rows);
        for (const r of changes.remove) await client.query(`delete from ${table(r.coll)} where id = $1`, [r.id]);
        if (changes.meta) await client.query("insert into parking.meta (key, value) values ('meta', $1) on conflict (key) do update set value = excluded.value", [JSON.stringify(changes.meta)]);
      });
    },
    async close() {
      await pool.end();
    },
  };
}
