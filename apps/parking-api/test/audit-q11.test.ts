import { describe, expect, it } from 'vitest';
import type { AuditEvent } from '@pareto/parking/contract';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const BLANK = { name: 'Acme Sàrl' };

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

  it('settings lock: open in the first setup, frozen = a reason each, open with a reason = changes carry it', async () => {
    const api = await openApp(fx);
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await api.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    // The demo company has published rounds: frozen.
    expect((await call('GET', '/api/settings/lock')).body.state).toBe('frozen');
    expect((await call('POST', '/api/settings/open', {})).status).toBe(400);
    const opened = await call('POST', '/api/settings/open', { reason: 'Yearly review of the rules' });
    expect(opened.body).toMatchObject({ state: 'open', by: 'desk-mobility', reason: 'Yearly review of the rules' });
    const cfg = (await call('GET', '/api/company/config')).body;
    expect((await call('PUT', '/api/company/config', { ...cfg, releaseCreditChf: 6 })).status).toBe(200);
    const saved = (api.store.audit as unknown as { saved: AuditEvent[] }).saved;
    expect(saved.find((l) => l.action === 'company.config.change')!.why).toMatchObject({ reason: 'Yearly review of the rules' });
    expect(saved.some((l) => l.action === 'settings.open')).toBe(true);
    expect((await call('POST', '/api/settings/freeze')).body.state).toBe('frozen');
    expect((await call('PUT', '/api/company/config', { ...cfg, releaseCreditChf: 7 })).status).toBe(400);
    // A blank company is in its first setup: open, no reason asked.
    expect((await call('POST', '/api/demo/blank', BLANK)).status).toBe(200);
    expect((await call('GET', '/api/settings/lock')).body.state).toBe('open');
    const blankCfg = (await call('GET', '/api/company/config')).body;
    expect((await call('PUT', '/api/company/config', { ...blankCfg, releaseCreditChf: 3 })).status).toBe(200);
    // A refusal still needs one.
    expect((await call('POST', '/api/desk/decide', { requestIds: ['R-none'], decision: 'refuse' })).body.error).toBe('reasonRequired');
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
