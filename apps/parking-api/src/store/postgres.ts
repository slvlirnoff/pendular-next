/**
 * The Postgres 16 store: one table per collection in the schema `parking` (id, employee_id,
 * the document as jsonb) and one row per singleton in parking.meta. Migrations run at start and
 * are recorded in parking.migrations. Node only: the browser build never imports this file.
 *
 * Use its own database, e.g. PARKING_DATABASE_URL=postgres://parking:parking@localhost:5432/parking.
 *
 * ST10a (15 Dec 2026): the store runs on a SqlClient (./sql.ts): a Postgres server, or PGlite in process
 * (tests). The SQL below names the schema `parking`; it is rewritten to the client's schema at run time
 * (`parking_<company>` for other workspaces), so one database can hold several companies.
 */
import { COLLECTIONS, DOC_BYTES, EXTERNAL, SLICES, type AggName, docEmployee, docId, type ChangeSet, type CollectionName, type DocSource, type Snapshot } from '../state.js';
import type { Store } from './store.js';
import type { AuditStore, Tail } from '../audit.js';
import { parseCursor, type AuditEvent, type AuditStream } from '@pareto/parking/contract';
import { pgClient, type Queryable, type SqlClient } from './sql.js';
import { typedColumnsSql } from './schema.js';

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
  {
    // ST10a: typed columns, generated from the document, and their indexes on the collections that grow
    // (employees, bookings, requests, grants, rounds, notifications); see ./schema.ts.
    id: '015_typed_columns',
    sql: typedColumnsSql(),
  },
  {
    // ST10c: values kept per month (Store.kept); writes drop those of their months.
    id: '016_kept',
    sql: [
      'create table if not exists parking.kept (name text not null, month text not null, arg text not null, months text[] not null, deps text[] not null, stamp text not null, value jsonb not null, primary key (name, month, arg))',
      'create table if not exists parking.kept_gen (id int primary key, n bigint not null)',
      'insert into parking.kept_gen (id, n) values (1, 0) on conflict do nothing',
    ].join(';\n'),
  },
];

/** The SQL above with `parking` replaced by the client's schema. */
export function inSchema(sql: string, schema: string): string {
  if (schema === 'parking') return sql;
  return sql.replace(/\bparking\./g, `${schema}.`).replace(/create schema if not exists parking\b/g, `create schema if not exists ${schema}`);
}

/** A2: audit lines and their subjects, in the caller's transaction. */
async function insertAudit(client: Queryable, lines: AuditEvent[]) {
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
function postgresAudit(db: SqlClient): AuditStore {
  return {
    async tails(company) {
      const out = { changes: null, access: null, security: null } as Record<AuditStream, Tail>;
      const r = await db.query<{ stream: AuditStream; seq: string; hash: string }>('select distinct on (stream) stream, seq, hash from audit.lines where company = $1 order by stream, seq desc', [company]);
      for (const row of r.rows) out[row.stream] = { seq: Number(row.seq), hash: row.hash };
      return out;
    },
    async lines(company, stream, fromSeq = 1, limit = 1_000_000) {
      const r = await db.query<{ doc: AuditEvent }>('select doc from audit.lines where company = $1 and stream = $2 and seq >= $3 order by seq limit $4', [company, stream, fromSeq, limit]);
      return r.rows.map((x) => x.doc);
    },
    async append(lines) {
      if (!lines.length) return;
      await db.tx((client) => insertAudit(client, lines));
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
      const r = await db.query<{ doc: AuditEvent }>(`select l.doc from audit.lines l where ${where.join(' and ')} order by l.at desc, l.stream desc, l.seq desc limit ${arg(q.limit + 1)}`, args);
      return r.rows.map((x) => x.doc);
    },
    async redact(lines) {
      if (!lines.length) return;
      await db.tx(async (client) => {
        await client.query("set local audit.redact = 'on'");
        for (const l of lines) {
          await client.query("update audit.lines set doc = $4, actor = $5 where company = $1 and stream = $2 and seq = $3", [l.company, l.stream, l.seq, JSON.stringify(l), l.actor.id]);
          if (l.redacted?.fields.includes('body')) await client.query('delete from audit.subjects where company = $1 and stream = $2 and seq = $3', [l.company, l.stream, l.seq]);
        }
      });
    },
    async seals(company, stream) {
      const r = await db.query<{ day: string; last_seq: string; hash: string; signed_at: Date; signature: string | null }>("select to_char(day, 'YYYY-MM-DD') as day, last_seq, hash, signed_at, signature from audit.seals where company = $1 and stream = $2 order by day", [company, stream]);
      return r.rows.map((x) => ({ company, stream, day: x.day, lastSeq: Number(x.last_seq), hash: x.hash, signedAt: x.signed_at.toISOString(), ...(x.signature ? { signature: x.signature } : {}) }));
    },
    async addSeal(s) {
      await db.query('insert into audit.seals (company, stream, day, last_seq, hash, signed_at, signature) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing', [s.company, s.stream, s.day, s.lastSeq, s.hash, s.signedAt, s.signature ?? null]);
    },
  };
}

export async function migrate(db: SqlClient): Promise<string[]> {
  const S = (sql: string) => inSchema(sql, db.schema);
  await db.query(S('create schema if not exists parking'));
  await db.query(S('create table if not exists parking.migrations (id text primary key, at timestamptz not null default now())'));
  const done = new Set((await db.query<{ id: string }>(S('select id from parking.migrations'))).rows.map((r) => r.id));
  const ran: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await db.tx(async (q) => {
      // node-postgres and PGlite both run several statements in one simple query when there are no parameters.
      for (const stmt of splitSql(S(m.sql))) await q.query(stmt);
      await q.query(S('insert into parking.migrations (id) values ($1)'), [m.id]);
    });
    ran.push(m.id);
  }
  return ran;
}

/** Statements of a migration, split on `;` at line ends (the plpgsql bodies keep theirs inside `$$`). */
function splitSql(sql: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inBody = false;
  for (const line of sql.split('\n')) {
    if ((line.match(/\$\$/g)?.length ?? 0) % 2 === 1) inBody = !inBody;
    if (!inBody && line.trimEnd().endsWith(';')) {
      out.push((cur + line.trimEnd().slice(0, -1)).trim());
      cur = '';
    } else cur += line + '\n';
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

const CHUNK = 2000;

async function insertDocs(client: Queryable, schema: string, coll: CollectionName, rows: { id: string; doc: unknown }[]) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK).map((r) => ({ id: r.id, e: docEmployee(r.doc), doc: r.doc }));
    await client.query(
      `insert into ${inSchema(table(coll), schema)} (id, employee_id, doc)
       select x->>'id', x->>'e', x->'doc' from jsonb_array_elements($1::jsonb) x
       on conflict (id) do update set employee_id = excluded.employee_id, doc = excluded.doc`,
      [JSON.stringify(part)],
    );
  }
}

/** ST10b: the SQL of each aggregate (state.ts AGGS says the same in JS; test/store-sql.test.ts compares). */
const AGG_SQL: Record<AggName, { text: string; read: (rows: Record<string, unknown>[]) => unknown }> = {
  grantYears: {
    text: `select distinct y from {T}, generate_series(substr(from_day, 1, 4)::int, least(greatest(substr(from_day, 1, 4)::int, substr(coalesce(doc->>'endedOn', doc->>'to'), 1, 4)::int), substr(from_day, 1, 4)::int + 9)) y order by y desc`,
    read: (rows) => rows.map((r) => Number(r.y)),
  },
  requestYears: {
    text: `with r as (select substr(coalesce(doc->'period'->>'from', doc->'suspension'->>'from', doc->'quotaIncrease'->'period'->>'from', (select min(d) from jsonb_array_elements_text(case when jsonb_typeof(doc->'dates') = 'array' then doc->'dates' else '[]'::jsonb end) d), doc->>'createdAt'), 1, 4)::int a,
       substr(coalesce(doc->'period'->>'to', doc->'suspension'->>'to', doc->'quotaIncrease'->'period'->>'to', (select max(d) from jsonb_array_elements_text(case when jsonb_typeof(doc->'dates') = 'array' then doc->'dates' else '[]'::jsonb end) d), doc->>'createdAt'), 1, 4)::int b from {T})
       select distinct y from r, generate_series(a, least(b, a + 9)) y order by y desc`,
    read: (rows) => rows.map((r) => Number(r.y)),
  },
  requestVersions: {
    text: `select offer_id || '@' || coalesce(doc->>'offerVersion', '1') k, count(*)::int n from {T} group by 1`,
    read: (rows) => Object.fromEntries(rows.map((r) => [r.k as string, Number(r.n)])),
  },
  roundSummaries: {
    text: `with q as (select id, round_id from {T:requests} where round_id is not null and status not in ('cancelled', 'expired')),
       n as (select round_id, count(*)::int n from q group by 1),
       pub as (select id, doc->'result' res from {T} where status = 'published' and jsonb_typeof(doc->'result') = 'object'),
       ranked as (select id rid, jsonb_path_query(res, '$.tiers[*].placements[*].requestId') #>> '{}' qid from pub
         union all select id, jsonb_path_query(res, '$.waitlist[*].requestId') #>> '{}' from pub
         union all select id, jsonb_path_query(res, '$.late[*].requestId') #>> '{}' from pub),
       after as (select q.round_id, count(*)::int n from q join pub on pub.id = q.round_id where not exists (select 1 from ranked k where k.rid = q.round_id and k.qid = q.id) group by 1)
       select r.id, r.kind, r.doc->'name' as name, r.doc->>'siteId' site_id, r.doc->'carParkIds'->>0 car_park_id, r.status, r.doc->>'runsAt' runs_at, r.doc->'covers' covers,
         (r.doc->>'capacity')::int capacity, r.doc->'policy'->>'id' policy_id, coalesce(n.n, 0) requests, coalesce(after.n, 0) after_publish,
         case when jsonb_typeof(r.doc->'result') = 'object' then (select coalesce(sum((t->>'granted')::int), 0)::int from jsonb_array_elements(r.doc->'result'->'tiers') t) end granted,
         case when jsonb_typeof(r.doc->'result') = 'object' then (select count(*)::int from jsonb_array_elements(r.doc->'result'->'waitlist') w where coalesce((w->>'granted')::boolean, false) = false) end waitlisted
       from {T} r left join n on n.round_id = r.id left join after on after.round_id = r.id order by r.id collate "C"`,
    read: (rows) =>
      rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, siteId: r.site_id ?? null, carParkId: r.car_park_id ?? null, status: r.status, runsAt: r.runs_at, covers: r.covers, capacity: r.capacity, policyId: r.policy_id, requests: r.requests, afterPublish: r.after_publish, granted: r.granted ?? null, waitlisted: r.waitlisted ?? null })),
  },
  grantOffers: {
    text: `select doc->>'offerId' o from {T} where kind not in ('days', 'visitor', 'quota') group by 1 order by min(id)`,
    read: (rows) => rows.map((r) => r.o as string),
  },
};

/** ST10b: the repositories the API reads the external collections from (state.ts DocSource). */
export function sqlSource(db: SqlClient): DocSource {
  const T = (c: CollectionName) => inSchema(table(c), db.schema);
  // The JSON text, parsed here: its length is the document's size for the cache budget (DOC_BYTES).
  const parse = (rows: { t: string }[]) =>
    rows.map((r) => {
      const d = JSON.parse(r.t) as object;
      DOC_BYTES.set(d, r.t.length);
      return d;
    });
  const docs = async (sql: string, params: unknown[] = []) => parse((await db.query<{ t: string }>(sql.replace('select doc from', 'select doc::text t from'), params)).rows);
  return {
    // ST10c: light copies of requests (state.ts lightRequest), built in SQL from the stored document.
    light: async (from, to) =>
      parse(
        (
          await db.query<{ t: string }>(
            `select (jsonb_strip_nulls(jsonb_build_object('id', id, 'employeeId', doc->'employeeId', 'offerId', doc->'offerId', 'status', doc->'status', 'carParkId', doc->'carParkId', 'dates', doc->'dates',
               'period', case when jsonb_typeof(doc->'period') = 'object' then jsonb_build_object('from', doc->'period'->'from', 'to', doc->'period'->'to') end))
               || jsonb_build_object('history', coalesce(jsonb_path_query_array(doc->'history', '$[*] ? (@.action == "refuseDays" || @.action == "allowOverQuota")'), '[]'::jsonb)))::text as t
             from ${T('requests')} where first_day <= $2 and last_day >= $1 order by id`,
            [from, to],
          )
        ).rows,
      ),
    // ST10c: one field of some documents (jsonb null = no value).
    pluck: async (c, field, ids) => (await db.query<{ id: string; v: unknown }>(`select id, doc->($2::text) v from ${T(c)} where id = any($1::text[])`, [ids, field])).rows.map((r) => (r.v === null || r.v === undefined ? { id: r.id } : { id: r.id, v: r.v })),
    // A whole table in pages of 5,000 by id: the driver never holds the whole result at once.
    all: async (c) => {
      const out: unknown[] = [];
      let after = '';
      for (;;) {
        const page = (await db.query<{ id: string; t: string }>(`select id, doc::text t from ${T(c)} where id > $1 order by id limit 5000`, [after])).rows;
        out.push(...parse(page));
        if (page.length < 5000) return out;
        after = page[page.length - 1]!.id;
      }
    },
    ids: (c, ids) => docs(`select doc from ${T(c)} where id = any($1::text[])`, [ids]),
    slice: (c, slice, keys) => {
      const col = SLICES[c]?.[slice];
      if (!col) throw new Error(`no slice ${c}.${slice}`);
      return docs(`select doc from ${T(c)} where ${col} = any($1::text[]) order by id`, [keys]);
    },
    aggregate: async (c, name) => {
      const sql = AGG_SQL[name];
      return [sql.read((await db.query(sql.text.replace(/\{T:(\w+)\}/g, (_, x: string) => T(x as CollectionName)).replaceAll('{T}', T(c)))).rows)];
    },
    // Same tests as state.ts IN_RANGE, on the typed columns (migration 015).
    range: (c, from, to) => docs(c === 'bookings' ? `select doc from ${T(c)} where date between $1 and $2 order by id` : c === 'requests' ? `select doc from ${T(c)} where first_day <= $2 and last_day >= $1 order by id` : `select doc from ${T(c)} where from_day <= $2 and coalesce(doc->>'endedOn', doc->>'to') >= $1 order by id`, [from, to]),
  };
}

export interface PostgresOptions {
  /** ST10b: keep the collections that grow in Postgres only (default; PARKING_SQL_EXTERNAL=0 loads everything at start as before). */
  external?: boolean;
}

/** The store on a server (`url`) or on a SqlClient you opened (PGlite in tests, another company's schema). */
export async function postgresStore(target: string | SqlClient, opts: PostgresOptions = {}): Promise<Store & { db: SqlClient }> {
  const db = typeof target === 'string' ? pgClient(target) : target;
  await migrate(db);
  const S = (sql: string) => inSchema(sql, db.schema);
  const T = (c: CollectionName) => S(table(c));
  const external = opts.external ?? globalThis.process?.env?.PARKING_SQL_EXTERNAL !== '0';
  const externals = external ? EXTERNAL : undefined;
  let keptGen = 0;
  const putMeta = (q: Queryable, meta: unknown) => q.query(S("insert into parking.meta (key, value) values ('meta', $1) on conflict (key) do update set value = excluded.value"), [JSON.stringify(meta)]);
  return {
    kind: 'postgres',
    db,
    ...(externals ? { externals, source: sqlSource(db) } : {}),
    async ping() {
      await db.query('select 1');
    },
    async load() {
      const meta = await db.query<{ value: Snapshot['meta'] }>(S("select value from parking.meta where key = 'meta'"));
      if (!meta.rows[0]) return null;
      const collections = {} as Snapshot['collections'];
      for (const c of COLLECTIONS) {
        if (externals?.includes(c)) {
          (collections as Record<string, unknown[]>)[c] = [];
          continue;
        }
        const rows = await db.query<{ doc: unknown }>(`select doc from ${T(c)} order by id`);
        (collections as Record<string, unknown[]>)[c] = rows.rows.map((r) => r.doc);
      }
      return { meta: meta.rows[0].value, collections };
    },
    async replace(snapshot) {
      await db.tx(async (client) => {
        await client.query(`truncate ${COLLECTIONS.map(T).join(', ')}`);
        for (const c of COLLECTIONS) {
          const docs = snapshot.collections[c] as unknown[];
          await insertDocs(client, db.schema, c, docs.map((d) => ({ id: docId(c, d as never), doc: d })));
        }
        await putMeta(client, snapshot.meta);
        await client.query(S('truncate parking.kept'));
        await client.query(S('update parking.kept_gen set n = n + 1 where id = 1'));
      });
      keptGen++;
    },
    audit: postgresAudit(db),
    credentials: {
      async hash(userId) {
        const r = await db.query<{ hash: string }>(S('select hash from parking.credentials where user_id = $1'), [userId]);
        return r.rows[0]?.hash ?? null;
      },
      async setHash(userId, hash, at) {
        await db.query(S('insert into parking.credentials (user_id, hash, set_at) values ($1, $2, $3) on conflict (user_id) do update set hash = excluded.hash, set_at = excluded.set_at'), [userId, hash, at]);
      },
      async addToken(tokenHash, userId, expiresAt) {
        await db.query(S('insert into parking.password_tokens (token_hash, user_id, expires_at) values ($1, $2, $3)'), [tokenHash, userId, expiresAt]);
      },
      async takeToken(tokenHash, now) {
        const r = await db.query<{ user_id: string }>(S('update parking.password_tokens set used_at = $2 where token_hash = $1 and used_at is null and expires_at >= $2 returning user_id'), [tokenHash, now]);
        return r.rows[0]?.user_id ?? null;
      },
    },
    async apply(changes: ChangeSet) {
      if (!changes.meta && !changes.put.length && !changes.remove.length && !changes.audit?.length) return;
      await db.tx(async (client) => {
        if (changes.audit?.length) await insertAudit(client, changes.audit);
        const byColl = new Map<CollectionName, { id: string; doc: unknown }[]>();
        for (const p of changes.put) byColl.set(p.coll, [...(byColl.get(p.coll) ?? []), { id: p.id, doc: p.doc }]);
        for (const [c, rows] of byColl) await insertDocs(client, db.schema, c, rows);
        for (const r of changes.remove) await client.query(`delete from ${T(r.coll)} where id = $1`, [r.id]);
        if (changes.meta) await putMeta(client, changes.meta);
        // ST10c: the kept values this write changes go in the same transaction.
        if (changes.kept?.length) {
          for (const d of changes.kept) {
            await client.query(
              S('delete from parking.kept where $1 = any(deps) and ($2 or months && $3::text[] or ($4::text is not null and exists (select 1 from unnest(months) m where m >= $4)))'),
              [d.coll, !!d.all, d.months, d.from ?? null],
            );
          }
          await client.query(S('update parking.kept_gen set n = n + 1 where id = 1'));
        }
      });
      if (changes.kept?.length) keptGen++;
    },
    kept: {
      async load() {
        const r = await db.query<{ name: string; month: string; arg: string; months: string[]; deps: string[]; stamp: string; value: unknown }>(S('select name, month, arg, months, deps, stamp, value from parking.kept'));
        keptGen = Number((await db.query<{ n: string }>(S('select n from parking.kept_gen where id = 1'))).rows[0]?.n ?? 0);
        return r.rows.map((x) => ({ ...x, deps: x.deps as CollectionName[] }));
      },
      async save(row, gen) {
        await db.query(
          S('insert into parking.kept (name, month, arg, months, deps, stamp, value) select $1, $2, $3, $4, $5, $6, $7 where (select n from parking.kept_gen where id = 1) = $8 on conflict (name, month, arg) do update set months = excluded.months, deps = excluded.deps, stamp = excluded.stamp, value = excluded.value'),
          [row.name, row.month, row.arg, row.months, row.deps, row.stamp, JSON.stringify(row.value), gen],
        );
      },
      gen: () => keptGen,
    },
    async close() {
      await db.close();
    },
  };
}
