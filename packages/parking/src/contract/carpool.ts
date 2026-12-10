/**
 * Carpool routes (K2), one implementation for the parking API and the fixture API (`?mock=1`), so
 * both answer the same. Each side gives a `CarpoolStore` over its own state; the rules are in the
 * engine (`engine/carpool.ts`, `runCarpool`).
 *
 * Privacy: an employee sees only opted-in colleagues of the same site, as first name + initial and
 * commune; full names once both sides accepted (a riding passenger and their driver).
 */
import type { CommuteRecord } from '../fixtures.js';
import type { CarpoolCrew, CarpoolProfile, CompanyConfig, CrewPassenger, Employee, EmployeeId, Grant, IsoDate, IsoDateTime, Offer, ParkingRequest, RequestEvent } from '../types.js';
import type { CarpoolInvitation, CarpoolMatch, CarpoolProfileBody, CrewAnswerBody, CrewInviteBody, CrewLeaveBody, DeskCrewRow, MyCrew } from './dto.js';
import type { ProcessContext, ProcessResult } from '../engine/context.js';
import {
  aboard,
  crewOf,
  crewStatusOn,
  deskCrewRow,
  displayNameOf,
  driverRateChf,
  driverVehicle,
  holdingSeat,
  isLiveCrew,
  joinGranted,
  leaveCrew,
  matchesOf,
  matchTarget,
  myCrewView,
  passengerGivesUp,
  passengerSeatsOf,
  profileProblems,
  settleCrew,
  standardOfferFor,
  type MatchWorld,
} from '../engine/carpool.js';
import { runCarpool } from '../engine/processes.js';
import { priceFor, quotaFor } from '../engine/common.js';
import { addDays } from '../engine/dates.js';

/** A passenger is reminded at most once per this many hours, by the driver or the desk. */
export const REMIND_EVERY_H = 24;

export interface CarpoolStore {
  now: IsoDateTime;
  today: IsoDate;
  config: CompanyConfig;
  employees(): Employee[];
  employee(id: EmployeeId): Employee | undefined;
  putEmployee(e: Employee): void;
  commuteOf(id: EmployeeId): CommuteRecord | null;
  crews(): CarpoolCrew[];
  putCrew(c: CarpoolCrew): void;
  newCrewId(): string;
  request(id: string): ParkingRequest | undefined;
  putRequest(r: ParkingRequest): void;
  grants(): Grant[];
  putGrant(g: Grant): void;
  offers(): Offer[];
  /** Whether a request waits for an unpublished round (the round then decides it). */
  inOpenRound(r: ParkingRequest): boolean;
  /** A process context with `crews` and `config`. */
  ctx(forRequests: ParkingRequest[]): ProcessContext;
  /** Stores a process result: request, grants, ended grants, crews. */
  apply(res: ProcessResult, by: string): ParkingRequest;
  fail(status: number, code: string, message: string): never;
}

const LIVE: ParkingRequest['status'][] = ['draft', 'submitted', 'needsCheck', 'waitlisted', 'granted'];

export function carpoolOps(st: CarpoolStore) {
  const world = (): MatchWorld => ({ employees: st.employees(), commuteOf: (e) => st.commuteOf(e.id), crews: st.crews(), config: st.config.carpool });
  const event = (r: ParkingRequest, ev: Omit<RequestEvent, 'at'>): ParkingRequest => ({ ...r, history: [...r.history, { at: st.now, ...ev }] });
  const crewOfRequest = (r: ParkingRequest) => (r.crewId ? st.crews().find((c) => c.id === r.crewId) : undefined);

  /** The driver's monthly price now: the permit's, the standard price after the grace period, else the rate a grant would get. */
  const driverPrice = (crew: CarpoolCrew): number | undefined => {
    const r = st.request(crew.permitRequestId);
    const offer = r ? st.offers().find((o) => o.id === r.offerId) : undefined;
    const g = crew.grantId ? st.grants().find((x) => x.id === crew.grantId) : undefined;
    const cp = g?.carParkId ?? r?.carParkId ?? offer?.carParkIds[0];
    if (crewStatusOn(crew, st.today) === 'standardPrice') {
      const std = standardOfferFor(st.offers(), cp);
      return std ? priceFor(std, cp) : undefined;
    }
    return g?.priceChf ?? driverRateChf(offer, st.offers(), cp, st.config.carpool);
  };

  const view = (crew: CarpoolCrew, me: EmployeeId): MyCrew => {
    const price = driverPrice(crew);
    // A passenger's occasional days: the occasional offer's quota rule for them (e.g. carpool passengers 6 days).
    const occ = me !== crew.driverId ? st.offers().find((o) => o.type === 'occasional' && o.active) : undefined;
    const rule = occ?.quota?.byCondition?.find((x) => 'field' in x.when && x.when.field === 'isCarpoolPassenger' && x.when.op === 'isTrue');
    const passengerDays = rule ? rule.perMonth : occ ? quotaFor(occ, st.ctx([]), me) : undefined;
    return myCrewView(crew, me, { employee: st.employee, today: st.today, config: st.config.carpool, ...(price !== undefined ? { driverPriceChf: price } : {}), ...(passengerDays !== undefined ? { passengerDays } : {}) });
  };

  /** Moves crews whose grace ran out to the standard price, and ends crews whose driver gave the permit back. */
  const settle = () => {
    const ctx = { grants: st.grants(), offers: st.offers(), config: st.config.carpool };
    for (const c of st.crews().filter(isLiveCrew)) {
      const s = settleCrew(c, st.today, ctx);
      if (!s) continue;
      for (const g of s.grants) st.putGrant(g);
      st.putCrew(s.crew);
    }
  };

  /** Decides the driver's request again after the crew changed (not while its round has not run, nor once granted). */
  const decideAgain = (r: ParkingRequest, by: string): ParkingRequest => {
    if (r.status === 'granted' || !LIVE.includes(r.status)) return r;
    const crew = crewOfRequest(r);
    if (st.inOpenRound(r)) {
      const waiting = !crew || !aboard(crew).length;
      const inbox = waiting ? [...new Set([...r.inbox, 'carpoolPartner' as const])] : r.inbox.filter((x) => x !== 'carpoolPartner');
      const next = { ...r, inbox, status: inbox.length ? ('needsCheck' as const) : ('submitted' as const) };
      st.putRequest(next);
      return next;
    }
    // Waitlisted with a passenger: stays in line. Only a crew left with nobody goes back to waiting for one.
    if (r.status === 'waitlisted' && crew && aboard(crew).length) return r;
    return st.apply(runCarpool(r, st.ctx([r])), by);
  };

  const passengerOf = (r: ParkingRequest, me: EmployeeId): { crew: CarpoolCrew; p: CrewPassenger } => {
    const crew = crewOfRequest(r);
    const p = crew?.passengers.find((x) => x.employeeId === me);
    if (!crew || !p) return st.fail(404, 'notFound', 'You are not invited to this carpool');
    return { crew, p };
  };

  const invitation = (crew: CarpoolCrew, p: CrewPassenger): CarpoolInvitation | null => {
    const r = st.request(crew.permitRequestId);
    const driver = st.employee(crew.driverId);
    if (!r || !driver) return null;
    const offer = st.offers().find((o) => o.id === r.offerId);
    const withdrawn = r.status === 'cancelled' || p.state === 'removed' || crew.status === 'ended';
    const status: CarpoolInvitation['status'] = withdrawn ? 'withdrawn' : p.state === 'declined' ? 'declined' : p.state === 'invited' ? 'pending' : 'confirmed';
    const join = p.joinedOn ?? (r.period?.from && r.period.from > st.today ? r.period.from : addDays(st.today, 1));
    const to = r.period?.to ?? `${join.slice(0, 4)}-12-31`;
    const givesUp = status === 'pending' ? passengerGivesUp(p.employeeId, join, to, { grants: st.grants(), groups: st.ctx([]).groups ?? [] }) : [];
    return {
      requestId: r.id,
      // Full name once confirmed; before, first name and initial (privacy, K2).
      from: { employeeId: driver.id, name: status === 'confirmed' ? `${driver.firstName} ${driver.lastName}` : displayNameOf(driver) },
      offer: { id: r.offerId, name: offer?.name ?? { fr: r.offerId } },
      ...(r.carParkId ? { carParkId: r.carParkId } : {}),
      ...(r.period ? { period: r.period } : {}),
      status,
      requestStatus: r.status,
      givesUp: givesUp.map((g) => ({ grantId: g.id, offerId: g.offerId, offerName: st.offers().find((o) => o.id === g.offerId)?.name ?? { fr: g.offerId }, endsOn: g.endedOn! })),
      invitedAt: p.invitedAt,
    };
  };

  const ops = {
    settle,

    profile: (me: Employee): CarpoolProfile | null => me.carpool ?? null,

    saveProfile(me: Employee, body: CarpoolProfileBody): CarpoolProfile {
      const problems = profileProblems(me, body ?? ({} as CarpoolProfileBody));
      if (problems.length) st.fail(400, 'badRequest', problems.join('; '));
      const prev = me.carpool;
      const profile: CarpoolProfile = body.optedIn
        ? { optedIn: true, role: body.role, ...(body.seatsOffered ? { seatsOffered: body.seatsOffered } : {}), ...(body.plate ? { plate: body.plate } : {}), days: body.days, arrive: body.arrive, depart: body.depart, pickUp: body.pickUp, updatedAt: st.now }
        : // Opting out keeps the answers for next time but removes the person from every match.
          { ...(prev ?? { role: 'either', days: [], arrive: { from: '07:30', to: '08:30' }, depart: { from: '16:30', to: '17:30' }, pickUp: { kind: 'home' } }), optedIn: false, updatedAt: st.now };
      st.putEmployee({ ...me, carpool: profile });
      return profile;
    },

    matches: (me: Employee): CarpoolMatch[] => matchesOf(me, world()),

    myCrew(me: Employee): MyCrew | null {
      const m = crewOf(st.crews(), me.id);
      return m ? view(m.crew, me.id) : null;
    },

    /**
     * The driver asks for a carpool permit: a crew starts with the request (no passenger yet);
     * the permit waits until one passenger confirms. `r` is the new request, not stored yet.
     */
    askPermit(me: Employee, r: ParkingRequest): ParkingRequest {
      settle();
      const p = me.carpool;
      if (!p?.optedIn || p.role === 'passenger') st.fail(409, 'notADriver', 'Opt in to carpooling as a driver first (your commute screen)');
      const v = driverVehicle(me);
      if (!v) st.fail(409, 'noVehicle', 'Declare the car you drive first');
      const mine = crewOf(st.crews(), me.id);
      if (mine?.me === 'driver') st.fail(409, 'alreadyDriving', 'You already drive a crew');
      if (mine?.me === 'passenger') st.fail(409, 'alreadyRiding', 'You already ride in a crew: leave it first');
      const crew: CarpoolCrew = { id: st.newCrewId(), driverId: me.id, siteId: me.siteId, permitRequestId: r.id, plate: r.plate ?? v!.plate, seats: passengerSeatsOf(me, st.config.carpool), passengers: [], status: 'forming', createdAt: st.now };
      st.putCrew(crew);
      const req = { ...r, crewId: crew.id, plate: crew.plate! };
      st.putRequest(req);
      return decideAgain(req, me.id);
    },

    invite(me: Employee, body: CrewInviteBody): MyCrew {
      settle();
      const m = crewOf(st.crews(), me.id);
      if (!m || m.me !== 'driver') return st.fail(409, 'noCarpoolPermit', 'Ask for a carpool permit first; then invite passengers');
      const crew = m.crew;
      let target: Employee | undefined;
      if (body?.matchId) {
        const t = matchTarget(me, body.matchId, world());
        if (!t || t.role !== 'passenger') st.fail(404, 'notFound', 'This match is no longer available');
        target = t!.employee;
      } else if (typeof body?.email === 'string' && body.email.trim()) {
        const email = body.email.trim().toLowerCase();
        target = st.employees().find((e) => e.email.toLowerCase() === email);
        // The same answer whether nobody has this email or the colleague has not opted in.
        if (!target || target.id === me.id || target.siteId !== me.siteId || !target.carpool?.optedIn || target.carpool.role === 'driver') st.fail(404, 'notOptedIn', 'No colleague of your site with this email is open to carpooling as a passenger');
      } else st.fail(400, 'badRequest', 'Give a matchId or a work email');
      const t = target!;
      const already = crew.passengers.find((p) => p.employeeId === t.id && (p.state === 'invited' || p.state === 'confirmed'));
      if (already) st.fail(409, 'alreadyInvited', already.state === 'confirmed' ? 'Already in your crew' : 'Already invited');
      const other = crewOf(st.crews(), t.id);
      if (other) st.fail(409, 'inAnotherCrew', 'This colleague is already in a crew');
      if (holdingSeat(crew).length >= crew.seats) st.fail(409, 'crewFull', `Your car has ${crew.seats} passenger seat${crew.seats === 1 ? '' : 's'}, all taken or invited`);
      const p: CrewPassenger = { employeeId: t.id, state: 'invited', invitedAt: st.now, invitedVia: body.matchId ? 'match' : 'email' };
      const next = { ...crew, passengers: [...crew.passengers.filter((x) => x.employeeId !== t.id), p] };
      st.putCrew(next);
      return view(next, me.id);
    },

    /**
     * A passenger asks a driver on their way for a ride (10 Dec, "Ask to ride"): the driver must
     * drive a crew (a carpool permit asked or held) with a seat free. The driver answers in their
     * app; taking them along is the same as an invitation the passenger already accepted.
     */
    askRide(me: Employee, body: CrewInviteBody): MyCrew | null {
      settle();
      if (!me.carpool?.optedIn || me.carpool.role === 'driver') st.fail(409, 'notAPassenger', 'Opt in to carpooling as a passenger first');
      if (crewOf(st.crews(), me.id)) st.fail(409, 'inAnotherCrew', 'You are already in a crew: leave it first');
      const t = body?.matchId ? matchTarget(me, body.matchId, world()) : null;
      if (!t || t.role !== 'driver') return st.fail(404, 'notFound', 'This match is no longer available');
      const d = crewOf(st.crews(), t.employee.id);
      if (!d || d.me !== 'driver') return st.fail(409, 'noCrew', 'This colleague does not drive a crew yet: they need a carpool permit first');
      const crew = d.crew;
      const already = crew.passengers.find((p) => p.employeeId === me.id && (p.state === 'asked' || p.state === 'invited' || p.state === 'confirmed'));
      if (already) st.fail(409, 'alreadyAsked', already.state === 'asked' ? 'Already asked' : already.state === 'invited' ? 'This driver already invited you: answer the invitation' : 'Already in this crew');
      if (holdingSeat(crew).length >= crew.seats) st.fail(409, 'crewFull', 'This car is full');
      const p: CrewPassenger = { employeeId: me.id, state: 'asked', invitedAt: st.now, invitedVia: 'ask' };
      st.putCrew({ ...crew, passengers: [...crew.passengers.filter((x) => x.employeeId !== me.id), p] });
      return null;
    },

    /** The driver answers a colleague who asked to ride: yes takes them along (as a confirmed invitation), no frees nothing. */
    answerAsk(me: Employee, body: CrewAnswerBody): MyCrew {
      settle();
      const m = crewOf(st.crews(), me.id);
      if (!m || m.me !== 'driver') return st.fail(409, 'noCarpoolPermit', 'Only the driver answers');
      if (body?.answer !== 'accepted' && body?.answer !== 'declined') return st.fail(400, 'badRequest', 'answer is accepted or declined');
      const name = body.passengerDisplayName?.trim();
      const hits = m.crew.passengers.filter((p) => p.state === 'asked' && (() => {
        const e = st.employee(p.employeeId);
        return !!e && displayNameOf(e) === name;
      })());
      if (hits.length !== 1) return st.fail(hits.length ? 409 : 404, hits.length ? 'ambiguous' : 'notFound', hits.length ? 'Two colleagues with this name asked' : 'Nobody with this name asked to ride');
      const who = hits[0]!;
      if (body.answer === 'declined') {
        st.putCrew({ ...m.crew, passengers: m.crew.passengers.map((p) => (p === who ? { ...p, state: 'declined', answeredAt: st.now } : p)) });
      } else {
        if (holdingSeat(m.crew).length >= m.crew.seats) st.fail(409, 'crewFull', `Your car has ${m.crew.seats} passenger seat${m.crew.seats === 1 ? '' : 's'}, all taken or invited`);
        const passenger = st.employee(who.employeeId);
        if (!passenger) return st.fail(404, 'notFound', 'This colleague is no longer here');
        // A passenger may ask several drivers: once one takes them along, the others cannot (checked
        // before the crew is written, so the mock, which has no rollback, keeps the ask as it was).
        const other = crewOf(st.crews(), passenger.id);
        if (other && other.crew.id !== m.crew.id) st.fail(409, 'inAnotherCrew', 'This colleague already rides in another crew');
        // An invitation the passenger already said yes to: the usual confirm path (grant, perks, what they give up).
        st.putCrew({ ...m.crew, passengers: m.crew.passengers.map((p) => (p === who ? { ...p, state: 'invited' } : p)) });
        ops.answer(passenger, m.crew.permitRequestId, true);
      }
      const after = crewOf(st.crews(), me.id);
      return view(after!.crew, me.id);
    },

    invitations(me: Employee): CarpoolInvitation[] {
      return st
        .crews()
        .flatMap((c) => c.passengers.filter((p) => p.employeeId === me.id).map((p) => ({ c, p })))
        .sort((a, b) => b.p.invitedAt.localeCompare(a.p.invitedAt))
        .map(({ c, p }) => invitation(c, p))
        .filter((x): x is CarpoolInvitation => !!x);
    },

    /** A passenger answers. Yes: they ride (from the permit's start, or tomorrow once granted). No: the seat frees. */
    answer(me: Employee, requestId: string, yes: boolean): ParkingRequest {
      settle();
      const r = st.request(requestId) ?? st.fail(404, 'notFound', `request ${requestId} not found`);
      const { crew, p } = passengerOf(r, me.id);
      if (yes && p.state === 'confirmed') return r;
      if (!yes && p.state === 'declined') return r;
      if (r.status === 'cancelled' || crew.status === 'ended' || p.state === 'removed') st.fail(409, 'withdrawn', 'The driver withdrew this carpool');
      // Saying no after a yes is leaving the crew, from today.
      if (!yes && p.state === 'confirmed') {
        const res = leaveCrew(crew, me.id, 'left', st.today, st.grants(), st.config.carpool, st.now);
        for (const g of res.grants) st.putGrant(g);
        st.putCrew(res.crew);
        st.putRequest(event(r, { by: me.id, kind: 'partnerDeclined' }));
        return aboard(res.crew).length ? st.request(r.id)! : decideAgain(st.request(r.id)!, me.id);
      }
      if (p.state !== 'invited') st.fail(409, 'closed', 'You already answered');
      if (yes) {
        const other = crewOf(st.crews(), me.id);
        if (other && other.crew.id !== crew.id) st.fail(409, 'inAnotherCrew', 'You are already in a crew: leave it first');
      }
      const logged = event(r, { by: me.id, kind: yes ? 'partnerConfirmed' : 'partnerDeclined' });
      st.putRequest(logged);
      if (!yes) {
        const res = leaveCrew(crew, me.id, 'declined', st.today, st.grants(), st.config.carpool, st.now);
        st.putCrew(res.crew);
        return st.request(r.id)!;
      }
      const driverGrant = crew.grantId ? st.grants().find((g) => g.id === crew.grantId) : undefined;
      if (driverGrant && (driverGrant.endedOn ?? driverGrant.to) >= st.today) {
        const res = joinGranted({ ...crew, passengers: crew.passengers.map((x) => (x.employeeId === me.id ? { ...x, answeredAt: st.now } : x)) }, me.id, driverGrant, st.today, { grants: st.grants(), groups: st.ctx([]).groups ?? [] });
        for (const g of [...res.grants, ...res.ended]) st.putGrant(g);
        st.putCrew(res.crew);
        return st.request(r.id)!;
      }
      st.putCrew({ ...crew, passengers: crew.passengers.map((x) => (x.employeeId === me.id ? { ...x, state: 'confirmed', answeredAt: st.now } : x)) });
      return decideAgain(st.request(r.id)!, me.id);
    },

    /** Reminds invited passengers who have not answered: at most once every REMIND_EVERY_H hours each, whoever reminds. */
    remind(r: ParkingRequest, by: string, passengerId?: string): ParkingRequest {
      const crew = crewOfRequest(r);
      if (!crew) return st.fail(409, 'nobodyToRemind', 'Nobody to remind');
      if (r.status === 'cancelled') st.fail(409, 'withdrawn', 'The request was withdrawn');
      const pending = crew.passengers.filter((p) => p.state === 'invited' && (!passengerId || p.employeeId === passengerId));
      if (!pending.length) st.fail(409, 'nobodyToRemind', passengerId ? 'This passenger has already answered' : 'Every passenger has already answered');
      const nowMs = Date.parse(st.now);
      const due = pending.filter((p) => !p.remindedAt || nowMs - Date.parse(p.remindedAt) >= REMIND_EVERY_H * 3600_000);
      if (!due.length) {
        const next = Math.min(...pending.map((p) => Date.parse(p.remindedAt!) + REMIND_EVERY_H * 3600_000));
        st.fail(429, 'tooSoon', `Already reminded in the last ${REMIND_EVERY_H} hours; you can remind again from ${new Date(next).toISOString()}`);
      }
      const ids = new Set(due.map((p) => p.employeeId));
      st.putCrew({ ...crew, passengers: crew.passengers.map((p) => (ids.has(p.employeeId) ? { ...p, remindedAt: st.now } : p)) });
      // T14: the driver's history shows people who have not accepted as first name and initial.
      const names = [...ids].map((id) => {
        const e = st.employee(id);
        return e ? displayNameOf(e) : id;
      });
      const next = event(r, { by, kind: 'reminded', text: `Reminded ${names.join(', ')}`, say: { key: 'reminded', params: { names: names.join(', ') } } });
      st.putRequest(next);
      return next;
    },

    /** A passenger leaves (or turns down an invitation); the driver removes a passenger by the name MyCrew shows. */
    leave(me: Employee, body: CrewLeaveBody | undefined): MyCrew | null {
      settle();
      const m = crewOf(st.crews(), me.id, { invited: true });
      if (!m) return st.fail(404, 'notFound', 'You are not in a crew');
      const lastDay = body?.lastDay ?? st.today;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay) || lastDay < st.today) st.fail(400, 'badRequest', 'lastDay is today or later, as YYYY-MM-DD');
      let who: CrewPassenger;
      let state: 'left' | 'removed' | 'declined';
      if (m.me === 'driver') {
        const name = body?.passengerDisplayName?.trim();
        if (!name) return st.fail(400, 'badRequest', 'Name the passenger to remove (passengerDisplayName); to stop driving, withdraw your carpool permit request');
        const hits = m.crew.passengers.filter((p) => (p.state === 'confirmed' || p.state === 'invited') && (() => {
          const e = st.employee(p.employeeId);
          return !!e && (displayNameOf(e) === name || `${e.firstName} ${e.lastName}` === name);
        })());
        if (hits.length !== 1) return st.fail(hits.length ? 409 : 404, hits.length ? 'ambiguous' : 'notFound', hits.length ? 'Two passengers have this name: use the full name' : 'No passenger with this name in your crew');
        who = hits[0]!;
        state = 'removed';
      } else {
        who = m.crew.passengers.find((p) => p.employeeId === me.id)!;
        state = who.state === 'invited' ? 'declined' : 'left';
      }
      const res = leaveCrew(m.crew, who.employeeId, state, lastDay, st.grants(), st.config.carpool, st.now);
      for (const g of res.grants) st.putGrant(g);
      st.putCrew(res.crew);
      const r = st.request(m.crew.permitRequestId);
      if (r) {
        const kind = state === 'declined' ? 'partnerDeclined' : 'statusChanged';
        st.putRequest(event(r, { by: me.id, kind, ...(state !== 'declined' ? { text: state === 'removed' ? 'A passenger was removed from the crew' : 'A passenger left the crew' } : {}) }));
        if (!aboard(res.crew).length) decideAgain(st.request(r.id)!, me.id);
      }
      const after = crewOf(st.crews(), me.id);
      return after ? view(after.crew, me.id) : null;
    },

    deskCrews(siteId?: string): DeskCrewRow[] {
      const zone = st.config.exclusionZone;
      return st
        .crews()
        .filter((c) => !siteId || c.siteId === siteId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((c) => deskCrewRow(c, { employee: st.employee, commuteOf: st.commuteOf, zone, today: st.today }));
    },
  };
  return ops;
}

export type CarpoolOps = ReturnType<typeof carpoolOps>;
