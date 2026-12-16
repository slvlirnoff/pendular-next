/**
 * P8: desk roles and reception (M9, screen A14). The parking API and the fixture API (mock mode)
 * both use these, so a role sees and changes the same things in either.
 *
 * Roles: `ROLE_ACCESS` (daily.ts) says which desk areas a role sees and changes. A route belongs to
 * the areas of the desk screens it serves (`RouteInfo.screens`), with a few exceptions below. A
 * desk user may call a route when their role sees one of its areas; a write also needs one of its
 * areas in the role's `write` list. Employee routes and the shell's own routes are not limited here
 * (their handlers check who calls). A call with no demo user (curl) is not limited either, as before.
 *
 * Reception sees the minimum of other people (T14 line): name, department, internal phone, why the
 * car may park today and the space. Never commute, address, payroll or history.
 */
import type { CarParkId, DayAccess, DeskRole, DeskUser, Employee, IsoDate } from '../types.js';
import type { Grant, Incident, Release } from '../types.js';
import { plateOn } from '../engine/grantActions.js';
import type { News } from './notify.js';
import { ROLE_ACCESS, type PersonView, type SearchResult, type DayAccessBody, type DeskArea, type IncidentBody, type LetInResult, type MeIncidentBody, type NearestSpace, type PlateHit, type PlateLookup, type ReceptionList, type ReceptionRow, type StaffRecordBody } from './daily.js';
import type { EmployeeList, GateRow } from './dto.js';
import type { FleetReport } from './fleet.js';
import { platesOf } from './person.js';
import { isCar, isTemporary, temporaryCarOn } from './vehicles.js';
import { ROUTES, type RouteKey, type Screen } from './routes.js';

/** The desk areas of each desk screen. A2 (a request) is part of the inbox and of the person page. */
const SCREEN_AREAS: Partial<Record<Screen, DeskArea[]>> = {
  A1: ['inbox'],
  A2: ['inbox', 'people'],
  A3: ['rounds'],
  A4: ['setup'],
  A5: ['offers'],
  A6: ['employees'],
  A7: ['occupancy'],
  A8: ['finance'],
  A9: ['insights'],
  A10: ['insights'],
  A11: ['config'],
  A12: ['onboarding'],
  A13: ['people'],
  A14: ['reception'],
  // F0: fleet and business trips.
  A15: ['fleet'],
  A16: ['fleet'],
  A17: ['travel'],
  A18: ['fleet', 'travel'],
  A19: ['config'],
  A20: ['audit'],
  A21: ['survey'],
};

/** Read by every desk screen for names and settings (no personal data): any desk role. */
// The list export checks the role on the list it exports (the list's own route), not here.
const ANY_DESK: ReadonlySet<RouteKey> = new Set<RouteKey>(['GET /api/company', 'GET /api/company/config', 'GET /api/desk-users', 'GET /api/exports/list.xlsx', 'GET /api/exports/list.csv']);

/** Reference lists the office roles' screens read (offer names, the staff list); not reception. */
const OFFICE_READS: ReadonlySet<RouteKey> = new Set<RouteKey>(['GET /api/offers', 'GET /api/offers/:id', 'GET /api/employees']);

/**
 * B5 (Q2): the person-page writes HR makes, although HR does not decide parking (`people` is not
 * in its write list): ask on an employee's behalf (the offer's rules apply), log the call it came
 * from, and suspend or resume a grant for a long leave (the grant actions handler refuses HR the
 * other actions: `hrGrantAction`).
 */
export const HR_PERSON_WRITES: ReadonlySet<RouteKey> = new Set<RouteKey>(['POST /api/desk/people/:id/requests', 'POST /api/desk/contacts', 'POST /api/grants/:id/actions']);

/** B5 (Q2): the grant actions HR may take (long leave); the mobility manager keeps the others. */
export const HR_GRANT_ACTIONS: ReadonlySet<string> = new Set(['suspend', 'resume']);

/** May this desk role take this grant action? (HR: suspend and resume only.) */
export function grantActionAllowed(role: DeskRole, action: string): boolean {
  if (role === 'hr') return HR_GRANT_ACTIONS.has(action);
  return ROLE_ACCESS[role].write.includes('people');
}

/** Routes whose area is not the one of their screens. */
const AREA_OVERRIDES: Partial<Record<RouteKey, DeskArea[]>> = {
  // Reports review Q6 (Cyprien 14 Dec): parking use is read by the mobility manager, HR, finance and the auditor.
  'GET /api/reports/parking-use': ['occupancy', 'audit'],
  'GET /api/exports/parking-use.xlsx': ['occupancy', 'audit'],
  'GET /api/exports/payroll.csv': ['payroll'],
  'GET /api/exports/payroll.xlsx': ['payroll'],
  'GET /api/payroll/:month': ['payroll'],
  'POST /api/payroll/:month/close': ['payroll'],
  'GET /api/payroll/year/:year': ['payroll'],
  'PUT /api/desk-users': ['users'],
  'PUT /api/company/config': ['config', 'setup', 'onboarding'],
  'POST /api/settings/open': ['config', 'setup', 'onboarding'],
  'POST /api/settings/freeze': ['config', 'setup', 'onboarding'],
  // F0: company places are set up with the travel policy; the list is read by fleet and trip screens.
  'POST /api/places': ['config', 'fleet', 'travel'],
  'PUT /api/places/:id': ['config', 'fleet', 'travel'],
  'GET /api/desk/places': ['fleet', 'travel', 'config'],
  'GET /api/places': ['fleet', 'travel', 'config'],
  // Fleet manager (Cyprien 10 Dec): the fleet report and the category 6 workbook hold trip and claim
  // costs per cost centre: roles that read trips and claims (the viewer keeps them through VIEWER_ROUTES).
  // Y10 (run 4 F-07): the fleet manager reads it too, without claims, costs or employee ids (`forRole`).
  'GET /api/reports/fleet': ['travel', 'fleet'],
  'GET /api/exports/scope3-cat6.xlsx': ['travel'],
  // A0: an item's history is for anyone who can open the item (A4 checks the item itself).
  'GET /api/audit/history/:kind/:id': ['inbox', 'people', 'rounds', 'offers', 'setup', 'config', 'onboarding', 'users', 'payroll', 'travel', 'fleet', 'audit'],
  // The person Audit tab: the auditor only (Q7), although the person page is also A13.
  'GET /api/audit/people/:id': ['audit'],
};

/** POSTs that save nothing (a what-if, a count, a preview): checked as reads. */
const READ_POSTS: ReadonlySet<RouteKey> = new Set<RouteKey>(['POST /api/finance/whatif', 'POST /api/eligibility/count', 'POST /api/closures/impact', 'POST /api/fleet/blocks/impact', 'POST /api/travel/policy/preview', 'POST /api/audit/verify', 'POST /api/audit/export', 'POST /api/desk/people/:id/address/preview']);

const SCREENS_OF = new Map(ROUTES.map((r) => [r.key, r.screens]));

/** The desk areas a route belongs to; null = not limited by role (shell, employee routes, `ANY_DESK`). */
export function areasOfRoute(key: RouteKey): DeskArea[] | null {
  if (ANY_DESK.has(key)) return null;
  const over = AREA_OVERRIDES[key];
  if (over) return over;
  const screens = SCREENS_OF.get(key) ?? [];
  const areas = [...new Set(screens.flatMap((s) => SCREEN_AREAS[s] ?? []))];
  // Shell-only routes (who am I, the demo clock) and employee-only routes: not limited here.
  return areas.length ? areas : null;
}

export type RouteAccess = { ok: true } | { ok: false; code: 'notForRole' | 'readOnly'; message: string };

/**
 * Q4: the only desk routes the viewer role calls: the reports' totals. Never the staff list,
 * a person, payroll or the carpool crews; the answers lose every employee id (`forViewer`).
 */
export const VIEWER_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>([
  'GET /api/finance',
  'POST /api/finance/whatif',
  'GET /api/insights/:siteId',
  'GET /api/insights/:siteId/hectares',
  'GET /api/modal-split',
  'GET /api/exports/scope3',
  'GET /api/exports/scope3.csv',
  'GET /api/exports/scope3.xlsx',
  'GET /api/exports/report.pdf',
  'GET /api/reports/climate',
  'GET /api/exports/climate.xlsx',
  'GET /api/exports/parking-costs.pdf',
  'GET /api/reports/fleet',
  'GET /api/exports/scope3-cat6.xlsx',
  'GET /api/offers',
  'GET /api/offers/:id',
  'GET /api/surveys',
  'GET /api/surveys/:year/results',
]);

/**
 * Q4: a report answer for the viewer role, with every list of employee ids (finders, gaps,
 * drivers) emptied. Crews keep their number, each one emptied, so "97 crews" still reads right.
 */
export function forViewer<T>(out: T): T {
  const strip = (x: unknown, key?: string): unknown => {
    // Insights findings (14 Dec): the people of a finding are rows with an id and a name; the viewer keeps the counts only.
    if (Array.isArray(x) && key === 'rows' && x.some((y) => !!y && typeof y === 'object' && 'employeeId' in y)) return [];
    if (Array.isArray(x)) return key === 'employeeIds' ? [] : key === 'crews' ? x.map(() => []) : x.map((y) => strip(y));
    if (x && typeof x === 'object' && !(x instanceof Uint8Array)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, strip(v, k)]));
    return x;
  };
  return strip(out) as T;
}

/**
 * What a role sees of a person (Cyprien 10 Dec): `full` = the person page; `basic` = the fleet
 * manager: who the person is and how to reach them (name, department, site, e-mail, phones,
 * driving licence), never their grants, requests, commute, home, payments or conversation.
 */
export type PeopleScope = 'full' | 'basic';
export function peopleScope(role: DeskRole): PeopleScope {
  return role === 'fleetManager' ? 'basic' : 'full';
}

/** The person routes a `basic` role may call: search and the person card. Every other person route is refused. */
const BASIC_PEOPLE_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>(['GET /api/desk/search', 'GET /api/desk/people/:id']);

/**
 * The desk search as the role may see it: request results only for roles that open requests
 * (inbox area); for a `basic` role, people only, with a neutral line (no grant or waiting count).
 */
export function searchFor(role: DeskRole, r: SearchResult): SearchResult {
  const seesRequests = ROLE_ACCESS[role].see.includes('inbox');
  // R5 N-12: pool vehicles only for roles that see the fleet.
  const { vehicles, ...rest } = r;
  const fleet = vehicles && ROLE_ACCESS[role].see.includes('fleet') ? { vehicles } : {};
  if (peopleScope(role) === 'basic') {
    return { q: r.q, people: r.people.map((p) => ({ ...p, line: { key: 'person.answer.basic', params: { department: p.department }, fallback: p.department } })), requests: [], spaces: [], ...fleet };
  }
  return { ...rest, ...(seesRequests ? {} : { requests: [] }), ...fleet };
}

/** The person card as the role may see it (`basic`: identity and contact only, `scope: 'basic'`). */
export function personViewFor(role: DeskRole, v: PersonView): PersonView {
  if (peopleScope(role) !== 'basic') return v;
  const e = v.employee;
  const employee = {
    id: e.id,
    firstName: e.firstName,
    lastName: e.lastName,
    email: e.email,
    language: e.language,
    siteId: e.siteId,
    department: e.department,
    costCentre: e.costCentre,
    ...(e.employment ? { employment: e.employment } : {}),
    ...(e.licence ? { licence: e.licence } : {}),
    ...(e.internalPhone ? { internalPhone: e.internalPhone } : {}),
    ...(e.mobilePhone ? { mobilePhone: e.mobilePhone } : {}),
  } as PersonView['employee'];
  return {
    employee,
    site: v.site,
    answer: { key: 'person.answer.basic', params: { department: e.department }, fallback: e.department },
    holds: [],
    waits: [],
    commute: null,
    vehicles: [],
    year: { year: v.year.year, paidChf: 0, receivedChf: 0, occasionalDays: 0 },
    unread: 0,
    actions: [],
    scope: 'basic',
  };
}

/** The staff list for a `basic` role: name, department, site and contact; no town, commute or holdings. */
export function employeeListFor(role: DeskRole, list: EmployeeList): EmployeeList {
  if (peopleScope(role) !== 'basic') return list;
  return {
    ...list,
    rows: list.rows.map((r) => ({ id: r.id, name: r.name, siteId: r.siteId, department: r.department, town: '', quality: r.quality, segment: null, ptMin: null, carMin: null, ptCarRatio: null, holds: [], ...(r.employment ? { employment: r.employment } : {}), ...(r.contact ? { contact: r.contact } : {}) })),
    bySegment: Object.fromEntries(Object.keys(list.bySegment).map((k) => [k, 0])) as EmployeeList['bySegment'],
    ...(list.byRatio ? { byRatio: { lt15: 0, '15to25': 0, gt25: 0 } } : {}),
  };
}

/**
 * Every desk answer goes through this (API and mock): what the role may see of people. Search
 * (requests only for roles that open them), the person card and the staff list.
 */
export function forRole<T>(role: DeskRole, key: RouteKey, out: T): T {
  const x: unknown = out;
  if (x == null) return out;
  if (key === 'GET /api/desk/search') return searchFor(role, x as SearchResult) as T;
  if (key === 'GET /api/desk/people/:id') return personViewFor(role, x as PersonView) as T;
  if (key === 'GET /api/employees') return employeeListFor(role, x as EmployeeList) as T;
  if (key === 'GET /api/reports/fleet' && peopleScope(role) === 'basic') return fleetReportForFleet(x as FleetReport) as T;
  return out;
}

/**
 * Y10: the fleet report for the fleet manager: vehicle use, trips by mode, destinations, out of
 * service. Never what trips and claims cost or who claimed (Cyprien 10 Dec: no trips and claims
 * for the fleet manager), nor employee ids.
 */
export function fleetReportForFleet(r: FleetReport): FleetReport {
  const { byCostCentre: _c, claims: _k, approvals: _a, ...rest } = r;
  return forViewer({ ...rest, costChf: { fleet: 0, claims: 0 }, video: { ...r.video, savedChf: 0 } });
}

/** May a desk user with this role call the route? */
export function routeAccess(role: DeskRole, key: RouteKey): RouteAccess {
  const areas = areasOfRoute(key);
  if (role === 'viewer') return !areas || VIEWER_ROUTES.has(key) ? { ok: true } : { ok: false, code: 'notForRole', message: `Not for the viewer role: reports only (${areas.join(', ')})` };
  if (!areas) return { ok: true };
  const acc = ROLE_ACCESS[role];
  const read = key.startsWith('GET ') || READ_POSTS.has(key);
  const sees = areas.some((a) => acc.see.includes(a)) || (read && OFFICE_READS.has(key) && role !== 'reception');
  // A `basic` role reaches a person route only for search and the person card (its other areas still count).
  if (sees && peopleScope(role) === 'basic' && areas.includes('people') && !BASIC_PEOPLE_ROUTES.has(key) && !areas.some((a) => a !== 'people' && acc.see.includes(a))) return { ok: false, code: 'notForRole', message: `Not for the ${role} role: name and contact only (people)` };
  if (!sees) return { ok: false, code: 'notForRole', message: `Not for the ${role} role (${areas.join(', ')})` };
  if (!read && role === 'hr' && HR_PERSON_WRITES.has(key)) return { ok: true };
  if (!read && !areas.some((a) => acc.write.includes(a))) return { ok: false, code: 'readOnly', message: `Read only for the ${role} role (${areas.join(', ')})` };
  return { ok: true };
}

/** `Me.access` of a desk user: copies, so a caller cannot change the tool rule. */
export function accessOf(user: Pick<DeskUser, 'role'>): { see: DeskArea[]; write: DeskArea[] } {
  const a = ROLE_ACCESS[user.role];
  return { see: [...a.see], write: [...a.write] };
}

/** May this desk user change this area (for handlers that allow a read-only role one area, e.g. HR on payroll)? */
export function canWrite(user: Pick<DeskUser, 'role'>, area: DeskArea): boolean {
  return ROLE_ACCESS[user.role].write.includes(area);
}

/** The car parks a desk user works for; null = all. */
export function carParksOf(user: Pick<DeskUser, 'carParkIds'> | null | undefined): CarParkId[] | null {
  return user?.carParkIds?.length ? user.carParkIds : null;
}

// ---------------------------------------------------------------------------------------------
// Desk users (GET/PUT /api/desk-users)
// ---------------------------------------------------------------------------------------------

export const DESK_ROLES: DeskRole[] = ['mobilityManager', 'hr', 'finance', 'reception', 'viewer', 'fleetManager', 'auditor'];

/** Problems with a desk users list before it is saved; empty = fine. Read-only follows the role. */
export function deskUsersProblems(list: unknown, carParkIds: ReadonlySet<string>, siteIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(list)) return ['The body is a list of desk users'];
  const out: string[] = [];
  const ids = new Set<string>();
  list.forEach((u: Partial<DeskUser>, i) => {
    const at = `user ${i + 1}`;
    if (!u || typeof u !== 'object') return void out.push(`${at}: not an object`);
    if (typeof u.id !== 'string' || !/^[\w-]{1,40}$/.test(u.id)) out.push(`${at}: id is letters, digits, - or _`);
    else if (ids.has(u.id)) out.push(`${at}: id ${u.id} twice`);
    else ids.add(u.id);
    if (typeof u.name !== 'string' || !u.name.trim()) out.push(`${at}: name is required`);
    if (!DESK_ROLES.includes(u.role as DeskRole)) out.push(`${at}: role is one of ${DESK_ROLES.join(', ')}`);
    if (u.email !== undefined && (typeof u.email !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(u.email))) out.push(`${at}: e-mail is not valid`);
    for (const c of u.carParkIds ?? []) if (!carParkIds.has(c)) out.push(`${at}: no car park ${c}`);
    for (const s of u.siteIds ?? []) if (!siteIds.has(s)) out.push(`${at}: no site ${s}`);
    if (u.role === 'reception' && !u.carParkIds?.length) out.push(`${at}: reception works for at least one car park`);
  });
  if (!list.some((u: Partial<DeskUser>) => u?.role === 'mobilityManager')) out.push('Keep at least one mobility manager');
  return out;
}

/** The list as saved: trimmed, read-only set from the role (finance and the viewer; B5: HR writes staff records). */
export function cleanDeskUsers(list: DeskUser[]): DeskUser[] {
  return list.map((u) => ({
    id: u.id,
    name: u.name.trim(),
    role: u.role,
    readOnly: u.role === 'finance' || u.role === 'viewer',
    ...(u.email ? { email: u.email.trim() } : {}),
    ...(u.siteIds?.length ? { siteIds: [...u.siteIds] } : {}),
    ...(u.carParkIds?.length ? { carParkIds: [...u.carParkIds] } : {}),
    // A desk user who is staff too: their own employee record (their app; they never decide their own file).
    ...(typeof u.employeeId === 'string' && u.employeeId ? { employeeId: u.employeeId } : {}),
  }));
}

// ---------------------------------------------------------------------------------------------
// Reception (A14)
// ---------------------------------------------------------------------------------------------

/** "vd 482-117" and "VD482117" are one plate. */
export const plateKey = (p: string): string => p.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A gate row with its car park and, when known, the expected hours. */
export type ReceptionGateRow = GateRow & { carParkId: CarParkId; arrival?: string | null; leaves?: string | null };

/** GET /api/reception/today from the gate list rows: no employee id, a visitor shows with the host's name. */
export function receptionList(carParkId: CarParkId, date: IsoDate, rows: (GateRow & { arrival?: string | null; leaves?: string | null })[]): ReceptionList {
  const out: ReceptionRow[] = rows.map((r) => ({
    plate: r.plate,
    name: r.visitor ?? r.name,
    why: r.why,
    ...(r.space ? { space: r.space } : {}),
    ...(r.visitor ? { hostName: r.name } : {}),
    ...(r.arrival ? { from: r.arrival } : {}),
    ...(r.leaves ? { to: r.leaves } : {}),
    ...(r.accessId ? { accessId: r.accessId } : {}),
    ...(r.addedBy ? { addedBy: r.addedBy } : {}),
    ...(r.bookingId ? { bookingId: r.bookingId } : {}),
    ...(r.arrivedAt ? { arrivedAt: r.arrivedAt } : {}),
  }));
  return {
    carParkId,
    date,
    rows: out,
    counts: { all: out.length, visitors: out.filter((r) => r.why === 'visitor').length, bookings: out.filter((r) => r.why === 'booking').length, added: out.filter((r) => r.why === 'added').length },
  };
}

/** B5 (Y4): what the lookup also knows besides today's gate rows. */
export interface LookupExtras {
  /** Today's whole-day releases (not taken back) in the car parks searched. */
  releases?: { id: string; employeeId: string; carParkId: CarParkId; rebooked: boolean; space?: string; plate?: string | null }[];
  /** Plates that count for a person from a later day (vehicle changes on their grants). */
  laterPlates?: { plate: string; employeeId: string; from: IsoDate }[];
  /** Free day spaces in a car park now (for a holder whose release was rebooked). */
  freeDaySpaces?: (carParkId: CarParkId) => number;
  /** Sites of the car parks searched: a name search finds the staff of these sites. */
  siteIds?: readonly string[];
  /** R1 (T-03): plates replaced on a grant by that day (they no longer count from `from`). */
  replacedPlates?: { plate: string; employeeId: string; from: IsoDate }[];
  /** R1 (T-03): the day looked up (the plates that count follow vehicle dates). */
  date?: IsoDate;
}

type Found = PlateHit & { employeeId?: string };

/** Plates that start on a later day than `date` (vehicle changes on grants), for the lookup. */
export function laterPlatesOf(grants: readonly Grant[], date: IsoDate): NonNullable<LookupExtras['laterPlates']> {
  const out: NonNullable<LookupExtras['laterPlates']> = [];
  for (const g of grants) {
    for (const c of g.changes ?? []) {
      if (c.action !== 'changeVehicle' || c.from <= date) continue;
      const plate = plateOn(g, c.from);
      if (plate) out.push({ plate, employeeId: g.employeeId, from: c.from });
    }
  }
  return out;
}

/** R1 (T-03): plates replaced by a vehicle change on a grant on or before `date`. */
export function replacedPlatesOf(grants: readonly Grant[], date: IsoDate): NonNullable<LookupExtras['replacedPlates']> {
  const out: NonNullable<LookupExtras['replacedPlates']> = [];
  for (const g of grants)
    for (const c of g.changes ?? []) {
      const before = c.action === 'changeVehicle' && c.from <= date ? c.before?.plate : undefined;
      if (typeof before === 'string' && before && plateKey(before) !== plateKey(plateOn(g, date) ?? '')) out.push({ plate: before, employeeId: g.employeeId, from: c.from });
    }
  return out;
}

/**
 * R1 (T-03): the plates that count for a person on a day. A temporary car counts only from its From
 * to its Until, and then instead of the usual car (one car a day); a plate replaced on a grant
 * stops counting from the change. Motorbikes always count.
 */
export function platesOn(e: Employee, date: IsoDate, replaced: readonly { plate: string; employeeId: string; from: IsoDate }[] = []): string[] {
  const vs = e.vehicles ?? [];
  const temp = temporaryCarOn(vs, date);
  const tempKeys = new Set(vs.filter(isTemporary).map((v) => plateKey(v.plate)));
  const gone = new Set(replaced.filter((r) => r.employeeId === e.id && r.from <= date).map((r) => plateKey(r.plate)));
  const usual = vs.filter((v) => !isTemporary(v) && !(temp && isCar(v))).map((v) => v.plate);
  // Declared plates (from requests) count only for someone with no car on their vehicle list: once
  // the list has a car, it is the record (a plate changed there no longer counts).
  const declared = temp || vs.some((v) => isCar(v) && !isTemporary(v)) ? [] : (e.declared.plates ?? []).filter((p) => !tempKeys.has(plateKey(p)));
  const keys = new Set<string>();
  return [...(temp ? [temp.plate] : []), ...usual, ...declared].filter((p) => {
    const k = plateKey(p);
    if (!p || !k || keys.has(k) || gone.has(k)) return false;
    keys.add(k);
    return true;
  });
}

/**
 * R1 (T-03): the plate a day booking shows at the gate: the booking's own plate unless replaced by
 * then, else the temporary car of that day, else the plates that count that day, else `fallback`.
 */
export function bookingPlateOn(e: Employee, date: IsoDate, given: string | null | undefined, replaced: readonly { plate: string; employeeId: string; from: IsoDate }[], fallback: string | null = null): string | null {
  const gone = (p: string) => replaced.some((x) => x.employeeId === e.id && x.from <= date && plateKey(x.plate) === plateKey(p));
  if (given && !gone(given)) return given;
  return temporaryCarOn(e.vehicles, date)?.plate ?? platesOn(e, date, replaced)[0] ?? (fallback && !gone(fallback) ? fallback : null);
}

/**
 * Today's releases for the lookup (Q3): whole-day releases of permits in these car parks, not taken
 * back, with the space and the plate the holder would have come with.
 */
export function releasesForLookup(releases: readonly Release[], grants: ReadonlyMap<string, Grant>, employees: ReadonlyMap<string, Employee>, date: IsoDate, carParkIds: readonly string[], wholeDay: (r: Release) => boolean): NonNullable<LookupExtras['releases']> {
  return releases
    .filter((r) => r.date === date && !r.undoneAt && carParkIds.includes(r.carParkId) && wholeDay(r))
    .map((r) => {
      const g = grants.get(r.grantId);
      const e = employees.get(r.employeeId);
      const plate = (g ? plateOn(g, date) : undefined) ?? (e ? platesOn(e, date)[0] : undefined) ?? null;
      return { id: r.id, employeeId: r.employeeId, carParkId: r.carParkId, rebooked: !!r.rebookedBy, ...(g?.space ? { space: g.space } : {}), plate };
    });
}

const fold = (x: string): string =>
  x
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** "Ines Bovet", "bovet": a name, not a plate (plates always hold a digit). */
export const looksLikeName = (q: string): boolean => !/\d/.test(q) && fold(q).replace(/[^a-z]/g, '').length >= 2;

/** Does every word typed start a word of the name? ("ine bov" finds Ines Bovet.) */
export function nameMatches(name: string, q: string): boolean {
  const words = fold(name).split(/[\s'’-]+/).filter(Boolean);
  const typed = fold(q).split(/\s+/).filter(Boolean);
  return typed.length > 0 && typed.every((t) => words.some((w) => w.startsWith(t)));
}

function rowHit(row: ReceptionGateRow, e: Employee | undefined): Found {
  return {
    ...(row.employeeId ? { employeeId: row.employeeId } : {}),
    name: row.visitor ?? row.name,
    department: e?.department ?? '',
    ...(e?.internalPhone ? { internalPhone: e.internalPhone } : {}),
    why: row.why,
    allowedToday: true,
    carParkId: row.carParkId,
    ...(row.space ? { space: row.space } : {}),
    ...(row.visitor ? { hostName: row.name } : {}),
    ...(row.plate ? { plate: row.plate } : {}),
  };
}

/** What reception may know of a person today: on the list, released today (Q3), or no right. */
function personHit(e: Employee, rows: ReceptionGateRow[], x: LookupExtras, typed?: string): Found {
  const row = rows.find((r) => r.employeeId === e.id && !r.visitor);
  if (row) return rowHit(row, e);
  const base = { employeeId: e.id, name: `${e.firstName} ${e.lastName}`, department: e.department, ...(e.internalPhone ? { internalPhone: e.internalPhone } : {}) };
  const rel = x.releases?.find((r) => r.employeeId === e.id);
  // B8 (B3 review): found by one of their plates (a temporary car too), that plate shows, not the usual one.
  const key = typed ? plateKey(typed) : '';
  const mine = x.date ? platesOn(e, x.date, x.replacedPlates) : platesOf(e);
  const own = key ? mine.find((p) => plateKey(p) === key) : undefined;
  // R3 (R-05): a plate that counts only from a later day is not shown as today's plate.
  const later = new Map((x.laterPlates ?? []).filter((l) => l.employeeId === e.id).map((l) => [plateKey(l.plate), l.from] as const));
  const plate = own ?? rel?.plate ?? mine.find((p) => !later.has(plateKey(p))) ?? mine[0];
  // Only a later plate on file: it shows with its first day.
  const from = !own && !rel?.plate && plate ? later.get(plateKey(plate)) : undefined;
  if (rel) {
    const free = rel.rebooked ? x.freeDaySpaces?.(rel.carParkId) : undefined;
    return { ...base, why: 'releasedToday', allowedToday: false, carParkId: rel.carParkId, ...(rel.space ? { space: rel.space } : {}), ...(plate ? { plate } : {}), released: { id: rel.id, rebooked: rel.rebooked }, ...(free !== undefined ? { freeDaySpaces: free } : {}) };
  }
  return { ...base, why: 'none', allowedToday: false, ...(plate ? { plate } : {}), ...(from ? { plateFrom: from } : {}) };
}

/**
 * GET /api/reception/plate: whose car it is and why it may park today. `rows` are today's gate rows
 * of the car parks the user works for; `employees` finds a declared plate that is not on the list
 * (the car has no right today). B5 (Y4): a holder who released today reads "permit holder, released
 * today" (Q3), a plate that starts later says from when, and a name (no digit) searches people of
 * reception's car parks (at most 8). Unknown plate: `found` null.
 */
export function plateLookup(plate: string, date: IsoDate, rows: ReceptionGateRow[], employees: Employee[], extras: LookupExtras = {}): PlateLookup & { employeeId?: string; matches?: Found[] } {
  const x: LookupExtras = { ...extras, date };
  const byId = new Map(employees.map((e) => [e.id, e]));
  const text = plate.trim();
  if (looksLikeName(text)) {
    const sites = x.siteIds ? new Set(x.siteIds) : null;
    const relIds = new Set((x.releases ?? []).map((r) => r.employeeId));
    const onList = new Set(rows.map((r) => r.employeeId));
    const out: Found[] = [];
    // Visitors on today's list first (their name is not a staff name), then staff.
    for (const r of rows) if (r.visitor && nameMatches(r.visitor, text)) out.push(rowHit(r, byId.get(r.employeeId)));
    for (const e of employees) {
      if (!nameMatches(`${e.firstName} ${e.lastName}`, text)) continue;
      if (!(onList.has(e.id) || relIds.has(e.id) || !sites || sites.has(e.siteId))) continue;
      out.push(personHit(e, rows, x));
    }
    // R3 (R-05): people allowed today first (visitors stay ahead), and the cut at 8 says how many matched.
    const ranked = out.map((f, i) => ({ f, i })).sort((a, b) => Number(b.f.allowedToday) - Number(a.f.allowedToday) || a.i - b.i).map((x) => x.f);
    const matches = ranked.slice(0, 8);
    const only = matches.length === 1 ? matches[0]! : null;
    return { plate: text, date, byName: true, found: only ? strip(only) : null, ...(only?.employeeId ? { employeeId: only.employeeId } : {}), matches, ...(out.length > 8 ? { total: out.length } : {}) };
  }
  const key = plateKey(text);
  const row = key ? rows.find((r) => r.plate && plateKey(r.plate) === key) : undefined;
  if (row) {
    const hit = rowHit(row, byId.get(row.employeeId));
    return { plate, date, ...(row.employeeId ? { employeeId: row.employeeId } : {}), found: strip(hit) };
  }
  // A plate that counts from a later day (a vehicle change, or a temporary car not started yet): whose, and from when.
  const tempLater = key ? employees.flatMap((e) => (e.vehicles ?? []).filter((v) => isTemporary(v) && v.from && v.from > date && plateKey(v.plate) === key).map((v) => ({ plate: v.plate, employeeId: e.id, from: v.from! }))) : [];
  const later = key ? [...(x.laterPlates ?? []), ...tempLater].filter((l) => plateKey(l.plate) === key && l.from > date).sort((a, b) => a.from.localeCompare(b.from))[0] : undefined;
  if (later) {
    const e = byId.get(later.employeeId);
    if (e) return { plate, date, employeeId: e.id, found: { ...strip(personHit(e, rows, x)), plateFrom: later.from } };
  }
  const relPlate = key ? x.releases?.find((r) => r.plate && plateKey(r.plate) === key) : undefined;
  // R1 (T-03): only a plate that counts that day (vehicle dates, replaced plates) finds its owner.
  const owner = relPlate ? byId.get(relPlate.employeeId) : key ? employees.find((e) => platesOn(e, date, x.replacedPlates).some((p) => plateKey(p) === key)) : undefined;
  if (!owner) return { plate, date, found: null };
  return { plate, date, employeeId: owner.id, found: strip(personHit(owner, rows, x, text)) };
}

function strip(f: Found): PlateHit {
  const { employeeId: _id, ...rest } = f;
  return rest;
}

/**
 * B5 (QW1): today's nearest free day space for someone whose space was taken or whose area was
 * full: the same car park when a space is free there, else the other car parks of the site in
 * their listed order. Null when none is free.
 */
export function nearestSpace(carParkId: CarParkId, candidates: { carParkId: CarParkId; free: number }[]): NearestSpace | null {
  const same = candidates.find((c) => c.carParkId === carParkId && c.free > 0);
  if (same) return { carParkId, free: same.free, sameCarPark: true };
  const other = candidates.find((c) => c.carParkId !== carParkId && c.free > 0);
  return other ? { carParkId: other.carParkId, free: other.free, sameCarPark: false } : null;
}

/** POST /api/me/incidents: problems with the body; empty = fine. */
export function meIncidentProblems(b: Partial<MeIncidentBody> | undefined, knownCarPark: (id: string) => boolean): string[] {
  if (!b || typeof b !== 'object') return ['The body is a report'];
  const out: string[] = [];
  if (b.kind !== 'spaceTaken' && b.kind !== 'full') out.push('kind is spaceTaken or full');
  if (typeof b.carParkId !== 'string' || !knownCarPark(b.carParkId)) out.push('carParkId is a car park');
  if (b.plate !== undefined && (typeof b.plate !== 'string' || b.plate.length > 20)) out.push('plate is at most 20 characters');
  if (b.space !== undefined && (typeof b.space !== 'string' || b.space.length > 40)) out.push('space is at most 40 characters');
  if (b.text !== undefined && (typeof b.text !== 'string' || b.text.length > 1000)) out.push('text is at most 1000 characters');
  return out;
}

/** The incident an employee report logs (kind `noRight` for a taken space, `full` for a full area). */
export function incidentOfReport(b: MeIncidentBody, id: string, employeeId: string, at: string, ownSpace?: string): Incident {
  const space = b.space?.trim() || ownSpace;
  const plate = (b.plate ?? '').trim().toUpperCase();
  const text = b.text?.trim() || (b.kind === 'full' ? 'Area full on arrival' : `Someone parked in ${space ? `space ${space}` : 'my space'}${plate ? ` (${plate})` : ''}`);
  return { id, at, by: employeeId, carParkId: b.carParkId, plate, kind: b.kind === 'full' ? 'full' : 'noRight', text, reportedBy: 'employee', ...(space ? { space } : {}) };
}

/** Open incidents for the dashboard to-do (B5): not closed, newest first, last 14 days. */
export function openIncidents(list: readonly Incident[], today: IsoDate): Incident[] {
  const from = new Date(`${today}T12:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 14);
  const since = from.toISOString().slice(0, 10);
  return list.filter((i) => !i.closedAt && i.at.slice(0, 10) >= since).sort((a, b) => b.at.localeCompare(a.at));
}

/** PUT /api/employees/:id/record: problems; empty = fine. */
export function staffRecordProblems(b: Partial<StaffRecordBody> | undefined): string[] {
  if (!b || typeof b !== 'object') return ['The body is a staff record'];
  const out: string[] = [];
  if (b.contractPct === undefined && b.firstDay === undefined) out.push('Give contractPct or firstDay');
  if (b.contractPct !== undefined && !(typeof b.contractPct === 'number' && Number.isInteger(b.contractPct) && b.contractPct >= 10 && b.contractPct <= 100)) out.push('contractPct is a whole number from 10 to 100');
  if (b.firstDay !== undefined && b.firstDay !== null && !(typeof b.firstDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.firstDay))) out.push('firstDay is YYYY-MM-DD or null');
  return out;
}

/** The employee after a staff record change (the last day stays as it is: it has its own route). */
export function withStaffRecord(e: Employee, b: StaffRecordBody): Employee {
  const next: Employee = { ...e, ...(b.contractPct !== undefined ? { contractPct: b.contractPct } : {}) };
  if (b.firstDay !== undefined) {
    const { from: _f, ...rest } = e.employment ?? {};
    const employment = b.firstDay ? { ...rest, from: b.firstDay } : rest;
    if (Object.keys(employment).length) next.employment = employment;
    else delete next.employment;
  }
  return next;
}

/**
 * R2 (run 5 A-03): the people a reply showed, for its audit line only. A symbol key: the JSON
 * sent never holds it (reception never gets ids), the API's read log does.
 */
export const AUDIT_PEOPLE: unique symbol = Symbol.for('pendular.auditPeople');

/** The reply without the employee id (reception never gets ids). Who was shown stays for the audit log. */
export function forReception(l: PlateLookup & { employeeId?: string; matches?: (PlateHit & { employeeId?: string })[] }): PlateLookup {
  const { employeeId, matches, ...rest } = l;
  const out: PlateLookup = { ...rest, ...(matches ? { matches: matches.map(strip) } : {}) };
  const people = [...new Set([employeeId, ...((matches ?? []) as { employeeId?: string }[]).map((m) => m.employeeId)].filter((x): x is string => !!x))];
  if (people.length) Object.defineProperty(out, AUDIT_PEOPLE, { value: people, enumerable: false });
  return out;
}

export const INCIDENT_KINDS = ['blocking', 'noRight', 'damage', 'other'] as const;

/** Problems with an incident before it is logged; empty = fine. */
export function incidentProblems(b: Partial<IncidentBody> | undefined, allowedCarPark: (id: string) => boolean): string[] {
  const out: string[] = [];
  if (!b || typeof b !== 'object') return ['The body is an incident'];
  if (typeof b.carParkId !== 'string' || !allowedCarPark(b.carParkId)) out.push('carParkId is a car park you work for');
  if (typeof b.plate !== 'string' || !plateKey(b.plate)) out.push('plate is required');
  if (!INCIDENT_KINDS.includes(b.kind as (typeof INCIDENT_KINDS)[number])) out.push(`kind is one of ${INCIDENT_KINDS.join(', ')}`);
  if (typeof b.text !== 'string' || !b.text.trim()) out.push('text is required');
  else if (b.text.length > 1000) out.push('text is at most 1000 characters');
  return out;
}

/** POST /api/reception/access: problems with the body; empty = fine. */
export function dayAccessProblems(b: Partial<DayAccessBody> | undefined, allowedCarPark: (id: string) => boolean, knownEmployee: (id: string) => boolean): string[] {
  const out: string[] = [];
  if (!b || typeof b !== 'object') return ['The body is a plate to let in'];
  if (typeof b.carParkId !== 'string' || !allowedCarPark(b.carParkId)) out.push('carParkId is a car park you work for');
  if (typeof b.plate !== 'string' || !plateKey(b.plate)) out.push('plate is required');
  if (typeof b.name !== 'string' || !b.name.trim()) out.push('name is required (the visitor, or the employee)');
  else if (b.name.length > 120) out.push('name is at most 120 characters');
  if (b.employeeId !== undefined && (typeof b.employeeId !== 'string' || !knownEmployee(b.employeeId))) out.push('employeeId is an employee');
  if (b.note !== undefined && (typeof b.note !== 'string' || b.note.length > 500)) out.push('note is at most 500 characters');
  return out;
}

/** The day access of one car park and day as gate rows (`why: 'added'`), after the planned rows. */
export function dayAccessRows(list: readonly DayAccess[], carParkId: string, date: IsoDate, nameOf: (employeeId: string) => string | undefined): (GateRow & { arrival: null; leaves: null })[] {
  return list
    .filter((a) => a.carParkId === carParkId && a.date === date)
    .map((a) => {
      const host = a.employeeId ? nameOf(a.employeeId) : undefined;
      // A visitor (a name that is not the employee's) shows with the host, like a visitor booking.
      const visitor = host && host !== a.name ? a.name : undefined;
      return { plate: a.plate, employeeId: a.employeeId ?? '', name: host ?? a.name, ...(visitor ? { visitor } : {}), why: 'added' as const, accessId: a.id, addedBy: a.by, part: 'full' as const, arrival: null, leaves: null };
    });
}

/** A day access from its body: plate upper case, trimmed text. */
export function dayAccessOf(b: DayAccessBody, id: string, date: IsoDate, by: string, at: string): DayAccess {
  return {
    id,
    carParkId: b.carParkId,
    date,
    plate: b.plate.trim().toUpperCase(),
    name: b.name.trim(),
    ...(b.employeeId ? { employeeId: b.employeeId } : {}),
    ...(b.note?.trim() ? { note: b.note.trim() } : {}),
    by,
    at,
  };
}

/** B5 (Q3): what the holder reads after reception let them in. */
export function letInNews(outcome: LetInResult['outcome'], employeeId: string): News {
  return outcome === 'tookBack'
    ? { employeeId, kind: 'deskAction', title: { en: 'Reception let you in', fr: 'La réception vous a laissé entrer', de: 'Der Empfang hat Sie hereingelassen', it: 'La reception ti ha fatto entrare' }, body: {
        en: 'You came in today after releasing your space: the release is taken back and there is no release credit for today.',
        fr: 'Vous êtes venu aujourd’hui après avoir libéré votre place : la libération est annulée et il n’y a pas de crédit pour aujourd’hui.',
        de: 'Sie sind heute gekommen, nachdem Sie Ihren Platz freigegeben hatten: Die Freigabe ist zurückgenommen, für heute gibt es keine Gutschrift.',
        it: 'Sei venuto oggi dopo aver liberato il tuo posto: la liberazione è annullata e oggi non c’è credito.',
      } }
    : { employeeId, kind: 'deskAction', title: { en: 'Reception gave you a day space', fr: 'La réception vous a donné une place du jour', de: 'Der Empfang hat Ihnen einen Tagesplatz gegeben', it: 'La reception ti ha dato un posto giornaliero' }, body: {
      en: 'Your released space was taken by a colleague today, so reception put you on a free day space. The day is charged like a booked day; your release credit stays.',
      fr: 'Votre place libérée a été reprise par un collègue aujourd’hui : la réception vous a mis sur une place du jour libre. Le jour est facturé comme un jour réservé ; votre crédit reste.',
      de: 'Ihr freigegebener Platz wurde heute von einer Kollegin oder einem Kollegen genutzt: Der Empfang hat Ihnen einen freien Tagesplatz gegeben. Der Tag kostet wie ein gebuchter Tag; Ihre Gutschrift bleibt.',
      it: 'Il tuo posto liberato è stato preso da un collega oggi: la reception ti ha messo su un posto giornaliero libero. Il giorno costa come un giorno prenotato; il tuo credito resta.',
    } };
}
