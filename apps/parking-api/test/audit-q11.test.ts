import { describe, expect, it } from 'vitest';
import type { AuditEvent } from '@pareto/parking/contract';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

describe('audit Q11: changes that need a reason', () => {
  it('refuses a settings change without a reason, keeps the header reason in the log', async () => {
    const api = await openApp(fx);
    const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
      const res = await api.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility', ...extra }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    const cfg = (await call('GET', '/api/company/config')).body;
    const no = await call('PUT', '/api/company/config', { ...cfg, releaseCreditChf: 5 });
    expect(no.status).toBe(400);
    expect(no.body.error).toBe('reasonRequired');
    const yes = await call('PUT', '/api/company/config', { ...cfg, releaseCreditChf: 5 }, { 'X-Audit-Reason': encodeURIComponent('Décision RH du 9.12') });
    expect(yes.status).toBe(200);
    const saved = (api.store.audit as unknown as { saved: AuditEvent[] }).saved;
    expect(saved.find((l) => l.action === 'company.config.change')!.why).toMatchObject({ reason: 'Décision RH du 9.12' });
  });

  it('the mock answers the same', async () => {
    const m = createFixtureApi(fx);
    const cfg = (await m.handle({ method: 'GET', url: '/api/company/config', headers: { 'X-Demo-User': 'desk-mobility' } })).body as object;
    const no = await m.handle({ method: 'PUT', url: '/api/company/config', headers: { 'X-Demo-User': 'desk-mobility' }, body: { ...cfg, releaseCreditChf: 5 } });
    expect(no.status).toBe(400);
    const yes = await m.handle({ method: 'PUT', url: '/api/company/config', headers: { 'X-Demo-User': 'desk-mobility', 'X-Audit-Reason': 'HR' }, body: { ...cfg, releaseCreditChf: 5 } });
    expect(yes.status).toBe(200);
  });
});
