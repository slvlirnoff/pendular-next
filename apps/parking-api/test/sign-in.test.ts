import { describe, expect, it } from 'vitest';
import { createFixtureApi, PLANNED_DEMOS, type DemoCompanies, type AuditEvent } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

async function client() {
  const api = await openApp(fx, { auditClock: () => new Date('2026-12-10T10:00:00Z') });
  const call = async <T = any>(method: string, path: string, user: string | null, body?: unknown): Promise<{ status: number; body: T }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers['X-Demo-User'] = user;
    const res = await api.app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  const security = () => (api.store.audit as unknown as { saved: AuditEvent[] }).saved.filter((l) => l.stream === 'security');
  return { call, security };
}

describe('S1: sign-in page and demo picker', () => {
  it('lists the company this server holds, open, with its desk users and personas, then the planned demos', async () => {
    const { call } = await client();
    const r = await call<DemoCompanies>('GET', '/api/demo/companies', null);
    expect(r.status).toBe(200);
    const [open, ...rest] = r.body.companies;
    expect(open).toMatchObject({ id: 'demo-sa', name: 'Demo SA', open: true, domain: 'demo-sa.ch', modules: expect.arrayContaining(['parking', 'fleet']) });
    expect(open!.staff).toBe(fx.employees.employees.length);
    expect(open!.accounts.find((a) => a.id === 'desk-mobility')).toMatchObject({ kind: 'desk', role: 'mobilityManager', email: 'claire.dubois@demo-sa.ch' });
    expect(open!.accounts.find((a) => a.id === 'E-0001')).toMatchObject({ kind: 'employee', persona: 'badPt' });
    expect(rest.map((c) => c.id)).toEqual(PLANNED_DEMOS.map((p) => p.id));
    expect(rest.every((c) => !c.open && c.accounts.length === 0)).toBe(true);
  });

  it('signs a desk user and an employee in by e-mail, any case, and keeps it in the security log', async () => {
    const { call, security } = await client();
    const d = await call('POST', '/api/demo/sign-in', null, { email: '  Claire.Dubois@demo-sa.ch ' });
    expect(d).toMatchObject({ status: 200, body: { companyId: 'demo-sa', user: 'desk-mobility', kind: 'desk', name: 'Claire Dubois' } });
    const e = await call('POST', '/api/demo/sign-in', null, { email: 'ines.bovet@demo-sa.ch', method: 'sso' });
    expect(e).toMatchObject({ status: 200, body: { user: 'E-0001', kind: 'employee' } });
    const lines = security();
    expect(lines.map((l) => l.action)).toEqual(['auth.signIn', 'auth.signIn']);
    expect(lines[0]).toMatchObject({ actor: { kind: 'desk', id: 'desk-mobility' }, why: { engine: 'demo' } });
    expect(lines[1]).toMatchObject({ actor: { kind: 'employee', id: 'E-0001' }, why: { engine: 'sso' } });
  });

  it('refuses an unknown address (404) and logs the failed attempt; a missing address is a 400', async () => {
    const { call, security } = await client();
    expect((await call('POST', '/api/demo/sign-in', null, { email: 'nobody@demo-sa.ch' })).status).toBe(404);
    expect((await call('POST', '/api/demo/sign-in', null, { email: 'claire.dubois' })).status).toBe(404);
    expect((await call('POST', '/api/demo/sign-in', null, {})).status).toBe(400);
    expect(security().map((l) => [l.action, l.outcome])).toEqual([
      ['auth.signInFailed', 'failed'],
      ['auth.signInFailed', 'failed'],
    ]);
  });

  it('logs a sign-out of a known user only', async () => {
    const { call, security } = await client();
    expect((await call('POST', '/api/demo/sign-out', 'E-0002')).body).toEqual({ ok: true });
    expect((await call('POST', '/api/demo/sign-out', null)).status).toBe(200);
    expect(security().map((l) => [l.action, l.actor.id])).toEqual([['auth.signOut', 'E-0002']]);
  });

  it('the mock answers the same', async () => {
    const mock = createFixtureApi(fx);
    const list = await mock.handle({ method: 'GET', url: '/api/demo/companies', headers: {} });
    expect((list.body as DemoCompanies).companies[0]).toMatchObject({ id: 'demo-sa', open: true });
    const ok = await mock.handle({ method: 'POST', url: '/api/demo/sign-in', headers: {}, body: { email: 'marc.jaquet@demo-sa.ch' } });
    expect(ok.body).toMatchObject({ user: 'desk-fleet', kind: 'desk' });
    const no = await mock.handle({ method: 'POST', url: '/api/demo/sign-in', headers: {}, body: { email: 'x@y.ch' } });
    expect(no.status).toBe(404);
  });
});
