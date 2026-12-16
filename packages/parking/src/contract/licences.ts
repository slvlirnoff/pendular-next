/**
 * Y10 (run 4 F-03): driving licences the desk has seen, with their end date. The fleet manager
 * records a licence (categories, valid until) and sees which ones expired or expire soon; pool
 * cars and vans are booked only on a licence valid that day (`licenceValid`). Shared by the API
 * and mock mode: `GET /api/fleet/licences`, `PUT` and `DELETE /api/fleet/licences/:employeeId`.
 */
import { addDays } from '../engine/dates.js';
import type { DrivingLicence, FleetBooking, FleetVehicle } from '../fleet/types.js';
import type { DeskUserId, Employee, EmployeeId, IsoDate, IsoDateTime, SiteId } from '../types.js';
import { pageOf, parseSort, sortRows, textMatches } from './listQuery.js';
import { addMonths, KEY_WINDOW_AFTER_MIN, licenceCheckDue, licenceCheckPolicyOf, type LicenceCheckReason, type LicenceConfig } from '../fleet/licence.js';

/** A licence ending within this many days counts as "expires soon". */
export const LICENCE_SOON_DAYS = 60;

/** `recheck`: seen longer ago than the company's re-check interval (Cyprien 14 Dec): checked again at the next booking. */
export type LicenceState = 'valid' | 'expiresSoon' | 'expired' | 'recheck';

export interface LicenceRow {
  employeeId: EmployeeId;
  name: string;
  department: string;
  siteId: SiteId;
  licence: DrivingLicence;
  state: LicenceState;
}

/** A pool booking of the coming days whose driver must still show their licence (licence check at pick-up). */
export interface LicenceDueRow {
  employeeId: EmployeeId;
  name: string;
  department: string;
  bookingId: string;
  vehicleName: string;
  from: IsoDateTime;
  dueBy: IsoDateTime;
  late: boolean;
  reason: LicenceCheckReason;
  need: string;
}

/** GET /api/fleet/licences: every licence on file, expired first, then the soonest end. */
export interface LicenceList {
  rows: LicenceRow[];
  /** Rows the search and filters keep (list contract; `rows` is then one page of them). */
  total?: number;
  page?: number;
  pageSize?: number;
  /** Rows per site and per category under the search and the other filters (filter menu counts). */
  bySite?: Record<string, number>;
  byCategory?: Record<string, number>;
  counts: { onFile: number; expired: number; expiresSoon: number; recheck: number };
  soonDays: number;
  /** Licence check at pick-up: bookings of the next 14 days waiting for the desk to see the licence, soonest first. */
  due: LicenceDueRow[];
  recheckMonths: number;
}

/** What the list needs to find the bookings waiting for a licence check. */
export interface LicenceListCtx {
  config: LicenceConfig;
  now: IsoDateTime;
  bookings: readonly FleetBooking[];
  vehicles: readonly FleetVehicle[];
}

/** PUT /api/fleet/licences/:employeeId: the licence as the desk saw it. */
export interface LicenceBody {
  categories: string[];
  /** Last valid day; left out (or null) for a licence with no end date. */
  expiresOn?: IsoDate | null;
}

export function licenceState(l: Pick<DrivingLicence, 'expiresOn'> & Partial<Pick<DrivingLicence, 'seenAt'>>, today: IsoDate, recheckMonths?: number): LicenceState {
  if (l.expiresOn && l.expiresOn < today) return 'expired';
  if (recheckMonths && l.seenAt && l.seenAt.slice(0, 10) < addMonths(today, -recheckMonths)) return 'recheck';
  if (!l.expiresOn) return 'valid';
  return l.expiresOn <= addDays(today, LICENCE_SOON_DAYS) ? 'expiresSoon' : 'valid';
}

const ORDER: Record<LicenceState, number> = { expired: 0, recheck: 1, expiresSoon: 2, valid: 3 };

export function licenceList(employees: Employee[], today: IsoDate, ctx?: LicenceListCtx): LicenceList {
  const months = ctx ? licenceCheckPolicyOf(ctx.config).recheckMonths : 0;
  const rows: LicenceRow[] = employees
    .filter((e) => e.licence && e.licence.categories.length && !(e.employment?.to && e.employment.to < today))
    .map((e) => ({ employeeId: e.id, name: `${e.firstName} ${e.lastName}`, department: e.department, siteId: e.siteId, licence: e.licence!, state: licenceState(e.licence!, today, months) }))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.licence.expiresOn ?? '9').localeCompare(b.licence.expiresOn ?? '9') || a.name.localeCompare(b.name));
  return {
    rows,
    counts: { onFile: rows.length, expired: rows.filter((r) => r.state === 'expired').length, expiresSoon: rows.filter((r) => r.state === 'expiresSoon').length, recheck: rows.filter((r) => r.state === 'recheck').length },
    soonDays: LICENCE_SOON_DAYS,
    due: ctx ? licenceDue(employees, ctx) : [],
    recheckMonths: months || 12,
  };
}

/** Bookings of the next 14 days (key window not over) whose driver must still show their licence. */
export function licenceDue(employees: readonly Employee[], ctx: LicenceListCtx): LicenceDueRow[] {
  const now = Date.parse(ctx.now);
  const until = now + 14 * 86_400_000;
  const byId = new Map(employees.map((e) => [e.id, e]));
  const vehicles = new Map(ctx.vehicles.map((v) => [v.id, v]));
  return ctx.bookings
    .filter((b) => b.status === 'confirmed' && Date.parse(b.from) <= until && Date.parse(b.from) + KEY_WINDOW_AFTER_MIN * 60_000 > now)
    .flatMap((b) => {
      const v = vehicles.get(b.vehicleId);
      const e = byId.get(b.employeeId);
      const c = v && e ? licenceCheckDue(e, v, b, ctx.config, ctx.now) : null;
      return c && v && e ? [{ employeeId: e.id, name: `${e.firstName} ${e.lastName}`, department: e.department, bookingId: b.id, vehicleName: v.name, from: b.from, dueBy: c.dueBy, late: c.late, reason: c.reason, need: c.need }] : [];
    })
    .sort((a, b) => a.dueBy.localeCompare(b.dueBy) || a.name.localeCompare(b.name));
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
export function licenceRowOf(e: Employee, today: IsoDate, recheckMonths?: number): LicenceRow | null {
  if (!e.licence) return null;
  return { employeeId: e.id, name: `${e.firstName} ${e.lastName}`, department: e.department, siteId: e.siteId, licence: e.licence, state: licenceState(e.licence, today, recheckMonths) };
}

export const LICENCE_SORT_KEYS = ['id', 'person', 'cats', 'seen', 'until', 'state'] as const;
const STATE_RANK: Record<LicenceState, number> = { expired: 0, recheck: 1, expiresSoon: 2, valid: 3 };

/**
 * The list contract on the licences (tables review, TB3): `q` (name, id, department, category),
 * `state`, `siteId`, `cat`, `sort`, and `page`/`pageSize` (no page asked = every row, as before).
 * Counts (`counts`) stay over every licence on file: they are the screen's tiles.
 */
export function licenceListQuery(list: LicenceList, q: URLSearchParams): LicenceList {
  const text = q.get('q');
  const state = q.get('state');
  const site = q.get('siteId');
  const cat = q.get('cat');
  const hit = list.rows.filter((r) => textMatches(text, [r.name, r.employeeId, r.department, r.licence.categories.join(' ')]));
  const stateOk = (r: LicenceRow) => !state || state === 'all' || r.state === state;
  const siteOk = (r: LicenceRow) => !site || r.siteId === site;
  const catOk = (r: LicenceRow) => !cat || r.licence.categories.includes(cat);
  const bySite: Record<string, number> = {};
  const byCategory: Record<string, number> = {};
  for (const r of hit) {
    if (stateOk(r) && catOk(r)) bySite[r.siteId] = (bySite[r.siteId] ?? 0) + 1;
    if (stateOk(r) && siteOk(r)) for (const c of r.licence.categories) byCategory[c] = (byCategory[c] ?? 0) + 1;
  }
  const sort = parseSort(q.get('sort'), LICENCE_SORT_KEYS);
  const rows = sortRows(hit.filter((r) => stateOk(r) && siteOk(r) && catOk(r)), sort, (r, k) => {
    switch (k) {
      case 'id': return r.employeeId;
      case 'person': return r.name;
      case 'cats': return r.licence.categories.join(', ');
      case 'seen': return r.licence.seenAt;
      case 'until': return r.licence.expiresOn ?? '9999-12-31';
      case 'state': return STATE_RANK[r.state];
      default: return null;
    }
  });
  const paged = q.has('page') || q.has('pageSize');
  if (!paged || q.get('all') === '1') return { ...list, rows, total: rows.length, bySite, byCategory };
  const p = pageOf(q);
  return { ...list, rows: rows.slice(p.offset, p.offset + p.pageSize), total: rows.length, page: p.page, pageSize: p.pageSize, bySite, byCategory };
}
