/** The P6 closure rules (`@pareto/parking/contract` closures.ts) over the API's store: used by the routes and the clock. */
import { closureOps, type ClosureStore } from '@pareto/parking/contract';
import type { Service } from '../service.js';
import { isWorkingDay } from '../util.js';
import { notifyEmployee } from '../notify.js';

export function closuresOf(svc: Service) {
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
