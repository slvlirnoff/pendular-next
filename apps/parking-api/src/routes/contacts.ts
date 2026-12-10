/**
 * P2 (M3): calls and e-mails the desk logs, and the desk acting for a person (a request, days,
 * a release, a visitor). Acting for someone runs the same code as the employee's own routes
 * (`createRequest`, `bookFor`, `releaseFor` in me.ts) with `Acting`: the record says `madeBy`, the
 * request's history says "made by the desk", and days skip the person's quota.
 */
import { deskBookedNews, deskReleasedNews, contactFilesAsProofs, contactProblem, contactUpdateProblem, freeOver, linkToContact, listContacts, madeBy, newContact, onBehalfCheck, updatedContact } from '@pareto/parking/contract';
import type { Contact, Employee, IsoDate, ParkingRequest, SpaceFeature } from '@pareto/parking/types';
import { engine } from '../domain/engine.js';
import { notifyEmployee } from '../notify.js';
import { type Service, badRequest, isLive, notFound } from '../service.js';
import { isWorkingDay } from '../util.js';
import { proofsFrom } from './files.js';
import { type Acting, bookFor, createRequest, releaseFor } from './me.js';
import type { Handlers } from './router.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FEATURES: SpaceFeature[] = ['ev', 'accessible', 'motorbike', 'wide', 'covered'];

/** The contact named by an on-behalf body: the person's own, or 400. */
function contactFor(svc: Service, e: Employee, contactId: string | undefined): Contact | undefined {
  if (contactId === undefined) return undefined;
  const c = svc.db.get('contacts', contactId);
  if (!c || c.employeeId !== e.id) badRequest(`Contact ${contactId} is not one of ${e.id}'s`);
  return c;
}

function acting(svc: Service, by: string, c: Contact | undefined): Acting {
  return { madeBy: madeBy(by, svc.now, c?.id), ...(c ? { channel: c.channel } : {}) };
}

function link(svc: Service, c: Contact | undefined, made: Parameters<typeof linkToContact>[1]): void {
  if (c) svc.db.put('contacts', linkToContact(svc.db.get('contacts', c.id) ?? c, made));
}

/** The request a contact turned into: its files join the proofs, and the request names the contact. */
function withContactFiles(svc: Service, r: ParkingRequest, c: Contact | undefined): ParkingRequest {
  // U1: on a reduced-mobility request the file the desk attaches is the card it checks.
  const extra = contactFilesAsProofs(c, r.id, r.proofs).map((p) => (r.needs?.reducedMobility && p.kind === 'other' ? { ...p, kind: 'disabilityCard' as const } : p));
  if (!extra.length) return r;
  const now = svc.db.get('requests', r.id) ?? r;
  // U1: a file to look at puts a waiting request in front of the desk (proof to check), as on an employee's request.
  const waits = now.status === 'submitted' || now.status === 'needsCheck';
  const status = waits ? 'needsCheck' : now.status;
  const inbox = waits && !now.inbox.includes('proofToCheck') ? [...now.inbox, 'proofToCheck' as const] : now.inbox;
  return svc.db.put('requests', { ...now, status, inbox, proofs: [...now.proofs, ...extra], history: [...now.history, { at: svc.now, by: r.madeBy?.deskUserId ?? 'system', kind: 'proofAdded', status, text: extra.map((p) => p.fileName).join(', ') }] });
}

/** U5: days the desk booked for the person (or their visitor), as one piece of news per car park. */
function tellBooked(svc: Service, employeeId: string, bookings: { date: string; carParkId: string; status: string; visitor?: string; requestId?: string }[]): void {
  const granted = bookings.filter((b) => b.status === 'granted');
  const byCp = new Map<string, typeof granted>();
  for (const b of granted) byCp.set(b.carParkId, [...(byCp.get(b.carParkId) ?? []), b]);
  for (const [cp, list] of byCp) {
    const visitor = list.find((b) => b.visitor && b.visitor !== 'visitor')?.visitor;
    notifyEmployee(svc, deskBookedNews(employeeId, list.map((b) => b.date).sort(), svc.db.get('carParks', cp)?.name ?? cp, visitor, list[0]!.requestId));
  }
}

export const contactRoutes: Handlers = {
  'GET /api/desk/contacts': ({ svc, who, query }) => {
    svc.deskRead(who);
    return listContacts(svc.db.all('contacts'), { employeeId: query.get('employeeId'), open: query.get('open') });
  },

  'POST /api/desk/contacts': ({ svc, who, body }) => {
    const by = svc.deskWrite(who);
    const problem = contactProblem(body);
    if (problem) badRequest(problem);
    const e = svc.employee(body.employeeId);
    const id = svc.db.nextId('C-W');
    const files = proofsFrom(svc, e, body.files, (i) => `${id}-F${i + 1}`);
    return svc.db.put('contacts', newContact(id, body, by, svc.now, files));
  },

  'PUT /api/desk/contacts/:id': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const c = svc.db.get('contacts', params.id) ?? notFound(`contact ${params.id}`);
    const problem = contactUpdateProblem(body);
    if (problem) badRequest(problem);
    return svc.db.put('contacts', updatedContact(c, body, by, svc.now));
  },

  'GET /api/desk/people/:id/check': ({ svc, who, params, query }) => {
    svc.deskRead(who);
    const e = svc.employee(params.id);
    const offer = svc.offer(query.get('offerId') ?? badRequest('offerId is required'));
    const today = svc.today();
    const from = query.get('from') ?? today;
    const to = query.get('to') ?? from;
    if (!DATE.test(from) || !DATE.test(to) || to < from) badRequest('from and to are YYYY-MM-DD, from first');
    const feature = (query.get('feature') || undefined) as SpaceFeature | undefined;
    if (feature && !FEATURES.includes(feature)) badRequest(`feature is one of ${FEATURES.join(', ')}`);
    const period = { from, to };
    const rules = engine.evaluate(offer.eligibility, svc.subject(e.id, { id: 'check', employeeId: e.id, offerId: offer.id, status: 'submitted', createdAt: svc.now, period, declared: {}, proofs: [], inbox: [], history: [] }));
    const overlaps = (g: { from: IsoDate; to: IsoDate; endedOn?: IsoDate }) => g.from <= to && (g.endedOn ?? g.to) >= from && !(g.endedOn && g.endedOn < g.from);
    const holds = svc
      .grantsOf(e.id)
      .filter((g) => g.employeeId === e.id && overlaps(g))
      .map((grant) => ({ grant, offer: svc.offerOf(grant) }));
    const oneOfWith = svc
      .db.all('exclusivityGroups')
      .filter((g) => g.rule === 'oneOf' && g.offerIds.includes(offer.id))
      .flatMap((g) => g.offerIds.filter((x) => x !== offer.id));
    const alreadyAsked = svc.requestsOf(e.id).some((r) => r.offerId === offer.id && isLive(r) && !r.dates?.length && (!r.period || (r.period.from <= to && r.period.to >= from)));
    const carParkId = query.get('carParkId') ?? offer.carParkIds.find((cp) => svc.db.get('carParks', cp)?.siteId === e.siteId) ?? offer.carParkIds[0];
    if (carParkId && !svc.db.get('carParks', carParkId)) badRequest(`Unknown car park ${carParkId}`);
    const free = carParkId && offer.carParkIds.length ? freeOver(svc.ctx(), carParkId, from, to, (d) => isWorkingDay(d, svc.holidays), feature) : null;
    const dayOffer = offer.type === 'occasional' || offer.type === 'visitor';
    const q = dayOffer && offer.type === 'occasional' ? svc.quota(e.id, from.slice(0, 7), offer.id) : null;
    return onBehalfCheck({
      employee: e,
      offer,
      rules: { pass: rules.pass || (!rules.failing.length && rules.needsCheck.length > 0), failing: rules.failing },
      holds,
      oneOfWith,
      alreadyAsked,
      free,
      ...(q ? { quota: { month: from.slice(0, 7), perMonth: q.perMonth, used: q.used, overQuota: q.overQuota, ...(q.groupId ? { groupId: q.groupId } : {}) } } : {}),
      from,
    });
  },

  'POST /api/desk/people/:id/requests': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const e = svc.employee(params.id);
    if (!body?.offerId) badRequest('offerId is required');
    const c = contactFor(svc, e, body.contactId);
    const { contactId: _c, ...rest } = body;
    const r = withContactFiles(svc, createRequest(svc, e, rest, acting(svc, by, c)), c);
    const bookingIds = svc.bookingsOf(e.id).filter((b) => b.requestId === r.id).map((b) => b.id);
    for (const id of bookingIds) svc.db.put('bookings', { ...svc.db.get('bookings', id)!, madeBy: r.madeBy! });
    link(svc, c, { requestIds: [r.id], bookingIds });
    tellBooked(svc, e.id, bookingIds.map((id) => svc.db.get('bookings', id)!));
    return svc.db.get('requests', r.id) ?? r;
  },

  'POST /api/desk/people/:id/bookings': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const e = svc.employee(params.id);
    const c = contactFor(svc, e, body?.contactId);
    const act = acting(svc, by, c);
    const { contactId: _c, ...rest } = body ?? ({} as typeof body);
    const out = bookFor(svc, e, rest, act).map((b) => svc.db.put('bookings', { ...(svc.db.get('bookings', b.id) ?? b), madeBy: act.madeBy }));
    link(svc, c, { bookingIds: out.map((b) => b.id), requestIds: [...new Set(out.flatMap((b) => (b.requestId ? [b.requestId] : [])))] });
    tellBooked(svc, e.id, out);
    return out;
  },

  'POST /api/desk/people/:id/releases': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const e = svc.employee(params.id);
    const c = contactFor(svc, e, body?.contactId);
    const { contactId: _c, ...rest } = body ?? ({} as typeof body);
    const out = releaseFor(svc, e, rest, acting(svc, by, c));
    link(svc, c, { releaseIds: out.map((r) => r.id) });
    // U5: the person reads that the desk released the days, not as if they did it themselves.
    const credit = svc.config.releaseCredit;
    if (out.length) notifyEmployee(svc, deskReleasedNews(e.id, out.map((r) => r.date), credit.onlyWhenRebooked ? null : credit.chf));
    return out;
  },
};
