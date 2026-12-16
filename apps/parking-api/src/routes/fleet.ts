/** Fleet desk (F5, A15 calendar, A16 vehicles): blocks, desk bookings, damage. Rules in `@pareto/parking/contract` (fleetDesk.ts), shared with mock mode. */
import { isPeriodGrant } from '@pareto/parking';
import { fleetDeskOps, FleetDeskError, licenceBodyProblem, licenceFrom, licenceList, licenceListQuery, licenceRowOf, type LicenceBody, type BlockBody, type DamageBody, type ReturnCheckBody, type DamageCorrectBody, type DamageDecideBody, type DeskFleetBookingBody, type DeskFleetBookingChange, type FleetDeskStore, type FleetVehicleBody, fleetReportOf, scope3Cat6Of, withoutPeople, type FleetReportStore } from '@pareto/parking/contract';
import { scope3Cat6Workbook } from '@pareto/parking/report';
import { licenceCheckPolicyOf, licenceNoShowNews, licenceNoShowsDue, noShowsDue } from '@pareto/parking/fleet';
import { HttpError, type Service } from '../service.js';
import { isWorkingDay } from '../util.js';
import { notifyEmployee } from '../notify.js';
import type { Handlers } from './router.js';
import { fileUrl } from './files.js';

function ops(svc: Service) {
  const store: FleetDeskStore = {
    vehicles: () => svc.db.all('fleetVehicles'),
    putVehicle: (v) => void svc.db.put('fleetVehicles', v),
    removeVehicle: (id) => void svc.db.remove('fleetVehicles', id),
    bookings: () => svc.db.all('fleetBookings'),
    putBooking: (b) => void svc.db.put('fleetBookings', b),
    blocks: () => svc.db.all('vehicleBlocks'),
    putBlock: (b) => void svc.db.put('vehicleBlocks', b),
    damage: () => svc.db.all('damageReports'),
    putDamage: (d) => void svc.db.put('damageReports', d),
    fileUrl: (id) => (svc.db.get('files', id) ? fileUrl(id) : undefined),
    trips: () => svc.db.all('businessTrips'),
    employee: (id) => svc.db.get('employees', id),
    sites: () => svc.db.meta.sites,
    carParks: () => svc.db.all('carParks'),
    config: () => svc.config,
    notify: (n) => void notifyEmployee(svc, n),
    newId: (p) => svc.db.nextId(p),
    now: () => svc.now,
    today: () => svc.today(),
    isWorkingDay: (d) => isWorkingDay(d, svc.holidays),
    deskUserName: (id) => svc.db.meta.deskUsers.find((u) => u.id === id)?.name,
  };
  return fleetDeskOps(store);
}

function run<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof FleetDeskError) throw new HttpError(e.status, e.code, e.message);
    throw e;
  }
}

const opt = (q: URLSearchParams, k: string) => (q.get(k) ? { [k]: q.get(k)! } : {});

/** T-012: pool-car bookings nobody took out by their end close as no-shows. Runs when the demo clock moves. */
export function closeNoShows(svc: Service): string[] {
  // Licence check at pick-up (Cyprien 14 Dec): the key window ended and the desk never saw the licence.
  const lookup = { vehicle: (id: string) => svc.db.get('fleetVehicles', id), employee: (id: string) => svc.db.get('employees', id) };
  const lic = licenceNoShowsDue(svc.db.all('fleetBookings'), lookup, svc.config, svc.now);
  for (const b of lic) {
    svc.db.put('fleetBookings', { ...b, status: 'noShow', noShowReason: 'licenceNotChecked' });
    const v = lookup.vehicle(b.vehicleId);
    if (v && svc.employee(b.employeeId)) notifyEmployee(svc, licenceNoShowNews(b, v));
  }
  const due = noShowsDue(svc.db.all('fleetBookings'), svc.now);
  for (const b of due) svc.db.put('fleetBookings', { ...b, status: 'noShow' });
  return [...lic, ...due].map((b) => b.id);
}

export const fleetRoutes: Handlers = {
  'GET /api/fleet/calendar': ({ svc, who, query }) => {
    svc.deskRead(who);
    return run(() => ops(svc).calendar({ ...opt(query, 'siteId'), ...opt(query, 'kind'), ...opt(query, 'from'), ...opt(query, 'to') }));
  },
  'GET /api/fleet/vehicles': ({ svc, who, query }) => {
    svc.deskRead(who);
    return ops(svc).vehicleRows(opt(query, 'siteId'));
  },
  'GET /api/fleet/overview': ({ svc, who, query }) => {
    svc.deskRead(who);
    return ops(svc).overview(opt(query, 'siteId'));
  },
  'POST /api/fleet/vehicles': ({ svc, who, body }) => {
    svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).createVehicle(body as FleetVehicleBody));
  },
  'GET /api/fleet/vehicles/:id': ({ svc, who, params }) => {
    svc.deskRead(who);
    return run(() => ops(svc).vehicleDetail(params.id));
  },
  'PUT /api/fleet/vehicles/:id': ({ svc, who, params, body }) => {
    svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).updateVehicle(params.id, body as FleetVehicleBody));
  },
  'DELETE /api/fleet/vehicles/:id': ({ svc, who, params }) => {
    svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).deleteVehicle(params.id));
  },
  'POST /api/fleet/vehicles/:id/damage': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).deskDamage(params.id, body as DamageBody, by));
  },
  'PUT /api/fleet/damage/:id': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).correctDamage(params.id, body as DamageCorrectBody, by));
  },
  'GET /api/fleet/blocks': ({ svc, who, query }) => {
    svc.deskRead(who);
    return ops(svc).listBlocks(opt(query, 'vehicleId'));
  },
  'POST /api/fleet/blocks/impact': ({ svc, who, body, query }) => {
    svc.deskRead(who);
    return run(() => ops(svc).impact(body as BlockBody, query.get('id') ?? undefined));
  },
  'POST /api/fleet/blocks': ({ svc, who, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).createBlock(body as BlockBody, by));
  },
  'PUT /api/fleet/blocks/:id': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).updateBlock(params.id, body as BlockBody, by));
  },
  'DELETE /api/fleet/blocks/:id': ({ svc, who, params }) => {
    svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).cancelBlock(params.id));
  },
  'POST /api/fleet/bookings': ({ svc, who, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).book(body as DeskFleetBookingBody, by));
  },
  'PUT /api/fleet/bookings/:id': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).change(params.id, body as DeskFleetBookingChange, by));
  },
  'POST /api/fleet/bookings/:id/check': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).checkReturn(params.id, body as ReturnCheckBody, by));
  },
  'DELETE /api/fleet/bookings/:id': ({ svc, who, params }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).cancel(params.id, by));
  },
  // Y10: driving licences the desk has seen, with their end date.
  'GET /api/fleet/licences': ({ svc, who, query }) => {
    svc.deskRead(who);
    return licenceListQuery(licenceList(svc.db.all('employees'), svc.today(), { config: svc.config, now: svc.now, bookings: svc.db.all('fleetBookings'), vehicles: svc.db.all('fleetVehicles') }), query);
  },
  'PUT /api/fleet/licences/:employeeId': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    const e = svc.db.get('employees', params.employeeId);
    if (!e) throw new HttpError(404, 'notFound', `No employee ${params.employeeId}`);
    const p = licenceBodyProblem(body);
    if (p) throw new HttpError(400, 'badRequest', p);
    const next = { ...e, licence: licenceFrom(body as LicenceBody, by, svc.now) };
    svc.db.put('employees', next);
    return licenceRowOf(next, svc.today(), licenceCheckPolicyOf(svc.config).recheckMonths)!;
  },
  'DELETE /api/fleet/licences/:employeeId': ({ svc, who, params }) => {
    svc.deskWrite(who, 'fleet');
    const e = svc.db.get('employees', params.employeeId);
    if (!e) throw new HttpError(404, 'notFound', `No employee ${params.employeeId}`);
    const { licence, ...rest } = e;
    if (licence) svc.db.put('employees', rest);
    return { employeeId: e.id, removed: !!licence };
  },
  'POST /api/fleet/damage/:id/decide': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'fleet');
    return run(() => ops(svc).decideDamage(params.id, body as DamageDecideBody, by));
  },
};

/** F8: the fleet and travel report (A18) and the Scope 3 category 6 workbook. */
export function reportStore(svc: Service): FleetReportStore {
  return {
    trips: () => svc.db.all('businessTrips'),
    bookings: () => svc.db.all('fleetBookings'),
    vehicles: () => svc.db.all('fleetVehicles'),
    claims: () => svc.db.all('expenseClaims'),
    places: () => svc.db.all('places'),
    // Only spaces (period attributions) are read: one slice, not every day's attribution.
    grants: () => svc.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? [],
    employeeSite: (id) => svc.db.get('employees', id)?.siteId,
    sites: () => svc.db.meta.sites,
    config: () => svc.config,
    companyName: () => svc.db.meta.company.name,
    today: () => svc.today(),
    now: () => svc.now,
    isWorkingDay: (d) => isWorkingDay(d, svc.holidays),
    blocks: () => svc.db.all('vehicleBlocks'),
    damage: () => svc.db.all('damageReports'),
  };
}

export const fleetReportRoutes: Handlers = {
  'GET /api/reports/fleet': ({ svc, who, query }) => {
    svc.deskRead(who);
    return run(() => fleetReportOf(reportStore(svc), { from: query.get('from'), to: query.get('to'), siteId: query.get('siteId') }));
  },
  'GET /api/exports/scope3-cat6.xlsx': ({ svc, who, query }) => {
    svc.deskRead(who);
    const s = reportStore(svc);
    const x = run(() => scope3Cat6Of(s, { year: query.get('year') }));
    const viewer = who.kind === 'desk' && who.user.role === 'viewer';
    return scope3Cat6Workbook(viewer ? withoutPeople(x.foot) : x.foot, x.lines, { year: x.year, generatedAt: svc.now, company: s.companyName(), policy: x.policy, siteName: x.siteName });
  },
};
