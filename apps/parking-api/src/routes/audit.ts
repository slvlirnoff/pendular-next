/**
 * A2: the audit log's chain routes. `GET /api/audit/status` seals the finished days not sealed yet
 * and gives the last check per chain; `POST /api/audit/verify` walks every chain now. The auditor
 * calls them (role rules in the contract: area `audit`). A4: the search (A20), the person Audit
 * tab, History tabs (anyone whose role shows the item's kind) and the export. Alerts come with A5.
 * Reading or exporting the log is itself logged (app.ts logRead, AUDIT_READS).
 */
import {
  AUDIT_STREAM_LIST,
  auditExportOf,
  auditExportProblem,
  auditHistoryOf,
  auditPageOf,
  auditPersonOf,
  auditQueryOf,
  canSeeHistory,
  historySubjects,
  mergeLines,
  retentionMonths,
  type AuditEvent,
  type AuditNames,
  type AuditSubjectKind,
} from '@pareto/parking/contract';
import type { Handlers } from './router.js';
import { HttpError, type Service } from '../service.js';

const ALL = 1_000_000;

const namesOf = (svc: Service): AuditNames => ({
  desk: (id) => svc.db.meta.deskUsers.find((u) => u.id === id)?.name,
  person: (id) => {
    const e = svc.db.get('employees', id);
    return e ? svc.nameOf(e) : undefined;
  },
});

const logOf = (svc: Service) => {
  if (!svc.auditLog) throw new HttpError(503, 'noAuditLog', 'The audit log is not running');
  return svc.auditLog;
};

const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);

export const auditRoutes: Handlers = {
  'GET /api/audit/status': async ({ svc, who }) => {
    svc.deskRead(who);
    const log = logOf(svc);
    // The nightly jobs, done when asked too (the demo has no scheduler): A5 retention, then the
    // seal of finished days.
    await log.purgeDue(svc.db.meta.company.id, svc.config);
    await log.sealDue(svc.db.meta.company.id);
    return log.status(svc.db.meta.company.id);
  },

  'POST /api/audit/verify': async ({ svc, who, body }) => {
    svc.deskRead(who);
    const from = body?.from;
    const to = body?.to;
    if ((from !== undefined && !isDay(from)) || (to !== undefined && !isDay(to))) throw new HttpError(400, 'badRequest', 'from and to are days, yyyy-mm-dd');
    return logOf(svc).verify(svc.db.meta.company.id, from, to);
  },

  'GET /api/audit': async ({ svc, who, query }) => {
    svc.deskRead(who);
    const log = logOf(svc);
    const company = svc.db.meta.company.id;
    const q = auditQueryOf(Object.fromEntries(query.entries()));
    await log.flush();
    const found = await log.store.find(company, q);
    return auditPageOf(found, q, namesOf(svc), await log.status(company));
  },

  'GET /api/audit/people/:id': async ({ svc, who, params }) => {
    svc.deskRead(who);
    const e = svc.employee(params.id);
    const log = logOf(svc);
    await log.flush();
    const found = await log.store.find(svc.db.meta.company.id, { person: e.id, limit: ALL });
    return auditPersonOf(e.id, svc.nameOf(e), found, namesOf(svc), retentionMonths('access', svc.config));
  },

  'GET /api/audit/history/:kind/:id': async ({ svc, who, params }) => {
    svc.deskRead(who);
    const kind = params.kind as AuditSubjectKind;
    if (who.kind === 'desk' && !canSeeHistory(who.user.role, kind)) throw new HttpError(403, 'notForRole', `Not for the ${who.user.role} role: history of ${kind}`);
    const log = logOf(svc);
    await log.flush();
    // R2 (A-10): a request with its grants, a grant with its request.
    const items = historySubjects(kind, params.id, {
      requestOfGrant: (id) => svc.db.get('grants', id)?.requestId,
      grantsOfRequest: (id) => svc.db.all('grants').filter((g) => g.requestId === id).map((g) => g.id),
    });
    const found = mergeLines(await Promise.all(items.map((subject) => log.store.find(svc.db.meta.company.id, { streams: ['changes'], subject, limit: ALL }))));
    return auditHistoryOf(kind, params.id, found, namesOf(svc));
  },

  'GET /api/audit/alerts': async ({ svc, who, query }) => {
    svc.deskRead(who);
    const state = query.get('state');
    const all = await logOf(svc).alerts(svc.db.meta.company.id, (id) => namesOf(svc).desk(id) ?? namesOf(svc).person(id));
    return state === 'open' || state === 'closed' ? all.filter((a) => a.state === state) : all;
  },

  'POST /api/audit/alerts/:id/close': async ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'audit');
    const alert = (await logOf(svc).alerts(svc.db.meta.company.id)).find((a) => a.id === params.id);
    if (!alert) throw new HttpError(404, 'notFound', `alert ${params.id}`);
    if (alert.state === 'closed') throw new HttpError(409, 'alreadyClosed', 'This alert is already closed');
    const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 2000) : undefined;
    // Nothing else changes: the write's own audit line (audit.alert.close, the alert as subject, the note as reason) closes it.
    return { ...alert, state: 'closed' as const, closedBy: by, closedAt: svc.now, ...(note ? { note } : {}) };
  },

  'POST /api/audit/people/:id/erase': async ({ svc, who, params }) => {
    svc.deskWrite(who, 'audit');
    // Q11: the reason (body or X-Audit-Reason) is checked before every desk write (reasonRequired).
    // The person need not still be on file: an erased record leaves its id in the log.
    const lines = await logOf(svc).erasePerson(svc.db.meta.company.id, params.id);
    return { employeeId: params.id, lines, at: svc.now };
  },

  'POST /api/audit/export': async ({ svc, who, body }) => {
    svc.deskRead(who);
    const problem = auditExportProblem(body);
    if (problem === 'reason') throw new HttpError(400, 'reasonRequired', 'A reason is required to export the audit log');
    if (problem) throw new HttpError(400, 'badRequest', problem);
    const log = logOf(svc);
    const company = svc.db.meta.company.id;
    await log.flush();
    const streams = body.streams?.length ? body.streams.filter((s) => AUDIT_STREAM_LIST.includes(s)) : AUDIT_STREAM_LIST;
    const found = await log.store.find(company, {
      streams,
      from: body.from,
      to: body.to,
      ...(body.actorId ? { actor: body.actorId } : {}),
      ...(body.employeeId ? { person: body.employeeId } : {}),
      ...(body.subject ? { subject: body.subject } : {}),
      limit: ALL,
    });
    const lines = found.slice(0, ALL);
    const before: { stream: (typeof streams)[number]; seq: number; hash: string }[] = [];
    const seals = [];
    // The line before each start lets the file be checked on its own, but only for a whole slice:
    // filtered by who or whom, the lines are not consecutive, so no starting point is given.
    const whole = !body.actorId && !body.employeeId && !body.subject;
    for (const stream of streams) {
      const first = lines.filter((l) => l.stream === stream).reduce<AuditEvent | null>((m, l) => (!m || l.seq < m.seq ? l : m), null);
      if (first && whole) before.push({ stream, seq: first.seq - 1, hash: first.prev });
      seals.push(...(await log.store.seals(company, stream)));
    }
    // R2 (A-05): names now, for the CSV and XLSX in words.
    const names = namesOf(svc);
    const named: Record<string, string> = {};
    for (const l of lines) {
      const n = l.actor.kind === 'desk' ? names.desk(l.actor.id) : l.actor.kind === 'employee' ? names.person(l.actor.id) : undefined;
      if (n) named[l.actor.id] = n;
      for (const s of l.subjects) if (s.kind === 'deskUser' && !named[s.id]) named[s.id] = names.desk(s.id) ?? s.id;
      for (const p of [...l.subjects.map((x) => x.employeeId), l.onBehalfOf, l.viewAs]) {
        if (p && !named[p]) {
          const pn = names.person(p);
          if (pn) named[p] = pn;
        }
      }
    }
    return { ...auditExportOf(company, body, lines, before, seals), names: named };
  },
};
