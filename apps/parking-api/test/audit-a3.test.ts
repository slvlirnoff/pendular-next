import { describe, expect, it } from 'vitest';
import { DESK_VIEW_HEADER, verifyChain, type AuditEvent } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

async function client() {
  const api = await openApp(fx, { auditClock: () => new Date('2026-12-10T10:00:00Z') });
  const call = async (method: string, path: string, user: string | null = 'desk-mobility', extra: Record<string, string> = {}, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...extra };
    if (user) headers['X-Demo-User'] = user;
    headers['X-Audit-Reason'] ??= 'test';
    const res = await api.app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, text: await res.text() };
  };
  const saved = (api.store.audit as unknown as { saved: AuditEvent[] }).saved;
  const stream = async (s: AuditEvent['stream']) => {
    await api.service.auditLog!.flush();
    return saved.filter((l) => l.stream === s);
  };
  return { api, call, stream, saved };
}

describe('audit A3: reads and exports', () => {
  it('logs the desk opening a person (with what sensitive data it showed), batched', async () => {
    const { call, stream } = await client();
    const r = await call('GET', '/api/desk/people/E-0001');
    expect(r.status).toBe(200);
    const lines = await stream('access');
    const line = lines.find((l) => l.source.route === 'GET /api/desk/people/:id')!;
    expect(line).toMatchObject({ actor: { kind: 'desk', id: 'desk-mobility' }, category: 'access', outcome: 'ok' });
    expect(line.subjects).toContainEqual(expect.objectContaining({ kind: 'person', employeeId: 'E-0001' }));
    expect(line.sensitive).toEqual(expect.arrayContaining(['address', 'plate']));
    expect(await verifyChain(lines)).toMatchObject({ ok: true });
  });

  it('does not log an employee reading their own data', async () => {
    const { call, stream } = await client();
    expect((await call('GET', '/api/me', 'E-0001')).status).toBe(200);
    expect(await stream('access')).toHaveLength(0);
  });

  it('keeps an export at once, with the file hash and the filters', async () => {
    const { api, call, saved } = await client();
    const r = await call('GET', '/api/exports/payroll.xlsx?month=2026-11', 'desk-hr');
    expect(r.status, r.text.slice(0, 200)).toBe(200);
    // sync: no flush needed
    const line = saved.find((l) => l.category === 'export')!;
    expect(line).toBeDefined();
    expect(line.actor).toMatchObject({ kind: 'desk', id: 'desk-hr' });
    expect(line.file!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(line.file!.filters).toMatchObject({ month: '2026-11' });
    expect(api.service.auditLog).toBeDefined();
  });

  it('keeps a proof file opened by the desk as health data', async () => {
    const { call, saved } = await client();
    const up = await call('POST', '/api/files', 'desk-mobility', {}, { fileName: 'certificat.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0xLjQK', employeeId: 'E-0010' });
    expect(up.status, up.text).toBe(200);
    const id = JSON.parse(up.text).fileId as string;
    const r = await call('GET', `/api/files/${id}`, 'desk-mobility');
    expect(r.status).toBe(200);
    const line = saved.find((l) => l.action === 'file.open')!;
    expect(line.subjects).toContainEqual(expect.objectContaining({ kind: 'person', employeeId: 'E-0010' }));
    expect(line.file!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(line.sensitive!.length).toBeGreaterThan(0);
  });

  it('"Open their app": reads are the desk user\'s, with viewAs; writes are refused', async () => {
    const { call, stream } = await client();
    const by = { [DESK_VIEW_HEADER]: 'desk-mobility' };
    expect((await call('GET', '/api/me', 'E-0001', by)).status).toBe(200);
    const read = (await stream('access')).find((l) => l.source.route === 'GET /api/me')!;
    expect(read).toMatchObject({ actor: { kind: 'desk', id: 'desk-mobility' }, viewAs: 'E-0001' });
    const w = await call('POST', '/api/me/requests', 'E-0001', by, { offerId: 'pt-subsidy' });
    expect(w.status).toBe(403);
    expect(w.text).toContain('deskView');
    expect(await stream('changes')).toHaveLength(0);
  });

  it('refuses a desk view by someone who may not see people, or an unknown desk user', async () => {
    const { call } = await client();
    expect((await call('GET', '/api/me', 'E-0001', { [DESK_VIEW_HEADER]: 'nobody' })).status).toBe(401);
    expect((await call('GET', '/api/me', 'E-0001', { [DESK_VIEW_HEADER]: 'desk-fleet' })).status).toBe(403);
  });

  it('"Open their app": a trip search runs for the desk but keeps nothing, logged as a read', async () => {
    const { api, call, stream } = await client();
    const by = { [DESK_VIEW_HEADER]: 'desk-mobility' };
    const before = api.service.db.all('businessTrips').length;
    const r = await call('POST', '/api/me/trips/search', 'E-0001', by, { to: { label: 'Lausanne gare', location: { lat: 46.5168, lon: 6.6291 } }, from: { kind: 'site' }, date: '2026-12-14', arriveBy: '10:00', returnAt: null });
    expect(r.status, r.text.slice(0, 300)).toBe(200);
    expect(JSON.parse(r.text).trip.employeeId).toBe('E-0001');
    expect(api.service.db.all('businessTrips')).toHaveLength(before);
    expect(await stream('changes')).toHaveLength(0);
    const line = (await stream('access')).find((l) => l.source.route === 'POST /api/me/trips/search')!;
    expect(line).toMatchObject({ actor: { kind: 'desk', id: 'desk-mobility' }, viewAs: 'E-0001' });
  });

  it('"Open their app": a refused write is logged as the desk user\'s', async () => {
    const { call, saved } = await client();
    await call('POST', '/api/me/requests', 'E-0001', { [DESK_VIEW_HEADER]: 'desk-mobility' }, { offerId: 'pt-subsidy' });
    const line = saved.find((l) => l.outcome !== 'ok' && l.source.route === 'POST /api/me/requests')!;
    expect(line.actor).toMatchObject({ kind: 'desk', id: 'desk-mobility' });
  });
});
