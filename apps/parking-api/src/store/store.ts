/**
 * Where the parking API keeps its state. The API works on the state in memory (`Db`) and hands
 * each request's writes to the store; the store only has to persist them and give them back at
 * start. Two implementations: memory (the demo default, nothing kept across restarts, reset by
 * POST /api/demo/reset) and Postgres (./postgres.ts, Node only).
 */
import type { ChangeSet, Snapshot } from '../state.js';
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
  close(): Promise<void>;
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
    close: async () => {},
  };
}
