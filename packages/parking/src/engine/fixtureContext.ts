/**
 * A ProcessContext built from the demo data (data/demo/ shapes), for tests, mock mode and the
 * parking API's memory store. Pure: give it the loaded files.
 */
import type { CommuteRecord, CommutesFile, CompanyFile, EmployeesFile, SeedFile } from '../fixtures.js';
import type { Employee, EmployeeId, IsoDate, IsoDateTime } from '../types.js';
import { companyConfigOf, withPlaceSlots } from '../config.js';
import { activeOn } from './common.js';
import type { ProcessContext, RuleSubject } from './context.js';
import { dateOf } from './dates.js';
import { subjectFor } from './rules.js';

export interface FixtureState {
  company: CompanyFile;
  employees: EmployeesFile;
  commutes: CommutesFile;
  seed: Pick<SeedFile, 'grants' | 'bookings' | 'releases'>;
}

/**
 * The context at `now`: settings, offers, pools and exclusivity groups from company.json; grants,
 * bookings and releases from the seed (or the store); subjects from employees and commutes
 * (each person's commute to their own site; grants active on `now`'s date).
 */
export function contextFromFixtures(f: FixtureState, now: IsoDateTime): ProcessContext {
  const employees = new Map<EmployeeId, Employee>(f.employees.employees.map((e) => [e.id, e]));
  const commutes = new Map<string, CommuteRecord>(f.commutes.records.map((r) => [`${r.employeeId}|${r.siteId}`, r]));
  const day: IsoDate = dateOf(now);
  const cache = new Map<EmployeeId, RuleSubject>();
  const ctx: ProcessContext = {
    now,
    config: withPlaceSlots(companyConfigOf(f.company.company), f.company),
    offers: f.company.offers,
    carParks: f.company.carParks,
    pools: f.company.pools,
    groups: f.company.exclusivityGroups,
    grants: f.seed.grants,
    bookings: f.seed.bookings,
    releases: f.seed.releases,
    subject(id) {
      const hit = cache.get(id);
      if (hit) return hit;
      const employee = employees.get(id);
      if (!employee) throw new Error(`unknown employee ${id}`);
      const s = subjectFor({
        employee,
        commute: commutes.get(`${id}|${employee.siteId}`) ?? null,
        grants: ctx.grants.filter((g) => g.employeeId === id && activeOn(g, day)),
        offers: ctx.offers,
        config: ctx.config,
      });
      cache.set(id, s);
      return s;
    },
  };
  return ctx;
}
