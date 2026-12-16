/**
 * A6: a few weeks of audit lines for the demo, so the audit screens (A4) open on something.
 *
 * Two kinds of lines, both marked `ctx.session = 'demo-history'`:
 * - lines rebuilt from what the seed already records (requests made, appeals, round results,
 *   grant changes, logged calls, payroll closes): `source.app = 'import'`, the action and the
 *   person as the record says; no field diffs beyond the status the record gives;
 * - a handful of reads, exports and one refusal that tell the persona stories (the desk opening
 *   Anne's medical certificate, HR exporting payroll after each close, a viewer trying to decide).
 *
 * Pure: the API imports them once into an empty log (apps/parking-api/src/app.ts), the mock
 * builds the same lines (A4).
 */
import type { CompanyFile, SeedFile } from '../fixtures.js';
import type { DeskUser, EmployeeId, IsoDateTime, ParkingRequest } from '../types.js';
import { auditRead, auditRefusal, systemActor, type AuditActor, type AuditChange, type AuditDraft, type AuditSubject } from './audit.js';

export const DEMO_HISTORY_SESSION = 'demo-history';

/** Lines from this day on (the 2027 rounds opened 1 Oct). */
export const DEMO_HISTORY_FROM = '2026-10-01';

const utc = (at: string): IsoDateTime => new Date(at).toISOString();
const plus = (at: string, minutes: number): IsoDateTime => new Date(new Date(at).getTime() + minutes * 60_000).toISOString();

export interface DemoHistoryInput {
  company: CompanyFile;
  seed: SeedFile;
  /** The demo's "now": nothing at or after it. */
  until: IsoDateTime;
  from?: string;
}

/** Every line, oldest first; a parent's follow-ups carry `cause: -1` (the chain gives the parent's seq). */
export function demoAuditHistory(i: DemoHistoryInput): AuditDraft[] {
  const company = i.company.company.id;
  const from = new Date(`${i.from ?? DEMO_HISTORY_FROM}T00:00:00+01:00`).getTime();
  const until = new Date(i.until).getTime();
  const inWindow = (at: string | undefined) => !!at && new Date(at).getTime() >= from && new Date(at).getTime() < until;
  const desk = new Map<string, DeskUser>(i.company.deskUsers.map((u) => [u.id, u]));
  const ctx = { session: DEMO_HISTORY_SESSION };
  const actor = (by: string): AuditActor => {
    if (by === 'system') return systemActor('clock');
    const u = desk.get(by);
    if (u) return { kind: 'desk', id: u.id, role: u.role };
    return { kind: 'employee', id: by };
  };
  const person = (id: EmployeeId): AuditSubject => ({ kind: 'person', id, employeeId: id });
  const out: { at: number; order: number; lines: AuditDraft[] }[] = [];
  let order = 0;
  const push = (lines: AuditDraft[]) => {
    if (lines.length) out.push({ at: new Date(lines[0]!.at).getTime(), order: order++, lines });
  };
  const write = (w: { at: string; by: string; action: string; category: AuditDraft['category']; route?: AuditDraft['source']['route']; subjects: AuditSubject[]; changes?: AuditChange[]; reason?: string; count?: number; sensitive?: AuditDraft['sensitive'] }): AuditDraft => {
    const d: AuditDraft = {
      at: utc(w.at),
      appAt: utc(w.at),
      company,
      stream: 'changes',
      actor: actor(w.by),
      action: w.action,
      category: w.category,
      outcome: 'ok',
      source: { app: 'import', ...(w.route ? { route: w.route } : {}) },
      subjects: w.subjects,
      ctx,
    };
    if (w.changes?.length) d.changes = w.changes;
    if (w.reason) d.why = { reason: w.reason };
    if (w.count !== undefined) d.count = w.count;
    if (w.sensitive?.length) d.sensitive = w.sensitive;
    return d;
  };
  const read = (r: Omit<Parameters<typeof auditRead>[0], 'company' | 'actor' | 'at' | 'ctx'> & { at: string; by: string }): AuditDraft | null => {
    const { by, at, ...rest } = r;
    const d = auditRead({ ...rest, at: utc(at), company, actor: actor(by), ctx });
    if (d) d.appAt = d.at;
    return d;
  };

  // Requests: made and appealed by employees; round results grouped per publish.
  const results = new Map<string, { at: string; roundId?: string; items: { r: ParkingRequest; status?: string }[] }>();
  for (const r of i.seed.requests) {
    const subjects = (): AuditSubject[] => [{ kind: 'request', id: r.id, employeeId: r.employeeId }, person(r.employeeId)];
    for (const e of r.history) {
      if (!inWindow(e.at)) continue;
      if (e.kind === 'created' && e.by === r.employeeId) {
        push([write({ at: e.at, by: e.by, action: 'request.create', category: 'change', route: 'POST /api/me/requests', subjects: subjects(), changes: [{ coll: 'requests', id: r.id, op: 'create' }] })]);
      } else if (e.kind === 'appealed') {
        push([write({ at: e.at, by: e.by, action: 'request.appeal', category: 'change', route: 'POST /api/me/requests/:id/appeal', subjects: subjects(), changes: [{ coll: 'requests', id: r.id, op: 'update', diff: [{ path: '/status', to: e.status ?? 'appealed' }] }], ...(e.text ? { reason: e.text } : {}) })]);
      } else if (e.kind === 'decided' && e.by === 'system') {
        const key = `${e.at}|${r.roundId ?? ''}`;
        const g = results.get(key) ?? { at: e.at, ...(r.roundId ? { roundId: r.roundId } : {}), items: [] };
        g.items.push({ r, ...(e.status ? { status: e.status } : {}) });
        results.set(key, g);
      } else if (e.by === 'system' && (e.kind === 'cancelled' || e.kind === 'placed' || e.kind === 'note')) {
        push([write({ at: e.at, by: 'system', action: `request.${e.kind}`, category: 'system', subjects: subjects(), changes: [{ coll: 'requests', id: r.id, op: 'update', ...(e.status ? { diff: [{ path: '/status', to: e.status }] } : {}) }] })]);
      }
    }
  }
  for (const g of results.values()) {
    push([
      write({
        at: g.at,
        by: 'system',
        action: 'round.publish',
        category: 'decision',
        route: 'POST /api/rounds/:id/publish',
        subjects: [...(g.roundId ? [{ kind: 'round' as const, id: g.roundId }] : []), ...g.items.map(({ r }) => ({ kind: 'request' as const, id: r.id, employeeId: r.employeeId }))],
        changes: g.items.map(({ r, status }) => ({ coll: 'requests', id: r.id, op: 'update' as const, ...(status ? { diff: [{ path: '/status', to: status }] } : {}) })),
        count: g.items.length,
      }),
    ]);
  }

  // Grant changes after they were given.
  for (const gr of i.seed.grants) {
    for (const c of gr.changes ?? []) {
      if (!inWindow(c.at)) continue;
      push([
        write({
          at: c.at,
          by: c.by,
          action: `grant.${c.action}`,
          category: 'decision',
          route: 'POST /api/grants/:id/actions',
          subjects: [{ kind: 'grant', id: gr.id, employeeId: gr.employeeId }, person(gr.employeeId)],
          changes: [{ coll: 'grants', id: gr.id, op: 'update', ...(c.before ? { diff: Object.entries(c.before).map(([k, v]) => ({ path: `/${k}`, from: v })) } : {}) }],
        }),
      ]);
    }
  }

  // Calls and e-mails the desk logged: the person page opened first, the file opened after.
  for (const c of i.seed.contacts ?? []) {
    if (!inWindow(c.loggedAt)) continue;
    const before = read({ at: plus(c.loggedAt, -3), by: c.by, route: 'GET /api/desk/people/:id', params: { id: c.employeeId } });
    if (before) push([before]);
    const files = c.files ?? [];
    push([
      write({
        at: c.loggedAt,
        by: c.by,
        action: 'contact.log',
        category: 'change',
        route: 'POST /api/desk/contacts',
        subjects: [{ kind: 'contact', id: c.id, employeeId: c.employeeId }, person(c.employeeId), ...files.map((f) => ({ kind: 'file' as const, id: f.id, employeeId: c.employeeId }))],
        changes: [{ coll: 'contacts', id: c.id, op: 'create' }],
      }),
    ]);
    for (const f of files) {
      const opened: AuditDraft = {
        at: plus(c.loggedAt, 4),
        appAt: plus(c.loggedAt, 4),
        company,
        stream: 'access',
        actor: actor(c.by),
        action: 'file.open',
        category: 'access',
        outcome: 'ok',
        source: { app: 'desk' },
        subjects: [{ kind: 'file', id: f.id, employeeId: c.employeeId }, person(c.employeeId)],
        sensitive: ['health'],
        file: { name: f.fileName },
        ctx,
      };
      if (new Date(opened.at).getTime() < until) push([opened]);
    }
  }

  // Payroll: HR closes the month, then takes the file.
  for (const m of i.seed.payrollMonths ?? []) {
    if (m.status !== 'closed' || !inWindow(m.closedAt) || !m.closedBy) continue;
    push([
      write({
        at: m.closedAt!,
        by: m.closedBy,
        action: 'payroll.close',
        category: 'money',
        route: 'POST /api/payroll/:month/close',
        subjects: [{ kind: 'payrollMonth', id: m.month }],
        changes: [{ coll: 'payrollMonths', id: m.month, op: 'update', diff: [{ path: '/status', from: 'open', to: 'closed' }] }],
        ...(m.frozen ? { count: m.frozen.lines } : {}),
      }),
    ]);
    const people = new Set((m.lines ?? []).map((l) => l.employeeId).filter(Boolean)).size;
    const exp = read({ at: plus(m.closedAt!, 6), by: m.closedBy, route: 'GET /api/exports/payroll.xlsx', query: { month: m.month, layout: 'abacus' }, file: { name: 'payroll.xlsx', filters: { month: m.month, layout: 'abacus' }, ...(m.lines ? { rows: m.lines.length } : {}), ...(people ? { people } : {}) } });
    if (exp && new Date(exp.at).getTime() < until) push([exp]);
  }

  // Persona stories: a few reads and one refusal (dates fixed in demo time, Europe/Zurich).
  const story: (AuditDraft | null)[] = [];
  const has = (id: string) => i.seed.requests.some((r) => r.employeeId === id) || (i.seed.contacts ?? []).some((c) => c.employeeId === id);
  const appealOf = i.seed.requests.find((r) => r.employeeId === 'E-0004' && r.history.some((e) => e.kind === 'appealed'));
  if (appealOf) {
    const at = appealOf.history.find((e) => e.kind === 'appealed')!.at;
    story.push(read({ at: plus(at, 18 * 60), by: 'desk-mobility', route: 'GET /api/desk/people/:id', params: { id: 'E-0004' } }));
    story.push(read({ at: plus(at, 18 * 60 + 2), by: 'desk-mobility', route: 'GET /api/requests/:id', params: { id: appealOf.id }, people: ['E-0004'] }));
  }
  if (has('E-0002')) story.push(read({ at: '2026-12-07T10:20:00+01:00', by: 'desk-mobility', route: 'GET /api/me', viewAs: 'E-0002' }));
  if (has('E-0001')) story.push(read({ at: '2026-12-08T08:05:00+01:00', by: 'desk-reception', route: 'GET /api/desk/people/:id', params: { id: 'E-0001' } }));
  story.push(read({ at: '2026-12-01T16:40:00+01:00', by: 'desk-mobility', route: 'GET /api/exports/scope3.xlsx', query: { year: '2026' }, file: { name: 'scope3.xlsx', filters: { year: '2026' } } }));
  story.push(read({ at: '2026-12-04T11:15:00+01:00', by: 'desk-finance', route: 'GET /api/exports/payroll.csv', query: { month: '2026-11' }, file: { name: 'payroll.csv', filters: { month: '2026-11' } } }));
  // A5: one export late in the evening, for the auditor's alerts (offHoursExport).
  story.push(read({ at: '2026-11-26T22:47:00+01:00', by: 'desk-hr', route: 'GET /api/exports/payroll.csv', query: { month: '2026-10' }, file: { name: 'payroll.csv', filters: { month: '2026-10' } } }));
  if (desk.has('desk-viewer')) {
    const refused = auditRefusal({ at: utc('2026-12-03T14:05:00+01:00'), company, actor: actor('desk-viewer'), route: 'POST /api/desk/decide', status: 403, code: 'readOnly', ctx });
    refused.appAt = refused.at;
    story.push(refused);
  }
  for (const d of story) if (d && inWindow(d.at)) push([d]);

  out.sort((a, b) => a.at - b.at || a.order - b.order);
  return out.flatMap((g) => g.lines);
}
