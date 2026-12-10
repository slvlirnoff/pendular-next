import { describe, expect, it } from 'vitest';
import { alertsFor, alertsOf, chainLine, newAlertWatch, offHours, type AuditAlert, type AuditDraft, type AuditEvent } from '@pareto/parking/contract';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

const client = (api: Awaited<ReturnType<typeof openApp>>) => async (method: string, path: string, as: string, body?: unknown) => {
  const res = await api.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

async function chained(drafts: AuditDraft[]): Promise<AuditEvent[]> {
  const tails: Record<string, { seq: number; hash: string } | null> = {};
  const out: AuditEvent[] = [];
  for (const d of drafts) {
    const l = await chainLine(d, tails[d.stream] ?? null);
    tails[d.stream] = { seq: l.seq, hash: l.hash };
    out.push(l);
  }
  return out;
}

const read = (at: string, by: string, person: string): AuditDraft => ({ at, company: 'c', stream: 'access', actor: { kind: 'desk', id: by }, action: 'read.desk.people', category: 'access', outcome: 'ok', source: { app: 'desk' }, subjects: [{ kind: 'person', id: person, employeeId: person }] });
const ctx = { deskUsers: [{ id: 'desk-mobility', employeeId: 'E-0009' }], roundRunning: () => false };

describe('audit A5: alerts', () => {
  it('bulk viewing counts across batches when the demo clock is days from the server clock', async () => {
    // Server time 10 Dec 20:00, demo time 9 Dec: reads come in batches of 10.
    const all = await chained(Array.from({ length: 50 }, (_, i) => ({ ...read(`2026-12-10T20:${String(i).padStart(2, '0')}:00Z`, 'desk-hr', `E-${1000 + i}`), appAt: `2026-12-07T09:${String(i).padStart(2, '0')}:00Z` })));
    const watch = newAlertWatch();
    const raised: AuditDraft[] = [];
    for (let i = 0; i < 50; i += 10) raised.push(...alertsFor(all.slice(i, i + 10), watch, ctx));
    expect(raised.map((d) => d.alert!.rule)).toEqual(['bulkViewing']);
  });

  it('rules: bulk viewing once per window, off-hours export, own file, roles, config during a round, failed sign-ins', async () => {
    const lines = await chained([
      ...Array.from({ length: 50 }, (_, i) => read(`2026-12-09T09:${String(i).padStart(2, '0')}:00Z`, 'desk-hr', `E-${1000 + i}`)),
      read('2026-12-09T09:55:00Z', 'desk-hr', 'E-2000'),
      read('2026-12-09T10:00:00Z', 'desk-mobility', 'E-0009'),
      { at: '2026-12-09T21:30:00Z', company: 'c', stream: 'access', actor: { kind: 'desk', id: 'desk-finance' }, action: 'export.exports.payroll.csv', category: 'export', outcome: 'ok', source: { app: 'desk' }, subjects: [], file: { name: 'payroll.csv' } },
      { at: '2026-12-09T10:00:00Z', company: 'c', stream: 'access', actor: { kind: 'desk', id: 'desk-finance' }, action: 'export.exports.payroll.csv', category: 'export', outcome: 'ok', source: { app: 'desk' }, subjects: [], file: { name: 'payroll.csv' } },
      { at: '2026-12-09T11:00:00Z', company: 'c', stream: 'changes', actor: { kind: 'desk', id: 'desk-mobility' }, action: 'deskUsers.change', category: 'config', outcome: 'ok', source: { app: 'desk' }, subjects: [], changes: [{ coll: 'meta.deskUsers', id: 'deskUsers', op: 'update' }] },
      ...Array.from({ length: 5 }, (_, i): AuditDraft => ({ at: `2026-12-09T12:0${i}:00Z`, company: 'c', stream: 'security', actor: { kind: 'employee', id: 'E-0001' }, action: 'auth.signInFailed', category: 'auth', outcome: 'failed', source: { app: 'me' }, subjects: [{ kind: 'person', id: 'E-0001', employeeId: 'E-0001' }] })),
    ]);
    const watch = newAlertWatch();
    const drafts = alertsFor(lines, watch, { ...ctx, roundRunning: (at) => at.startsWith('2026-12-09T11') });
    expect(drafts.map((d) => d.alert!.rule).sort()).toEqual(['bulkViewing', 'configDuringRound', 'failedSignIns', 'offHoursExport', 'ownFile', 'roleChange']);
    expect(drafts.every((d) => d.stream === 'security' && d.action === 'alert.raised' && d.actor.id === 'system:alerts')).toBe(true);
    expect(drafts.find((d) => d.alert!.rule === 'bulkViewing')!.alert).toMatchObject({ actorId: 'desk-hr', params: { people: 50, minutes: 60 } });
    // The 51st person in the same hour raises nothing new.
    expect(alertsFor(await chained([read('2026-12-09T09:58:00Z', 'desk-hr', 'E-3000')]), watch, ctx)).toEqual([]);
    // Settings switch a rule off.
    expect(alertsFor(lines, newAlertWatch(), { ...ctx, config: { timezone: 'Europe/Zurich', audit: { alerts: { offHoursExport: { on: false } } } } }).some((d) => d.alert!.rule === 'offHoursExport')).toBe(false);
    expect(offHours('2026-12-12T10:00:00Z', { on: true })).toBe(true); // Saturday
    expect(offHours('2026-12-09T17:59:00Z', { on: true, from: '07:00', to: '19:00' })).toBe(false); // 18:59 Zurich
    // State: closed by its close line.
    const raised = await chained(drafts);
    const close = await chained([{ at: '2026-12-10T08:00:00Z', company: 'c', stream: 'changes', actor: { kind: 'desk', id: 'desk-audit' }, action: 'audit.alert.close', category: 'security', outcome: 'ok', source: { app: 'desk' }, subjects: [{ kind: 'alert', id: raised[0]!.id }], why: { reason: 'Checked with HR' } }]);
    const alerts = alertsOf([...raised, ...close], (id) => (id === 'desk-hr' ? 'Martin Steiner' : undefined));
    const first = alerts.find((a) => a.id === raised[0]!.id)!;
    expect(first).toMatchObject({ state: 'closed', closedBy: 'desk-audit', note: 'Checked with HR' });
    expect(first.text.fallback).toBe('Martin Steiner opened 50 people within 60 minutes');
  });

  it('API: the history raises the late export, the auditor closes it with a note, the close is logged', async () => {
    const api = await openApp(fx, { auditHistory: true });
    const call = client(api);
    const list = await call('GET', '/api/audit/alerts', 'desk-audit');
    expect(list.status).toBe(200);
    const late = (list.body as AuditAlert[]).find((a) => a.rule === 'offHoursExport' && a.actorId === 'desk-hr');
    expect(late).toBeTruthy();
    expect(late!.at).toBe('2026-11-26T21:47:00.000Z');
    expect(late!.text.params).toMatchObject({ actor: 'Martin Steiner', file: 'payroll.csv' });
    // Others may not close it.
    expect((await call('POST', `/api/audit/alerts/${late!.id}/close`, 'desk-mobility', { note: 'x' })).status).toBe(403);
    const closed = await call('POST', `/api/audit/alerts/${late!.id}/close`, 'desk-audit', { note: 'HR closed November late, agreed' });
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ state: 'closed', closedBy: 'desk-audit', note: 'HR closed November late, agreed' });
    expect((await call('POST', `/api/audit/alerts/${late!.id}/close`, 'desk-audit', {})).status).toBe(409);
    expect((await call('POST', '/api/audit/alerts/AUD-S-9999999/close', 'desk-audit', {})).status).toBe(404);
    const open = (await call('GET', '/api/audit/alerts?state=open', 'desk-audit')).body as AuditAlert[];
    expect(open.some((a) => a.id === late!.id)).toBe(false);
    const saved = (api.store.audit as unknown as { saved: AuditEvent[] }).saved;
    expect(saved.find((l) => l.action === 'audit.alert.close')).toMatchObject({ subjects: [{ kind: 'alert', id: late!.id }], why: { reason: 'HR closed November late, agreed' } });
    // The chains still check after the alert lines.
    expect((await call('POST', '/api/audit/verify', 'desk-audit', {})).body.ok).toBe(true);
  });

  it('API: live lines raise alerts (desk users changed)', async () => {
    const api = await openApp(fx);
    const call = client(api);
    const users = (await call('GET', '/api/desk-users', 'desk-mobility')).body;
    const list = Array.isArray(users) ? users : users.users;
    expect((await call('PUT', '/api/desk-users', 'desk-mobility', Array.isArray(users) ? list.map((u: { id: string; role: string }) => (u.id === 'desk-finance' ? { ...u, role: 'hr' } : u)) : { ...users, users: list.map((u: { id: string; role: string }) => (u.id === 'desk-finance' ? { ...u, role: 'hr' } : u)) })).status).toBe(200);
    const alerts = (await call('GET', '/api/audit/alerts', 'desk-audit')).body as AuditAlert[];
    expect(alerts.some((a) => a.rule === 'roleChange' && a.actorId === 'desk-mobility')).toBe(true);
  });

  it('the mock answers the same', async () => {
    const m = createFixtureApi(fx);
    const h = { 'X-Demo-User': 'desk-audit' };
    const list = (await m.handle({ method: 'GET', url: '/api/audit/alerts', headers: h })).body as AuditAlert[];
    const late = list.find((a) => a.rule === 'offHoursExport' && a.actorId === 'desk-hr')!;
    expect(late).toBeTruthy();
    const closed = await m.handle({ method: 'POST', url: `/api/audit/alerts/${late.id}/close`, headers: h, body: { note: 'ok' } });
    expect(closed.status).toBe(200);
    expect((await m.handle({ method: 'POST', url: `/api/audit/alerts/${late.id}/close`, headers: h, body: {} })).status).toBe(409);
  });
});

describe('audit A5: health proof reason (Q11)', () => {
  it('a proof of a person with no open request needs a reason, kept in the log', async () => {
    const api = await openApp(fx);
    const call = client(api);
    const send = (url: string, headers: Record<string, string> = {}) => api.app.request(url, { headers: { 'X-Demo-User': 'desk-mobility', ...headers } });
    const open = new Set(['submitted', 'needsCheck', 'waitlisted']);
    const withProof = fx.seed.requests.filter((r) => r.proofs.length);
    const quiet = withProof.find((r) => !fx.seed.requests.some((x) => x.employeeId === r.employeeId && (open.has(x.status) || (x.appeal && !x.appeal.outcome))))!;
    const busy = withProof.find((r) => open.has(r.status))!;
    const url = (id: string) => call('GET', `/api/requests/${id}`, 'desk-mobility').then((x) => x.body.request.proofs[0].fileUrl as string);
    expect((await send(await url(busy.id))).status).toBe(200);
    const q = await url(quiet.id);
    const no = await send(q);
    expect(no.status).toBe(400);
    expect((await no.json()).error).toBe('reasonRequired');
    expect((await send(q, { 'X-Audit-Reason': encodeURIComponent('Contrôle annuel') })).status).toBe(200);
    expect((await send(`${q}?reason=Spot%20check`)).status).toBe(200);
    // The owner opens their own file freely.
    expect((await api.app.request(q, { headers: { 'X-Demo-User': quiet.employeeId } })).status).toBe(200);
    const saved = (api.store.audit as unknown as { saved: AuditEvent[] }).saved.filter((l) => l.action === 'file.open');
    expect(saved.map((l) => l.why?.reason).filter(Boolean)).toEqual(['Contrôle annuel', 'Spot check']);
  });
});
