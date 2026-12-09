/**
 * Carpool end to end (T3): the requester picks partners, each partner confirms or declines in
 * their own app, the requester (or the desk) can remind them. When every partner who has not
 * declined has confirmed, the crew gets one shared space, its price split evenly, and each
 * member's own permit or subsidy ends the day before the carpool starts (engine `runInstant`).
 *
 * Privacy: a partner sees the requester's name, the car park and the period, nothing else of
 * the request (see `invitationFor`).
 */
import type { CarpoolInvitation } from '@pareto/parking/contract';
import type { Employee, EmployeeId, ParkingRequest } from '@pareto/parking/types';
import { crewShares } from '@pareto/parking';
import { engine } from './engine.js';
import { HttpError, conflict, isLive, notFound, type Service } from '../service.js';
import { addDays, ms } from '../util.js';

/** A partner is reminded at most once per this many hours, by the requester or the desk. */
export const REMIND_EVERY_H = 24;

const nameOf = (svc: Service, id: EmployeeId) => {
  const e = svc.db.get('employees', id);
  return e ? svc.nameOf(e) : id;
};

/** Partners who have neither confirmed nor declined. */
export const pendingPartners = (r: ParkingRequest) => (r.carpool?.partners ?? []).filter((p) => !p.confirmed && !p.declinedAt);

/** Checks the partners a requester picks: known colleagues, not themselves, listed once, crew size within the company's limits. */
export function checkPartners(svc: Service, e: Employee, ids: unknown): void {
  if (ids === undefined) return;
  if (!Array.isArray(ids)) throw new HttpError(400, 'badRequest', 'carpoolPartnerIds is a list of employee ids');
  const crewMax = svc.config.carpool.crewMax ?? 4;
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'badRequest', 'A partner is listed twice');
  if (ids.length + 1 > crewMax) throw new HttpError(400, 'badRequest', `A crew is at most ${crewMax} people, you included`);
  for (const id of ids) {
    const p = typeof id === 'string' ? svc.db.get('employees', id) : undefined;
    if (!p || p.id === e.id) throw new HttpError(400, 'badRequest', `${String(id)} cannot be a carpool partner`);
  }
}

/** Decides a carpool request again after a partner answered: granted, still waiting, or refused. */
export function decideCarpool(svc: Service, r: ParkingRequest, by: string): ParkingRequest {
  const offer = svc.offer(r.offerId);
  if (offer.process !== 'instant') return svc.db.put('requests', r);
  return svc.apply(engine.runInstant(r, svc.ctx([r])), by);
}

function partnerOf(svc: Service, id: string, me: EmployeeId) {
  const r = svc.request(id);
  const p = r.carpool?.partners.find((x) => x.employeeId === me);
  if (!p) notFound('You are not a partner of this request');
  return { r, p: p! };
}

function checkOpen(r: ParkingRequest) {
  if (r.status === 'cancelled') conflict('withdrawn', 'The request was withdrawn');
  if (!isLive(r)) conflict('closed', `The request is ${r.status}`);
}

/** The partner says yes. Once the last one does, the crew's space is granted at once. */
export function confirmCarpool(svc: Service, id: string, me: EmployeeId): ParkingRequest {
  const { r, p } = partnerOf(svc, id, me);
  if (p.confirmed) return r;
  checkOpen(r);
  const partners = r.carpool!.partners.map((x) => {
    if (x.employeeId !== me) return x;
    const { declinedAt: _no, ...rest } = x;
    return { ...rest, confirmed: true, confirmedAt: svc.now };
  });
  return decideCarpool(svc, { ...r, carpool: { partners }, history: [...r.history, { at: svc.now, by: me, kind: 'partnerConfirmed' }] }, me);
}

/** The partner says no. A crew left too small is refused; otherwise it goes on without them. */
export function declineCarpool(svc: Service, id: string, me: EmployeeId): ParkingRequest {
  const { r, p } = partnerOf(svc, id, me);
  if (p.declinedAt) return r;
  checkOpen(r);
  const partners = r.carpool!.partners.map((x) => (x.employeeId === me ? { ...x, confirmed: false, declinedAt: svc.now } : x));
  return decideCarpool(svc, { ...r, carpool: { partners }, history: [...r.history, { at: svc.now, by: me, kind: 'partnerDeclined' }] }, me);
}

/**
 * Reminds partners who have not answered (all of them, or one): at most once every
 * REMIND_EVERY_H hours per partner, whoever reminds. The desk calls this for `remindPartner`.
 */
export function remindPartners(svc: Service, r: ParkingRequest, by: string, partnerId?: string): ParkingRequest {
  checkOpen(r);
  const pending = pendingPartners(r).filter((p) => !partnerId || p.employeeId === partnerId);
  if (!pending.length) conflict('nobodyToRemind', partnerId ? 'This partner has already answered' : 'Every partner has already answered');
  const nowMs = ms(svc.now);
  const due = pending.filter((p) => !p.remindedAt || nowMs - ms(p.remindedAt) >= REMIND_EVERY_H * 3600_000);
  if (!due.length) {
    const next = Math.min(...pending.map((p) => ms(p.remindedAt!) + REMIND_EVERY_H * 3600_000));
    throw new HttpError(429, 'tooSoon', `Already reminded in the last ${REMIND_EVERY_H} hours; you can remind again from ${new Date(next).toISOString()}`);
  }
  const ids = new Set(due.map((p) => p.employeeId));
  const partners = r.carpool!.partners.map((x) => (ids.has(x.employeeId) ? { ...x, remindedAt: svc.now } : x));
  return svc.db.put('requests', { ...r, carpool: { partners }, history: [...r.history, { at: svc.now, by, kind: 'reminded', text: `Reminded ${[...ids].map((x) => nameOf(svc, x)).join(', ')}`, say: { key: 'reminded', params: { names: [...ids].map((x) => nameOf(svc, x)).join(', ') } } }] });
}

/** What a partner sees of a carpool request: the requester's name, the car park, the period, their share and what they give up. */
export function invitationFor(svc: Service, r: ParkingRequest, me: EmployeeId): CarpoolInvitation {
  const p = r.carpool!.partners.find((x) => x.employeeId === me)!;
  const offer = svc.offer(r.offerId);
  const start = r.period?.from ?? svc.today();
  const crew = [r.employeeId, ...r.carpool!.partners.filter((x) => !x.declinedAt || x.employeeId === me).map((x) => x.employeeId)];
  const price = offer.price?.byCarPark?.[r.carParkId ?? ''] ?? offer.price?.chf;
  const share = price !== undefined ? crewShares(crew, price).find((x) => x.employeeId === me)?.priceShareChf : undefined;
  const status: CarpoolInvitation['status'] = r.status === 'cancelled' ? 'withdrawn' : p.declinedAt ? 'declined' : p.confirmed ? 'confirmed' : 'pending';
  // Before the grant: what this partner holds over the carpool's period in the same "one of" group.
  const groups = svc.db.all('exclusivityGroups').filter((g) => g.rule === 'oneOf');
  const period = r.period ?? { from: start, to: start };
  const own = svc
    .grantsOf(me)
    .filter((g) => g.requestId !== r.id && g.employeeId === me && (g.endedOn ?? g.to) >= start && g.from <= period.to);
  const clash = new Set(engine.exclusivityConflicts(offer, groups, own, [], period).map((c) => c.grantId).filter(Boolean));
  const givesUp = status === 'pending' || status === 'confirmed' ? own.filter((g) => clash.has(g.id)).map((g) => ({ grantId: g.id, offerId: g.offerId, offerName: svc.offer(g.offerId).name, endsOn: addDays(start, -1) })) : [];
  return {
    requestId: r.id,
    from: { employeeId: r.employeeId, name: nameOf(svc, r.employeeId) },
    offer: { id: offer.id, name: offer.name },
    ...(r.carParkId ? { carParkId: r.carParkId } : {}),
    ...(r.period ? { period: r.period } : {}),
    status,
    requestStatus: r.status,
    ...(share !== undefined ? { priceShareChf: share } : {}),
    givesUp,
    invitedAt: r.createdAt,
  };
}

/** Carpool requests where I am a partner, newest first. */
export function invitationsOf(svc: Service, me: EmployeeId): CarpoolInvitation[] {
  return svc
    .db.all('requests')
    .filter((r) => r.employeeId !== me && r.carpool?.partners.some((p) => p.employeeId === me))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((r) => invitationFor(svc, r, me));
}
