/**
 * P9 (M10, screen E7): "Something changed?" (life events), a long-leave suspension request, the
 * person's general thread with the desk ("Ask the desk"), and the desk changing an address for
 * someone. The rules are in `@pareto/parking/contract` (deskThread.ts), shared with the fixture API.
 * Granting a suspension request runs P3's suspend (`grantSuspension`, called from the decide route).
 */
import { addressDecisionNews,
  checkAddressBody,
  deskThreadFor,
  lifeEventOptions,
  linkSuspension,
  markThreadRead,
  plateChangesAfter,
  suspendActionOf,
  suspensionProblem,
  suspensionRequest,
  suspensionSentence,
  threadNews,
  threadProblem,
  writeThreadMessage,
  type MessageSide,
} from '@pareto/parking/contract';
import type { Employee, HomeAddress, ParkingRequest } from '@pareto/parking/types';
import { HttpError, badRequest, conflict, type Service, type Who } from '../service.js';
import { approveMove } from '../domain/address.js';
import { notifyEmployee } from '../notify.js';
import { proofsFrom } from './files.js';
import { runGrantAction } from './grants.js';
import type { Handlers } from './router.js';

const answerDays = (svc: Service) => svc.config.notifications?.deskAnswerWorkingDays;

function view(svc: Service, e: Employee, side: MessageSide) {
  return deskThreadFor(e.id, svc.db.all('deskThread'), side, answerDays(svc));
}

function write(svc: Service, e: Employee, side: MessageSide, by: string, body: Parameters<typeof writeThreadMessage>[2]) {
  const problem = threadProblem(body, side);
  if (problem) badRequest(problem);
  const id = svc.db.nextId('T-');
  const attachments = side === 'employee' ? proofsFrom(svc, e, body.attachments, (i) => `${id}-${i + 1}`) : undefined;
  const { message, answered } = writeThreadMessage(e.id, svc.db.all('deskThread'), body, side, by, svc.now, id, attachments);
  svc.db.put('deskThread', message);
  for (const m of answered) svc.db.put('deskThread', m);
  const news = threadNews(message);
  if (news) notifyEmployee(svc, news);
  return message;
}

/**
 * The desk grants a long-leave request: P3's suspend on the grant (no fee, the space to the
 * occasional pool, the place kept), the suspension names the request, the request reads granted.
 */
export function grantSuspension(svc: Service, r: ParkingRequest, by: string, reason?: string): void {
  const action = suspendActionOf(r);
  const g = r.suspension ? svc.db.get('grants', r.suspension.grantId) : undefined;
  if (!action || !g) conflict('noGrant', 'The attribution to suspend is gone');
  try {
    // The person hears of it once, through the decision (afterWrite), not twice.
    runGrantAction(svc, g!, action!, by, { quiet: true });
  } catch (e) {
    if (e instanceof HttpError) conflict('cannotSuspend', e.message);
    throw e;
  }
  svc.db.put('grants', linkSuspension(svc.db.get('grants', g!.id)!, r));
  const sentence = suspensionSentence(r, svc.offerOf(r).name);
  const now = svc.db.get('requests', r.id) ?? r;
  svc.db.put('requests', {
    ...now,
    status: 'granted',
    inbox: [],
    decision: { at: svc.now, by, outcome: 'granted', ...(reason ? { reason } : {}), sentence },
    history: [...now.history, { at: svc.now, by, kind: 'decided', action: 'grant', status: 'granted', sentence }],
  });
}

/** A new vehicle on "My commute": a permit's plate follows from tomorrow (P3 changeVehicle). */
export function followVehicles(svc: Service, e: Employee): void {
  for (const c of plateChangesAfter(svc.grantsOf(e.id), e.id, e.vehicles ?? [], svc.today(), (g) => svc.db.get('requests', g.requestId)?.plate ?? e.declared.plates?.[0])) {
    runGrantAction(svc, c.grant, { action: 'changeVehicle', plate: c.plate, from: c.from }, e.id, { quiet: true });
  }
}

export const threadRoutes: Handlers = {
  'GET /api/me/life-events': ({ svc, who }) => {
    const e = svc.employeeOf(who);
    return lifeEventOptions({ employee: e, offers: svc.db.all('offers'), grants: svc.grantsOf(e.id), requests: svc.requestsOf(e.id), today: svc.today() });
  },

  'POST /api/me/suspensions': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    const g = body?.grantId ? svc.db.get('grants', body.grantId) : undefined;
    const problem = suspensionProblem(body, g, e.id, svc.requestsOf(e.id), svc.today());
    if (problem) badRequest(problem);
    return svc.db.put('requests', suspensionRequest(svc.db.nextId('R-W'), g!, body, e.id, svc.now));
  },

  'GET /api/me/desk-thread': ({ svc, who }) => view(svc, svc.employeeOf(who), 'employee'),

  'POST /api/me/desk-thread': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    return write(svc, e, 'employee', e.id, body);
  },

  'POST /api/me/desk-thread/read': ({ svc, who }) => {
    const e = svc.employeeOf(who);
    for (const m of markThreadRead(svc.db.all('deskThread'), e.id, 'employee', svc.now)) svc.db.put('deskThread', m);
    return view(svc, e, 'employee');
  },

  'GET /api/desk/people/:id/thread': ({ svc, who, params }) => {
    svc.deskRead(who);
    return view(svc, svc.employee(params.id), 'desk');
  },

  'POST /api/desk/people/:id/thread': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    return write(svc, svc.employee(params.id), 'desk', by, body);
  },

  'POST /api/desk/people/:id/thread/read': ({ svc, who, params }) => {
    svc.deskRead(who);
    const e = svc.employee(params.id);
    // HR and finance read without clearing what the mobility desk has to read.
    if (who.kind === 'desk' && !who.user.readOnly) for (const m of markThreadRead(svc.db.all('deskThread'), e.id, 'desk', svc.now)) svc.db.put('deskThread', m);
    return view(svc, e, 'desk');
  },

  'POST /api/desk/people/:id/address': async ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const e = svc.employee(params.id);
    const bad = checkAddressBody(body, svc.today());
    if (bad) badRequest(bad);
    const loc = body.location;
    if (loc && !(loc.lat >= 45.7 && loc.lat <= 47.9 && loc.lon >= 5.9 && loc.lon <= 10.6)) badRequest('location must be a point in Switzerland, { lat, lon }');
    const text = { address: body.address.trim(), postcode: (body.postcode ?? '').trim(), town: body.town.trim() };
    const g = loc ? null : await svc.opts.geocoder.geocode(text).catch(() => null);
    const location = loc ?? g?.location;
    if (!location) badRequest('The address has no point on the map: pick it in the search (location)');
    const home: HomeAddress = { ...text, location: { lat: location!.lat, lon: location!.lon }, quality: loc ? 'exact' : (g?.quality ?? 'exact'), geocoder: loc ? 'desk' : (g?.geocoder ?? 'desk') };
    // One open ask at a time: the desk's change replaces one still waiting.
    for (const x of svc.db.all('addressChanges').filter((y) => y.employeeId === e.id && y.status === 'pending')) svc.db.put('addressChanges', { ...x, status: 'cancelled' });
    // Takes effect on the move date (Cyprien, 10 Dec): now when it has come, else when the clock reaches it.
    const a = await approveMove(svc, { id: svc.db.nextId('AC'), employeeId: e.id, createdAt: svc.now, current: e.home, requested: home, effectiveOn: body.effectiveOn, status: 'approved', decidedAt: svc.now, decidedBy: by, kind: 'move', origin: who.kind === 'desk' && who.user.role === 'hr' ? 'hr' : 'desk' }, home, by);
    // U5: the person reads that the desk changed their address.
    notifyEmployee(svc, addressDecisionNews(e.id, true, [home.address, `${home.postcode} ${home.town}`.trim()].filter(Boolean).join(', '), body.effectiveOn, undefined, svc.today()));
    return a;
  },
};
