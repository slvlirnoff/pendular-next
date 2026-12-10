import { describe, expect, it } from 'vitest';
import { DEMO_HISTORY_SESSION, demoAuditHistory, verifyChain, type AuditEvent } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { memoryStore } from '../src/store/store.js';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

describe('audit A6: demo history', () => {
  it('builds lines from the seed, all before the demo clock, marked as demo history', () => {
    const until = '2026-12-09T12:00:00.000Z';
    const lines = demoAuditHistory({ company: fx.company, seed: fx.seed, until });
    expect(lines.length).toBeGreaterThan(100);
    expect(lines.every((l) => l.at < until && l.ctx?.session === DEMO_HISTORY_SESSION)).toBe(true);
    const sorted = [...lines].sort((a, b) => a.at.localeCompare(b.at));
    expect(lines.map((l) => l.at)).toEqual(sorted.map((l) => l.at));
    const actions = new Set(lines.map((l) => l.action));
    for (const a of ['request.create', 'round.publish', 'contact.log', 'payroll.close', 'file.open', 'security.refused']) expect(actions, a).toContain(a);
    expect(lines.some((l) => l.viewAs === 'E-0002' && l.actor.id === 'desk-mobility')).toBe(true);
    expect(lines.find((l) => l.action === 'file.open')!.subjects).toContainEqual(expect.objectContaining({ employeeId: 'E-0010' }));
  });

  it('imports into an empty log once, as valid chains; live lines follow on', async () => {
    const store = memoryStore();
    const api = await openApp(fx, { store, auditHistory: true });
    const saved = (store.audit as unknown as { saved: AuditEvent[] }).saved;
    const n = saved.length;
    expect(n).toBeGreaterThan(100);
    for (const s of ['changes', 'access', 'security'] as const) expect(await verifyChain(saved.filter((l) => l.stream === s))).toMatchObject({ ok: true });
    await openApp(fx, { store, auditHistory: true });
    expect(saved.length).toBe(n);
    const v = await api.app.request('/api/audit/verify', { method: 'POST', headers: { 'X-Demo-User': 'desk-audit', 'content-type': 'application/json' }, body: '{}' });
    expect(v.status).toBe(200);
    expect(((await v.json()) as { ok: boolean }).ok).toBe(true);
  });
});
