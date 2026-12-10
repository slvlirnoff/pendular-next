/**
 * Y10 (run 4 F-03): driving licences the desk has seen, with their end date. The fleet manager
 * records a licence (categories, valid until) and sees which ones expired or expire soon; pool
 * cars and vans are booked only on a licence valid that day (`licenceValid`). Shared by the API
 * and mock mode: `GET /api/fleet/licences`, `PUT` and `DELETE /api/fleet/licences/:employeeId`.
 */
import { addDays } from '../engine/dates.js';
import type { DrivingLicence } from '../fleet/types.js';
import type { DeskUserId, Employee, EmployeeId, IsoDate, IsoDateTime, SiteId } from '../types.js';

/** A licence ending within this many days counts as "expires soon". */
export const LICENCE_SOON_DAYS = 60;

export type LicenceState = 'valid' | 'expiresSoon' | 'expired';

export interface LicenceRow {
  employeeId: EmployeeId;
  name: string;
  department: string;
  siteId: SiteId;
  licence: DrivingLicence;
  state: LicenceState;
}

/** GET /api/fleet/licences: every licence on file, expired first, then the soonest end. */
export interface LicenceList {
  rows: LicenceRow[];
  counts: { onFile: number; expired: number; expiresSoon: number };
  soonDays: number;
}

/** PUT /api/fleet/licences/:employeeId: the licence as the desk saw it. */
export interface LicenceBody {
  categories: string[];
  /** Last valid day; left out (or null) for a licence with no end date. */
  expiresOn?: IsoDate | null;
}

export function licenceState(l: Pick<DrivingLicence, 'expiresOn'>, today: IsoDate): LicenceState {
  if (!l.expiresOn) return 'valid';
  if (l.expiresOn < today) return 'expired';
  return l.expiresOn <= addDays(today, LICENCE_SOON_DAYS) ? 'expiresSoon' : 'valid';
}

const ORDER: Record<LicenceState, number> = { expired: 0, expiresSoon: 1, valid: 2 };

export function licenceList(employees: Employee[], today: IsoDate): LicenceList {
  const rows: LicenceRow[] = employees
    .filter((e) => e.licence && e.licence.categories.length && !(e.employment?.to && e.employment.to < today))
    .map((e) => ({ employeeId: e.id, name: `${e.firstName} ${e.lastName}`, department: e.department, siteId: e.siteId, licence: e.licence!, state: licenceState(e.licence!, today) }))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.licence.expiresOn ?? '9').localeCompare(b.licence.expiresOn ?? '9') || a.name.localeCompare(b.name));
  return {
    rows,
    counts: { onFile: rows.length, expired: rows.filter((r) => r.state === 'expired').length, expiresSoon: rows.filter((r) => r.state === 'expiresSoon').length },
    soonDays: LICENCE_SOON_DAYS,
  };
}

/** What is wrong with a licence body (English, for the 400), or null. */
export function licenceBodyProblem(body: unknown): string | null {
  const b = body as LicenceBody | null;
  if (!b || typeof b !== 'object' || !Array.isArray(b.categories)) return 'categories is a list (e.g. ["B"])';
  const cats = b.categories.map((c) => String(c).trim().toUpperCase()).filter(Boolean);
  if (!cats.length) return 'Name at least one category (e.g. B)';
  if (cats.some((c) => !/^[A-Z][A-Z0-9]{0,3}$/.test(c))) return 'Categories are letters like B, BE, C1';
  if (b.expiresOn != null && !/^\d{4}-\d{2}-\d{2}$/.test(b.expiresOn)) return 'expiresOn is a date';
  return null;
}

/** The licence to store: seen now by this desk user. */
export function licenceFrom(body: LicenceBody, by: DeskUserId, now: IsoDateTime): DrivingLicence {
  const categories = [...new Set(body.categories.map((c) => String(c).trim().toUpperCase()).filter(Boolean))];
  return { categories, seenAt: now, seenBy: by, ...(body.expiresOn ? { expiresOn: body.expiresOn } : {}) };
}

/** The row the PUT answers. */
export function licenceRowOf(e: Employee, today: IsoDate): LicenceRow | null {
  if (!e.licence) return null;
  return { employeeId: e.id, name: `${e.firstName} ${e.lastName}`, department: e.department, siteId: e.siteId, licence: e.licence, state: licenceState(e.licence, today) };
}
