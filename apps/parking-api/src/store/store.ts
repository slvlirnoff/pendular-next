/**
 * Where the parking API keeps its state. The API works on the state in memory (`Db`) and hands
 * each request's writes to the store; the store only has to persist them and give them back at
 * start. Two implementations: memory (the demo default, nothing kept across restarts, reset by
 * POST /api/demo/reset) and Postgres (./postgres.ts, Node only).
 */
import type { ChangeSet, CollectionName, DocSource, KeptRow, Snapshot } from '../state.js';
import { memoryAuditStore, type AuditStore } from '../audit.js';

export interface Store {
  kind: 'memory' | 'postgres';
  /** The saved state, or null when there is none yet (the API then seeds). */
  load(): Promise<Snapshot | null>;
  /** Replace everything (seed, reset). */
  replace(snapshot: Snapshot): Promise<void>;
  /** Persist one request's writes, with its audit lines (`changes.audit`) in the same transaction. */
  apply(changes: ChangeSet): Promise<void>;
  /** A1/A2: the audit log. Never replaced by `replace` (a demo reset keeps it). */
  audit: AuditStore;
  /** Production sign-in: password hashes and one-time links, kept apart from the state (never in a snapshot, an export or the audit diff). */
  credentials: CredentialStore;
  close(): Promise<void>;
  /** Health (GET /api/health/services): the database answers. Memory has nothing to ask. */
  ping?(): Promise<void>;
  /**
   * ST10b: collections this store keeps out of memory: `load()` leaves them empty and the API reads
   * them through `source` when a request needs them (state.ts `Miss`).
   */
  externals?: readonly CollectionName[];
  source?: DocSource;
  /**
   * ST10c: values kept per month (ledger lines, parking use), so a restart does not compute a year
   * again. A write drops those of the months it touched in its own transaction (`ChangeSet.kept`);
   * `save` keeps a value only if no write came since `gen()` was read before computing it.
   */
  kept?: { load(): Promise<KeptRow[]>; save(row: KeptRow, gen: number): Promise<void>; gen(): number };
  /** ST10b test store only: `replace` without waiting. */
  replaceNow?(snapshot: Snapshot): void;
}

/** Password hashes per user id and one-time set-password tokens (stored as their SHA-256). */
export interface CredentialStore {
  hash(userId: string): Promise<string | null>;
  setHash(userId: string, hash: string, at: string): Promise<void>;
  addToken(tokenHash: string, userId: string, expiresAt: string): Promise<void>;
  /** The user of a token that is not used and not expired; marks it used. Null otherwise. */
  takeToken(tokenHash: string, now: string): Promise<string | null>;
}

export function memoryCredentials(): CredentialStore {
  const hashes = new Map<string, string>();
  const tokens = new Map<string, { userId: string; expiresAt: string; used: boolean }>();
  return {
    hash: async (u) => hashes.get(u) ?? null,
    setHash: async (u, h) => {
      hashes.set(u, h);
    },
    addToken: async (t, userId, expiresAt) => {
      tokens.set(t, { userId, expiresAt, used: false });
    },
    takeToken: async (t, now) => {
      const x = tokens.get(t);
      if (!x || x.used || Date.parse(x.expiresAt) < Date.parse(now)) return null;
      x.used = true;
      return x.userId;
    },
  };
}

/** Keeps nothing beyond the working state: a restart or a reset starts from the seed. */
export function memoryStore(): Store {
  const audit = memoryAuditStore();
  return {
    kind: 'memory',
    load: async () => null,
    replace: async () => {},
    apply: async (changes) => {
      if (changes.audit?.length) await audit.append(changes.audit);
    },
    audit,
    credentials: memoryCredentials(),
    close: async () => {},
  };
}
