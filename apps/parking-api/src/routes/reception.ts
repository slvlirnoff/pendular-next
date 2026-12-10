/**
 * P8: desk users and roles, reception (M9, screen A14). Role limits per route are checked for
 * every route in app.ts (`Service.roleAllows`, rules in contract/reception.ts); here reception
 * is also kept to the car parks it works for (`DeskUser.carParkIds`).
 */
import { carParksOf, cleanDeskUsers, dayAccessOf, dayAccessProblems, deskUsersProblems, forReception, incidentProblems, plateKey, plateLookup, receptionList, type ReceptionGateRow } from '@pareto/parking/contract';
import type { DeskUser, Incident } from '@pareto/parking/types';
import { HttpError, badRequest, dateParam, notFound, type Service, type Who } from '../service.js';
import { localDate } from '../util.js';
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
    return forReception(plateLookup(plate, date, rows, svc.db.all('employees')));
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
};
