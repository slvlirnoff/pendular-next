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
import { ROLE_ACCESS, type PersonView, type SearchResult, type DayAccessBody, type DeskArea, type IncidentBody, type PlateLookup, type ReceptionList, type ReceptionRow } from './daily.js';
import type { EmployeeList, GateRow } from './dto.js';
import type { FleetReport } from './fleet.js';
import { platesOf } from './person.js';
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
};

/** Read by every desk screen for names and settings (no personal data): any desk role. */
const ANY_DESK: ReadonlySet<RouteKey> = new Set<RouteKey>(['GET /api/company', 'GET /api/company/config', 'GET /api/desk-users']);

/** Reference lists the office roles' screens read (offer names, the staff list); not reception. */
const OFFICE_READS: ReadonlySet<RouteKey> = new Set<RouteKey>(['GET /api/offers', 'GET /api/offers/:id', 'GET /api/employees']);

/** Routes whose area is not the one of their screens. */
const AREA_OVERRIDES: Partial<Record<RouteKey, DeskArea[]>> = {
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
  'POST /api/places': ['config', 'fleet'],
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
const READ_POSTS: ReadonlySet<RouteKey> = new Set<RouteKey>(['POST /api/finance/whatif', 'POST /api/eligibility/count', 'POST /api/closures/impact', 'POST /api/fleet/blocks/impact', 'POST /api/travel/policy/preview', 'POST /api/audit/verify', 'POST /api/audit/export']);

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
]);

/**
 * Q4: a report answer for the viewer role, with every list of employee ids (finders, gaps,
 * drivers) emptied. Crews keep their number, each one emptied, so "97 crews" still reads right.
 */
export function forViewer<T>(out: T): T {
  const strip = (x: unknown, key?: string): unknown => {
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
  if (peopleScope(role) === 'basic') {
    return { q: r.q, people: r.people.map((p) => ({ ...p, line: { key: 'person.answer.basic', params: { department: p.department }, fallback: p.department } })), requests: [], spaces: [] };
  }
  return seesRequests ? r : { ...r, requests: [] };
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
  return forViewer({ ...rest, costChf: { fleet: r.costChf.fleet, claims: 0 }, video: { ...r.video, savedChf: 0 } });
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

/** The list as saved: trimmed, read-only set from the role (HR and finance read only). */
export function cleanDeskUsers(list: DeskUser[]): DeskUser[] {
  return list.map((u) => ({
    id: u.id,
    name: u.name.trim(),
    role: u.role,
    readOnly: u.role === 'hr' || u.role === 'finance' || u.role === 'viewer',
    ...(u.email ? { email: u.email.trim() } : {}),
    ...(u.siteIds?.length ? { siteIds: [...u.siteIds] } : {}),
    ...(u.carParkIds?.length ? { carParkIds: [...u.carParkIds] } : {}),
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
  }));
  return {
    carParkId,
    date,
    rows: out,
    counts: { all: out.length, visitors: out.filter((r) => r.why === 'visitor').length, bookings: out.filter((r) => r.why === 'booking').length, added: out.filter((r) => r.why === 'added').length },
  };
}

/**
 * GET /api/reception/plate: whose car it is and why it may park today. `rows` are today's gate rows
 * of the car parks the user works for; `employees` finds a declared plate that is not on the list
 * (the car has no right today). Unknown plate: `found` null.
 */
export function plateLookup(plate: string, date: IsoDate, rows: ReceptionGateRow[], employees: Employee[]): PlateLookup & { employeeId?: string } {
  const key = plateKey(plate);
  const byId = new Map(employees.map((e) => [e.id, e]));
  const row = key ? rows.find((r) => r.plate && plateKey(r.plate) === key) : undefined;
  if (row) {
    const e = byId.get(row.employeeId);
    return {
      plate,
      date,
      employeeId: row.employeeId,
      found: {
        name: row.visitor ?? row.name,
        department: e?.department ?? '',
        ...(e?.internalPhone ? { internalPhone: e.internalPhone } : {}),
        why: row.why,
        allowedToday: true,
        carParkId: row.carParkId,
        ...(row.space ? { space: row.space } : {}),
        ...(row.visitor ? { hostName: row.name } : {}),
      },
    };
  }
  const owner = key ? employees.find((e) => platesOf(e).some((p) => plateKey(p) === key)) : undefined;
  if (!owner) return { plate, date, found: null };
  return {
    plate,
    date,
    employeeId: owner.id,
    found: {
      name: `${owner.firstName} ${owner.lastName}`,
      department: owner.department,
      ...(owner.internalPhone ? { internalPhone: owner.internalPhone } : {}),
      why: 'none',
      allowedToday: false,
    },
  };
}

/** The reply without the employee id (reception never gets ids). */
export function forReception(l: PlateLookup & { employeeId?: string }): PlateLookup {
  const { employeeId: _id, ...rest } = l;
  return rest;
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
