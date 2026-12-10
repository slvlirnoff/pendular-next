/**
 * A2: the audit log's chain routes. `GET /api/audit/status` seals the finished days not sealed yet
 * and gives the last check per chain; `POST /api/audit/verify` walks every chain now. The auditor
 * calls them (role rules in the contract: area `audit`). The search, person and history routes
 * come with A4, the alerts with A5.
 */
import type { Handlers } from './router.js';
import { HttpError, type Service } from '../service.js';

const logOf = (svc: Service) => {
  if (!svc.auditLog) throw new HttpError(503, 'noAuditLog', 'The audit log is not running');
  return svc.auditLog;
};

const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);

export const auditRoutes: Handlers = {
  'GET /api/audit/status': async ({ svc, who }) => {
    svc.deskRead(who);
    const log = logOf(svc);
    // The nightly seal, done when asked too (the demo has no scheduler): finished days only.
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
};
