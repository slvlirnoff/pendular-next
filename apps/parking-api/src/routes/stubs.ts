/**
 * Routes whose real handler comes with a later task (see PENDING_ROUTES in the contract). GETs
 * answer the empty view of `PENDING_GETS` (contract/daily.ts); writes check who calls, then answer
 * 501 naming the task. app.ts spreads these first, so a real handler elsewhere replaces the stub;
 * delete the entry in PENDING_ROUTES (and PENDING_GETS for a GET) once replaced.
 */
import { PENDING_GET_NEEDS, PENDING_GETS, PENDING_ROUTES, type PendingCtx, type PendingGetKey, type RouteKey } from '@pareto/parking/contract';
import { HttpError, type Service, type Who } from '../service.js';
import type { Call, Handlers } from './router.js';

function pending(key: RouteKey): never {
  throw new HttpError(501, 'notImplemented', `${key} comes with ${PENDING_ROUTES[key] ?? 'a later task'}`);
}

function pendingGet(key: PendingGetKey, c: Call<RouteKey>): unknown {
  const need = PENDING_GET_NEEDS[key]!;
  const params = (c.params ?? {}) as Record<string, string>;
  const ctx: PendingCtx = { params, query: c.query, today: c.svc.today(), deskUsers: c.svc.db.meta.deskUsers };
  if (need.who === 'desk') c.svc.deskRead(c.who);
  if (need.employee === 'caller') ctx.employee = c.svc.employeeOf(c.who);
  if (need.employee === 'param') ctx.employee = c.svc.employee(params.id!);
  if (need.grant) {
    const g = c.svc.db.get('grants', params.id!);
    if (!g) throw new HttpError(404, 'notFound', `attribution ${params.id}`);
    ctx.grant = g;
    ctx.employee = c.svc.employee(g.employeeId);
  }
  if (ctx.employee) ctx.siteName = c.svc.db.meta.sites.find((s) => s.id === ctx.employee!.siteId)?.name;
  const out = PENDING_GETS[key]!(ctx);
  // F0: a pending GET of one thing by id (a trip, a booking, a vehicle) has nothing to show yet.
  if (out === null) throw new HttpError(404, 'notFound', `${key} comes with ${PENDING_ROUTES[key] ?? 'a later task'}`);
  return out;
}

/** A pending write: an employee route needs an employee, a desk route a desk user who may write. */
function pendingWrite(key: RouteKey, svc: Service, who: Who): never {
  const path = key.split(' ')[1]!;
  if (path.startsWith('/api/me/')) svc.employeeOf(who);
  else svc.deskWrite(who);
  return pending(key);
}

export const stubRoutes: Handlers = Object.fromEntries(
  (Object.keys(PENDING_ROUTES) as RouteKey[]).map((key) => [
    key,
    key.startsWith('GET ') ? (c: Call<RouteKey>) => pendingGet(key as PendingGetKey, c) : ({ svc, who }: Call<RouteKey>) => pendingWrite(key, svc, who),
  ]),
) as Handlers;
