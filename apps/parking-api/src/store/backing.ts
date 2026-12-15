/**
 * ST10b test store: keeps every document in its own maps (as Postgres would) and leaves the external
 * collections out of the API's state, so the whole suite can run the way a SQL store runs: nothing
 * preloaded, each request loading what it reads (state.ts `Miss`). PARKING_TEST_EXTERNAL=1 makes it
 * the tests' default store (test/support), `cacheDocs` 0 drops everything after each request.
 */
import { COLLECTIONS, EXTERNAL, IN_RANGE, SLICES, docId, type ChangeSet, type CollectionName, type DocSource, type Snapshot } from '../state.js';
import { memoryStore, type Store } from './store.js';

/** The JS value of a slice column (mirror of the SQL in state.ts SLICES / schema.ts). */
export const SLICE_KEY: Record<string, (d: Record<string, unknown>) => unknown> = {
  employee_id: (d) => d.employeeId,
  site_id: (d) => d.siteId,
  date: (d) => d.date,
  request_id: (d) => d.requestId,
  round_id: (d) => d.roundId,
  status: (d) => d.status,
  kind: (d) => d.kind,
  "doc->>'kind'": (d) => d.kind,
  "case when coalesce(doc->>'emailedAt', '') = '' then 'u' end": (d) => (d.emailedAt ? undefined : 'u'),
};

export function backedStore(externals: readonly CollectionName[] = EXTERNAL): Store & { source: DocSource; rows: Map<CollectionName, Map<string, unknown>> } {
  const base = memoryStore();
  const rows = new Map<CollectionName, Map<string, unknown>>(COLLECTIONS.map((c) => [c, new Map()]));
  let meta: Snapshot['meta'] | null = null;
  const copy = <T>(x: T): T => structuredClone(x);
  const replaceNow = (snapshot: Snapshot) => {
    meta = copy(snapshot.meta);
    for (const c of COLLECTIONS) {
      const m = rows.get(c)!;
      m.clear();
      for (const d of snapshot.collections[c] as unknown[]) m.set(docId(c, d as never), copy(d));
    }
  };
  const keep = (changes: ChangeSet) => {
    for (const p of changes.put) rows.get(p.coll)!.set(p.id, copy(p.doc));
    for (const r of changes.remove) rows.get(r.coll)!.delete(r.id);
    if (changes.meta) meta = copy(changes.meta);
  };
  const sync = {
    keep,
    all: (c: CollectionName) => [...rows.get(c)!.values()].map(copy),
    ids: (c: CollectionName, ids: string[]) => ids.map((id) => rows.get(c)!.get(id)).filter((d) => d !== undefined).map(copy),
    slice: (c: CollectionName, slice: string, key: string) => {
      const col = SLICES[c]?.[slice];
      const f = col ? SLICE_KEY[col] : undefined;
      if (!f) throw new Error(`no slice ${c}.${slice}`);
      return [...rows.get(c)!.values()].filter((d) => f(d as Record<string, unknown>) === key).map(copy);
    },
    range: (c: 'bookings' | 'grants', from: string, to: string) => [...rows.get(c)!.values()].filter((d) => (IN_RANGE[c] as (d: unknown, a: string, b: string) => boolean)(d, from, to)).map(copy),
  };
  const source: DocSource = {
    sync,
    range: async (c, from, to) => sync.range(c, from, to),
    all: async (c) => sync.all(c),
    ids: async (c, ids) => sync.ids(c, ids),
    slice: async (c, slice, key) => sync.slice(c, slice, key),
  };
  return {
    ...base,
    externals,
    source,
    rows,
    async load() {
      if (!meta) return null;
      const collections = {} as Snapshot['collections'];
      for (const c of COLLECTIONS) (collections as Record<string, unknown[]>)[c] = externals.includes(c) ? [] : [...rows.get(c)!.values()].map(copy);
      return { meta: copy(meta), collections };
    },
    async replace(snapshot) {
      replaceNow(snapshot);
    },
    replaceNow,
    async apply(changes: ChangeSet) {
      await base.apply(changes);
      keep(changes);
    },
  };
}
