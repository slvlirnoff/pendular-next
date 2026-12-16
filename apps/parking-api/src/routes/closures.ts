/** Closures with dates (P6, M7): list, impact, save or apply, change, cancel. Rules in `@pareto/parking/contract` (closures.ts), shared with mock mode. */
import { ClosureError } from '@pareto/parking/contract';
import { HttpError } from '../service.js';
import type { Handlers } from './router.js';
import { closuresOf } from '../domain/closureStore.js';

const ops = closuresOf;

function run<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof ClosureError) throw new HttpError(e.status, e.code, e.message);
    throw e;
  }
}

export const closureRoutes: Handlers = {
  'GET /api/closures': ({ svc, who, query }) => {
    svc.deskRead(who);
    return ops(svc).list(query.get('carParkId'));
  },
  'POST /api/closures/impact': ({ svc, who, body, query }) => {
    svc.deskRead(who);
    return run(() => ops(svc).impact(body, query.get('id') ?? undefined));
  },
  'POST /api/closures': ({ svc, who, body }) => {
    const by = svc.deskWrite(who);
    return run(() => ops(svc).create(body, by));
  },
  'PUT /api/closures/:id': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    return run(() => ops(svc).update(params.id, body, by));
  },
  'DELETE /api/closures/:id': ({ svc, who, params }) => {
    svc.deskWrite(who);
    return run(() => ops(svc).cancel(params.id));
  },
};
