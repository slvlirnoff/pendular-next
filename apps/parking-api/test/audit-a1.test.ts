import { describe, expect, it } from 'vitest';
import { verifyChain, type AuditEvent } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const NINA_BIKE = fx.seed.requests.find((r: ParkingRequest) => r.employeeId === 'E-0007' && r.offerId === 'bike-subsidy' && r.status === 'needsCheck')!.id;

async function client(clock = { now: new Date('2026-12-10T17:00:00Z') }) {
  const api = await openApp(fx, { auditClock: () => clock.now });
  const call = async <T = any>(method: string, path: string, user: string | null = 'desk-mobility', body?: unknown): Promise<{ status: number; body: T }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers['X-Demo-User'] = user;
    headers['X-Audit-Reason'] = 'test';
    const res = await api.app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const saved = (api.store.audit as unknown as { saved: AuditEvent[] }).saved;
  const stream = (s: AuditEvent['stream']) => saved.filter((l) => l.stream === s);
  return { api, call, saved, stream, clock };
}

describe('audit A1: every write is a line', () => {
  it('logs a desk decision with its changes, then the news it sent as a follow-up', async () => {
    const { call, stream } = await client();
    const r = await call('POST', '/api/desk/decide', 'desk-mobility', { requestIds: [NINA_BIKE], decision: 'grant' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const lines = stream('changes');
    const parent = lines.find((l) => l.action === 'request.decide')!;
    expect(parent).toMatchObject({ seq: 1, actor: { kind: 'desk', id: 'desk-mobility', role: 'mobilityManager' }, category: 'decision', source: { app: 'desk', route: 'POST /api/desk/decide' }, appAt: fx.company.demoToday ? expect.any(String) : undefined });
    expect(parent.subjects).toContainEqual({ kind: 'request', id: NINA_BIKE, employeeId: 'E-0007' });
    const req = parent.changes!.find((c) => c.coll === 'requests' && c.id === NINA_BIKE)!;
    expect(req.op).toBe('update');
    expect(req.diff!.some((d) => d.path === '/status' && d.to === 'granted')).toBe(true);
    const follow = lines.filter((l) => l.cause === parent.seq);
    expect(follow.length).toBeGreaterThan(0);
    expect(follow.every((l) => l.actor.kind === 'system' && l.category === 'system')).toBe(true);
    expect(follow.flatMap((l) => l.changes ?? []).some((c) => c.coll === 'notifications')).toBe(true);
    expect(await verifyChain(lines)).toMatchObject({ ok: true });
  });

  it('logs a company setting change as a field diff of the meta', async () => {
    const { call, stream } = await client();
    const cfg = (await call('GET', '/api/company/config')).body;
    const put = await call('PUT', '/api/company/config', 'desk-mobility', { ...cfg, releaseCreditChf: (cfg.releaseCreditChf ?? 4) + 1 });
    expect(put.status, JSON.stringify(put.body).slice(0, 300)).toBe(200);
    const line = stream('changes').find((l) => l.action === 'company.config.change')!;
    expect(line.category).toBe('config');
    const diff = line.changes!.find((c) => c.coll === 'meta.company')!.diff!;
    expect(diff.some((d) => d.path.endsWith('/releaseCreditChf'))).toBe(true);
  });

  it('puts a refused call on the security chain and writes nothing else', async () => {
    const { call, stream } = await client();
    const r = await call('POST', '/api/desk/decide', 'desk-viewer', { requestIds: [NINA_BIKE], decision: 'grant' });
    expect(r.status).toBe(403);
    expect(stream('changes')).toHaveLength(0);
    expect(stream('security')).toEqual([expect.objectContaining({ action: 'security.refused', outcome: 'refused', actor: { kind: 'desk', id: 'desk-viewer', role: 'viewer' }, source: expect.objectContaining({ status: 403 }) })]);
  });

  it('refuses a desk user deciding on their own file (Q10) and logs the attempt', async () => {
    const { api, call, stream } = await client();
    api.service.db.meta.deskUsers.find((u) => u.id === 'desk-mobility')!.employeeId = 'E-0007';
    const r = await call('POST', '/api/desk/decide', 'desk-mobility', { requestIds: [NINA_BIKE], decision: 'grant' });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('ownFile');
    expect(api.service.db.get('requests', NINA_BIKE)!.status).toBe('needsCheck');
    expect(stream('changes')).toHaveLength(0);
    expect(stream('security')[0]).toMatchObject({ why: { reason: 'ownFile' } });
  });

  it('keeps no line for a POST that only reads, and keeps the log across a demo reset', async () => {
    const { call, stream } = await client();
    await call('POST', '/api/desk/decide', 'desk-mobility', { requestIds: [NINA_BIKE], decision: 'grant' });
    const before = stream('changes').length;
    await call('POST', '/api/finance/whatif', 'desk-mobility', {});
    expect(stream('changes')).toHaveLength(before);
    expect((await call('POST', '/api/demo/reset')).status).toBe(200);
    const after = stream('changes');
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)).toMatchObject({ action: 'demo.reset', actor: { id: 'desk-mobility' } });
    expect(await verifyChain(after)).toMatchObject({ ok: true });
  });
});

describe('audit A2: seals and checks', () => {
  it('lets the auditor check the chains, seals finished days, and catches an edited line', async () => {
    const { call, saved, clock } = await client();
    await call('POST', '/api/desk/decide', 'desk-mobility', { requestIds: [NINA_BIKE], decision: 'grant' });
    expect((await call('GET', '/api/audit/status', 'desk-mobility')).status).toBe(403);
    const now = (await call('GET', '/api/audit/status', 'desk-audit')).body;
    expect(now.ok).toBe(true);
    expect(now.streams.find((s: { stream: string }) => s.stream === 'changes').lastSeal).toBeUndefined();
    // Next day: the 10th is sealed with its last line.
    clock.now = new Date('2026-12-11T02:00:00Z');
    const next = (await call('GET', '/api/audit/status', 'desk-audit')).body;
    const ch = next.streams.find((s: { stream: string }) => s.stream === 'changes');
    const last = saved.filter((l) => l.stream === 'changes' && l.at.startsWith('2026-12-10')).at(-1)!;
    expect(ch.lastSeal).toMatchObject({ day: '2026-12-10', lastSeq: last.seq, hash: last.hash });
    // Someone edits a line in the store: the check names it.
    const first = saved.find((l) => l.stream === 'changes')!;
    first.why = { reason: 'edited later' };
    const v = (await call('POST', '/api/audit/verify', 'desk-audit', {})).body;
    expect(v.ok).toBe(false);
    expect(v.streams.find((s: { stream: string }) => s.stream === 'changes').problem).toEqual({ seq: first.seq, why: 'hash' });
  });
});
