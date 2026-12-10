/** Closures with dates (P6, M7): list, impact, save or apply, change, cancel. Rules in `@pareto/parking/contract` (closures.ts), shared with mock mode. */
import { ClosureError, closureOps, type ClosureStore } from '@pareto/parking/contract';
import { HttpError, type Service } from '../service.js';
import { isWorkingDay } from '../util.js';
import type { Handlers } from './router.js';
import { notifyEmployee } from '../notify.js';

function ops(svc: Service) {
  const store: ClosureStore = {
    ctx: () => svc.ctx(),
    all: () => svc.db.all('closures'),
    get: (id) => svc.db.get('closures', id),
    put: (c) => void svc.db.put('closures', c),
    putBooking: (b) => void svc.db.put('bookings', b),
    notify: (n) => void notifyEmployee(svc, n),
    newId: (p) => svc.db.nextId(p),
    now: () => svc.now,
    today: () => svc.today(),
    nameOf: (id) => {
      const e = svc.db.get('employees', id);
      return e ? svc.nameOf(e) : id;
    },
    carParkName: (id) => svc.db.get('carParks', id)?.name ?? id,
    isWorkingDay: (d) => isWorkingDay(d, svc.holidays),
    rounds: () => svc.db.all('rounds'),
  };
  return closureOps(store);
}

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
