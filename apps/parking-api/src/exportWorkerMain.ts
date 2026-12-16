/** The export worker (perf E): its own API on a copy of the state, kept in step by the main thread. Node only. */
import { parentPort, workerData } from 'node:worker_threads';
import { loadFixtures } from '@pareto/parking/node';
import { openApp, type ParkingApi } from './app.js';
import { Db, type ChangeSet, type Snapshot } from './state.js';
import { memoryAuditStore } from './audit.js';
import { memoryCredentials } from './store/store.js';

const port = parentPort!;
const fixtures = loadFixtures((workerData as { demoDir?: string }).demoDir);
let api: Promise<ParkingApi> | null = null;

function open(snapshot: Snapshot): Promise<ParkingApi> {
  return openApp(fixtures, { background: false, store: { kind: 'memory', load: async () => snapshot, replace: async () => {}, apply: async () => {}, close: async () => {}, audit: memoryAuditStore(), credentials: memoryCredentials() } });
}

// One message at a time, in order: a request sees every change sent before it.
let queue: Promise<unknown> = Promise.resolve();
port.on('message', (m: { t: 'replace'; snapshot: Snapshot } | { t: 'apply'; changes: ChangeSet } | { t: 'request'; id: number; url: string; headers: [string, string][] }) => {
  queue = queue.then(async () => {
    if (m.t === 'replace') {
      const a = await (api = open(m.snapshot));
      // A fresh state: what was kept no longer holds.
      void a;
      return;
    }
    if (m.t === 'apply') {
      const a = await api;
      if (!a) return;
      const db = a.service.db;
      for (const p of m.changes.put) db.put(p.coll, p.doc as never);
      for (const r of m.changes.remove) db.remove(r.coll, r.id);
      if (m.changes.meta) {
        db.meta = m.changes.meta;
        db.touchMeta();
      }
      db.commit();
      return;
    }
    try {
      const a = await api;
      if (!a) throw new Error('The export worker has no state yet');
      const res = await a.app.request(m.url, { headers: m.headers });
      const body = await res.arrayBuffer();
      const headers: [string, string][] = [];
      res.headers.forEach((v, k) => headers.push([k, v]));
      port.postMessage({ id: m.id, status: res.status, headers, body }, [body]);
    } catch (e) {
      port.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) });
    }
  });
});
export type { Db };
