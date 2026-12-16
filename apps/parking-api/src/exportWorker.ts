/**
 * Perf E (Cyprien 10 Dec): reports, insights and exports run in a worker thread with its own copy
 * of the state, so a PDF that computes for seconds never holds the API for everyone else.
 *
 * The copy follows the API's state through the store: every change the API saves (`apply`) or
 * replaces (reset, blank company) goes to the worker in order, before any later export request,
 * so an export sees every write saved before it was asked. Node only (server.ts).
 */
import { Worker } from 'node:worker_threads';
import type { RouteKey } from '@pareto/parking/contract';
import type { ChangeSet, Snapshot } from './state.js';
import type { Store } from './store/store.js';

/** Routes answered by the worker: the long reads (seconds on a large company). */
export const WORKER_ROUTES = new Set<RouteKey>([
  'GET /api/exports/report.pdf',
  'GET /api/exports/parking-costs.pdf',
  'GET /api/reports/parking-use',
  'GET /api/exports/parking-use.xlsx',
  'GET /api/exports/climate.xlsx',
  'GET /api/exports/scope3.xlsx',
  'GET /api/exports/scope3-cat6.xlsx',
  'GET /api/exports/scope3.csv',
  'GET /api/exports/scope3',
  'GET /api/exports/payroll.xlsx',
  'GET /api/exports/access.xlsx',
  'GET /api/reports/climate',
  'GET /api/modal-split',
  'GET /api/insights/:siteId',
]);

type Reply = { id: number; status: number; headers: [string, string][]; body: ArrayBuffer } | { id: number; error: string };

export interface Offload {
  routes: ReadonlySet<RouteKey>;
  /** Answers a request in the worker. */
  run(req: Request): Promise<Response>;
  /** A store that also sends what it saves to the worker. */
  /** `meta` may be null before the API is up: the worker then waits for the `replace` that follows. */
  tee(store: Store, meta: () => Snapshot['meta'] | null | undefined): Store;
  close(): Promise<void>;
}

export function exportWorker(opts: { demoDir?: string } = {}): Offload {
  const worker = new Worker(new URL('./exportWorkerMain.ts', import.meta.url), { execArgv: ['--import', 'tsx'], workerData: { demoDir: opts.demoDir } });
  worker.unref();
  let next = 0;
  const waiting = new Map<number, (r: Reply) => void>();
  worker.on('message', (r: Reply) => {
    waiting.get(r.id)?.(r);
    waiting.delete(r.id);
  });
  worker.on('error', (e) => {
    console.error('export worker failed', e);
    for (const [id, done] of waiting) done({ id, error: e.message });
    waiting.clear();
  });
  return {
    routes: WORKER_ROUTES,
    async run(req) {
      const id = ++next;
      const headers: [string, string][] = [];
      req.headers.forEach((v, k) => headers.push([k, v]));
      const r = await new Promise<Reply>((done) => {
        waiting.set(id, done);
        worker.postMessage({ t: 'request', id, url: req.url, headers });
      });
      if ('error' in r) return new Response(JSON.stringify({ error: 'internal', message: r.error }), { status: 500, headers: { 'content-type': 'application/json' } });
      return new Response(r.body, { status: r.status, headers: r.headers });
    },
    tee(store, meta) {
      // Everything of the store but replaceNow (a memory store's sync seed: the worker hears replace): the audit log,
      // credentials, and with Postgres the collections kept out of memory (externals, source) and the kept values.
      // Without them the API read a SQL store as if those tables were empty (live update of PR 231, 16 Dec).
      const { replaceNow: _sync, ...own } = store;
      return {
        ...own,
        async replace(snapshot: Snapshot) {
          await store.replace(snapshot);
          worker.postMessage({ t: 'replace', snapshot });
        },
        async apply(changes: ChangeSet) {
          await store.apply(changes);
          // Meta whole each time: some routes change it in place.
          const { audit: _lines, ...rest } = changes;
          const m = meta();
          // Before the API is up (a first clock tick in production): the full state follows at start.
          if (!m) return;
          worker.postMessage({ t: 'apply', changes: { ...rest, meta: m } });
        },
      };
    },
    close: () => worker.terminate().then(() => undefined),
  };
}
