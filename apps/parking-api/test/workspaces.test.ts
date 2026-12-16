import { describe, expect, it } from 'vitest';
import type { DemoCompanies } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import { workspaces } from '../src/workspaces.js';

const fx = loadFixtures();

/** Demo SA as the main company, and a small second company with its own desk user and one employee. */
async function server() {
  const main = await openApp(fx, { background: false });
  let opens = 0;
  const ws = workspaces(main, [
    {
      id: 'atelier-nord',
      open: async () => {
        opens++;
        const api = await openApp(fx, { background: false, blank: { name: 'Atelier Nord SA', id: 'atelier-nord' } });
        const m = api.service.db.meta;
        m.deskUsers = [{ id: 'desk-an', name: 'Nadia Rossier', role: 'mobilityManager', readOnly: false, email: 'nadia.rossier@atelier-nord.ch' }];
        m.cast = {};
        api.service.db.touchMeta();
        api.service.db.commit();
        return api;
      },
    },
  ]);
  const call = async <T = any>(method: string, path: string, h: Record<string, string> = {}, body?: unknown) => {
    const res = await ws.app.request(path, { method, headers: { 'content-type': 'application/json', ...h }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  return { main, ws, call, opens: () => opens };
}

describe('Z1: demo companies in one API', () => {
  it('lists every company of the server, then the planned ones not here', async () => {
    const s = await server();
    const r = await s.call<DemoCompanies>('GET', '/api/demo/companies');
    const ids = r.body.companies.map((c) => c.id);
    expect(ids.slice(0, 2)).toEqual(['demo-sa', 'atelier-nord']);
    expect(ids.filter((i) => i === 'atelier-nord')).toHaveLength(1);
    expect(r.body.companies[1]).toMatchObject({ open: true, name: 'Atelier Nord SA', domain: 'atelier-nord.ch', accounts: [{ id: 'desk-an', kind: 'desk' }] });
    // The second company has no Demo SA persona on its card.
    expect(r.body.companies[1]!.accounts.some((a) => a.persona)).toBe(false);
    expect(r.body.companies.find((c) => c.id === 'hopitaux-alpes-leman')).toMatchObject({ open: false });
  });

  it('signs in by the e-mail domain, in the right company', async () => {
    const s = await server();
    expect((await s.call('POST', '/api/demo/sign-in', {}, { email: 'Nadia.Rossier@atelier-nord.ch' })).body).toMatchObject({ companyId: 'atelier-nord', user: 'desk-an' });
    expect((await s.call('POST', '/api/demo/sign-in', {}, { email: 'claire.dubois@demo-sa.ch' })).body).toMatchObject({ companyId: 'demo-sa', user: 'desk-mobility' });
    // A Demo SA address is unknown in Atelier Nord's domain, and the other way round.
    expect((await s.call('POST', '/api/demo/sign-in', {}, { email: 'claire.dubois@atelier-nord.ch' })).status).toBe(404);
  });

  it('keeps companies apart: data, users, clock and reset', async () => {
    const s = await server();
    const an = { 'X-Demo-Company': 'atelier-nord' };
    expect((await s.call('GET', '/api/company', { ...an, 'X-Demo-User': 'desk-an' })).body.company.id).toBe('atelier-nord');
    expect((await s.call('GET', '/api/company', { 'X-Demo-User': 'desk-mobility' })).body.company.id).toBe('demo-sa');
    // A Demo SA user does not exist in Atelier Nord, nor its employees.
    expect((await s.call('GET', '/api/employees', { ...an, 'X-Demo-User': 'desk-mobility' })).status).toBe(401);
    expect((await s.call('GET', '/api/employees', { ...an, 'X-Demo-User': 'desk-an' })).body.employees ?? []).toHaveLength(0);
    // Moving Atelier Nord's clock leaves Demo SA's.
    const before = (await s.call('GET', '/api/demo/clock')).body.now;
    await s.call('POST', '/api/demo/clock', { ...an, 'X-Demo-User': 'desk-an' }, { now: '2026-12-21T08:00:00+01:00' });
    expect((await s.call('GET', '/api/demo/clock', an)).body.now).toBe('2026-12-21T08:00:00+01:00');
    expect((await s.call('GET', '/api/demo/clock')).body.now).toBe(before);
    // Unknown company: the main one.
    expect((await s.call('GET', '/api/company', { 'X-Demo-Company': 'nope', 'X-Demo-User': 'desk-mobility' })).body.company.id).toBe('demo-sa');
    // Opened once, kept.
    expect(s.opens()).toBe(1);
  });

  it('a company that cannot open is left off the list and answers 503; the others still work', async () => {
    const main = await openApp(fx, { background: false });
    const ws = workspaces(main, [{ id: 'broken', open: async () => { throw new Error("EACCES: permission denied, mkdir 'files/companies/broken'"); } }]);
    const list = await ws.app.request('/api/demo/companies');
    expect(list.status).toBe(200);
    const ids = ((await list.json()) as DemoCompanies).companies.map((c) => c.id);
    expect(ids[0]).toBe('demo-sa');
    expect(ids).not.toContain('broken');
    const r = await ws.app.request('/api/me', { headers: { 'X-Demo-Company': 'broken', 'X-Demo-User': 'E-0001' } });
    expect(r.status).toBe(503);
    expect(((await r.json()) as { error: string }).error).toBe('companyUnavailable');
    expect((await ws.app.request('/api/me', { headers: { 'X-Demo-User': 'E-0001' } })).status).toBe(200);
  });
});
