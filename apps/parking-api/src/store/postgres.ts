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
import type { AuditStore, Tail } from '../audit.js';
import { parseCursor, type AuditEvent, type AuditStream } from '@pareto/parking/contract';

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
  {
    // A2: the audit log, its own schema. Append-only: a trigger refuses every update and delete
    // (A5's purge drops whole month partitions instead). Subjects index "everything about a person / an item".
    id: '011_audit',
    sql: [
      'create schema if not exists audit',
      `create table if not exists audit.lines (company text not null, stream text not null, seq bigint not null, at timestamptz not null, action text not null, actor text not null, doc jsonb not null, prev text not null, hash text not null, primary key (company, stream, seq))`,
      'create index if not exists lines_at on audit.lines (company, at)',
      'create index if not exists lines_actor on audit.lines (company, actor, at)',
      `create table if not exists audit.subjects (company text not null, stream text not null, seq bigint not null, kind text not null, id text not null, employee_id text, primary key (company, stream, seq, kind, id))`,
      'create index if not exists subjects_person on audit.subjects (company, employee_id)',
      'create index if not exists subjects_item on audit.subjects (company, kind, id)',
      `create table if not exists audit.seals (company text not null, stream text not null, day date not null, last_seq bigint not null, hash text not null, signed_at timestamptz not null, signature text, primary key (company, stream, day))`,
      `create or replace function audit.append_only() returns trigger language plpgsql as $$ begin raise exception 'audit % is append-only', tg_table_name; end $$`,
      'drop trigger if exists lines_append_only on audit.lines',
      'create trigger lines_append_only before update or delete on audit.lines for each row execute function audit.append_only()',
      'drop trigger if exists subjects_append_only on audit.subjects',
      'create trigger subjects_append_only before update or delete on audit.subjects for each row execute function audit.append_only()',
      'drop trigger if exists seals_append_only on audit.seals',
      'create trigger seals_append_only before update or delete on audit.seals for each row execute function audit.append_only()',
    ].join(';\n'),
  },
  {
    // AG3: asks to confirm a home on the map.
    id: '012_address_asks',
    sql: [`create table if not exists ${table('addressAsks')} (id text primary key, employee_id text, doc jsonb not null)`, `create index if not exists address_asks_employee on ${table('addressAsks')} (employee_id)`].join(';\n'),
  },
  {
    // A5: retention and erasure take fields out of lines (redaction). Only inside a transaction that
    // says so (`set local audit.redact = 'on'`), only into a doc marked `redacted`, never moving a
    // line (company, stream, seq, prev and hash stay); subjects of a line emptied at retention go.
    id: '013_audit_redact',
    sql: `create or replace function audit.append_only() returns trigger language plpgsql as $$
begin
  if current_setting('audit.redact', true) = 'on' then
    if tg_op = 'DELETE' and tg_table_name = 'subjects' then return old; end if;
    if tg_op = 'UPDATE' and tg_table_name = 'lines' and new.company = old.company and new.stream = old.stream and new.seq = old.seq
       and new.prev = old.prev and new.hash = old.hash and new.at = old.at and new.doc ? 'redacted' then return new; end if;
  end if;
  raise exception 'audit % is append-only', tg_table_name;
end $$`,
  },
  {
    // Production sign-in (14 Dec 2026): password hashes and one-time set-password links, outside the state.
    id: '014_credentials',
    sql: [
      'create table if not exists parking.credentials (user_id text primary key, hash text not null, set_at timestamptz not null)',
      'create table if not exists parking.password_tokens (token_hash text primary key, user_id text not null, expires_at timestamptz not null, used_at timestamptz)',
    ].join(';\n'),
  },
];

/** A2: audit lines and their subjects, in the caller's transaction. */
async function insertAudit(client: pg.PoolClient, lines: AuditEvent[]) {
  for (let i = 0; i < lines.length; i += CHUNK) {
    const part = lines.slice(i, i + CHUNK);
    await client.query(
      `insert into audit.lines (company, stream, seq, at, action, actor, doc, prev, hash)
       select x->>'company', x->>'stream', (x->>'seq')::bigint, (x->>'at')::timestamptz, x->>'action', x->'actor'->>'id', x, x->>'prev', x->>'hash' from jsonb_array_elements($1::jsonb) x`,
      [JSON.stringify(part)],
    );
    const subjects = part.flatMap((l) => l.subjects.map((s) => ({ c: l.company, st: l.stream, q: l.seq, k: s.kind, i: s.id, e: s.employeeId ?? null })));
    if (subjects.length)
      await client.query(
        `insert into audit.subjects (company, stream, seq, kind, id, employee_id)
         select x->>'c', x->>'st', (x->>'q')::bigint, x->>'k', x->>'i', x->>'e' from jsonb_array_elements($1::jsonb) x on conflict do nothing`,
        [JSON.stringify(subjects)],
      );
  }
}

/** A2: the audit store on Postgres (lines come through apply() with their write, or append()). */
function postgresAudit(pool: pg.Pool): AuditStore {
  return {
    async tails(company) {
      const out = { changes: null, access: null, security: null } as Record<AuditStream, Tail>;
      const r = await pool.query<{ stream: AuditStream; seq: string; hash: string }>('select distinct on (stream) stream, seq, hash from audit.lines where company = $1 order by stream, seq desc', [company]);
      for (const row of r.rows) out[row.stream] = { seq: Number(row.seq), hash: row.hash };
      return out;
    },
    async lines(company, stream, fromSeq = 1, limit = 1_000_000) {
      const r = await pool.query<{ doc: AuditEvent }>('select doc from audit.lines where company = $1 and stream = $2 and seq >= $3 order by seq limit $4', [company, stream, fromSeq, limit]);
      return r.rows.map((x) => x.doc);
    },
    async append(lines) {
      if (!lines.length) return;
      const client = await pool.connect();
      try {
        await client.query('begin');
        await insertAudit(client, lines);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
    async find(company, q) {
      const where = ['l.company = $1'];
      const args: unknown[] = [company];
      const arg = (v: unknown) => {
        args.push(v);
        return `$${args.length}`;
      };
      if (q.streams) where.push(`l.stream = any(${arg(q.streams)}::text[])`);
      if (q.from) where.push(`l.at >= ${arg(`${q.from}T00:00:00Z`)}::timestamptz`);
      // Days are UTC, as in the memory store (auditMatches), whatever the session's time zone.
      if (q.to) where.push(`l.at < ((${arg(q.to)}::date + 1)::timestamp at time zone 'UTC')`);
      if (q.actor) where.push(`l.actor = ${arg(q.actor)}`);
      if (q.category) where.push(`l.doc->>'category' = ${arg(q.category)}`);
      if (q.sensitive) where.push(`jsonb_array_length(coalesce(l.doc->'sensitive', '[]'::jsonb)) > 0`);
      if (q.person) {
        const p = arg(q.person);
        where.push(`(exists (select 1 from audit.subjects s where s.company = l.company and s.stream = l.stream and s.seq = l.seq and s.employee_id = ${p}) or l.doc->>'onBehalfOf' = ${p} or l.doc->>'viewAs' = ${p} or (l.doc->'actor'->>'kind' = 'employee' and l.actor = ${p}))`);
      }
      if (q.subject) where.push(`exists (select 1 from audit.subjects s where s.company = l.company and s.stream = l.stream and s.seq = l.seq ${q.subject.kind ? ` and s.kind = ${arg(q.subject.kind)}` : ''} and upper(s.id) = upper(${arg(q.subject.id)}))`);
      const c = q.before ? parseCursor(q.before) : null;
      if (c) where.push(`(l.at, l.stream, l.seq) < (${arg(c.at)}::timestamptz, ${arg(c.stream)}, ${arg(c.seq)})`);
      const r = await pool.query<{ doc: AuditEvent }>(`select l.doc from audit.lines l where ${where.join(' and ')} order by l.at desc, l.stream desc, l.seq desc limit ${arg(q.limit + 1)}`, args);
      return r.rows.map((x) => x.doc);
    },
    async redact(lines) {
      if (!lines.length) return;
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query("set local audit.redact = 'on'");
        for (const l of lines) {
          await client.query("update audit.lines set doc = $4, actor = $5 where company = $1 and stream = $2 and seq = $3", [l.company, l.stream, l.seq, JSON.stringify(l), l.actor.id]);
          if (l.redacted?.fields.includes('body')) await client.query('delete from audit.subjects where company = $1 and stream = $2 and seq = $3', [l.company, l.stream, l.seq]);
        }
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
    async seals(company, stream) {
      const r = await pool.query<{ day: string; last_seq: string; hash: string; signed_at: Date; signature: string | null }>("select to_char(day, 'YYYY-MM-DD') as day, last_seq, hash, signed_at, signature from audit.seals where company = $1 and stream = $2 order by day", [company, stream]);
      return r.rows.map((x) => ({ company, stream, day: x.day, lastSeq: Number(x.last_seq), hash: x.hash, signedAt: x.signed_at.toISOString(), ...(x.signature ? { signature: x.signature } : {}) }));
    },
    async addSeal(s) {
      await pool.query('insert into audit.seals (company, stream, day, last_seq, hash, signed_at, signature) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing', [s.company, s.stream, s.day, s.lastSeq, s.hash, s.signedAt, s.signature ?? null]);
    },
  };
}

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
    async ping() {
      await pool.query('select 1');
    },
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
    audit: postgresAudit(pool),
    credentials: {
      async hash(userId) {
        const r = await pool.query<{ hash: string }>('select hash from parking.credentials where user_id = $1', [userId]);
        return r.rows[0]?.hash ?? null;
      },
      async setHash(userId, hash, at) {
        await pool.query('insert into parking.credentials (user_id, hash, set_at) values ($1, $2, $3) on conflict (user_id) do update set hash = excluded.hash, set_at = excluded.set_at', [userId, hash, at]);
      },
      async addToken(tokenHash, userId, expiresAt) {
        await pool.query('insert into parking.password_tokens (token_hash, user_id, expires_at) values ($1, $2, $3)', [tokenHash, userId, expiresAt]);
      },
      async takeToken(tokenHash, now) {
        const r = await pool.query<{ user_id: string }>('update parking.password_tokens set used_at = $2 where token_hash = $1 and used_at is null and expires_at >= $2 returning user_id', [tokenHash, now]);
        return r.rows[0]?.user_id ?? null;
      },
    },
    async apply(changes: ChangeSet) {
      if (!changes.meta && !changes.put.length && !changes.remove.length && !changes.audit?.length) return;
      await tx(async (client) => {
        if (changes.audit?.length) await insertAudit(client, changes.audit);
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
