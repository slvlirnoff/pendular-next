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
