/**
 * Driver-led carpool (K2) on the API's state. The rules and the route logic are shared with the
 * fixture API (`@pareto/parking/contract` `carpoolOps`, engine `runCarpool`); this file only gives
 * them the API's state.
 */
import { companyConfigOf } from '@pareto/parking';
import { carpoolOps, type CarpoolOps } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { HttpError, type Service } from '../service.js';

export { REMIND_EVERY_H } from '@pareto/parking/contract';

export function carpool(svc: Service): CarpoolOps {
  return carpoolOps({
    get now() {
      return svc.now;
    },
    get today() {
      return svc.today();
    },
    get config() {
      return companyConfigOf(svc.db.meta.company);
    },
    employees: () => svc.db.all('employees'),
    employee: (id) => svc.db.get('employees', id),
    putEmployee: (e) => void svc.db.put('employees', e),
    commuteOf: (id) => {
      const e = svc.db.get('employees', id);
      return e ? svc.commuteOf(e) : null;
    },
    crews: () => svc.db.all('crews'),
    putCrew: (c) => void svc.db.put('crews', c),
    newCrewId: () => svc.db.nextId('CREW-W'),
    request: (id) => svc.db.get('requests', id),
    putRequest: (r) => void svc.db.put('requests', r),
    grants: () => svc.db.all('grants'),
    putGrant: (g) => void svc.db.put('grants', g),
    offers: () => svc.db.all('offers'),
    inOpenRound: (r) => {
      const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
      return !!round && round.status !== 'published';
    },
    ctx: (rs) => svc.ctx(rs),
    apply: (res, by) => svc.apply(res, by),
    fail: (status, code, message) => {
      throw new HttpError(status, code, message);
    },
  });
}

/** Invited passengers who have not answered. */
export function pendingPassengers(svc: Service, r: ParkingRequest) {
  const crew = r.crewId ? svc.db.get('crews', r.crewId) : undefined;
  return (crew?.passengers ?? []).filter((p) => p.state === 'invited');
}
