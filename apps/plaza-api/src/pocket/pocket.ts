/**
 * Pocket, the traveller's wallet (Step 2 of the wallet plan). It runs beside the shop in the Plaza API and
 * shares its SwissPass sign-in, but keeps its own records, one repo per traveller account, in the shared
 * schemas (@pareto/schemas): the profile ("self"), the companions a person grants ("tid"), and the accounts
 * a guardian manages (a child's own profile with `guardian` set). Tickets and passes are not copied here:
 * Pocket reads them from each provider's Perron, in the traveller's own space, once connected. Notifications
 * (shared alert schema) are read the same way, from every space it is connected to: the Perrons' (tickets,
 * the ride, passes) and the marketplace's (orders, refunds). Pocket only reads them; it keeps when the
 * traveller last looked (the unread count).
 *
 * The shop talks to Pocket only through `people()` (who the signed-in customer may book for, with their
 * cards checked now): the boundary a wallet run by someone else would keep.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Queryable, SqlClient } from '@pareto/plaza-db';
import { COMPANION_SCOPES, NSID, passValid, type Alert, type Companion, type CompanionScope, type Pass, type Profile, type SavedPlace, type StoredRecord } from '@pareto/schemas';
import type { Customer } from '../domain/types.js';
import { PerronRefused, type AlertSpace, type PerronWallet, type SpaceTicket } from '../partners/perron.js';
import { accountOf } from '../store.js';

export const POCKET_MIGRATION = {
  id: '007_pocket',
  sql: `
create table if not exists pocket_account (
  account text primary key,
  sub text unique,
  guardian text references pocket_account(account) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists pocket_record (
  account text not null references pocket_account(account) on delete cascade,
  collection text not null,
  rkey text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (account, collection, rkey)
);
create index if not exists pocket_record_grantee on pocket_record ((value->>'grantee')) where collection = 'ch.pathworkstech.travel.companion';
create table if not exists pocket_invite (
  token text primary key,
  account text not null references pocket_account(account) on delete cascade,
  scopes text[] not null,
  expires_at timestamptz not null,
  accepted_by text,
  declined_by text,
  declined_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists pocket_connection (
  account text not null references pocket_account(account) on delete cascade,
  perron text not null,
  connected_at timestamptz not null default now(),
  primary key (account, perron)
);
alter table pocket_invite add column if not exists declined_by text;
alter table pocket_invite add column if not exists declined_at timestamptz;`,
};
export const POCKET_ALERTS_MIGRATION = {
  id: '008_pocket_alerts',
  sql: `alter table pocket_account add column if not exists alerts_seen_at timestamptz;`,
};

export class PocketError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
  }
}

/** Someone the signed-in customer may put on a booking, from their Pocket. */
export interface PocketPerson {
  account: string;
  /** How: a companion who granted it, or a child the customer is guardian of. */
  via: 'companion' | 'guardian';
  firstName: string;
  lastName: string;
  birthDate?: string;
  /** The person's travel cards now (SwissPass), when they share them (scope "passes", or a child). */
  cards?: Pass[];
  /** Their provider passes linked in Pocket, active and valid now: a child's all; a companion's (scope "passes") personal ones only, no 10-ride card. */
  passes?: Pass[];
  scopes: CompanionScope[];
}

/** A notification in a Pocket: the publisher's record, the space it came from, whose space it is. */
export type PocketAlert = StoredRecord<Alert> & { source: string; whose: string };

/** A ticket in a Pocket: the Perron's record, whose it is and how the viewer sees it. */
export type PocketTicket = SpaceTicket & { perron: string; whose: string; via: 'own' | 'guardian' | 'companion' };

export interface PocketDeps {
  db: SqlClient;
  perrons: PerronWallet[];
  /** Marketplaces whose own space holds notifications for their customers (Plaza: orders, refunds). */
  marketplaces?: AlertSpace[];
  /** SwissPass with the shop's client: a person's travel cards now. */
  cards?: (c: { sub: string; firstName: string; lastName: string; birthDate?: string }) => Promise<Pass[] | null>;
  now?: () => Date;
  inviteHours?: number;
  /** Demo: connect a new Pocket to every provider at its first sign-in (POCKET_AUTO_CONNECT=1). */
  autoConnect?: boolean;
  /** Demo: Luca lets Anna book for him, also for each public-demo visitor's copies of them (seedDemo). */
  demoPeople?: boolean;
}

/**
 * The demo's people (the SwissPass mock's personas): after a full reset (and on a first start) Luca already lets
 * Anna book for him, so the family story works without passing an invitation link around first (Cyprien 18.12).
 */
export const DEMO_PEOPLE = {
  anna: { sub: 'sp-7d1c0a5e-anna', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12' },
  luca: { sub: 'sp-3f92b6c1-luca', firstName: 'Luca', lastName: 'Bianchi', birthDate: '1995-09-03' },
} as const;
/** What Luca grants Anna in the demo: book for him with his GA (passes); the tickets she buys reach both. */
export const DEMO_GRANT: CompanionScope[] = ['booking_profile', 'passes', 'tickets_cobooked'];
/** Anna's or Luca's sub, the stock one or a public-demo visitor's copy ("<stock sub>-<12 hex>", the SwissPass mock). */
const DEMO_SUB = new RegExp(`^(?:${Object.values(DEMO_PEOPLE).map((p) => p.sub).join('|')})(?:-([0-9a-f]{12}))?$`);

/** Providers whose passes can be linked by number (SBB's travel cards come from SwissPass). */
const PASS_PERRONS = new Set(['mybuxi']);

const tid = () => `${Date.now().toString(36)}${randomBytes(4).toString('hex')}`;
const childAccount = (guardian: string, id: string) => `acct:${createHash('sha256').update(`plaza-account|child|${guardian}|${id}`).digest('hex').slice(0, 20)}`;
const WALK = ['slow', 'normal', 'fast'] as const;
const SCOPE_SET = new Set<string>(COMPANION_SCOPES);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const nm = (s: unknown, max = 64) => String(s ?? '').trim().slice(0, max);

export function pocket(d: PocketDeps) {
  const db = d.db;
  const now = d.now ?? (() => new Date());
  const listeners = new Map<string, Set<(e: PocketEvent) => void>>();
  /** One ensure() at a time per account: the first screen's calls wait for the first sign-in's setup. */
  const inflight = new Map<string, Promise<string>>();

  const markets = d.marketplaces ?? [];
  /** Every space Pocket connects to: the providers' Perrons, then the marketplaces'. */
  const sources: AlertSpace[] = [...d.perrons, ...markets];

  async function migrate() {
    await db.tx(async (q) => {
      await q.query('select pg_advisory_xact_lock($1)', [7_000_007]);
      for (const m of [POCKET_MIGRATION, POCKET_ALERTS_MIGRATION]) {
        if ((await q.query('select 1 from plaza_migrations where id = $1', [m.id])).rows.length) continue;
        await q.exec(m.sql);
        await q.query('insert into plaza_migrations (id) values ($1)', [m.id]);
      }
    });
  }

  // ── records ──
  async function getRecord<T>(q: Queryable, account: string, collection: string, rkey: string): Promise<T | null> {
    return ((await q.query<{ value: T }>('select value from pocket_record where account = $1 and collection = $2 and rkey = $3', [account, collection, rkey])).rows[0]?.value as T) ?? null;
  }
  async function putRecord(q: Queryable, account: string, collection: string, rkey: string, value: unknown) {
    await q.query(
      `insert into pocket_record (account, collection, rkey, value) values ($1,$2,$3,$4)
       on conflict (account, collection, rkey) do update set value = excluded.value, updated_at = now()`,
      [account, collection, rkey, JSON.stringify(value)],
    );
  }
  const profileOf = (account: string) => getRecord<Profile>(db, account, NSID.profile, 'self');

  /**
   * Demo data: Anna's and Luca's Pockets, and Luca's permission for Anna (booking profile, passes, tickets bought
   * together). `tag`: one public-demo visitor's copies (the SwissPass mock gives each visitor their own Anna and
   * Luca, sub "<stock sub>-<tag>"); none: the stock people (local work, tests). Keeps what is there: an account or
   * profile already made, and any grant Luca gave Anna before (also one he withdrew).
   */
  async function seedDemo(tag?: string) {
    const subOf = (p: { sub: string }) => (tag ? `${p.sub}-${tag}` : p.sub);
    const acct = (p: { sub: string }) => accountOf({ sub: subOf(p) } as Customer)!;
    const fresh: string[] = [];
    await db.tx(async (q) => {
      // Anna and Luca of one visitor can sign in at the same moment: one seed at a time.
      await q.query('select pg_advisory_xact_lock($1)', [7_000_292]);
      for (const p of Object.values(DEMO_PEOPLE)) {
        const account = acct(p);
        if ((await q.query('insert into pocket_account (account, sub) values ($1, $2) on conflict (account) do nothing returning account', [account, subOf(p)])).rows.length) fresh.push(account);
        if (!(await getRecord(q, account, NSID.profile, 'self'))) {
          const prof: Profile = { $type: NSID.profile, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate, walkSpeed: 'normal' };
          await putRecord(q, account, NSID.profile, 'self', prof);
        }
      }
      const luca = acct(DEMO_PEOPLE.luca);
      const anna = acct(DEMO_PEOPLE.anna);
      const had = (await q.query(`select 1 from pocket_record where account = $1 and collection = $2 and value->>'grantee' = $3 limit 1`, [luca, NSID.companion, anna])).rows.length > 0;
      if (!had) {
        const g: Companion = { $type: NSID.companion, grantee: anna, granteeName: `${DEMO_PEOPLE.anna.firstName} ${DEMO_PEOPLE.anna.lastName}`, scopes: DEMO_GRANT, createdAt: now().toISOString() };
        await putRecord(q, luca, NSID.companion, tid(), g);
      }
    });
    // A seeded account is not new at its first sign-in, so it is connected here, like a first sign-in would.
    if (d.autoConnect) {
      // All at once: one provider not answering must not hold things up (the first read connects again, inSpace).
      await Promise.allSettled(fresh.flatMap((account) => sources.map(async (p) => {
        await db.query('insert into pocket_connection (account, perron) values ($1,$2) on conflict do nothing', [account, p.id]);
        await connectSpace(p, account);
      })));
    }
    for (const a of fresh) emit(a, { type: 'changed', what: 'companion' });
    return { accounts: fresh.length };
  }
  /** Visitors (tags; '' = the stock people) seeded since start or the last reset: once each. */
  const seededTags = new Set<string>();

  /** The signed-in customer's account, made on first use from their SwissPass profile. */
  function ensure(c: Customer): Promise<string> {
    const account = accountOf(c);
    if (!account || !c.sub) return Promise.reject(new PocketError('sign_in', 'sign in with SwissPass first', 401));
    // Single flight per account, set before anything is read: a second call cannot miss the first's setup,
    // and a failed setup does not hold up the next call.
    const run = (inflight.get(account) ?? Promise.resolve(account)).catch(() => account).then(() => setUp(c, account));
    inflight.set(account, run);
    void run.catch(() => undefined).finally(() => {
      if (inflight.get(account) === run) inflight.delete(account);
    });
    return run;
  }
  async function setUp(c: Customer, account: string): Promise<string> {
    // A demo person's first sign-in (public demo: this visitor's own Anna or Luca): their pair is set up first.
    const demo = d.demoPeople ? DEMO_SUB.exec(c.sub ?? '') : null;
    if (demo && !seededTags.has(demo[1] ?? '')) {
      await seedDemo(demo[1]);
      seededTags.add(demo[1] ?? '');
    }
    const fresh = (await db.query('insert into pocket_account (account, sub) values ($1, $2) on conflict (account) do nothing returning account', [account, c.sub])).rows.length > 0;
    // The first screen asks several things at once: each waits for the first sign-in's connections.
    if (!(await profileOf(account))) {
      const p: Profile = { $type: NSID.profile, firstName: c.firstName, lastName: c.lastName, ...(c.birthDate ? { birthDate: c.birthDate } : {}), walkSpeed: 'normal' };
      await putRecord(db, account, NSID.profile, 'self', p);
    }
    if (fresh && d.autoConnect) {
      for (const p of sources) {
        try {
          await connectSpace(p, account);
          await db.query('insert into pocket_connection (account, perron) values ($1,$2) on conflict do nothing', [account, p.id]);
        } catch {
          // A provider not answering now: the traveller connects it later on the profile screen.
        }
      }
    }
    return account;
  }

  /** The children (and anyone else) this account is guardian of. */
  async function wards(account: string): Promise<{ account: string; profile: Profile }[]> {
    const rows = (await db.query<{ account: string; value: Profile }>(
      `select a.account, r.value from pocket_account a join pocket_record r on r.account = a.account and r.collection = $2 and r.rkey = 'self' where a.guardian = $1 order by a.created_at`,
      [account, NSID.profile],
    )).rows;
    return rows.map((r) => ({ account: r.account, profile: r.value }));
  }

  /** Grants this account gave (as owner), not revoked. */
  async function given(account: string) {
    const rows = (await db.query<{ rkey: string; value: Companion }>('select rkey, value from pocket_record where account = $1 and collection = $2 order by updated_at', [account, NSID.companion])).rows;
    return rows.filter((r) => !r.value.revokedAt).map((r) => ({ id: r.rkey, ...r.value }));
  }
  /** Grants others gave this account: who lets me book for them. */
  async function received(account: string) {
    const rows = (await db.query<{ owner: string; rkey: string; value: Companion; sub: string | null }>(
      `select r.account owner, r.rkey, r.value, a.sub from pocket_record r join pocket_account a on a.account = r.account where r.collection = $1 and r.value->>'grantee' = $2 order by r.updated_at`,
      [NSID.companion, account],
    )).rows;
    return rows.filter((r) => !r.value.revokedAt).map((r) => ({ id: r.rkey, owner: r.owner, sub: r.sub, ...r.value }));
  }

  // ── Perron spaces ──
  const perronById = (id: string) => {
    const p = d.perrons.find((x) => x.id === id);
    if (!p) throw new PocketError('perron', 'no such provider', 404);
    return p;
  };
  const sourceById = (id: string) => {
    const p = sources.find((x) => x.id === id);
    if (!p) throw new PocketError('perron', 'no such provider', 404);
    return p;
  };
  async function connections(account: string): Promise<string[]> {
    return (await db.query<{ perron: string }>('select perron from pocket_connection where account = $1', [account])).rows.map((r) => r.perron);
  }
  /** Connect (again: the Perron forgets after a demo reset) one account's space at one Perron. */
  async function connectSpace(p: AlertSpace, account: string) {
    const prof = await profileOf(account);
    await p.connect(account, { ...(prof?.firstName ? { firstName: prof.firstName } : {}), ...(prof?.lastName ? { lastName: prof.lastName } : {}), ...(prof?.birthDate ? { birthDate: prof.birthDate } : {}) });
  }
  /** A read in a space; connects again once if the Perron no longer knows the connection. */
  async function inSpace<T>(p: AlertSpace, account: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof PerronRefused) || e.code !== 'not_connected') throw e;
      await connectSpace(p, account);
      return fn();
    }
  }

  async function ticketsOf(account: string): Promise<{ perron: string; records: SpaceTicket[]; error?: string }[]> {
    const on = await connections(account);
    return Promise.all(
      d.perrons.filter((p) => on.includes(p.id)).map(async (p) => {
        try {
          return { perron: p.id, records: await inSpace(p, account, () => p.tickets(account)) };
        } catch (e) {
          return { perron: p.id, records: [], error: (e as Error).message };
        }
      }),
    );
  }
  async function passesAt(account: string, fresh: boolean): Promise<{ perron: string; records: StoredRecord<Pass>[] }[]> {
    const on = await connections(account);
    return Promise.all(
      d.perrons.filter((p) => on.includes(p.id) && PASS_PERRONS.has(p.id)).map(async (p) => {
        try {
          return { perron: p.id, records: await inSpace(p, account, () => p.passes(account, fresh)) };
        } catch {
          return { perron: p.id, records: [] };
        }
      }),
    );
  }
  /** A person's provider passes that can pay a ride now: linked in their space, active, with a number, not expired. */
  async function providerPasses(account: string): Promise<Pass[]> {
    const at = now();
    return (await passesAt(account, false)).flatMap((x) => x.records.map((r) => r.value)).filter((v) => v.status === 'active' && !!v.number && passValid(v, at));
  }
  /** Notifications in one account's connected spaces (a child's: the providers' only, a child buys nothing). */
  async function alertsOf(account: string, withMarkets: boolean): Promise<{ list: PocketAlert[]; errors: string[] }> {
    const on = await connections(account);
    const list: PocketAlert[] = [];
    const errors: string[] = [];
    await Promise.all(
      (withMarkets ? sources : d.perrons).filter((p) => on.includes(p.id)).map(async (p) => {
        try {
          for (const r of await inSpace(p, account, () => p.alerts(account))) list.push({ ...r, source: p.id, whose: account });
        } catch {
          errors.push(p.id);
        }
      }),
    );
    return { list, errors };
  }
  async function cardsOf(account: string, who: { firstName: string; lastName: string; birthDate?: string }): Promise<Pass[] | null> {
    const sub = (await db.query<{ sub: string | null }>('select sub from pocket_account where account = $1', [account])).rows[0]?.sub;
    if (!sub || !d.cards) return null;
    try {
      return await d.cards({ sub, ...who });
    } catch {
      return null;
    }
  }

  // ── live updates per user ──
  type PocketEvent = { type: 'changed'; what: string; perron?: string };
  function emit(account: string, e: PocketEvent) {
    for (const fn of listeners.get(account) ?? []) fn(e);
  }
  /** A Perron said these accounts' spaces changed: their Pockets, and their guardians' and grantees', read again. */
  async function spacesChanged(perron: string, accounts: string[], what: string) {
    const told = new Set<string>();
    for (const a of accounts) {
      told.add(a);
      const g = (await db.query<{ guardian: string | null }>('select guardian from pocket_account where account = $1', [a])).rows[0]?.guardian;
      if (g) told.add(g);
      for (const r of await given(a)) if (r.scopes.includes('tickets_all')) told.add(r.grantee);
    }
    for (const a of told) emit(a, { type: 'changed', what, perron });
    return [...told];
  }

  return {
    migrate,
    ensure,
    subscribe(account: string, fn: (e: PocketEvent) => void): () => void {
      if (!listeners.has(account)) listeners.set(account, new Set());
      listeners.get(account)!.add(fn);
      return () => listeners.get(account)?.delete(fn);
    },
    spacesChanged,

    /** Everything Pocket shows on its first screen, except the tickets (read from the Perrons). */
    async view(c: Customer) {
      const account = await ensure(c);
      const [profile, on, kids, gave, got] = await Promise.all([profileOf(account), connections(account), wards(account), given(account), received(account)]);
      // Invitations declined in the last days: the owner sees who said no.
      const declined = (await db.query<{ declined_by: string; declined_at: string | Date }>(
        `select declined_by, declined_at from pocket_invite where account = $1 and declined_by is not null and declined_at > $2 order by declined_at desc limit 5`,
        [account, new Date(now().getTime() - 7 * 86400_000).toISOString()],
      )).rows;
      const declinedNames = await Promise.all(declined.map(async (r) => { const p = await profileOf(r.declined_by); return { name: p ? `${p.firstName} ${p.lastName}` : '', at: new Date(r.declined_at).toISOString() }; }));
      // Linked passes: mine and my children's, read again at the provider (a cancelled pass shows as such).
      const passes = (await Promise.all([account, ...kids.map((k) => k.account)].map(async (a) => (await passesAt(a, true)).map((x) => ({ ...x, whose: a }))))).flat();
      const names = new Map<string, string>();
      for (const r of got) {
        const p = await profileOf(r.owner);
        if (p) names.set(r.owner, `${p.firstName} ${p.lastName}`);
      }
      return {
        account,
        profile,
        // Read now: a card cancelled since sign-in shows as such.
        cards: (await cardsOf(account, profile ?? c)) ?? c.cards ?? [],
        passes: passes.flatMap((x) => x.records.map((r) => ({ ...r, perron: x.perron, whose: x.whose }))),
        perrons: [
          ...d.perrons.map((p) => ({ id: p.id, name: p.name, connected: on.includes(p.id), passes: PASS_PERRONS.has(p.id), kind: 'provider' as const })),
          ...markets.map((p) => ({ id: p.id, name: p.name, connected: on.includes(p.id), passes: false, kind: 'marketplace' as const })),
        ],
        declined: declinedNames,
        wards: kids.map((k) => ({ account: k.account, ...k.profile })),
        given: gave.map((g) => ({ id: g.id, grantee: g.grantee, granteeName: g.granteeName, scopes: g.scopes, createdAt: g.createdAt })),
        received: got.map((g) => ({ id: g.id, owner: g.owner, ownerName: names.get(g.owner) ?? '', scopes: g.scopes, createdAt: g.createdAt })),
      };
    },

    async setProfile(c: Customer, body: { walkSpeed?: string; stepFree?: boolean; bike?: boolean; savedPlaces?: SavedPlace[] }) {
      const account = await ensure(c);
      const p = (await profileOf(account))!;
      if (body.walkSpeed !== undefined) {
        if (!WALK.includes(body.walkSpeed as (typeof WALK)[number])) throw new PocketError('walk', 'walking speed: slow, normal or fast');
        p.walkSpeed = body.walkSpeed as Profile['walkSpeed'];
      }
      if (body.stepFree !== undefined) p.stepFree = !!body.stepFree;
      if (body.bike !== undefined) p.bike = !!body.bike;
      if (body.savedPlaces) {
        p.savedPlaces = body.savedPlaces.slice(0, 32).map((x) => ({
          name: nm(x.name, 120),
          ...(x.stop && /^\d{5,9}$/.test(x.stop) ? { stop: x.stop } : {}),
          ...(Number.isInteger(x.latE6) && Number.isInteger(x.lonE6) ? { latE6: x.latE6, lonE6: x.lonE6 } : {}),
        })).filter((x) => x.name);
      }
      await putRecord(db, account, NSID.profile, 'self', p);
      return p;
    },

    /** Connect Pocket to a provider's Perron: my space and my children's. */
    async connect(c: Customer, perron: string) {
      const account = await ensure(c);
      const p = sourceById(perron);
      const market = markets.includes(p as AlertSpace);
      for (const a of [account, ...(market ? [] : (await wards(account)).map((k) => k.account))]) {
        await connectSpace(p, a);
        await db.query('insert into pocket_connection (account, perron) values ($1,$2) on conflict do nothing', [a, p.id]);
      }
    },
    async disconnect(c: Customer, perron: string) {
      const account = await ensure(c);
      const p = sourceById(perron);
      for (const a of [account, ...(await wards(account)).map((k) => k.account)]) {
        await p.leave(a).catch(() => undefined);
        await db.query('delete from pocket_connection where account = $1 and perron = $2', [a, p.id]);
      }
    },

    /** Tickets: mine (as traveller or purchaser), my children's, and those of people who let me see all theirs. */
    async tickets(c: Customer): Promise<{ tickets: PocketTicket[]; errors: { perron: string; message: string }[] }> {
      const account = await ensure(c);
      const kids = await wards(account);
      const all = (await received(account)).filter((g) => g.scopes.includes('tickets_all'));
      const sources: { account: string; via: PocketTicket['via']; whose: string }[] = [
        { account, via: 'own', whose: account },
        ...kids.map((k) => ({ account: k.account, via: 'guardian' as const, whose: k.account })),
        ...all.map((g) => ({ account: g.owner, via: 'companion' as const, whose: g.owner })),
      ];
      const out = new Map<string, PocketTicket>();
      const errors: { perron: string; message: string }[] = [];
      for (const s of sources) {
        for (const r of await ticketsOf(s.account)) {
          if (r.error) errors.push({ perron: r.perron, message: r.error });
          for (const k of r.records) {
            // Someone else's ticket through a grant: only where they travel (their purchases stay theirs).
            if (s.via === 'companion' && k.role === 'purchaser') continue;
            const key = `${r.perron}:${k.value.fulfillmentId}`;
            const prev = out.get(key);
            // One copy per ticket: my own view of it wins (I bought it, or I travel).
            if (!prev || (prev.via !== 'own' && s.via === 'own')) out.set(key, { ...k, perron: r.perron, whose: s.whose, via: s.via });
          }
        }
      }
      const list = [...out.values()].sort((a, b) => (a.value.legs?.[0]?.departure ?? a.value.validFrom ?? '').localeCompare(b.value.legs?.[0]?.departure ?? b.value.validFrom ?? ''));
      return { tickets: list, errors: [...new Map(errors.map((e) => [e.perron, e])).values()] };
    },

    /**
     * Notifications: mine from every space I am connected to, and my children's from the providers. Newest
     * first; `unread` counts those since I last looked.
     */
    async alerts(c: Customer): Promise<{ alerts: PocketAlert[]; unread: number; seenAt: string | null; errors: string[] }> {
      const account = await ensure(c);
      const kids = await wards(account);
      const parts = await Promise.all([alertsOf(account, true), ...kids.map((k) => alertsOf(k.account, false))]);
      // One card per event: a child's notification that my own space already has (I bought it, or we ride
      // together) is dropped, and so is "a ticket for you, bought by me" (my order already says it).
      const me = await profileOf(account);
      const key = (a: Alert) => [a.publisher.id, a.kind, a.subject?.ticket ?? '', a.kind === 'trip_changed' ? `${a.subject?.booking}|${a.ride?.status}|${a.ride?.windowStart}|${a.ride?.windowEnd}` : '', a.subject?.pass ?? ''].join('|');
      const mine = new Set(parts[0]!.list.map((a) => key(a.value)));
      const byMe = (a: Alert) => !!a.by && !!me && a.by.firstName === me.firstName && a.by.lastName === me.lastName;
      const kidsOwn = parts.slice(1).flatMap((x) => x.list).filter((a) => !mine.has(key(a.value)) && !(a.value.kind === 'ticket_issued' && byMe(a.value)));
      // Two children on one ride: one card.
      const seenKid = new Set<string>();
      const kidsList = kidsOwn.filter((a) => (a.value.kind === 'trip_changed' ? !seenKid.has(key(a.value)) && !!seenKid.add(key(a.value)) : true));
      const list = [...parts[0]!.list, ...kidsList].sort((a, b) => b.value.createdAt.localeCompare(a.value.createdAt)).slice(0, 60);
      const seen = (await db.query<{ alerts_seen_at: string | Date | null }>('select alerts_seen_at from pocket_account where account = $1', [account])).rows[0]?.alerts_seen_at;
      const seenAt = seen ? new Date(seen).toISOString() : null;
      return { alerts: list, unread: list.filter((a) => !seenAt || a.value.createdAt > seenAt).length, seenAt, errors: [...new Set(parts.flatMap((x) => x.errors))] };
    },
    /** The traveller looked at the notifications: none unread. */
    async alertsSeen(c: Customer, until?: string) {
      const account = await ensure(c);
      // Up to the newest one shown: one that arrived meanwhile stays unread.
      const t = until && Number.isFinite(Date.parse(until)) ? new Date(Math.min(Date.parse(until), now().getTime())).toISOString() : now().toISOString();
      await db.query('update pocket_account set alerts_seen_at = greatest(coalesce(alerts_seen_at, $2::timestamptz), $2::timestamptz) where account = $1', [account, t]);
    },

    /** Link a pass bought anywhere by its number (mybuxi): the Perron checks the holder. */
    async linkPass(c: Customer, perron: string, number: string, forAccount?: string) {
      const account = await ensure(c);
      const target = forAccount && forAccount !== account ? forAccount : account;
      if (target !== account && !(await wards(account)).some((k) => k.account === target)) throw new PocketError('not_yours', 'not one of your people', 403);
      const p = perronById(perron);
      if (!(await connections(target)).includes(p.id)) {
        await connectSpace(p, target);
        await db.query('insert into pocket_connection (account, perron) values ($1,$2) on conflict do nothing', [target, p.id]);
      }
      try {
        return await inSpace(p, target, () => p.linkPass(target, number));
      } catch (e) {
        if (e instanceof PerronRefused) throw new PocketError(e.code, e.message, e.status === 404 ? 404 : 409);
        throw e;
      }
    },
    async unlinkPass(c: Customer, perron: string, number: string, forAccount?: string) {
      const account = await ensure(c);
      const target = forAccount && forAccount !== account ? forAccount : account;
      if (target !== account && !(await wards(account)).some((k) => k.account === target)) throw new PocketError('not_yours', 'not one of your people', 403);
      await perronById(perron).unlinkPass(target, number).catch(() => undefined);
    },

    /** A child (or anyone without their own sign-in) whose profile I keep. */
    async addWard(c: Customer, body: { firstName?: string; lastName?: string; birthDate?: string }) {
      const account = await ensure(c);
      const firstName = nm(body.firstName);
      const lastName = nm(body.lastName);
      if (!firstName || !lastName) throw new PocketError('name', 'enter the first and last name');
      if (!body.birthDate || !DATE.test(body.birthDate)) throw new PocketError('birth_date', 'enter the date of birth');
      const age = (now().getTime() - Date.parse(`${body.birthDate}T12:00:00Z`)) / (365.25 * 86400_000);
      if (age < 0 || age >= 18) throw new PocketError('not_a_child', 'you can only add profiles for children under 18');
      const id = tid();
      const child = childAccount(account, id);
      await db.tx(async (q) => {
        await q.query('insert into pocket_account (account, guardian) values ($1, $2)', [child, account]);
        const p: Profile = { $type: NSID.profile, firstName, lastName, birthDate: body.birthDate!, guardian: account };
        await putRecord(q, child, NSID.profile, 'self', p);
        // Connected wherever the guardian is (at the providers: a child buys nothing at a marketplace).
        for (const r of (await q.query<{ perron: string }>('select perron from pocket_connection where account = $1', [account])).rows.filter((x) => d.perrons.some((p) => p.id === x.perron))) {
          await q.query('insert into pocket_connection (account, perron) values ($1,$2) on conflict do nothing', [child, r.perron]);
        }
      });
      for (const p of d.perrons) if ((await connections(child)).includes(p.id)) await connectSpace(p, child).catch(() => undefined);
      return { account: child, firstName, lastName, birthDate: body.birthDate };
    },
    async removeWard(c: Customer, child: string) {
      const account = await ensure(c);
      if (!(await wards(account)).some((k) => k.account === child)) throw new PocketError('not_found', 'no such person', 404);
      for (const p of d.perrons) await p.leave(child).catch(() => undefined);
      await db.query('delete from pocket_account where account = $1 and guardian = $2', [child, account]);
    },

    /** "Let someone book for me": a link the other person opens in their own Pocket. */
    async invite(c: Customer, scopes: string[]) {
      const account = await ensure(c);
      // Always: booking_profile (the point of the invitation) and tickets_cobooked. The latter is not a choice:
      // whoever buys a ticket sees it in their own space as purchaser, and the traveller gets it in theirs.
      const s = [...new Set(['booking_profile', 'tickets_cobooked', ...scopes.filter((x) => SCOPE_SET.has(x))])].sort((a, b) => COMPANION_SCOPES.indexOf(a as CompanionScope) - COMPANION_SCOPES.indexOf(b as CompanionScope)) as CompanionScope[];
      const token = randomBytes(18).toString('base64url');
      await db.query(`insert into pocket_invite (token, account, scopes, expires_at) values ($1,$2,$3,$4)`, [token, account, s, new Date(now().getTime() + (d.inviteHours ?? 72) * 3600_000).toISOString()]);
      return { token, scopes: s };
    },
    /** What an invitation asks, for the permission screen. */
    async invitation(token: string) {
      const r = (await db.query<{ account: string; scopes: string[]; expires_at: string | Date; accepted_by: string | null; declined_by: string | null }>('select account, scopes, expires_at, accepted_by, declined_by from pocket_invite where token = $1', [token])).rows[0];
      if (!r || r.accepted_by || r.declined_by || new Date(r.expires_at).getTime() < now().getTime()) throw new PocketError('invite_gone', 'this link has expired or was used', 404);
      const p = await profileOf(r.account);
      return { owner: r.account, ownerName: p ? `${p.firstName} ${p.lastName}` : '', scopes: r.scopes as CompanionScope[], expiresAt: new Date(r.expires_at).toISOString() };
    },
    async accept(c: Customer, token: string) {
      const account = await ensure(c);
      const inv = await this.invitation(token);
      if (inv.owner === account) throw new PocketError('own_invite', 'this is your own link: send it to the person who books for you', 409);
      const me = await profileOf(account);
      const id = tid();
      await db.tx(async (q) => {
        const r = (await q.query<{ accepted_by: string | null; declined_by: string | null }>('select accepted_by, declined_by from pocket_invite where token = $1 for update', [token])).rows[0];
        if (!r || r.accepted_by || r.declined_by) throw new PocketError('invite_gone', 'this link has expired or was used', 404);
        await q.query('update pocket_invite set accepted_by = $1 where token = $2', [account, token]);
        // One grant per pair: a new one replaces the old.
        for (const old of (await q.query<{ rkey: string; value: Companion }>(`select rkey, value from pocket_record where account = $1 and collection = $2 and value->>'grantee' = $3`, [inv.owner, NSID.companion, account])).rows) {
          if (!old.value.revokedAt) await putRecord(q, inv.owner, NSID.companion, old.rkey, { ...old.value, revokedAt: now().toISOString() });
        }
        const g: Companion = { $type: NSID.companion, grantee: account, ...(me ? { granteeName: `${me.firstName} ${me.lastName}` } : {}), scopes: inv.scopes, createdAt: now().toISOString() };
        await putRecord(q, inv.owner, NSID.companion, id, g);
      });
      emit(inv.owner, { type: 'changed', what: 'companion' });
      return { id, owner: inv.owner, ownerName: inv.ownerName, scopes: inv.scopes };
    },
    /** The invited person says no: the link is used up, and the owner sees it. */
    async decline(c: Customer, token: string) {
      const account = await ensure(c);
      const inv = await this.invitation(token);
      if (inv.owner === account) throw new PocketError('own_invite', 'this is your own link', 409);
      const r = await db.query('update pocket_invite set declined_by = $1, declined_at = now() where token = $2 and accepted_by is null and declined_by is null returning token', [account, token]);
      if (!r.rows.length) throw new PocketError('invite_gone', 'this link has expired or was used', 404);
      emit(inv.owner, { type: 'changed', what: 'companion' });
    },
    /** The owner withdraws a grant, or the grantee gives it up. */
    async revoke(c: Customer, id: string) {
      const account = await ensure(c);
      const r = (await db.query<{ account: string; value: Companion }>('select account, value from pocket_record where collection = $1 and rkey = $2', [NSID.companion, id])).rows[0];
      if (!r || r.value.revokedAt || (r.account !== account && r.value.grantee !== account)) throw new PocketError('not_found', 'no such permission', 404);
      await putRecord(db, r.account, NSID.companion, id, { ...r.value, revokedAt: now().toISOString() });
      emit(r.account, { type: 'changed', what: 'companion' });
      emit(r.value.grantee, { type: 'changed', what: 'companion' });
    },

    /**
     * Who the signed-in customer may put on a booking: people who granted booking_profile, and their wards.
     * Cards are read now (SwissPass for people who share them; a child's are typed in the shop).
     */
    async people(c: Customer): Promise<PocketPerson[]> {
      if (!c.sub) return [];
      const account = await ensure(c);
      const out: PocketPerson[] = [];
      for (const g of await received(account)) {
        if (!g.scopes.includes('booking_profile')) continue;
        const p = await profileOf(g.owner);
        if (!p) continue;
        const who = { firstName: p.firstName, lastName: p.lastName, ...(p.birthDate ? { birthDate: p.birthDate } : {}) };
        const cards = g.scopes.includes('passes') ? await cardsOf(g.owner, who) : null;
        // A companion's personal passes only: a 10-ride card is not tied to a person and would pay anyone's rides.
        const passes = g.scopes.includes('passes') ? (await providerPasses(g.owner)).filter((x) => x.kind !== 'mybuxi-10') : [];
        out.push({ account: g.owner, via: 'companion', ...who, scopes: g.scopes, ...(cards ? { cards: cards.filter((x) => passValid(x, now()) || x.status !== 'active') } : {}), ...(passes.length ? { passes } : {}) });
      }
      for (const k of await wards(account)) {
        const passes = await providerPasses(k.account);
        out.push({ account: k.account, via: 'guardian', firstName: k.profile.firstName, lastName: k.profile.lastName, ...(k.profile.birthDate ? { birthDate: k.profile.birthDate } : {}), scopes: ['booking_profile', 'passes', 'tickets_cobooked'], ...(passes.length ? { passes } : {}) });
      }
      return out;
    },

    /** Paths with this person's preferences (and, for a group, the strictest of them). */
    async pathsOptions(c: Customer, with_: string[] = []): Promise<string> {
      const account = await ensure(c);
      const ps = [await profileOf(account), ...(await Promise.all(with_.map((a) => profileOf(a))))].filter(Boolean) as Profile[];
      const w: string[] = [];
      const speeds = ps.map((p) => p.walkSpeed ?? 'normal');
      if (speeds.includes('slow')) w.push('slow');
      else if (speeds.length && speeds.every((s) => s === 'fast')) w.push('fast');
      if (ps.some((p) => p.stepFree)) w.push('stepfree');
      if (ps.some((p) => p.bike)) w.push('bike');
      // The group as Paths counts it: adults from 16, children by age (people without a birth date count as adults).
      if (with_.length) {
        const ages = ps.map((p) => (p.birthDate ? Math.floor((now().getTime() - Date.parse(`${p.birthDate}T12:00:00Z`)) / (365.25 * 86400_000)) : 99));
        const kids = ages.filter((a) => a < 16).sort((a, b) => a - b);
        const adults = Math.max(1, ages.length - kids.length);
        if (adults !== 1) w.push(`p${Math.min(9, adults)}`);
        if (kids.length) w.push(`k${kids.slice(0, 8).join('-')}`);
      }
      return w.join('.');
    },

    async reset() {
      await db.query('delete from pocket_invite');
      await db.query('delete from pocket_account');
      seededTags.clear();
    },

    /**
     * Demo data: Anna's and Luca's Pockets, and Luca's permission for Anna to book for him. Run after a full reset
     * (once the Perrons were reset too), at start when Pocket is empty, and at a demo person's first sign-in (each
     * visitor of the public demo has their own copy of them). Keeps what is there.
     */
    seedDemo: (tag?: string) => seedDemo(tag),
  };
}
export type Pocket = ReturnType<typeof pocket>;
