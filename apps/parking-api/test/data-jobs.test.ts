/**
 * Cyprien 10 Dec 2026: an upload saves people at once; addresses, commutes and trips are looked up
 * by background jobs (dataJobs.ts). Rounds wait while addresses or commutes are left.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import type { EmployeeDataStatus } from '@pareto/parking/contract';
import { openApp } from '../src/app.js';
import { recordedGeocoder, type Geocoder } from '../src/sources.js';
import { memoryStore, type Store } from '../src/store/store.js';
import { postgresStore } from '../src/store/postgres.js';
import { pgliteClient } from '../src/store/sql.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

async function client(geocoder: Geocoder, store?: Store) {
  const api = await openApp(fx, { geocoder, ...(store ? { store } : {}) });
  const call = async <T = any>(method: string, path: string, body?: unknown, user = DESK): Promise<{ status: number; body: T }> => {
    const res = await api.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  return { ...api, call };
}

/** n new people at Lausanne HQ, each with an address of its own. */
const staffCsv = (n: number, town = 'Lausanne') =>
  ['id;site;address;postcode;town', ...Array.from({ length: n }, (_, i) => `E-9${String(i).padStart(3, '0')};lausanne-hq;Rue du Test ${i + 1};1004;${town}`)].join('\n');

describe('employee data jobs', () => {
  // Review of PR 231: the jobs run outside a request; on the SQL store the staff may have been dropped from memory.
  it('runs on the SQL store with the staff dropped from memory between steps', async () => {
    const db = await pgliteClient('parking');
    try {
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      const recorded = recordedGeocoder(fx);
      const slow: Geocoder = { kind: 'recorded', geocode: async (q) => (await gate, recorded.geocode(q)) };
      const { call, service } = await client(slow, await postgresStore(db));
      // Nothing stays loaded after a request or a save.
      service.cacheBytes = 0;
      expect((await call('POST', '/api/employees/upload', { csv: staffCsv(3) })).status).toBe(200);
      open();
      await service.dataJobs!.idle();
      expect(service.db.evict()).toBe(true);
      const done = await call<EmployeeDataStatus>('GET', '/api/data-jobs');
      expect(done.body).toMatchObject({ busy: false, addresses: { left: 0, done: 3 }, commutes: { left: 0, done: 3 } });
      expect((await call('GET', '/api/employees/E-9000')).body.employee.home.location).toBeDefined();
    } finally {
      await db.close();
    }
  }, 120_000);

  it('answers the upload at once; rounds wait until addresses and commutes are in', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const recorded = recordedGeocoder(fx);
    const slow: Geocoder = { kind: 'recorded', geocode: async (q) => (await gate, recorded.geocode(q)) };
    const { call, service } = await client(slow);

    const up = await call('POST', '/api/employees/upload', { csv: staffCsv(3) });
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ added: 3, toLocate: 3 });
    // Saved already, with no location yet.
    const p = await call('GET', '/api/employees/E-9000');
    expect(p.status).toBe(200);
    expect(p.body.employee.home.location).toBeUndefined();

    const busy = await call<EmployeeDataStatus>('GET', '/api/data-jobs');
    expect(busy.body).toMatchObject({ busy: true, addresses: { left: 3 } });
    // Any desk role reads it (the banner is on every screen).
    expect((await call('GET', '/api/data-jobs', undefined, 'desk-reception')).status).toBe(200);
    const run = await call('POST', '/api/rounds/round-yearly-2027-lhq/run');
    expect(run.status).toBe(409);
    expect(run.body).toMatchObject({ error: 'dataComputing' });
    expect(run.body.message).toMatch(/3 addresses/);

    open();
    await service.dataJobs!.idle();
    const done = await call<EmployeeDataStatus>('GET', '/api/data-jobs');
    expect(done.body).toMatchObject({ busy: false, addresses: { left: 0, done: 3 }, commutes: { left: 0, done: 3 }, trips: { left: 0, offline: true } });
    const after = await call('GET', '/api/employees/E-9000');
    expect(after.body.employee.home.location).toBeDefined();
    expect(after.body.commutes).toHaveLength(1);
    expect((await call('POST', '/api/rounds/round-yearly-2027-lhq/run')).body.error).not.toBe('dataComputing');
  });

  it('asks a list geocoder 100 addresses at a time, and keeps the queue in the store', async () => {
    const lists: number[] = [];
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const recorded = recordedGeocoder(fx);
    const many: Geocoder = {
      kind: 'live',
      geocode: (q) => recorded.geocode(q),
      geocodeMany: async (qs) => {
        lists.push(qs.length);
        await gate;
        return Promise.all(qs.map((q) => recorded.geocode(q)));
      },
    };
    // What reaches the store (Postgres in the demo): the queue, saved with the upload.
    const queues: number[] = [];
    const mem = memoryStore();
    const store: Store = { ...mem, apply: async (c) => void (c.meta?.dataQueue && queues.push(c.meta.dataQueue.addresses.length)) };
    const { call, service } = await client(many, store);
    expect((await call('POST', '/api/employees/upload', { csv: staffCsv(250) })).body.toLocate).toBe(250);
    // The queue is saved with the upload, so a restart picks it up again.
    expect(queues[0]).toBe(250);
    open();
    await service.dataJobs!.idle();
    expect(lists).toEqual([100, 100, 50]);
    expect((await call<EmployeeDataStatus>('GET', '/api/data-jobs')).body.addresses).toMatchObject({ left: 0, done: 250 });
  });
});
