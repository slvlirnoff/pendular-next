/**
 * Travel claims (F7, E10 and A17): my claims and pass, the desk's trips and claims, decisions.
 * Rules in `@pareto/parking/contract` (claims.ts), shared with mock mode.
 */
import { ClaimError, claimOps, type ClaimStore } from '@pareto/parking/contract';
import type { ExpenseClaim } from '@pareto/parking/types';
import { HttpError, type Service } from '../service.js';
import { notifyEmployee } from '../notify.js';
import { fileUrl } from './files.js';
import type { Handlers } from './router.js';

export function claimStore(svc: Service): ClaimStore {
  return {
    config: () => svc.config,
    today: () => svc.today(),
    now: () => svc.now,
    claims: () => svc.db.all('expenseClaims'),
    putClaim: (c) => void svc.db.put('expenseClaims', c),
    trips: () => svc.db.all('businessTrips'),
    putTrip: (t) => void svc.db.put('businessTrips', t),
    employee: (id) => svc.db.get('employees', id),
    putPass: (id, pass) => {
      const e = svc.employee(id);
      svc.db.put('employees', { ...e, ptPass: pass });
    },
    who: (id) => {
      const e = svc.db.get('employees', id);
      return { id, name: e ? svc.nameOf(e) : id, department: e?.department ?? '' };
    },
    vehicles: () => svc.db.all('fleetVehicles'),
    damage: () => svc.db.all('damageReports'),
    fleetBooking: (id) => svc.db.get('fleetBookings', id),
    putFleetBooking: (b) => void svc.db.put('fleetBookings', b),
    payrollMonths: () => svc.db.all('payrollMonths'),
    receiptUrl: (c: ExpenseClaim) => (c.receipt ? fileUrl(c.receipt) : undefined),
    notify: (n) => void notifyEmployee(svc, n),
    newId: (p) => svc.db.nextId(p),
    deskName: (id) => svc.db.meta.deskUsers.find((u) => u.id === id)?.name,
    site: (id) => svc.db.meta.sites.find((x) => x.id === id),
  };
}

const ops = (svc: Service) => claimOps(claimStore(svc));

function run<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof ClaimError) throw new HttpError(e.status, e.code, e.message);
    throw e;
  }
}

export const claimRoutes: Handlers = {
  'GET /api/me/claims': ({ svc, who }) => ops(svc).mine(svc.employeeOf(who).id),
  'POST /api/me/claims': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    return run(() => ops(svc).send(e.id, body));
  },
  'POST /api/me/claims/:id/answer': ({ svc, who, params, body }) => {
    const e = svc.employeeOf(who);
    return run(() => ops(svc).answer(e.id, params.id!, body));
  },
  'PUT /api/me/pt-pass': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    return run(() => ops(svc).setPass(e.id, body));
  },
  'GET /api/travel/inbox': ({ svc, who, query }) => {
    svc.deskRead(who);
    return ops(svc).inbox(query.get('month'));
  },
  'GET /api/travel/claims': ({ svc, who, query }) => {
    svc.deskRead(who);
    return ops(svc).list({ month: query.get('month'), status: query.get('status'), employeeId: query.get('employeeId') });
  },
  'POST /api/travel/claims/:id/decide': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'travel');
    return run(() => ops(svc).decide(params.id!, body, by));
  },
  'GET /api/travel/trips': ({ svc, who, query }) => {
    svc.deskRead(who);
    return ops(svc).tripList({ view: query.get('view'), month: query.get('month'), employeeId: query.get('employeeId') });
  },
  'GET /api/travel/trips/:id': ({ svc, who, params }) => {
    svc.deskRead(who);
    return run(() => ops(svc).tripView(params.id!));
  },
  'POST /api/travel/trips/:id/decide': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'travel');
    return run(() => ops(svc).decideTrip(params.id!, body, by));
  },
};
