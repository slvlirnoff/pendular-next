import { describe, expect, it } from 'vitest';
import { verifyChain, type AuditEvent, type AuditExport, type AuditHistory, type AuditPage, type AuditPersonView } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

async function client() {
  const api = await openApp(fx, { auditHistory: true });
  const call = async <T = any>(method: string, path: string, user = 'desk-audit', body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await api.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const saved = (api.store.audit as unknown as { saved: AuditEvent[] }).saved;
  return { api, call, saved };
}

describe('audit A4: the desk reads the log', () => {
  it('pages the log newest first, with names, and filters by person, stream and sensitive', async () => {
    const { call } = await client();
    const p1 = await call<AuditPage>('GET', '/api/audit?limit=20');
    expect(p1.status).toBe(200);
    expect(p1.body.events).toHaveLength(20);
    expect(p1.body.next).toBeDefined();
    const ats = p1.body.events.map((e) => e.at);
    expect([...ats].sort().reverse()).toEqual(ats);
    const p2 = await call<AuditPage>('GET', `/api/audit?limit=20&before=${encodeURIComponent(p1.body.next!)}`);
    expect(p2.body.events[0]!.at <= p1.body.events.at(-1)!.at).toBe(true);
    expect(p2.body.events.some((e) => p1.body.events.some((x) => x.id === e.id && x.stream === e.stream))).toBe(false);

    const anne = await call<AuditPage>('GET', '/api/audit?person=E-0010&sensitive=1');
    expect(anne.body.events.length).toBeGreaterThan(0);
    expect(anne.body.events.every((e) => e.sensitive?.length)).toBe(true);
    const open = anne.body.events.find((e) => e.action === 'file.open')!;
    expect(open.actorName).toBeTruthy();
    expect(open.names?.['E-0010']).toBeTruthy();

    const sec = await call<AuditPage>('GET', '/api/audit?stream=security');
    expect(sec.body.events.every((e) => e.stream === 'security')).toBe(true);
    expect(p1.body.chain.ok).toBe(true);
  });

  it('person tab: changes and reads apart', async () => {
    const { call } = await client();
    const r = await call<AuditPersonView>('GET', '/api/audit/people/E-0010');
    expect(r.status).toBe(200);
    expect(r.body.name).toBeTruthy();
    expect(r.body.changes.some((e) => e.action === 'contact.log')).toBe(true);
    expect(r.body.reads.some((e) => e.action === 'file.open')).toBe(true);
    expect(r.body.reads.every((e) => e.stream === 'access')).toBe(true);
    expect((await call('GET', '/api/audit/people/E-0010', 'desk-mobility')).status).toBe(403);
  });

  it('history tab: for roles that see the item kind, without ctx', async () => {
    const { call } = await client();
    const req = fx.seed.requests.find((r) => r.employeeId === 'E-0004' && r.history.some((e) => e.kind === 'appealed'))!;
    const h = await call<AuditHistory>('GET', `/api/audit/history/request/${req.id}`, 'desk-mobility');
    expect(h.status).toBe(200);
    expect(h.body.events.map((e) => e.action)).toContain('request.appeal');
    expect(h.body.events.every((e) => !('ctx' in e))).toBe(true);
    expect((await call('GET', `/api/audit/history/request/${req.id}`, 'desk-fleet')).status).toBe(403);
  });

  it('export: reason required; the file checks out and its own export is logged with the reason', async () => {
    const { call, api, saved } = await client();
    expect((await call('POST', '/api/audit/export', 'desk-audit', { from: '2026-12-01', to: '2026-12-09' })).status).toBe(400);
    const r = await call<AuditExport>('POST', '/api/audit/export', 'desk-audit', { from: '2026-12-01', to: '2026-12-09', streams: ['changes'], reason: 'ISO audit sample' });
    expect(r.status).toBe(200);
    expect(r.body.lines.length).toBeGreaterThan(10);
    const first = r.body.from.find((f) => f.stream === 'changes')!;
    expect(first.seq).toBe(r.body.lines[0]!.seq - 1);
    // a contiguous slice: checks out from the line before it
    const all = saved.filter((l) => l.stream === 'changes');
    expect(await verifyChain(all)).toMatchObject({ ok: true });
    await api.service.auditLog!.flush();
    const line = saved.find((l) => l.stream === 'access' && l.source.route === 'POST /api/audit/export')!;
    expect(line).toMatchObject({ category: 'export', why: { reason: 'ISO audit sample' } });
    expect(line.file).toMatchObject({ rows: r.body.lines.length });
  });

  it('export filtered by person gives no chain start (the lines are not consecutive)', async () => {
    const { call } = await client();
    const r = await call<AuditExport>('POST', '/api/audit/export', 'desk-audit', { from: '2026-10-01', to: '2026-12-09', employeeId: 'E-0010', reason: 'Access request from the person' });
    expect(r.status).toBe(200);
    expect(r.body.lines.length).toBeGreaterThan(0);
    expect(r.body.from).toEqual([]);
  });
});
