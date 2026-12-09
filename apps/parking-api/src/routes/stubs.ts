/**
 * Placeholders for the routes the T0 contract added, so every contract route answers. Each
 * wave B/C task writes the real handler in its own routes file; app.ts spreads these first, so a
 * handler there replaces the one here without touching this file. Delete an entry once replaced.
 *
 *   T7 setup.ts     POST /api/offers/:id/versions
 *   T8 me/desk      address changes
 */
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
};
