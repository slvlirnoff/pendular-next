/**
 * P8: desk users and roles, reception (M9, screen A14). Role limits per route are checked for
 * every route in app.ts (`Service.roleAllows`, rules in contract/reception.ts); here reception
 * is also kept to the car parks it works for (`DeskUser.carParkIds`).
 */
import { costKey } from '../state.js';
import { carParksOf, letInNews, incidentOfReport, meIncidentProblems, nearestSpace, type MeIncidentBody, type MeIncidentResult, type TakeSpaceResult, cleanDeskUsers, arrivalProblem, withArrival, visitorArrivedNews, visitorsLateDue, visitorLateNews, type VisitorArrivalBody, dayAccessOf, dayAccessProblems, deskUsersProblems, forReception, incidentProblems, laterPlatesOf, replacedPlatesOf, plateKey, plateLookup, receptionList, releasesForLookup, type LetInBody, type LetInResult, type LookupExtras, type ReceptionGateRow, receptionTaxiStep, taxiRows, type TaxiStepBody } from '@pareto/parking/contract';
import { fullSlot, isPeriodGrant, slotWithin } from '@pareto/parking';
import { isPermitGrant } from '../service.js';
import type { Booking, DeskUser, Incident } from '@pareto/parking/types';
import { HttpError, badRequest, conflict, dateParam, notFound, type Service, type Who } from '../service.js';
import { activeOn, dailyCapacity, engine } from '../domain/engine.js';
import { notifyEmployee } from '../notify.js';
import { addDays, localDate } from '../util.js';
import { gate } from './reports.js';
import type { Handlers } from './router.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The car parks the caller works for (all for a desk user with none set, or no user). */
function scope(svc: Service, who: Who): string[] {
  const all = svc.db.all('carParks').map((c) => c.id);
  const mine = who.kind === 'desk' ? carParksOf(who.user) : null;
  return mine ? all.filter((id) => mine.includes(id)) : all;
}

function carParkIn(svc: Service, who: Who, id: string | null): string {
  const allowed = scope(svc, who);
  const cp = id ?? allowed[0] ?? notFound('car park (none yet: add one in onboarding)');
  svc.db.get('carParks', cp) ?? notFound(`car park ${cp}`);
  if (!allowed.includes(cp)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${cp}`);
  return cp;
}

function day(svc: Service, query: URLSearchParams): string {
  const date = dateParam(query, 'date', svc.today());
  if (!DATE.test(date)) badRequest('date is YYYY-MM-DD');
  return date;
}

/** Free day spaces in a car park today (occasional pools and open releases), as Book a day counts them. */
export function freeDayIn(svc: Service, carParkId: string, date: string): number {
  return dailyCapacity(date, [carParkId], svc.ctxWindow(date, date));
}

/** B5 (Y4): what the lookup knows besides the gate rows: today's releases, later plates, free day spaces, sites. */
function extrasFor(svc: Service, parks: string[], date: string): LookupExtras {
  const full = fullSlot(svc.config);
  // ST10b: grants that ran in the last year up to those starting later (later plates), not all of history.
  // ST10c: plates live on period attributions (spaces); day attributions only of the day itself.
  const grants = [...(svc.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? []).filter((g) => (g.endedOn ?? g.to) >= addDays(date, -366)), ...svc.db.range('grants', date, date).filter((g) => !isPeriodGrant(g))];
  const sites = new Set(parks.map((cp) => svc.db.get('carParks', cp)?.siteId).filter((x): x is string => !!x));
  return {
    releases: releasesForLookup(svc.db.all('releases'), new Map(grants.map((g) => [g.id, g])), new Map(svc.db.getMany('employees', [...new Set(svc.db.all('releases').filter((r) => r.date === date).map((r) => r.employeeId))]).map((e) => [e.id, e])), date, parks, (r) => slotWithin(svc.config, { slotId: full.id }, r)),
    laterPlates: laterPlatesOf(grants, date),
    replacedPlates: replacedPlatesOf(grants, date),
    freeDaySpaces: (cp) => freeDayIn(svc, cp, date),
    siteIds: [...sites],
  };
}

/**
 * B5 (Q3): a permit holder who released today arrives. Not rebooked: the release is taken back
 * (no credit). Rebooked: a free day space of the car park, if one is free (charged as a day).
 */
export function letIn(svc: Service, by: string, carParkId: string, releaseId: string): LetInResult {
  const rel = svc.db.get('releases', releaseId) ?? notFound(`release ${releaseId}`);
  const today = svc.today();
  if (rel.carParkId !== carParkId || rel.date !== today || rel.undoneAt) conflict('notReleasedToday', 'This person has not released a space here today');
  const e = svc.employee(rel.employeeId);
  const g = svc.db.get('grants', rel.grantId);
  const extras = releasesForLookup([rel], new Map(g ? [[g.id, g]] : []), new Map([[e.id, e]]), today, [carParkId], () => true)[0];
  const plate = extras?.plate ?? null;
  const name = svc.nameOf(e);
  if (!rel.rebookedBy) {
    svc.db.put('releases', { ...rel, undoneAt: svc.now });
    notifyEmployee(svc, letInNews('tookBack', e.id));
    return { outcome: 'tookBack', name, plate, carParkId, ...(extras?.space ? { space: extras.space } : {}) };
  }
  const full = fullSlot(svc.config);
  // Cyprien 14 Dec: a free day space, else a release taken for it; never over capacity.
  const id = svc.db.nextId('B-R');
  const got = engine.freeDaySpace(svc.ctx(), [carParkId], today, { slotId: full.id, part: 'full' }, 'occasional', id) ?? conflict('noFreeSpace', 'Your space was given to someone else today and no day space is free: the person parks elsewhere today');
  for (const x of got.releases) svc.db.put('releases', x);
  const { releases: _rel, ...where } = got;
  const b: Booking = { id, employeeId: e.id, ...where, date: today, part: 'full', slotId: full.id, status: 'granted', createdAt: svc.now, madeBy: { deskUserId: by, at: svc.now }, ...(plate ? { plate } : {}) };
  svc.saveBooking(b);
  notifyEmployee(svc, letInNews('daySpace', e.id));
  return { outcome: 'daySpace', name, plate, carParkId };
}

export const receptionRoutes: Handlers = {
  'GET /api/desk-users': ({ svc, who }) => {
    svc.deskRead(who);
    return svc.db.meta.deskUsers;
  },
  'PUT /api/desk-users': ({ svc, who, body }) => {
    svc.deskWrite(who, 'users');
    const problems = deskUsersProblems(body, new Set(svc.db.all('carParks').map((c) => c.id)), new Set(svc.db.meta.sites.map((s) => s.id)));
    if (problems.length) badRequest(problems.join('; '));
    const list = cleanDeskUsers(body as DeskUser[]);
    for (const u of list) if (u.employeeId && !svc.db.get('employees', u.employeeId)) badRequest(`${u.name}: no employee ${u.employeeId}`);
    if (new Set(list.flatMap((u) => (u.employeeId ? [u.employeeId] : []))).size !== list.filter((u) => u.employeeId).length) badRequest('One employee record per desk user');
    // Nobody signs themself out of the desk: the caller keeps a mobility manager role.
    if (who.kind === 'desk' && !list.some((u) => u.id === who.user.id && u.role === 'mobilityManager')) badRequest('You cannot remove your own mobility manager role');
    svc.db.meta.deskUsers = list;
    svc.db.touchMeta();
    return list;
  },

  'GET /api/reception/today': ({ svc, who, query }) => {
    svc.deskRead(who);
    const carParkId = carParkIn(svc, who, query.get('carParkId'));
    const date = day(svc, query);
    return receptionList(carParkId, date, gate(svc, carParkId, date));
  },
  'GET /api/reception/plate': ({ svc, who, query }) => {
    svc.deskRead(who);
    const plate = (query.get('plate') ?? '').trim();
    const date = day(svc, query);
    if (!plateKey(plate)) return { plate, date, found: null };
    const parks = query.get('carParkId') ? [carParkIn(svc, who, query.get('carParkId'))] : scope(svc, who);
    const rows: ReceptionGateRow[] = parks.flatMap((cp) => gate(svc, cp, date).map((r) => ({ ...r, carParkId: cp })));
    return forReception(plateLookup(plate, date, rows, svc.db.all('employees'), extrasFor(svc, parks, date)));
  },
  // JM task 2 (O6, O8): taxis for visitors, booked by reception (or the mobility desk), the fare entered after the ride.
  'GET /api/reception/taxis': ({ svc, who, query }) => {
    svc.deskRead(who);
    // ST10b: the requests with a taxi (one slice) and their people, not every request.
    const taxis = (svc.db.by('requests', 'costs', costKey).get('c') ?? []).filter((r) => !!r.taxi);
    return taxiRows(taxis, svc.db.getMany('employees', [...new Set(taxis.map((r) => r.employeeId))]), { state: query.get('state') === 'all' ? 'all' : 'open', now: svc.now });
  },
  'POST /api/reception/taxis/:id': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'reception');
    const res = receptionTaxiStep(svc.db.get('requests', params.id!), body as TaxiStepBody, { now: svc.now, by });
    if ('bad' in res) throw new HttpError(res.status, res.status === 404 ? 'notFound' : res.status === 400 ? 'badRequest' : 'conflict', res.bad);
    return svc.db.put('requests', res.request);
  },
  // B5 (Q3): "Let in" a permit holder who released today.
  'POST /api/reception/let-in': ({ svc, who, body }) => {
    const by = svc.deskWrite(who, 'reception');
    const b = body as Partial<LetInBody> | undefined;
    if (!b || typeof b.releaseId !== 'string' || typeof b.carParkId !== 'string') badRequest('carParkId and releaseId are required');
    const cp = carParkIn(svc, who, b!.carParkId!);
    return letIn(svc, by, cp, b!.releaseId!);
  },
  'GET /api/reception/incidents': ({ svc, who, query }) => {
    svc.deskRead(who);
    const allowed = new Set(scope(svc, who));
    const cp = query.get('carParkId');
    if (cp && !allowed.has(cp)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${cp}`);
    const date = query.get('date');
    if (date && !DATE.test(date)) badRequest('date is YYYY-MM-DD');
    return svc.db
      .all('incidents')
      .filter((i) => allowed.has(i.carParkId) && (!cp || i.carParkId === cp) && (!date || localDate(i.at) === date))
      .sort((a, b) => b.at.localeCompare(a.at));
  },
  // Cyprien 10 Dec: reception lets a plate in for today (a visitor with no booking, another car).
  'POST /api/reception/access': ({ svc, who, body }) => {
    const by = svc.deskWrite(who, 'reception');
    const allowed = new Set(scope(svc, who));
    const problems = dayAccessProblems(body, (id) => allowed.has(id) && !!svc.db.get('carParks', id), (id) => !!svc.db.get('employees', id));
    if (problems.length) badRequest(problems.join('; '));
    const access = dayAccessOf(body, svc.db.nextId('DA-'), svc.today(), by, svc.now);
    svc.db.meta.dayAccess = [...(svc.db.meta.dayAccess ?? []), access];
    svc.db.touchMeta();
    return access;
  },
  // Cyprien 14 Dec: reception ticks a visitor in; the host gets a note.
  'POST /api/reception/visitors/:id/arrived': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, 'reception');
    const undo = (body as VisitorArrivalBody | undefined)?.undo === true;
    const b = svc.db.get('bookings', params.id);
    const p = arrivalProblem(b, svc.today(), undo);
    if (p) throw new HttpError(p.status, p.code, p.message);
    if (!scope(svc, who).includes(b!.carParkId)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${b!.carParkId}`);
    const next = withArrival(b!, by, svc.now, undo);
    svc.db.put('bookings', next);
    if (!undo && svc.db.get('employees', next.employeeId)) notifyEmployee(svc, visitorArrivedNews(next, svc.now));
    return { bookingId: next.id, visitor: next.visitor!, ...(next.arrivedAt ? { arrivedAt: next.arrivedAt } : {}) };
  },
  'DELETE /api/reception/access/:id': ({ svc, who, params }) => {
    svc.deskWrite(who, 'reception');
    const list = svc.db.meta.dayAccess ?? [];
    const access = list.find((a) => a.id === params.id) ?? notFound(`day access ${params.id}`);
    if (!scope(svc, who).includes(access.carParkId)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${access.carParkId}`);
    svc.db.meta.dayAccess = list.filter((a) => a.id !== access.id);
    svc.db.touchMeta();
    return access;
  },
  'POST /api/reception/incidents': ({ svc, who, body }) => {
    const by = svc.deskWrite(who, 'reception');
    const allowed = new Set(scope(svc, who));
    const problems = incidentProblems(body, (id) => allowed.has(id) && !!svc.db.get('carParks', id));
    if (problems.length) badRequest(problems.join('; '));
    const date = svc.today();
    const rows: ReceptionGateRow[] = gate(svc, body.carParkId, date).map((r) => ({ ...r, carParkId: body.carParkId }));
    const owner = plateLookup(body.plate, date, rows, svc.db.all('employees')).employeeId;
    const inc: Incident = {
      id: svc.db.nextId('INC-'),
      at: svc.now,
      by,
      carParkId: body.carParkId,
      plate: body.plate.trim().toUpperCase(),
      ...(owner ? { employeeId: owner } : {}),
      kind: body.kind,
      text: body.text.trim(),
    };
    svc.db.put('incidents', inc);
    return inc;
  },

  // B5 (QW1): the desk closes an incident on its to-do list.
  'POST /api/desk/incidents/:id/close': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who, who.kind === 'desk' && who.user.role === 'reception' ? 'reception' : undefined);
    const inc = svc.db.get('incidents', params.id) ?? notFound(`incident ${params.id}`);
    if (who.kind === 'desk' && who.user.role === 'reception' && !scope(svc, who).includes(inc.carParkId)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${inc.carParkId}`);
    if (inc.closedAt) return inc;
    // sim-world-1: an incident closes with what was done about it.
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!reason) badRequest('Closing an incident needs a reason: say what was done about it');
    return svc.db.put('incidents', { ...inc, closedAt: svc.now, closedBy: by, closeReason: reason });
  },
  // B5 (QW1): "Someone is in my space" or "Area full", from the employee's Today.
  'POST /api/me/incidents': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    const b = body as MeIncidentBody;
    const problems = meIncidentProblems(b, (id) => !!svc.db.get('carParks', id));
    if (problems.length) badRequest(problems.join('; '));
    const today = svc.today();
    const own = svc.grantsOf(e.id).find((g) => isPermitGrant(g) && g.carParkId === b.carParkId && activeOn(g, today))?.space;
    const inc = incidentOfReport(b, svc.db.nextId('INC-'), e.id, svc.now, own);
    // The plate's owner, when it is a colleague's car (their history shows it; the reporter never sees who).
    const key = plateKey(inc.plate);
    const owner = key ? svc.db.all('employees').find((x) => x.id !== e.id && (x.declared.plates ?? []).concat((x.vehicles ?? []).map((v) => v.plate)).some((p) => plateKey(p) === key)) : undefined;
    svc.db.put('incidents', { ...inc, ...(owner ? { employeeId: owner.id } : {}) });
    // Review fix: a space is offered only to someone who could park at this site today.
    const right = parkingRightToday(svc, e.id, svc.db.get('carParks', b.carParkId)?.siteId, today);
    return { incident: inc, nearest: right ? nearestFor(svc, b.carParkId, today) : null, ...(right ? {} : { noRightToday: true as const }) } satisfies MeIncidentResult;
  },
  'POST /api/me/incidents/:id/take': ({ svc, who, params }) => {
    const e = svc.employeeOf(who);
    const inc = svc.db.get('incidents', params.id) ?? notFound(`incident ${params.id}`);
    const today = svc.today();
    if (inc.by !== e.id || inc.reportedBy !== 'employee') throw new HttpError(403, 'notYours', 'Only your own report');
    if (inc.at.slice(0, 10) !== today) conflict('notToday', 'The space is offered on the day of the report only');
    if (inc.bookingId) conflict('alreadyTaken', 'You already have a space for this report');
    // Review fix: only someone who could park at this site today (a permit not released, or a granted
    // day), and one free space a day: the report must not become free parking.
    const right = parkingRightToday(svc, e.id, svc.db.get('carParks', inc.carParkId)?.siteId, today) ?? conflict('noRightToday', 'You have no space at this site today: book a day instead');
    if (svc.bookingsOf(e.id).some((x) => x.date === today && x.status === 'granted' && x.incidentId)) conflict('alreadyTaken', 'You already have a space for today after a report');
    const near = nearestFor(svc, inc.carParkId, today) ?? conflict('noFreeSpace', 'No day space is free at your site now');
    const full = fullSlot(svc.config);
    const plate = e.vehicles?.find((v) => v.kind === 'car')?.plate ?? e.declared.plates?.[0];
    // Cyprien 14 Dec: a free day space, else a release taken for it; never over capacity.
    const id = svc.db.nextId('B-I');
    const got = engine.freeDaySpace(svc.ctx(), [near.carParkId], today, { slotId: full.id, part: 'full' }, 'occasional', id) ?? conflict('noFreeSpace', 'No day space is free at your site now');
    for (const x of got.releases) svc.db.put('releases', x);
    const { releases: _rel, ...where } = got;
    const booking: Booking = { id, employeeId: e.id, ...where, date: today, part: 'full', slotId: full.id, status: 'granted', createdAt: svc.now, incidentId: inc.id, ...(plate ? { plate } : {}) };
    // The day already booked is replaced by this one (not charged twice, not counted twice).
    if (right.booking) svc.db.put('bookings', { ...right.booking, status: 'cancelled' });
    const saved = svc.saveBooking(booking);
    const next = svc.db.put('incidents', { ...inc, bookingId: saved.id });
    const { employeeId: _owner, ...mine } = next;
    return { incident: mine, carParkId: near.carParkId, bookingId: saved.id } satisfies TakeSpaceResult;
  },
};

/**
 * B5 review: may this employee park at this site today? A granted day there (returned, so a space
 * given after a report replaces it), or a permit there that is not released for the whole day.
 * Null = no right today.
 */
function parkingRightToday(svc: Service, employeeId: string, siteId: string | undefined, date: string): { booking?: Booking } | null {
  if (!siteId) return null;
  const siteOf = (cp?: string) => (cp ? svc.db.get('carParks', cp)?.siteId : undefined);
  const booking = svc.bookingsOf(employeeId).find((x) => x.date === date && x.status === 'granted' && !x.incidentId && siteOf(x.carParkId) === siteId);
  if (booking) return { booking };
  const full = fullSlot(svc.config);
  const released = new Set(svc.db.all('releases').filter((r) => r.employeeId === employeeId && r.date === date && !r.undoneAt && slotWithin(svc.config, { slotId: full.id }, r)).map((r) => r.grantId));
  return svc.grantsOf(employeeId).some((g) => isPermitGrant(g) && activeOn(g, date) && siteOf(g.carParkId) === siteId && !released.has(g.id)) ? {} : null;
}

/** B5 (QW1): today's nearest free day space from a car park: the same one, else the site's others. */
function nearestFor(svc: Service, carParkId: string, date: string) {
  const cp = svc.db.get('carParks', carParkId);
  const parks = svc.db.all('carParks').filter((c) => c.siteId === cp?.siteId && c.kind !== 'rented');
  return nearestSpace(carParkId, parks.map((c) => ({ carParkId: c.id, free: freeDayIn(svc, c.id, date) })));
}

/** Cyprien 14 Dec: a visitor nobody ticked in 30 minutes after the expected time: one note to the host. Runs when the demo clock moves. */
export function remindLateVisitors(svc: Service): string[] {
  const due = visitorsLateDue(svc.db.all('bookings'), svc.today(), svc.now, svc.config.timezone);
  for (const b of due) {
    svc.db.put('bookings', { ...b, lateNoticeAt: svc.now });
    if (svc.db.get('employees', b.employeeId)) notifyEmployee(svc, visitorLateNews(b));
  }
  return due.map((b) => b.id);
}
