/**
 * Export of a whole desk list (tables review, Cyprien 15 Dec 2026: an Export on every list card).
 * GET /api/exports/list.xlsx|.csv?list=employees|grants|requests&cols=key:Label|… plus the list's own
 * query (filters, search, sort): every matching row, not the page, in the columns and order the desk
 * shows, headers in the desk's language. Logged as an export with its filters and a reason (names).
 */
import { EXPORT_LISTS, ROUTE_EXPORT_LISTS, SERVER_EXPORT_LISTS, exportRowId, isPathKey, pathValue, parseExportColumns, routeAccess, employeeListFor, toCsv, type EmployeeList, type EmployeeRow, type ExportList, type GrantList, type GrantRow, type RequestList, type RequestRow, type RouteExportList, type RouteKey } from '@pareto/parking/contract';
import { writeXlsx, type CellValue, type ColType } from '@pareto/parking/report';
import type { Lang, Localized } from '@pareto/parking/types';
import { HttpError, badRequest, type Service, type Who } from '../service.js';
import { employeeList } from './employees.js';
import { grantRoutes } from './grants.js';
import { peopleRoutes } from './people.js';
import type { Call, Handlers } from './router.js';
import { claimRoutes } from './claims.js';
import { deskRoutes } from './desk.js';
import { employeeRoutes } from './employees.js';
import { fleetRoutes } from './fleet.js';
import { receptionRoutes } from './reception.js';
import { tripRoutes } from './trips.js';

/** The handlers of the route-backed lists (ROUTE_EXPORT_LISTS). */
const routeHandlers = (): Handlers => ({ ...claimRoutes, ...deskRoutes, ...employeeRoutes, ...fleetRoutes, ...receptionRoutes, ...tripRoutes });

type ServerList = (typeof SERVER_EXPORT_LISTS)[number];
const LIST_ROUTE: Record<ServerList, RouteKey> = { employees: 'GET /api/employees', grants: 'GET /api/grants', requests: 'GET /api/desk/requests' };
const routeOf = (list: ExportList): RouteKey => (isRouteList(list) ? (ROUTE_EXPORT_LISTS[list].route as RouteKey) : LIST_ROUTE[list]);
const isRouteList = (list: string): list is RouteExportList => list in ROUTE_EXPORT_LISTS;

/** Any value of a row as a cell: words for enumerated values, a name in the desk's language, lists joined. */
function pathCell(raw: unknown, key: string, v: (field: string, value: string | null | undefined) => string, lang: Lang): CellValue {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' || typeof raw === 'boolean') return typeof raw === 'boolean' ? v(key, String(raw)) : raw;
  if (typeof raw === 'string') return v(key, raw);
  if (Array.isArray(raw)) return raw.map((x) => (typeof x === 'object' && x !== null ? String((x as { name?: unknown }).name ?? '') : v(key, String(x)))).filter(Boolean).join(', ');
  const o = raw as Record<string, unknown>;
  if (typeof o.fr === 'string') return String(o[lang] ?? o.fr);
  if (typeof o.name === 'string') return o.name;
  return null;
}

type Spec<T> = { keys: readonly string[]; type: Partial<Record<string, ColType>>; cell(r: T, key: string, v: (field: string, value: string | null | undefined) => string, name: (n: Localized | undefined) => string): CellValue };

const EMPLOYEES: Spec<EmployeeRow> = {
  keys: ['id', 'name', 'site', 'department', 'town', 'quality', 'segment', 'ptMin', 'carMin', 'ratio', 'holds', 'email', 'phone', 'firstDay', 'lastDay'],
  type: { ptMin: 'int', carMin: 'int', ratio: 'num2', firstDay: 'date', lastDay: 'date' },
  cell: (r, k, v) => {
    switch (k) {
      case 'id': return r.id;
      case 'name': return r.name;
      case 'site': return v('site', r.siteId);
      case 'department': return r.department;
      case 'town': return r.town;
      case 'quality': return v('quality', r.quality);
      case 'segment': return v('segment', r.segment);
      case 'ptMin': return r.ptMin;
      case 'carMin': return r.carMin;
      case 'ratio': return r.ptCarRatio === null ? null : Math.round(r.ptCarRatio * 100) / 100;
      case 'holds': return r.holds.map((h) => v('holds', h)).join(', ');
      case 'email': return r.contact?.email ?? null;
      case 'phone': return r.contact?.mobilePhone ?? r.contact?.internalPhone ?? null;
      case 'firstDay': return r.employment?.from ?? null;
      case 'lastDay': return r.employment?.to ?? null;
      default: return null;
    }
  },
};

const GRANTS: Spec<GrantRow> = {
  keys: ['id', 'person', 'personId', 'site', 'grant', 'kind', 'carPark', 'plate', 'from', 'to', 'state', 'price', 'requestId'],
  type: { from: 'date', to: 'date', price: 'chf' },
  cell: (r, k, v, name) => {
    switch (k) {
      case 'id': return r.id;
      case 'person': return r.employee.name;
      case 'personId': return r.employee.id;
      case 'site': return v('site', r.employee.siteId);
      case 'grant': return name(r.offer.name);
      case 'kind': return v('kind', r.kind);
      case 'carPark': return r.carPark ?? null;
      case 'plate': return r.plate ?? null;
      case 'from': return r.from;
      case 'to': return r.endedOn ?? r.to;
      case 'state': return v('state', r.state);
      case 'price': return r.subsidyChf !== undefined ? -r.subsidyChf : (r.priceChf ?? null);
      case 'requestId': return r.requestId;
      default: return null;
    }
  },
};

const REQUESTS: Spec<RequestRow> = {
  keys: ['id', 'person', 'personId', 'site', 'offer', 'kind', 'status', 'createdAt', 'decidedAt', 'from', 'to', 'dayCount', 'carPark', 'round', 'waitingOn', 'place'],
  type: { createdAt: 'date', decidedAt: 'date', from: 'date', to: 'date', dayCount: 'int', place: 'int' },
  cell: (r, k, v, name) => {
    switch (k) {
      case 'id': return r.id;
      case 'person': return r.employee.name;
      case 'personId': return r.employee.id;
      case 'site': return v('site', r.employee.siteId);
      case 'offer': return name(r.offer.name);
      case 'kind': return v('kind', r.kind);
      case 'status': return v('status', r.status);
      case 'createdAt': return r.createdAt.slice(0, 10);
      case 'decidedAt': return r.decidedAt?.slice(0, 10) ?? null;
      case 'from': return r.from ?? null;
      case 'to': return r.to ?? null;
      case 'dayCount': return r.dayCount ?? null;
      case 'carPark': return r.carPark ?? null;
      case 'round': return r.round ? name(r.round.name) : null;
      case 'waitingOn': return v('waitingOn', r.waitingOn);
      case 'place': return r.place ?? null;
      default: return null;
    }
  },
};

const SPECS = { employees: EMPLOYEES, grants: GRANTS, requests: REQUESTS } as Record<ServerList, Spec<unknown>>;

/** The rows of a whole list, as the list route answers them (role rules applied). */
async function allRows(svc: Service, who: Who, list: ExportList, q: URLSearchParams): Promise<unknown[]> {
  const query = new URLSearchParams(q);
  query.set('all', '1');
  for (const k of ['list', 'cols', 'values', 'lang', 'page', 'pageSize', 'limit', 'offset', 'ids']) query.delete(k);
  if (isRouteList(list)) {
    // The list's own route, as this desk user reads it; the screen's search and filters as row ids.
    const spec = ROUTE_EXPORT_LISTS[list];
    const fn = (routeHandlers() as Record<string, (c: Call<'GET /api/grants'>) => unknown>)[spec.route]!;
    const out = await fn({ svc, who, params: {}, query, body: undefined });
    const rows = ('rows' in spec ? pathValue(out, spec.rows) : out) as unknown[];
    const ids = q.get('ids') ? new Set(q.get('ids')!.split(',')) : null;
    return ids ? rows.filter((r) => ids.has(exportRowId(list, r))) : rows;
  }
  if (list === 'employees') {
    const out = employeeList(svc, query, { all: true });
    return (who.kind === 'desk' ? employeeListFor(who.user.role, out) : out).rows;
  }
  const fn = (list === 'grants' ? grantRoutes['GET /api/grants'] : peopleRoutes['GET /api/desk/requests']) as (c: Call<'GET /api/grants'>) => Promise<GrantList | RequestList> | GrantList | RequestList;
  return (await fn({ svc, who, params: {}, query, body: undefined })).rows;
}

/** Builds the table: headers from `cols`, enumerated values from `values` ("field.value:Label|…"). */
async function exportTable(svc: Service, who: Who, q: URLSearchParams): Promise<{ list: ExportList; header: string[]; types: ColType[]; rows: CellValue[][] }> {
  svc.deskRead(who);
  const list = q.get('list') as ExportList;
  if (!(EXPORT_LISTS as readonly string[]).includes(list)) badRequest(`list is one of ${EXPORT_LISTS.join(', ')}`);
  if (who.kind === 'desk') {
    const a = routeAccess(who.user.role, routeOf(list));
    if (!a.ok) throw new HttpError(403, a.code, a.message);
  }
  const spec = isRouteList(list) ? null : SPECS[list];
  const cols = parseExportColumns(q.get('cols'), spec ? spec.keys : isPathKey);
  if (!cols.length) badRequest(spec ? `cols names at least one of ${spec.keys.join(', ')}` : 'cols names at least one field');
  const labels = new Map<string, string>();
  for (const part of (q.get('values') ?? '').split('|')) {
    const i = part.indexOf(':');
    if (i > 0) labels.set(part.slice(0, i), part.slice(i + 1));
  }
  const sites = new Map(svc.db.meta.sites.map((s) => [s.id, s.name]));
  const v = (field: string, value: string | null | undefined): string => (value === null || value === undefined ? '' : (labels.get(`${field}.${value}`) ?? (field === 'site' ? (sites.get(value) ?? value) : value)));
  const lang = (['fr', 'en', 'de', 'it'] as Lang[]).find((l) => l === q.get('lang')) ?? 'fr';
  const name = (n: Localized | undefined) => (n ? (n[lang] ?? n.fr) : '');
  const raw = await allRows(svc, who, list, q);
  const rows = spec ? raw.map((r) => cols.map((c) => spec.cell(r, c.key, v, name))) : raw.map((r) => cols.map((c) => pathCell(pathValue(r, c.key), c.key, v, lang)));
  const types = cols.map((c): ColType => {
    if (spec) return spec.type[c.key] ?? 'text';
    // Route lists: dates and numbers keep their type when every value has it.
    const vals = rows.map((r) => r[cols.indexOf(c)]).filter((x) => x !== null && x !== undefined && x !== '');
    if (vals.length && vals.every((x) => typeof x === 'number')) return vals.every((x) => Number.isInteger(x)) ? 'int' : 'num2';
    if (vals.length && vals.every((x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x))) return 'date';
    return 'text';
  });
  return { list, header: cols.map((c) => c.label), types, rows };
}

export const listExportRoutes: Handlers = {
  'GET /api/exports/list.xlsx': async ({ svc, who, query }) => {
    const t = await exportTable(svc, who, query);
    return writeXlsx([
      { name: t.list, columns: t.header.map((h, i) => ({ header: h, type: t.types[i]! })), rows: t.rows },
      { kind: 'notes', name: 'Filters', title: `${svc.db.meta.company.name}: ${t.list}`, lines: [['Exported', svc.now], ['Rows', t.rows.length], ...[...query.entries()].filter(([k]) => !['cols', 'values', 'list'].includes(k)).map(([k, x]) => [k, x] as [string, string])] },
    ]);
  },
  'GET /api/exports/list.csv': async ({ svc, who, query }) => {
    const t = await exportTable(svc, who, query);
    return toCsv(t.header, t.rows);
  },
};

