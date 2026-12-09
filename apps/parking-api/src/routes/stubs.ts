/**
 * Routes whose real handler comes with a later task: writes answer 501 naming the task (see
 * PENDING_ROUTES in the contract). app.ts spreads these first, so a real handler elsewhere
 * replaces the stub; delete the entry (here and in PENDING_ROUTES) once replaced.
 */
import { PENDING_ROUTES } from '@pareto/parking/contract';
import { HttpError } from '../service.js';
import type { Handlers } from './router.js';

function pending(key: keyof typeof PENDING_ROUTES): never {
  throw new HttpError(501, 'notImplemented', `${key} comes with ${PENDING_ROUTES[key] ?? 'a later task'}`);
}

export const stubRoutes: Handlers = {
  'POST /api/me/quota-increase': ({ svc, who }) => (svc.employeeOf(who), pending('POST /api/me/quota-increase')),
};
