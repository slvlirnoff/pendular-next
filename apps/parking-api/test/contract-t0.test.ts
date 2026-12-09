import { describe, expect, it } from 'vitest';
import { expectedActions } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, user: string | null = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers['X-Demo-User'] = user;
    const res = await app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
}

describe('parking API: T0 contract additions', () => {
  it('inbox items carry the task fields and the group counts', async () => {
    const call = client();
    const { body } = await call('GET', '/api/desk/inbox');
    expect(body.items.length).toBeGreaterThan(0);
    for (const i of body.items) {
      expect(i.expectedActions).toEqual(expectedActions(i.reasons));
      expect(i.whyText.key).toMatch(/^inbox\.why\./);
      expect(i.asked.offerType).toBeTruthy();
    }
    expect(Object.keys(body.groups)).toEqual(expect.arrayContaining(['spotCheck', 'carpoolPartner']));
    const appeal = body.items.find((i: any) => i.reasons.includes('appeal'));
    const detail = await call('GET', `/api/requests/${appeal.requestId}`);
    expect(detail.body.task.expectedActions).toEqual(['upholdAppeal', 'rejectAppeal']);
  });

  it('answers the new routes: pre-publish check, invitations, stubs for later tasks', async () => {
    const call = client();
    const pre = await call('GET', '/api/rounds/round-yearly-2027-lhq/prepublish');
    expect(pre.status).toBe(200);
    expect(pre.body.clear).toBe(pre.body.items.length === 0);
    expect((await call('GET', '/api/me/carpool-invitations', 'E-0006')).status).toBe(200);
    expect((await call('GET', '/api/me/carpool-invitations', DESK)).status).toBe(401);
    expect((await call('POST', '/api/files', 'E-0007', { fileName: 'a.pdf', mimeType: 'application/pdf', dataBase64: 'AA==' })).status).toBe(501);
    const refresh = await call('POST', '/api/employees/E-0001/refresh', DESK, {});
    expect(refresh.body.unavailable.map((u: { why: string }) => u.why)).toEqual(['offline', 'offline', 'offline', 'offline']); // commute, pareto, trips on two dates (T9)
    // A task verb the API does not handle yet is refused, not misapplied.
    const d = await call('POST', '/api/desk/decide', DESK, { requestIds: [appeal()], decision: 'upholdAppeal' });
    expect(d.body.updated).toHaveLength(0);
  });
});

function appeal() {
  return fx.seed.requests.find((r) => r.inbox.includes('appeal'))!.id;
}
