/**
 * Plaza's own traveller spaces: the marketplace's notifications to the people who buy here (an order paid,
 * a refund owed or paid, with the amount), in the shared alert schema. Plaza writes them; a wallet reads
 * them, once connected, exactly as it reads a Perron's space (same interface, under /x-plaza):
 *   POST   /x-plaza/spaces/:account/readers   connect (a trusted wallet vouches for its user)
 *   DELETE /x-plaza/spaces/:account/readers   leave
 *   GET    /x-plaza/spaces/:account/alerts?since=<rev>   newest first
 * The wallet's key goes in X-Perron-Key, as at the Perrons. Each change nudges the wallet (`told`).
 * Tickets stay with the providers' Perrons: Plaza keeps only its own news here.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { SqlClient } from '@pareto/plaza-db';
import { NSID, type Alert, type StoredRecord } from '@pareto/schemas';
import { Hono, type Context } from 'hono';

export const SPACE_MIGRATION = {
  id: '009_plaza_space',
  sql: `
create table if not exists plaza_space_reader (
  account text not null,
  wallet text not null,
  connected_at timestamptz not null default now(),
  primary key (account, wallet)
);
create table if not exists plaza_alert (
  rev bigserial primary key,
  account text not null,
  rkey text not null unique,
  value jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists plaza_alert_account on plaza_alert (account, rev desc);`,
};

export interface SpaceWallet {
  name: string;
  key: string;
  trusted?: boolean;
}

export interface SpaceDeps {
  db: SqlClient;
  /** Where the space is reached (record addresses). */
  publicUrl: string;
  wallets: SpaceWallet[];
  /** A space changed: tell the wallets reading it. */
  told?: (accounts: string[], what: string) => void;
  now?: () => Date;
}

/** Plaza as the publisher of its notifications. */
export const PLAZA = { id: 'plaza', name: 'Plaza' };
const ACCOUNT = /^acct:[a-z0-9]{8,64}$/;
const KEPT = 100;

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function plazaSpace(d: SpaceDeps) {
  const db = d.db;
  const now = d.now ?? (() => new Date());

  async function migrate() {
    await db.tx(async (q) => {
      await q.query('select pg_advisory_xact_lock($1)', [7_000_009]);
      if ((await q.query('select 1 from plaza_migrations where id = $1', [SPACE_MIGRATION.id])).rows.length) return;
      await q.exec(SPACE_MIGRATION.sql);
      await q.query('insert into plaza_migrations (id) values ($1)', [SPACE_MIGRATION.id]);
    });
  }

  /** Plaza's news for one traveller account. */
  async function write(account: string, a: Omit<Alert, '$type' | 'publisher' | 'createdAt'>): Promise<void> {
    if (!ACCOUNT.test(account)) return;
    const value: Alert = { $type: NSID.alert, ...a, publisher: PLAZA, createdAt: now().toISOString() };
    const rkey = `${now().getTime().toString(36)}${randomBytes(3).toString('hex')}`;
    await db.query('insert into plaza_alert (account, rkey, value) values ($1,$2,$3)', [account, rkey, JSON.stringify(value)]);
    await db.query('delete from plaza_alert where account = $1 and rev not in (select rev from plaza_alert where account = $1 order by rev desc limit $2)', [account, KEPT]);
    d.told?.([account], 'alert');
  }

  const app = new Hono();
  const walletOf = (c: Context) => {
    const k = c.req.header('x-perron-key') ?? '';
    return d.wallets.find((w) => k && same(k, w.key)) ?? null;
  };
  const reader = async (c: Context): Promise<{ w: SpaceWallet; account: string } | Response> => {
    const w = walletOf(c);
    if (!w) return c.json({ error: 'key', message: 'not a known wallet' }, 401);
    const account = c.req.param('account') ?? '';
    if (!ACCOUNT.test(account)) return c.json({ error: 'account' }, 400);
    const r = await db.query('select 1 from plaza_space_reader where account = $1 and wallet = $2', [account, w.name]);
    if (!r.rows.length) return c.json({ error: 'not_connected', message: 'connect this space first' }, 403);
    return { w, account };
  };

  app.post('/x-plaza/spaces/:account/readers', async (c) => {
    const w = walletOf(c);
    if (!w) return c.json({ error: 'key', message: 'not a known wallet' }, 401);
    const account = c.req.param('account');
    if (!ACCOUNT.test(account)) return c.json({ error: 'account' }, 400);
    const body = (await c.req.json().catch(() => ({}))) as { proof?: { kind?: string } };
    if (body.proof?.kind !== 'trusted_wallet' || !w.trusted) return c.json({ error: 'not_trusted', message: 'Plaza connects wallets it trusts only' }, 403);
    await db.query('insert into plaza_space_reader (account, wallet) values ($1,$2) on conflict do nothing', [account, w.name]);
    return c.json({ account, readers: [w.name] });
  });
  app.delete('/x-plaza/spaces/:account/readers', async (c) => {
    const r = await reader(c);
    if (r instanceof Response) return r;
    await db.query('delete from plaza_space_reader where account = $1 and wallet = $2', [r.account, r.w.name]);
    return c.json({ account: r.account, readers: [] });
  });
  app.get('/x-plaza/spaces/:account/alerts', async (c) => {
    const r = await reader(c);
    if (r instanceof Response) return r;
    const since = Number(c.req.query('since') ?? 0) || 0;
    const rows = (await db.query<{ rev: string | number; rkey: string; value: Alert }>('select rev, rkey, value from plaza_alert where account = $1 and rev > $2 order by rev desc limit $3', [r.account, since, KEPT])).rows;
    const records: StoredRecord<Alert>[] = rows.map((x) => ({ uri: `${d.publicUrl}/x-plaza/spaces/${encodeURIComponent(r.account)}/alerts/${x.rkey}`, rev: Number(x.rev), value: x.value }));
    return c.json({ rev: records[0]?.rev ?? since, records });
  });

  return {
    app,
    migrate,
    write,
    async reset() {
      await db.query('delete from plaza_alert');
      await db.query('delete from plaza_space_reader');
    },
  };
}
export type PlazaSpace = ReturnType<typeof plazaSpace>;
