/** A1 inbox and decisions, A2 request detail (with Paths trips and Pareto's comparison). */
import { askedOf, countGroups, expectedActions, groupsOf, standingText, whatToCheck, whyText, type DecideResult, type InboxItem } from '@pareto/parking/contract';
import type { Booking, DocumentKind, Grant, ParkingRequest } from '@pareto/parking/types';
import { engine } from '../domain/engine.js';
import { type Service, isLive, notFound, dateParam } from '../service.js';
import { L, addDays } from '../util.js';
import type { Handlers } from './router.js';
import { pendingPartners } from '../domain/carpool.js';

const DOC: Record<DocumentKind, [string, string]> = {
  disabilityCard: ['disability card', 'carte de handicap'],
  ptReceipt: ['PT pass receipt', 'quittance d’abonnement'],
  bikeInvoice: ['bike invoice', 'facture du vélo'],
  shiftSchedule: ['shift schedule', 'planning des horaires'],
  other: ['document', 'document'],
};

function why(svc: Service, r: ParkingRequest): string {
  const e = svc.employee(r.employeeId);
  switch (r.inbox[0]) {
    case 'appeal': return `Appeal: ${r.appeal?.text.slice(0, 110) ?? ''}`;
    case 'proofToCheck': return r.proofs.length ? `${r.proofs.map((p) => p.fileName).join(', ')} uploaded` : 'Waiting for a document';
    case 'addressFailed': return `Address matched only to ${e.home.quality === 'failed' ? 'nothing' : 'the locality'} (${e.home.town || e.home.address})`;
    case 'carpoolPartner': return `${r.carpool?.partners.filter((p) => p.confirmed).length ?? 0} of ${r.carpool?.partners.length ?? 0} partners confirmed`;
    case 'quota': return 'Would go over the monthly quota of occasional days';
    case 'spotCheck': return 'Granted instantly, random check of the receipt';
    case 'tieAtCutOff': return 'Tie at the cut-off of its tier';
    case 'manualProcess': return 'Decided by the desk for this offer';
    default: return 'Needs a decision';
  }
}

function standing(svc: Service, r: ParkingRequest): string {
  const p = r.placement;
  if (p) {
    const round = r.roundId ? svc.db.get('rounds', r.roundId) : undefined;
    const ti = round?.policy.tiers.findIndex((t) => t.id === p.tierId) ?? -1;
    const cut = round?.result?.tiers.find((t) => t.tierId === p.tierId)?.cutOffRank;
    if (ti >= 0) return `tier ${ti + 1}, rank ${p.rank}${cut ? ` (cut-off ${cut})` : ''}`;
    return `waitlist ${round?.result?.waitlist.find((w) => w.requestId === r.id)?.rank ?? p.rank}`;
  }
  const o = svc.db.get('offers', r.offerId);
  return o?.process === 'instant' ? 'instant' : o?.process === 'firstCome' ? 'first come' : o?.process === 'deskReview' ? 'desk review' : 'pending';
}

/** What the desk grants by hand: the offer's grant, whatever the rules or the pool say. */
function deskGrant(svc: Service, r: ParkingRequest): { grants: Grant[]; bookings: Booking[] } {
  const offer = svc.offer(r.offerId);
  const today = svc.today();
  if (r.dates?.length) {
    // First come where there is room; the desk grants over capacity in the occasional pool otherwise.
    const res = engine.runFirstCome(r, svc.ctx([r]));
    const occasional = (cp: string) => svc.db.all('pools').find((p) => p.carParkId === cp && p.category === (offer.type === 'visitor' ? 'visitor' : 'occasional'))?.id;
    const bookings = res.bookings.map((b) => (b.status === 'granted' ? b : { ...b, status: 'granted' as const, ...(occasional(b.carParkId) ? { poolId: occasional(b.carParkId)! } : {}) }));
    return { grants: [], bookings };
  }
  if (['yearlyPermit', 'monthlyPermit'].includes(offer.type)) {
    const carParkId = r.carParkId ?? offer.carParkIds[0]!;
    const e = svc.employee(r.employeeId);
    const pools = svc.db.all('pools').filter((p) => p.carParkId === carParkId);
    const rm = r.declared.reducedMobility || e.declared.reducedMobility;
    const pool = (rm && pools.find((p) => p.category === 'reducedMobility')) || pools.find((p) => p.category === 'yearly');
    const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
    const price = offer.price ? offer.price.byCarPark?.[carParkId] ?? offer.price.chf : undefined;
    return { grants: [{ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind: 'permit', carParkId, ...(pool ? { poolId: pool.id } : {}), from: period.from > today ? period.from : today, to: period.to, ...(price !== undefined ? { priceChf: price } : {}) }], bookings: [] };
  }
  // Subsidies, budget, carpool: the instant process with the proofs taken as checked. Only the
  // partners confirm a carpool (B2-04): `decide` refuses a grant while one has not answered.
  const checked: ParkingRequest = { ...r, proofs: r.proofs.map((p) => ({ ...p, ok: true })) };
  const res = engine.runInstant(checked, svc.ctx([checked]));
  if (res.grants.length) return { grants: res.grants, bookings: res.bookings };
  const period = r.period ?? { from: today, to: `${today.slice(0, 4)}-12-31` };
  const kind: Grant['kind'] = offer.type === 'mobilityBudget' ? 'budget' : offer.type === 'carpool' ? 'carpoolPermit' : 'subsidy';
  return { grants: [{ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: offer.id, kind, from: period.from > today ? period.from : today, to: offer.type === 'bikeSubsidy' ? addDays(today, 365 * 3 - 1) : period.to, ...(offer.subsidy?.fixedChf ?? offer.subsidy?.capChf ? { subsidyChf: offer.subsidy?.fixedChf ?? offer.subsidy?.capChf } : {}) }], bookings: [] };
}

export const deskRoutes: Handlers = {
  'GET /api/desk/inbox': ({ svc, who, query }) => {
    svc.deskRead(who);
    const site = query.get('siteId');
    const today = svc.today();
    const all = svc.db.all('requests');
    const items: InboxItem[] = all
      .filter((r) => r.inbox.length > 0 && isLive(r) || (r.inbox.includes('spotCheck') && r.status === 'granted'))
      .map((r) => ({ r, e: svc.employee(r.employeeId) }))
      .filter(({ e }) => !site || e.siteId === site)
      .sort((a, b) => (a.r.dueOn ?? '9').localeCompare(b.r.dueOn ?? '9') || a.r.createdAt.localeCompare(b.r.createdAt))
      .map(({ r, e }) => {
        const offer = svc.offer(r.offerId);
        const w = why(svc, r);
        const st = standing(svc, r);
        // T0: task fields from the shared contract helpers; T1 refines them (placement params, amounts).
        return { requestId: r.id, employee: { id: e.id, name: svc.nameOf(e), department: e.department, siteId: e.siteId }, offer: { id: r.offerId, name: offer.name }, reasons: r.inbox, why: w, standing: st, whyText: whyText(r, w), standingText: standingText(r, offer, st), ...(r.dueOn ? { dueOn: r.dueOn } : {}), expectedActions: expectedActions(r.inbox), whatToCheck: whatToCheck(r.inbox), asked: askedOf(r, offer, (id) => { const x = svc.db.get('employees', id); return x ? svc.nameOf(x) : id; }), groups: groupsOf(r.inbox) };
      });
    const mainSite = site ?? svc.db.meta.sites[0]!.id;
    const carParks = svc.db.all('carParks').filter((c) => c.siteId === mainSite && c.kind === 'owned').map((c) => c.id);
    // Full-day cells only: the half days repeat the same spaces (360 spaces, not 720).
    const cells = carParks.flatMap((cp) => engine.occupancy(cp, today, today, svc.ctx())).filter((c) => c.part === 'full');
    const rounds = svc.db.all('rounds');
    const daily = rounds.filter((r) => r.kind === 'daily' && r.status === 'open' && carParks.some((cp) => r.carParkIds.includes(cp))).sort((a, b) => a.runsAt.localeCompare(b.runsAt))[0];
    const yearly = rounds.filter((r) => r.kind === 'yearly').sort((a, b) => b.covers.from.localeCompare(a.covers.from))[0];
    const open = all.filter((r) => r.status === 'submitted' || r.status === 'needsCheck');
    return {
      today,
      stats: {
        occupancyToday: { siteId: mainSite, used: cells.reduce((a, c) => a + c.granted + c.booked, 0), capacity: cells.reduce((a, c) => a + c.capacity, 0), releasedRebooked: svc.db.all('releases').filter((r) => r.date === today && r.rebookedBy && !r.undoneAt && carParks.includes(r.carParkId)).length },
        openRequests: { total: open.length, needCheck: items.length, waitingForRound: open.filter((r) => r.status === 'submitted' && r.roundId && svc.db.get('rounds', r.roundId)?.status !== 'published').length },
        nextRound: daily ? { roundId: daily.id, name: daily.name, runsAt: daily.runsAt, requests: svc.roundRequests(daily).length, spaces: daily.capacity } : null,
        yearly: yearly ? { roundId: yearly.id, name: yearly.name, granted: yearly.result?.tiers.reduce((a, t) => a + t.granted, 0) ?? 0, waitlisted: yearly.result?.waitlist.length ?? 0, appealsOpen: all.filter((r) => r.appeal && r.status === 'needsCheck').length } : null,
      },
      items,
      groups: countGroups(items),
    };
  },

  'POST /api/desk/decide': ({ svc, who, body }) => {
    const by = svc.deskWrite(who);
    const out: DecideResult = { updated: [], rejected: [] };
    // The task verbs of DeskAction (proofValid, upholdAppeal, ...) are in the contract; T1 handles them here.
    if (!Array.isArray(body?.requestIds) || !['grant', 'refuse', 'askDocument', 'waitlist'].includes(body.decision)) return { updated: [], rejected: [{ requestId: '', why: `requestIds and decision (grant, refuse, askDocument, waitlist) are required${body?.decision ? `; ${body.decision} is not handled yet` : ''}` }] };
    for (const id of body.requestIds) {
      const r = svc.db.get('requests', id);
      if (!r) {
        out.rejected.push({ requestId: id, why: 'No such request' });
        continue;
      }
      if (r.status === 'cancelled' || r.status === 'expired') {
        out.rejected.push({ requestId: id, why: `The request is ${r.status}` });
        continue;
      }
      if (body.decision === 'grant' && r.status === 'granted' && !r.inbox.length) {
        out.rejected.push({ requestId: id, why: 'Already granted' });
        continue;
      }
      if (body.decision === 'grant' && pendingPartners(r).length) {
        out.rejected.push({ requestId: id, why: 'Carpool partners have not confirmed yet: only they can confirm. Remind them instead.' });
        continue;
      }
      const reason = body.reason?.trim();
      const proofs = r.proofs.map((p) => (p.checkedAt ? p : { ...p, checkedAt: svc.now, checkedBy: by, ok: body.decision !== 'refuse' }));
      let next: ParkingRequest;
      if (body.decision === 'askDocument') {
        const d = DOC[body.document ?? 'other'];
        next = { ...r, status: 'needsCheck', inbox: ['proofToCheck'], history: [...r.history, { at: svc.now, by, kind: 'note', status: 'needsCheck', text: `Asked for: ${d[0]}${reason ? `. ${reason}` : ''}` }] };
        svc.db.put('requests', next);
      } else if (body.decision === 'grant') {
        const sentence = reason ? L(`Granted: ${reason}`, `Accordé : ${reason}`) : L('Granted by the mobility desk.', 'Accordé par le bureau de la mobilité.');
        next = { ...r, proofs, status: 'granted', inbox: [], decision: { at: svc.now, by, outcome: 'granted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, { at: svc.now, by, kind: 'decided', status: 'granted', ...(reason ? { text: reason } : {}) }] };
        // A spot check that passes keeps the grant it already has.
        const has = svc.grantsOf(r.employeeId).some((g) => g.requestId === r.id && (g.endedOn ?? g.to) >= svc.today()) || svc.bookingsOf(r.employeeId).some((b) => b.requestId === r.id && b.status === 'granted');
        const made = has ? { grants: [], bookings: [] } : deskGrant(svc, next);
        svc.apply({ request: next, ...made }, by);
      } else {
        const outcome = body.decision === 'refuse' ? 'refused' : 'waitlisted';
        const sentence = outcome === 'refused' ? (reason ? L(`Not granted: ${reason}`, `Pas accordé : ${reason}`) : L('Not granted by the mobility desk.', 'Pas accordé par le bureau de la mobilité.')) : L('On the waitlist.', 'En liste d’attente.');
        next = { ...r, proofs, status: outcome, inbox: [], decision: { at: svc.now, by, outcome, ...(reason ? { reason } : {}), sentence }, history: [...r.history, { at: svc.now, by, kind: 'decided', status: outcome, ...(reason ? { text: reason } : {}) }] };
        svc.db.put('requests', next);
        // A refusal (a failed spot check too) takes back what was granted and frees the days.
        if (outcome === 'refused') svc.takeBack(next);
      }
      out.updated.push(svc.request(id));
    }
    return out;
  },

  'GET /api/requests/:id': ({ svc, who, params }) => {
    const r = svc.request(params.id);
    svc.selfOrDesk(who, r.employeeId);
    const e = svc.employee(r.employeeId);
    const offer = svc.offer(r.offerId);
    // T0: the task card's basics; T1 adds quota days and appeal capacity.
    const task = r.inbox.length ? { reasons: r.inbox, whyText: whyText(r, why(svc, r)), expectedActions: expectedActions(r.inbox), whatToCheck: whatToCheck(r.inbox), asked: askedOf(r, offer, (id) => { const x = svc.db.get('employees', id); return x ? svc.nameOf(x) : id; }) } : undefined;
    return { request: r, employee: e, offer, commute: svc.commuteOf(e), holdings: svc.activeGrants(e.id), placement: r.placement ?? null, related: svc.requestsOf(e.id).filter((x) => x.id !== r.id), ...(task ? { task } : {}) };
  },

  'GET /api/employees/:id/trips': async ({ svc, who, params, query }) => {
    svc.selfOrDesk(who, params.id);
    const e = svc.db.get('employees', params.id) ?? notFound(`employee ${params.id}`);
    if (!e.persona) return null;
    return (await svc.fx.trip(e.persona, dateParam(query, 'date', svc.today())))?.answer ?? null;
  },
  'GET /api/employees/:id/pareto': async ({ svc, who, params }) => {
    svc.selfOrDesk(who, params.id);
    const e = svc.db.get('employees', params.id) ?? notFound(`employee ${params.id}`);
    if (!e.persona) return null;
    return (await svc.fx.pareto(e.persona))?.result ?? null;
  },
};
