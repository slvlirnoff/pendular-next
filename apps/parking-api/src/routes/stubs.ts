/**
 * Placeholders for the routes the T0 contract added, so every contract route answers. Each
 * wave B/C task writes the real handler in its own routes file; app.ts spreads these first, so a
 * handler there replaces the one here without touching this file. Delete an entry once replaced.
 *
 *   T2 rounds.ts    GET /api/rounds/:id/prepublish (a first version here)
 *   T7 setup.ts     POST /api/offers/:id/versions
 *   T8 me/desk      address changes
 *   T9 employees.ts refresh
 *   T11 files       POST /api/files
 */
import type { PrepublishItem, RefreshResult, RefreshWhat } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { HttpError, notFound, type Service } from '../service.js';
import type { Handlers } from './router.js';

const later = (task: string, what: string): never => {
  throw new HttpError(501, 'notImplemented', `${what} comes with ${task}`);
};

const ALL: RefreshWhat[] = ['commute', 'pareto', 'trips'];
const notRefreshed = (employeeId: string, what: RefreshWhat[] | undefined): RefreshResult => ({
  employeeId,
  refreshed: [],
  unavailable: (what ?? ALL).map((w) => ({ what: w, why: 'error' as const, message: 'Refresh comes with T9' })),
});

const nameOf = (svc: Service, id: string) => {
  const e = svc.db.get('employees', id);
  return e ? svc.nameOf(e) : id;
};

export const stubRoutes: Handlers = {
  'GET /api/rounds/:id/prepublish': ({ svc, who, params }) => {
    svc.deskRead(who);
    const round = svc.round(params.id);
    const all = svc.db.all('requests');
    const inRound = svc.roundRequests(round);
    const people = new Set(inRound.map((r) => r.employeeId));
    const item = (kind: PrepublishItem['kind'], r: ParkingRequest, fallback: string): PrepublishItem => ({ kind, requestId: r.id, employee: { id: r.employeeId, name: nameOf(svc, r.employeeId) }, text: { key: `prepublish.${kind}`, fallback }, link: `/requests/${r.id}` });
    const items: PrepublishItem[] = [
      ...all.filter((r) => people.has(r.employeeId) && r.inbox.includes('appeal')).map((r) => item('openAppeal', r, 'Open appeal')),
      ...all.filter((r) => people.has(r.employeeId) && r.inbox.includes('carpoolPartner')).map((r) => item('carpoolPending', r, 'Carpool partner has not confirmed')),
      ...inRound.filter((r) => r.inbox.includes('proofToCheck')).map((r) => item('proofToCheck', r, 'Proof to check')),
      ...inRound.filter((r) => r.late || r.createdAt > round.closesAt).map((r) => item('lateRequest', r, 'Late request: end of the waitlist')),
    ];
    const counts = { openAppeal: 0, carpoolPending: 0, proofToCheck: 0, lateRequest: 0 };
    for (const i of items) counts[i.kind]++;
    const granted = round.result?.tiers.reduce((a, t) => a + t.granted, 0) ?? 0;
    const placed = round.result?.tiers.reduce((a, t) => a + t.placements.length, 0) ?? 0;
    return { roundId: round.id, clear: items.length === 0, items, counts, notifies: { granted, waitlisted: (round.result?.waitlist.length ?? 0) + placed - granted, refused: 0 } };
  },

  'POST /api/offers/:id/versions': ({ svc, who }) => (svc.deskWrite(who), later('T7', 'Offer versions')),

  'GET /api/me/address': ({ svc, who }) => (svc.employeeOf(who), []),
  'POST /api/me/address': ({ svc, who }) => (svc.employeeOf(who), later('T8', 'Address changes')),
  'GET /api/desk/address-changes': ({ svc, who }) => (svc.deskRead(who), []),
  'POST /api/desk/address-changes/:id/decide': ({ svc, who, params }) => (svc.deskWrite(who), notFound(`address change ${params.id}`)),

  'POST /api/employees/:id/refresh': ({ svc, who, params, body }) => {
    svc.selfOrDesk(who, params.id);
    svc.employee(params.id);
    return notRefreshed(params.id, body?.what);
  },
  'POST /api/employees/refresh': ({ svc, who, body }) => {
    svc.deskRead(who);
    return (body?.employeeIds ?? []).map((id) => notRefreshed(id, body?.what));
  },

  'POST /api/files': ({ svc, who }) => (svc.employeeOf(who), later('T11', 'File upload')),
};
