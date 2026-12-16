/** Perf E (10 Dec): exports answered by the worker thread see every saved write, and roles still apply. */
import { afterAll, describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { exportWorker } from '../src/exportWorker.js';
import { memoryStore } from '../src/store/store.js';

const worker = exportWorker();
afterAll(() => worker.close());

describe('export worker', () => {
  it('keeps what a SQL store offers (collections kept out of memory, kept values, credentials)', () => {
    const base = memoryStore();
    const source = {} as never;
    const kept = { load: async () => [], save: async () => {}, gen: () => 0 };
    const store = { ...base, externals: ['employees'] as const, source, kept, replaceNow: () => {} };
    const t = worker.tee(store, () => undefined);
    expect(t.externals).toEqual(['employees']);
    expect(t.source).toBe(source);
    expect(t.kept).toBe(kept);
    expect(t.credentials).toBe(base.credentials);
    expect(t.audit).toBe(base.audit);
    expect(t.replaceNow).toBeUndefined();
  });

  it('answers modal split from its copy, after a survey answer and a reset', async () => {
    let meta: () => never = () => undefined as never;
    const { app, service } = await openApp(loadFixtures(), { store: worker.tee(memoryStore(), () => meta()), offload: worker });
    meta = () => service.db.meta as never;
    await worker.tee(memoryStore(), () => service.db.meta).replace(service.db.snapshot());
    const walk = async (q = '') => {
      const r = await app.request(`/api/modal-split${q}`, { headers: { 'X-Demo-User': 'desk-mobility' } });
      expect(r.status).toBe(200);
      return ((await r.json()) as { declared: { label: string; count: number }[] }).declared.find((x) => x.label === 'walk')?.count ?? 0;
    };
    const before = await walk();
    for (const e of ['E-0100', 'E-0101', 'E-0102']) {
      const r = await app.request('/api/me/survey', { method: 'PUT', headers: { 'content-type': 'application/json', 'X-Demo-User': e }, body: JSON.stringify({ week: { mon: { main: 'walk' }, tue: { main: 'walk' }, wed: { main: 'walk' }, thu: { main: 'walk' }, fri: { main: 'walk' } }, satisfaction: 3, willingness: [] }) });
      expect(r.status).toBe(200);
    }
    // The last figures come at once; Refresh waits for new ones (Service.stale).
    expect(await walk()).toBe(before);
    expect(await walk('?refresh=1')).toBeGreaterThan(before);
    await app.request('/api/demo/reset', { method: 'POST', headers: { 'X-Demo-User': 'desk-mobility' } });
    expect(await walk()).toBe(before);
    const emp = await app.request('/api/modal-split', { headers: { 'X-Demo-User': 'E-0001' } });
    expect(emp.status).toBe(403);
  }, 120_000);
});
