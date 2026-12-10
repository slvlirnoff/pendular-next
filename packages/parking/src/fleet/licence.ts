/**
 * F0: the rule field `drivingLicence` (pool vehicles' `bookableBy`): the desk has seen a driving
 * licence, not expired on `on` when a date is given. No licence check service in the demo.
 */
import type { Employee, IsoDate } from '../types.js';

export function licenceValid(e: Pick<Employee, 'licence'>, on?: IsoDate): boolean {
  const l = e.licence;
  if (!l || !l.categories.length) return false;
  return !on || !l.expiresOn || l.expiresOn >= on;
}

/** Why a licence does not count on `on`: none seen by the desk, or seen but ended before that day. Null = valid. */
export function licenceProblem(e: Pick<Employee, 'licence'>, on?: IsoDate): null | 'none' | 'expired' {
  if (licenceValid(e, on)) return null;
  return e.licence?.categories.length ? 'expired' : 'none';
}
