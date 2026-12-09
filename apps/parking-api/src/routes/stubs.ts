/**
 * Placeholders for the routes the T0 contract added, so every contract route answers. Each
 * wave B/C task writes the real handler in its own routes file; app.ts spreads these first, so a
 * handler there replaces the one here without touching this file. Delete an entry once replaced.
 *
 *   T7 setup.ts     POST /api/offers/:id/versions
 *   T8 me/desk      address changes
 *   X0 (see PENDING_ROUTES in the contract): company config (C1, T16), carpool profiles, matches
 *   and crews (K2, K4), messages on a request (T18), quota increase (C1). Reads answer from the
 *   data (the config is stored on the company since C1); writes answer 501 naming the task.
 */
import { companyConfigOf } from '@pareto/parking';
import { PENDING_ROUTES } from '@pareto/parking/contract';
import { HttpError, notFound } from '../service.js';
import type { Handlers } from './router.js';

const later = (task: string, what: string): never => {
  throw new HttpError(501, 'notImplemented', `${what} comes with ${task}`);
};

export const stubRoutes: Handlers = {
  'POST /api/offers/:id/versions': ({ svc, who }) => (svc.deskWrite(who), later('T7', 'Offer versions')),

  'GET /api/me/address': ({ svc, who }) => (svc.employeeOf(who), []),
  'POST /api/me/address': ({ svc, who }) => (svc.employeeOf(who), later('T8', 'Address changes')),
  'GET /api/desk/address-changes': ({ svc, who }) => (svc.deskRead(who), []),
  'POST /api/desk/address-changes/:id/decide': ({ svc, who, params }) => (svc.deskWrite(who), notFound(`address change ${params.id}`)),

  // X0
  'GET /api/company/config': ({ svc }) => ({ config: companyConfigOf(svc.db.meta.company), source: svc.db.meta.company.config ? 'company' : 'derived' }),
  'PUT /api/company/config': ({ svc, who }) => (svc.deskWrite(who), pending('PUT /api/company/config')),
  'GET /api/me/carpool/profile': ({ svc, who }) => svc.employeeOf(who).carpool ?? null,
  'PUT /api/me/carpool/profile': ({ svc, who }) => (svc.employeeOf(who), pending('PUT /api/me/carpool/profile')),
  'GET /api/me/carpool/matches': ({ svc, who }) => (svc.employeeOf(who), []),
  'GET /api/me/carpool/crew': ({ svc, who }) => (svc.employeeOf(who), null),
  'POST /api/me/carpool/crew/invite': ({ svc, who }) => (svc.employeeOf(who), pending('POST /api/me/carpool/crew/invite')),
  'POST /api/me/carpool/crew/leave': ({ svc, who }) => (svc.employeeOf(who), pending('POST /api/me/carpool/crew/leave')),
  'GET /api/desk/carpool/crews': ({ svc, who }) => (svc.deskRead(who), []),
  'POST /api/desk/carpool/nudge': ({ svc, who }) => (svc.deskWrite(who), pending('POST /api/desk/carpool/nudge')),
  'GET /api/requests/:id/messages': ({ svc, who, params }) => {
    const r = svc.request(params.id);
    svc.selfOrDesk(who, r.employeeId);
    return { requestId: r.id, messages: [], waitingOn: r.waitingOn ?? null, unread: 0 };
  },
  'POST /api/requests/:id/messages': ({ svc, who, params }) => (svc.selfOrDesk(who, svc.request(params.id).employeeId), pending('POST /api/requests/:id/messages')),
  'POST /api/requests/:id/messages/:mid/answer': ({ svc, who, params }) => (svc.selfOrDesk(who, svc.request(params.id).employeeId), pending('POST /api/requests/:id/messages/:mid/answer')),
  'POST /api/requests/:id/messages/read': ({ svc, who, params }) => (svc.selfOrDesk(who, svc.request(params.id).employeeId), pending('POST /api/requests/:id/messages/read')),
  'POST /api/me/quota-increase': ({ svc, who }) => (svc.employeeOf(who), pending('POST /api/me/quota-increase')),
};

function pending(key: keyof typeof PENDING_ROUTES): never {
  return later(PENDING_ROUTES[key] ?? 'a later task', key);
}
