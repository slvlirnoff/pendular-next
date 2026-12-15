import { describe, expect, it } from 'vitest';
import {
  AUDIT_GENESIS,
  AUDIT_READS,
  AUDIT_RETENTION,
  AUDIT_WRITES,
  auditFromWrite,
  auditRead,
  auditRefusal,
  auditSystem,
  canonicalJson,
  chainLine,
  diffDocs,
  metaChanges,
  ownFileAllowed,
  readIsSync,
  reasonRequired,
  retentionMonths,
  ROUTES,
  ROLE_ACCESS,
  routeAccess,
  verifyChain,
  type AuditEvent,
} from '../src/contract/index.js';

const at = '2026-12-10T17:12:04.311Z';
const claire = { kind: 'desk' as const, id: 'desk-mobility', role: 'mobilityManager' as const };

describe('audit catalogue', () => {
  it('names every route: a write in AUDIT_WRITES, a read in AUDIT_READS, never both', () => {
    for (const r of ROUTES) {
      const w = AUDIT_WRITES[r.key];
      const rd = AUDIT_READS[r.key];
      expect(!!w !== !!rd, `${r.key}: write ${!!w}, read ${!!rd}`).toBe(true);
      if (r.method === 'GET') expect(rd, r.key).toBeTruthy();
    }
  });

  it('keeps action names unique and dotted', () => {
    const names = Object.values(AUDIT_WRITES).map((x) => x![0]);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[a-z][A-Za-z]*(\.[a-z][A-Za-z]*)+$/);
  });

  it('gives the auditor the audit screens and nothing to decide', () => {
    expect(routeAccess('auditor', 'GET /api/audit').ok).toBe(true);
    expect(routeAccess('auditor', 'POST /api/audit/export').ok).toBe(true);
    expect(routeAccess('auditor', 'POST /api/desk/decide').ok).toBe(false);
    expect(routeAccess('mobilityManager', 'GET /api/audit').ok).toBe(false);
    expect(routeAccess('mobilityManager', 'GET /api/audit/history/:kind/:id').ok).toBe(true);
    expect(routeAccess('reception', 'GET /api/audit/history/:kind/:id').ok).toBe(false);
    expect(ROLE_ACCESS.auditor.write).toEqual(['audit']);
  });
});

describe('audit builders', () => {
  it('diffs fields and appended history lines', () => {
    const before = { id: 'R-1', status: 'submitted', history: [{ kind: 'created' }], period: { from: '2026-12-11' } };
    const after = { id: 'R-1', status: 'granted', history: [{ kind: 'created' }, { kind: 'decided' }], period: { from: '2026-12-11' } };
    expect(diffDocs(before, after)).toEqual([
      { path: '/history', added: [{ kind: 'decided' }] },
      { path: '/status', from: 'submitted', to: 'granted' },
    ]);
    expect(diffDocs(before, before)).toEqual([]);
  });

  it('makes the parent event of a desk decision with subjects, reason and health flag', () => {
    const d = auditFromWrite({
      at,
      company: 'demo-sa',
      actor: claire,
      route: 'POST /api/desk/decide',
      body: { requestIds: ['R-01031'], decision: 'grant', reason: 'Certificate checked, 3 months', contactId: 'C-00031' },
      changes: [
        { coll: 'requests', id: 'R-01031', before: { id: 'R-01031', employeeId: 'E-0010', offerId: 'temporary-medical', status: 'submitted' }, after: { id: 'R-01031', employeeId: 'E-0010', offerId: 'temporary-medical', status: 'granted' } },
        { coll: 'grants', id: 'G-00412', after: { id: 'G-00412', employeeId: 'E-0010', offerId: 'temporary-medical' } },
      ],
      why: { offerVersion: 'temporary-medical@2' },
    });
    expect(d).toMatchObject({
      stream: 'changes',
      action: 'request.decide',
      category: 'decision',
      via: { contactId: 'C-00031' },
      why: { reason: 'Certificate checked, 3 months', offerVersion: 'temporary-medical@2' },
      sensitive: ['health'],
      source: { app: 'desk', route: 'POST /api/desk/decide' },
    });
    expect(d.subjects).toEqual([
      { kind: 'grant', id: 'G-00412', employeeId: 'E-0010' },
      { kind: 'request', id: 'R-01031', employeeId: 'E-0010' },
    ]);
    expect(d.changes).toEqual([
      { coll: 'grants', id: 'G-00412', op: 'create' },
      { coll: 'requests', id: 'R-01031', op: 'update', diff: [{ path: '/status', from: 'submitted', to: 'granted' }] },
    ]);
    expect(d.onBehalfOf).toBeUndefined();
  });

  it('records acting for a person and config changes kept in the meta', () => {
    const d = auditFromWrite({ at, company: 'demo-sa', actor: claire, route: 'POST /api/desk/people/:id/bookings', params: { id: 'E-0004' }, changes: [] });
    expect(d.onBehalfOf).toBe('E-0004');
    const before = { company: { config: { releaseCreditChf: 4 } }, deskUsers: [{ id: 'a', role: 'hr' }], counters: { R: 1 } };
    const after = { company: { config: { releaseCreditChf: 5 } }, deskUsers: [{ id: 'a', role: 'mobilityManager' }], counters: { R: 2 } };
    expect(metaChanges(before, after).map((c) => `${c.coll}:${c.id}`)).toEqual(['meta.company:company', 'meta.deskUsers:a']);
    const cfg = auditFromWrite({ at, company: 'demo-sa', actor: claire, route: 'PUT /api/company/config', body: { reason: 'Board decision' }, changes: [], metaBefore: before, metaAfter: after });
    expect(cfg.category).toBe('config');
    expect(cfg.changes![0]).toEqual({ coll: 'meta.company', id: 'company', op: 'update', diff: [{ path: '/config/releaseCreditChf', from: 4, to: 5 }] });
  });

  it('links system follow-ups to their cause and skips empty ones', () => {
    const s = auditSystem({ at, company: 'demo-sa', job: 'afterWrite', action: 'system.notify', cause: 18431, changes: [{ coll: 'notifications', id: 'N-1', after: { id: 'N-1', employeeId: 'E-0010' } }] });
    expect(s).toMatchObject({ actor: { kind: 'system', job: 'afterWrite' }, cause: 18431, category: 'system', subjects: [{ kind: 'notification', id: 'N-1', employeeId: 'E-0010' }] });
    expect(auditSystem({ at, company: 'demo-sa', job: 'afterWrite', action: 'system.notify', changes: [] })).toBeNull();
  });

  it('logs desk reads of people and exports, not employees reading their own data', () => {
    expect(auditRead({ at, company: 'demo-sa', actor: { kind: 'employee', id: 'E-0001' }, route: 'GET /api/me/home' })).toBeNull();
    expect(auditRead({ at, company: 'demo-sa', actor: claire, route: 'GET /api/offers' })).toBeNull();
    const page = auditRead({ at, company: 'demo-sa', actor: claire, route: 'GET /api/desk/people/:id', params: { id: 'E-0010' } })!;
    expect(page).toMatchObject({ stream: 'access', category: 'access', action: 'read.desk.people', subjects: [{ kind: 'person', id: 'E-0010', employeeId: 'E-0010' }], sensitive: ['address', 'plate'] });
    const list = auditRead({ at, company: 'demo-sa', actor: claire, route: 'GET /api/desk/requests', count: 48 })!;
    expect(list.count).toBe(48);
    const hr = { kind: 'desk' as const, id: 'desk-hr', role: 'hr' as const };
    const exp = auditRead({ at, company: 'demo-sa', actor: hr, route: 'GET /api/exports/payroll.xlsx', query: { month: '2026-11' }, file: { name: 'payroll-2026-11.xlsx', sha256: 'ab', people: 412 } })!;
    expect(exp).toMatchObject({ category: 'export', action: 'export.exports.payroll.xlsx', sensitive: ['payroll'], file: { people: 412 } });
    expect(readIsSync(AUDIT_READS['GET /api/exports/payroll.xlsx']!)).toBe(true);
    expect(readIsSync(AUDIT_READS['GET /api/desk/requests']!)).toBe(false);
    // "Open their app": an /api/me read by a desk user looking at the person's app is logged.
    const view = auditRead({ at, company: 'demo-sa', actor: claire, route: 'GET /api/me/home', viewAs: 'E-0010' })!;
    expect(view).toMatchObject({ viewAs: 'E-0010', source: { app: 'desk' } });
  });

  it('puts refusals on the security stream', () => {
    const r = auditRefusal({ at, company: 'demo-sa', actor: { kind: 'desk', id: 'desk-viewer', role: 'viewer' }, route: 'GET /api/desk/people/:id', params: { id: 'E-0004' }, status: 403, code: 'notForRole' });
    expect(r).toMatchObject({ stream: 'security', outcome: 'refused', source: { status: 403 }, subjects: [{ kind: 'person', id: 'E-0004' }] });
  });
});

describe('audit chain', () => {
  const draft = (n: number) => auditFromWrite({ at, company: 'demo-sa', actor: claire, route: 'PUT /api/desk/notes/:kind/:id', params: { kind: 'person', id: 'E-0001' }, body: { text: `note ${n}` }, changes: [{ coll: 'deskNotes', id: 'person:E-0001', before: { text: `note ${n - 1}` }, after: { text: `note ${n}` } }] });
  const chain = async (n: number) => {
    const out: AuditEvent[] = [];
    for (let i = 1; i <= n; i++) out.push(await chainLine(draft(i), out.at(-1) ?? null));
    return out;
  };

  it('writes canonical JSON whatever the key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, undefined], c: undefined } })).toBe('{"a":{"d":[1,null]},"b":1}');
  });

  it('chains lines and verifies them', async () => {
    const lines = await chain(4);
    expect(lines[0]!.prev).toBe(AUDIT_GENESIS);
    expect(lines[0]!.id).toBe('AUD-C-0000001');
    expect(lines[1]!.prev).toBe(lines[0]!.hash);
    expect(await verifyChain(lines)).toEqual({ ok: true, lines: 4, last: { seq: 4, hash: lines[3]!.hash } });
    expect(await verifyChain(lines.slice(2), { seq: 2, hash: lines[1]!.hash })).toMatchObject({ ok: true, lines: 2 });
  });

  it('catches an edited line, a removed line and a seal that does not match', async () => {
    const lines = await chain(4);
    const edited = lines.map((l) => (l.seq === 2 ? { ...l, why: { reason: 'changed later' } } : l));
    expect(await verifyChain(edited)).toEqual({ ok: false, seq: 2, why: 'hash' });
    expect(await verifyChain([lines[0]!, lines[2]!, lines[3]!])).toEqual({ ok: false, seq: 3, why: 'gap' });
    expect(await verifyChain(lines, undefined, [{ lastSeq: 4, hash: 'f'.repeat(64) }])).toEqual({ ok: false, seq: 4, why: 'seal' });
  });
});

describe('audit rules decided (Q5, Q10, Q11)', () => {
  it('keeps lines per category within the limits', () => {
    expect(retentionMonths('access')).toBe(13);
    expect(retentionMonths('money')).toBe(120);
    expect(retentionMonths('access', { audit: { retentionMonths: { access: 3 } } })).toBe(12);
    expect(retentionMonths('decision', { audit: { retentionMonths: { decision: 84 } } })).toBe(84);
    expect(AUDIT_RETENTION.config).toBe(120);
  });

  it('refuses a desk user deciding on their own file', () => {
    const subjects = [{ kind: 'request' as const, id: 'R-9', employeeId: 'E-0042' }];
    expect(ownFileAllowed('POST /api/desk/decide', { employeeId: 'E-0042' }, subjects)).toBe(false);
    expect(ownFileAllowed('POST /api/desk/decide', { employeeId: 'E-0001' }, subjects)).toBe(true);
    expect(ownFileAllowed('PUT /api/desk/notes/:kind/:id', { employeeId: 'E-0042' }, subjects)).toBe(true);
  });

  it('asks a reason for refusals, early attribution ends, settings, roles and log exports', () => {
    expect(reasonRequired('POST /api/desk/decide', { decision: 'refuse' })).toBe(true);
    expect(reasonRequired('POST /api/desk/decide', { decision: 'grant' })).toBe(false);
    expect(reasonRequired('POST /api/grants/:id/actions', { action: 'end', lastDay: '2027-01-31' })).toBe(true);
    expect(reasonRequired('POST /api/grants/:id/actions', { action: 'end', dryRun: true })).toBe(false);
    expect(reasonRequired('PUT /api/desk-users', {})).toBe(true);
    expect(reasonRequired('POST /api/audit/export', {})).toBe(true);
  });
});
