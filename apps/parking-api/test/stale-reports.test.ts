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
