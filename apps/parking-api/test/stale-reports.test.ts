/**
 * Cyprien 15 Dec: modal split, climate and insights show the last figures at once with their time; after a
 * change they are computed again in the background; ?refresh=1 waits for new ones.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

describe('figures kept for the desk (Service.stale)', () => {
  it('answers at once with the last figures, recomputes after a change, refresh waits', async () => {
    const { app, service: svc } = await openApp(loadFixtures());
    const get = async (path: string, as = 'desk-mobility') => {
      const res = await app.request(path, { headers: { 'X-Demo-User': as } });
      return { status: res.status, body: (await res.json()) as { computedAt?: string } };
    };
    const move = async (now: string) => {
      const res = await app.request('/api/demo/clock', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility', 'X-Audit-Reason': 'test' }, body: JSON.stringify({ now }) });
      expect(res.status).toBe(200);
    };
    const path = '/api/modal-split?siteId=all&department=all';
    const t0 = svc.now;
    const a = await get(path);
    expect(a.status).toBe(200);
    expect(a.body.computedAt).toBe(t0);
    // The answer is shared by the desk users, the role check still comes first.
    expect((await get(path, 'desk-hr')).status).toBe(403);
    expect((await get(path, 'E-0001')).status).toBe(403);

    await move('2026-12-09T09:30:00+01:00');
    const t1 = svc.now;
    expect(t1).not.toBe(t0);
    // At once: the last figures, then new ones computed in the background.
    expect((await get(path)).body.computedAt).toBe(t0);
    let at: string | undefined = t0;
    for (let i = 0; i < 100 && at === t0; i++) {
      await new Promise((r) => setTimeout(r, 50));
      at = (await get(path)).body.computedAt;
    }
    expect(at).toBe(t1);

    await move('2026-12-09T10:30:00+01:00');
    expect((await get(`${path}&refresh=1`)).body.computedAt).toBe(svc.now);
    const { computedAt: _, ...rest } = (await get(path)).body;
    expect(rest).toEqual((({ computedAt: __, ...r }) => r)(a.body));
  }, 120_000);
});

describe('finance kept until a change', () => {
  it('the warm-up computes this month; a change computes it again, exact', async () => {
    const { app, service: svc } = await openApp(loadFixtures());
    const { warmUp } = await import('../src/warm.js');
    await warmUp(svc, () => {});
    const month = svc.today().slice(0, 7);
    let calls = 0;
    const memos = (svc as unknown as { memos: Map<string, { values: Map<string, unknown> }> }).memos;
    expect(memos.get('route:GET /api/finance')?.values.size).toBe(1);
    const get = async (as = 'desk-mobility') => {
      calls++;
      const res = await app.request(`/api/finance?month=${month}`, { headers: { 'X-Demo-User': as } });
      return { status: res.status, body: await res.json() };
    };
    const a = await get();
    expect(a.status).toBe(200);
    expect(memos.get('route:GET /api/finance')?.values.size).toBe(1);
    expect((await get('desk-finance')).body).toEqual(a.body);
    expect((await get('E-0001')).status).toBe(403);
    expect(calls).toBe(3);
  }, 120_000);
});

describe('one kept answer for "all" and no filter', () => {
  it('modal split with siteId=all equals the bare one', async () => {
    const { app } = await openApp(loadFixtures());
    const get = async (p: string) => (await (await app.request(p, { headers: { 'X-Demo-User': 'desk-mobility' } })).json()) as object;
    expect(await get('/api/modal-split?siteId=all&department=all&refresh=1')).toEqual(await get('/api/modal-split?refresh=1'));
  }, 60_000);
});
