/**
 * Driver-led carpool (K2, design https://claude.ai/artifact/CV6AAJF17GekUuXad9S8Bs).
 *
 * - Opt-in profile (`Employee.carpool`): only opted-in colleagues of the same site see each other.
 * - Matches: Prism's pick-up logic (insights `pickUp`): the passenger's pick-up point lies on the
 *   driver's car route and nearer the site, within the detour limit (minutes or % of the trip,
 *   whichever allows more), arrival and departure windows within the company's gaps, a day in common.
 * - The driver holds one carpool permit at the carpool rate (no split); each passenger holds a
 *   passenger grant (`kind: 'carpoolPermit'`, `crewRole: 'passenger'`, no space, no price).
 * - Granted once ONE passenger confirms (Cyprien, 9 Dec); others join later, up to the vehicle's
 *   seats - 1. A passenger's own permit ends the day before they join; their PT subsidy stays
 *   unless the company puts `carpoolPassenger` in that offer's exclusivity group (Q5).
 * - Every passenger gone: `graceUntil` = last day + `graceDays`; after it the permit runs at the
 *   standard price until it ends, and the crew gets no carpool priority at the next round.
 *
 * Pure functions on plain data, shared by the parking API and the fixture API (mock mode).
 */
import type { CommuteRecord } from '../fixtures.js';
import type {
  CarpoolCrew,
  CarpoolProfile,
  CarParkId,
  CompanyConfig,
  CrewPassenger,
  Employee,
  EmployeeId,
  Grant,
  IsoDate,
  LatLon,
  Offer,
  ParkingRequest,
  Weekday,
} from '../types.js';
import type { CarpoolMatch, MyCrew, DeskCrewRow } from '../contract/dto.js';
import { TOOL_DEFAULTS } from '../config.js';
import { outsideZone } from './rules.js';
import { pickUp } from '../insights/carpool.js';
import { DEFAULT_INSIGHTS_OPTIONS } from '../insights/options.js';
import { activeOn, chf, giveUp, isPermit, priceFor } from './common.js';
export { crewDriverAway } from './common.js';
import type { ProcessContext, ProcessResult } from './context.js';
import { addDays, toMin } from './dates.js';

export type CarpoolConfig = CompanyConfig['carpool'];

/** The company's carpool rules (C1 configuration). */
export function carpoolConfigOf(ctx: Pick<ProcessContext, 'config'>): CarpoolConfig {
  return ctx.config.carpool;
}

// --- Crew basics ---------------------------------------------------------------------------------

/** Passengers riding now (confirmed and not gone). */
export const aboard = (c: Pick<CarpoolCrew, 'passengers'>): CrewPassenger[] => c.passengers.filter((p) => p.state === 'confirmed');
/** Passengers who still count against the seats: riding, or invited and not answered. */
export const holdingSeat = (c: Pick<CarpoolCrew, 'passengers'>): CrewPassenger[] => c.passengers.filter((p) => p.state === 'confirmed' || p.state === 'invited');
export const isLiveCrew = (c: CarpoolCrew): boolean => c.status !== 'ended';

/** The vehicle the driver carpools with: the profile's plate, else the first car. */
export function driverVehicle(e: Employee): { plate: string; seats: number } | null {
  const vs = e.vehicles ?? [];
  const v = vs.find((x) => x.plate === e.carpool?.plate) ?? vs.find((x) => x.kind !== 'motorbike');
  if (v) return { plate: v.plate, seats: v.seats ?? (v.kind === 'motorbike' ? 2 : 5) };
  const plate = e.carpool?.plate ?? e.declared.plates?.[0];
  return plate ? { plate, seats: 5 } : null;
}

/**
 * Passenger seats of a driver's crew: the vehicle's seats - 1, capped by the company's crew size
 * (crewMax counts the driver), or fewer if the profile offers fewer.
 */
export function passengerSeatsOf(e: Employee, cfg?: Pick<CarpoolConfig, 'crewMax'>): number {
  const v = driverVehicle(e);
  const max = Math.max(0, Math.min((v?.seats ?? 5) - 1, cfg?.crewMax !== undefined ? cfg.crewMax - 1 : Infinity));
  const offered = e.carpool?.seatsOffered;
  return offered && offered > 0 ? Math.min(offered, max) : max;
}

/** The crew status a date sees: a grace period that ran out reads as the standard price. */
export function crewStatusOn(c: CarpoolCrew, today: IsoDate): CarpoolCrew['status'] {
  if (c.status === 'grace' && c.graceUntil && today > c.graceUntil) return 'standardPrice';
  return c.status;
}

/** B4 (Q1): a crew of colleagues who asked a driver with no carpool permit yet (no permit request). */
export const isPendingCrew = (c: Pick<CarpoolCrew, 'permitRequestId'>): boolean => !c.permitRequestId;

/**
 * The live crew a person drives, or rides in (confirmed); with `invited`, also one they are invited
 * to. A driver's pending crew (asks only, no permit asked) counts only with `pending`: asks do not
 * make someone a driver.
 */
export function crewOf(crews: CarpoolCrew[], me: EmployeeId, opts: { invited?: boolean; pending?: boolean } = {}): { crew: CarpoolCrew; me: 'driver' | 'passenger' } | null {
  for (const c of crews) {
    if (!isLiveCrew(c)) continue;
    if (c.driverId === me && (opts.pending || !isPendingCrew(c))) return { crew: c, me: 'driver' };
  }
  for (const c of crews) {
    if (!isLiveCrew(c)) continue;
    if (c.passengers.some((p) => p.employeeId === me && (p.state === 'confirmed' || (opts.invited && p.state === 'invited')))) return { crew: c, me: 'passenger' };
  }
  return null;
}

/** R1 (K-06): a crew a passenger left with a last day still to come: they ride until then. */
export function leavingCrewOf(crews: CarpoolCrew[], me: EmployeeId, today: IsoDate): CarpoolCrew | null {
  return crews.find((c) => isLiveCrew(c) && c.passengers.some((p) => p.employeeId === me && p.state === 'left' && !!p.leftOn && p.leftOn >= today && (!p.joinedOn || p.joinedOn <= p.leftOn))) ?? null;
}

/** "Léo B." */
export const displayNameOf = (e: Pick<Employee, 'firstName' | 'lastName'>): string => `${e.firstName} ${e.lastName.slice(0, 1)}.`;
const fullName = (e: Pick<Employee, 'firstName' | 'lastName'>) => `${e.firstName} ${e.lastName}`;

// --- Prices ----------------------------------------------------------------------------------------

/** The general permit offer of a car park: what a driver pays once the grace period ran out. */
export function standardOfferFor(offers: Offer[], carParkId: CarParkId | undefined): Offer | undefined {
  const permits = offers.filter((o) => (o.type === 'yearlyPermit' || o.type === 'monthlyPermit') && (!carParkId || o.carParkIds.includes(carParkId)));
  return permits.find((o) => o.active && o.type === 'yearlyPermit') ?? permits.find((o) => o.active) ?? permits[0];
}

/**
 * The driver's monthly rate: the carpool offer's own price at the car park when the company set
 * one, else the configured fixed price, else the standard permit less the configured discount.
 */
export function driverRateChf(carpoolOffer: Offer | undefined, offers: Offer[], carParkId: CarParkId | undefined, cfg: CarpoolConfig): number | undefined {
  const own = carpoolOffer ? priceFor(carpoolOffer, carParkId) : undefined;
  if (own !== undefined) return own;
  if (cfg.driverPriceChf !== undefined) return cfg.driverPriceChf;
  const std = standardOfferFor(offers, carParkId);
  const p = std ? priceFor(std, carParkId) : undefined;
  return p === undefined ? undefined : chf(p * (1 - (cfg.discountPct ?? 0) / 100));
}

// --- What joining costs a passenger -----------------------------------------------------------------

/** M2: the suspension reason of a passenger's own permit while they ride. */
export const CARPOOL_LEAVE = 'carpool';

/** M2: a permit on leave from `from` to its own end while its holder rides in a crew (no fee, days go to the daily pool). */
export function onCarpoolLeave(g: Grant, from: IsoDate, now?: string): Grant {
  const end = g.endedOn ?? g.to;
  const start = from > g.from ? from : g.from;
  if (start > end) return g;
  const kept = (g.suspensions ?? []).filter((s) => !(s.reason === CARPOOL_LEAVE && s.to >= start));
  const s = { from: start, to: end, reason: CARPOOL_LEAVE, at: now ?? `${start}T00:00:00.000Z`, by: 'system' };
  return { ...g, suspensions: [...kept, s].sort((a, b) => a.from.localeCompare(b.from)) };
}

/** M2: the person's permits whose carpool leave runs after `lastDay` come back the next day. */
export function liftCarpoolLeave(grants: Grant[], employeeId: EmployeeId, lastDay: IsoDate): Grant[] {
  const out: Grant[] = [];
  for (const g of grants) {
    if (g.employeeId !== employeeId || g.crewRole === 'passenger' || !(g.suspensions ?? []).some((s) => s.reason === CARPOOL_LEAVE && s.to > lastDay)) continue;
    const suspensions = (g.suspensions ?? []).flatMap((s) => (s.reason !== CARPOOL_LEAVE || s.to <= lastDay ? [s] : s.from > lastDay ? [] : [{ ...s, to: lastDay }]));
    const next: Grant = { ...g, suspensions };
    if (!suspensions.length) delete next.suspensions;
    out.push(next);
  }
  return out;
}

/**
 * What a passenger gives up from the day they join. Their own permit goes on leave while they ride
 * (no fee, each day to the daily pool) and comes back if they leave the crew (M2). Offers of a
 * "one of" group that names the `carpoolPassenger` role (a company that forbids the PT subsidy to
 * passengers) end the day before. Their other subsidies stay (Cyprien, Q5).
 */
export function passengerGivesUp(employeeId: EmployeeId, from: IsoDate, to: IsoDate, ctx: Pick<ProcessContext, 'grants' | 'groups'>, now?: string): Grant[] {
  const barred = new Set((ctx.groups ?? []).filter((g) => g.rule === 'oneOf' && g.roles?.includes('carpoolPassenger')).flatMap((g) => g.offerIds));
  return ctx.grants
    .filter((g) => g.employeeId === employeeId && g.crewRole !== 'passenger' && !(g.endedOn && g.endedOn < g.from) && (g.endedOn ?? g.to) >= from && g.from <= to)
    .filter((g) => (isPermit(g) && g.kind !== 'carpoolPermit') || barred.has(g.offerId))
    .map((g) => (isPermit(g) && g.kind !== 'carpoolPermit' ? onCarpoolLeave(g, from, now) : { ...g, endedOn: addDays(from, -1), endReason: 'switched' as const }));
}

/** M2: whether `passengerGivesUp` put this grant on leave (rather than ending it). */
export const isCarpoolLeave = (g: Pick<Grant, 'endedOn' | 'suspensions'>): boolean => !g.endedOn && (g.suspensions ?? []).some((s) => s.reason === CARPOOL_LEAVE);

/**
 * M2: a permit granted to someone who rides in a crew starts on leave for the days they ride
 * (from the later of its start and their join day, to their last day if they leave).
 */
export function startsOnLeave(g: Grant, crews: CarpoolCrew[], now?: string): Grant {
  if (!isPermit(g) || g.kind === 'carpoolPermit' || g.crewRole) return g;
  for (const c of crews) {
    if (c.status === 'ended') continue;
    const p = c.passengers.find((x) => x.employeeId === g.employeeId && (x.state === 'confirmed' || (x.state === 'left' && !!x.leftOn)) && !!x.grantId);
    if (!p) continue;
    const from = p.joinedOn && p.joinedOn > g.from ? p.joinedOn : g.from;
    const last = p.state === 'left' ? p.leftOn! : (g.endedOn ?? g.to);
    if (from > last || from > (g.endedOn ?? g.to)) continue;
    const on = onCarpoolLeave(g, from, now);
    if (p.state !== 'left') return on;
    const [lifted] = liftCarpoolLeave([on], g.employeeId, last);
    return lifted ?? on;
  }
  return g;
}

/** A passenger's grant: no space, no price; it ends with the driver's permit. */
export function passengerGrant(driver: Grant, crew: CarpoolCrew, p: CrewPassenger, from: IsoDate): Grant {
  return {
    id: `${driver.id}-${p.employeeId}`,
    requestId: driver.requestId,
    employeeId: p.employeeId,
    offerId: driver.offerId,
    kind: 'carpoolPermit',
    from,
    to: driver.endedOn ?? driver.to,
    ...(driver.carParkId ? { carParkId: driver.carParkId } : {}),
    crewId: crew.id,
    crewRole: 'passenger',
  };
}

/**
 * The grants a crew gets when the driver's permit is granted: the driver's (given, with its space
 * and price), one per riding passenger from the later of their join date and the permit's start,
 * and what each passenger gives up. The crew comes back active with the grant ids.
 */
export function crewGrants(driver: Grant, crew: CarpoolCrew, ctx: Pick<ProcessContext, 'grants' | 'groups'>): { grants: Grant[]; ended: Grant[]; crew: CarpoolCrew } {
  const grants: Grant[] = [{ ...driver, kind: 'carpoolPermit', crewId: crew.id, crewRole: 'driver' }];
  const ended: Grant[] = [];
  const passengers = crew.passengers.map((p) => {
    if (p.state !== 'confirmed') return p;
    // R1 (K-04): the later of the day the passenger chose, their join day and the permit's start.
    const from = [driver.from, p.joinedOn, p.startOn].reduce<IsoDate>((a, b) => (b && b > a ? b : a), driver.from);
    const g = passengerGrant(driver, crew, p, from);
    grants.push(g);
    ended.push(...passengerGivesUp(p.employeeId, from, g.to, ctx));
    return { ...p, joinedOn: from, grantId: g.id };
  });
  const { graceUntil: _g, ...rest } = crew;
  return { grants, ended, crew: { ...rest, grantId: driver.id, status: 'active', passengers } };
}

/** The driver's carpool permit and the crew's passenger grants, for a granted carpool request (process, waitlist, round). */
export function grantCrew(
  request: ParkingRequest,
  offer: Offer,
  crew: CarpoolCrew,
  at: { from: IsoDate; to: IsoDate; carParkId?: string; poolId?: string; space?: string; id?: string },
  ctx: ProcessContext,
): Omit<ProcessResult, 'request'> & { crews: CarpoolCrew[] } {
  const price = driverRateChf(offer.type === 'carpool' ? offer : ctx.offers.find((o) => o.type === 'carpool' && (!at.carParkId || o.carParkIds.includes(at.carParkId))), ctx.offers, at.carParkId, carpoolConfigOf(ctx));
  const driver: Grant = {
    id: at.id ?? `G-${request.id}`,
    requestId: request.id,
    employeeId: request.employeeId,
    offerId: offer.id,
    kind: 'carpoolPermit',
    from: at.from,
    to: at.to,
    ...(at.carParkId ? { carParkId: at.carParkId } : {}),
    ...(at.poolId ? { poolId: at.poolId } : {}),
    ...(at.space ? { space: at.space } : {}),
    ...(price !== undefined ? { priceChf: price } : {}),
  };
  const res = crewGrants(driver, { ...crew, ...(request.plate ? { plate: request.plate } : {}) }, ctx);
  const ended = [...giveUp(request.employeeId, offer, at.from, at.to, ctx), ...res.ended];
  return { grants: res.grants, bookings: [], ...(ended.length ? { ended } : {}), crews: [res.crew] };
}

// --- Matching ----------------------------------------------------------------------------------------

/** The arrival or departure window: the profile's, else the HR work pattern +/- 15 min. */
function windowOf(e: Employee, which: 'arrive' | 'depart'): [number, number] {
  const w = e.carpool?.[which];
  if (w) return [toMin(w.from), toMin(w.to)];
  const t = toMin(which === 'arrive' ? e.workPattern.start : e.workPattern.end);
  return [t - 15, t + 15];
}

/** Minutes between two windows (0 when they overlap). */
function gap(a: [number, number], b: [number, number]): number {
  return Math.max(0, a[0] - b[1], b[0] - a[1]);
}

function pickUpPoint(e: Employee): LatLon | null {
  return e.carpool?.pickUp.location ?? e.home.location ?? null;
}

const canDrive = (p: CarpoolProfile | undefined) => !!p?.optedIn && (p.role === 'driver' || p.role === 'either');
const canRide = (p: CarpoolProfile | undefined) => !!p?.optedIn && (p.role === 'passenger' || p.role === 'either');

/** A short stable hash: the opaque match id does not show the colleague's employee id. */
function hashOf(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
export const matchIdOf = (me: EmployeeId, other: EmployeeId): string => `m-${hashOf(`${me}|${other}`)}`;

export interface MatchWorld {
  employees: Employee[];
  commuteOf(e: Employee): CommuteRecord | null;
  crews: CarpoolCrew[];
  config: CarpoolConfig;
  /** R1 (K-06): with today, a passenger riding to a last day still sees only their driver. */
  today?: IsoDate;
}

interface Fit {
  other: Employee;
  role: 'driver' | 'passenger';
  detourMin: number;
  detourPct: number;
  arriveGapMin: number;
  departGapMin: number;
  days: Weekday[];
  limit: number;
}

/** How `passenger` fits on `driver`'s way in, or null. */
function fitOf(driver: Employee, passenger: Employee, w: MatchWorld, times = true): Omit<Fit, 'other' | 'role'> | null {
  const r = w.commuteOf(driver);
  const route = r?.carRoute.coordinates;
  const at = pickUpPoint(passenger);
  const dHome = driver.home.location;
  if (!r || !route || route.length < 2 || !at || !dHome) return null;
  const pr = w.commuteOf(passenger);
  // Nearer the site than the driver (the driver is the one farthest out).
  if (pr && pr.homeKm > r.homeKm + 0.5) return null;
  const o = DEFAULT_INSIGHTS_OPTIONS;
  const p = pickUp({ route, km: r.carRoute.km, minutes: r.carRoute.minutes }, at, o.roadFactor, o.carpoolDetourKmh);
  if (!p) return null;
  const limit = Math.max(w.config.maxDetourMin, (r.carRoute.minutes * w.config.maxDetourPct) / 100);
  if (p.min > limit) return null;
  const arriveGapMin = gap(windowOf(driver, 'arrive'), windowOf(passenger, 'arrive'));
  const departGapMin = gap(windowOf(driver, 'depart'), windowOf(passenger, 'depart'));
  if (times && (arriveGapMin > w.config.arrivalWindowMin || departGapMin > w.config.departureWindowMin)) return null;
  const dd = driver.carpool?.days ?? driver.workPattern.weekdays;
  const pd = new Set(passenger.carpool?.days ?? passenger.workPattern.weekdays);
  const days = dd.filter((d) => pd.has(d));
  if (!days.length) return null;
  return { detourMin: Math.round(p.min), detourPct: r.carRoute.minutes > 0 ? Math.round((p.min / r.carRoute.minutes) * 100) : 0, arriveGapMin, departGapMin, days, limit };
}

function fits(me: Employee, w: MatchWorld): Fit[] {
  if (!me.carpool?.optedIn) return [];
  const out: Fit[] = [];
  const myKm = w.commuteOf(me)?.homeKm ?? 0;
  for (const other of w.employees) {
    if (other.id === me.id || other.siteId !== me.siteId || !other.carpool?.optedIn) continue;
    if (other.employment?.to && other.employment.to < (w.crews[0]?.createdAt ?? '').slice(0, 10)) continue;
    const otherKm = w.commuteOf(other)?.homeKm ?? 0;
    // Both could drive: the one farther out drives.
    const iDrive = canDrive(me.carpool) && canRide(other.carpool) && (!canDrive(other.carpool) || !canRide(me.carpool) || myKm >= otherKm);
    const theyDrive = !iDrive && canDrive(other.carpool) && canRide(me.carpool);
    const f = iDrive ? fitOf(me, other, w) : theyDrive ? fitOf(other, me, w) : null;
    if (f) out.push({ ...f, other, role: iDrive ? 'passenger' : 'driver' });
  }
  return out.sort((a, b) => a.detourMin + a.arriveGapMin + a.departGapMin - (b.detourMin + b.arriveGapMin + b.departGapMin) || a.other.id.localeCompare(b.other.id));
}

/** A colleague who could ride with me or take me, for the desk (R8): measured detour and time gaps. */
export interface NearestFit {
  other: Employee;
  /** The other's role: they drive me, or ride with me. */
  role: 'driver' | 'passenger';
  detourMin: number;
  arriveGapMin: number;
  departGapMin: number;
  /** Within the company's arrival and departure windows. */
  timesFit: boolean;
}

/**
 * R8 (insights, desk only): the best colleague of my site on my way, opted in or not
 * (`optedOnly`), with the time gaps even when they are too wide. A colleague who has not opted in
 * could drive or ride; the one farther out drives. Ranked: times that fit first, then the smallest
 * detour plus gaps.
 */
export function nearestFit(me: Employee, w: MatchWorld, opts: { optedOnly: boolean; skip?: Set<EmployeeId> }): NearestFit | null {
  // Not opted in: either role is possible.
  const drives = (e: Employee) => (e.carpool?.optedIn ? canDrive(e.carpool) : true);
  const rides = (e: Employee) => (e.carpool?.optedIn ? canRide(e.carpool) : true);
  const myKm = w.commuteOf(me)?.homeKm ?? 0;
  let best: NearestFit | null = null;
  const score = (f: NearestFit) => (f.timesFit ? 0 : 10_000) + f.detourMin + f.arriveGapMin + f.departGapMin;
  for (const other of w.employees) {
    if (other.id === me.id || other.siteId !== me.siteId || opts.skip?.has(other.id)) continue;
    if (opts.optedOnly && !other.carpool?.optedIn) continue;
    if (!opts.optedOnly && other.carpool?.optedIn) continue;
    const otherKm = w.commuteOf(other)?.homeKm ?? 0;
    const iDrive = drives(me) && rides(other) && (!drives(other) || !rides(me) || myKm >= otherKm);
    const theyDrive = !iDrive && drives(other) && rides(me);
    const f = iDrive ? fitOf(me, other, w, false) : theyDrive ? fitOf(other, me, w, false) : null;
    if (!f) continue;
    // As the insights crews: a rider who lives a few minutes from the site is no carpool (carpoolRiderShare).
    const [dKm, rKm] = iDrive ? [myKm, otherKm] : [otherKm, myKm];
    if (rKm < dKm * (DEFAULT_INSIGHTS_OPTIONS.carpoolRiderShare ?? 0)) continue;
    const fit: NearestFit = { other, role: iDrive ? 'passenger' : 'driver', detourMin: f.detourMin, arriveGapMin: f.arriveGapMin, departGapMin: f.departGapMin, timesFit: f.arriveGapMin <= w.config.arrivalWindowMin && f.departGapMin <= w.config.departureWindowMin };
    if (!best || score(fit) < score(best) || (score(fit) === score(best) && other.id < best.other.id)) best = fit;
  }
  return best;
}

/**
 * Opted-in colleagues of my site who fit my route and times, as I may see them: first name and
 * initial, commune, detour, time gaps and days in common. Never an address or an employee id.
 *
 * B4 (Y2): only colleagues an action can work with: not someone riding in another crew, not a
 * driver of another crew when I would drive them, not a driver whose car is full.
 */
export function matchesOf(me: Employee, w: MatchWorld): CarpoolMatch[] {
  const leaving = w.today && !crewOf(w.crews, me.id, { pending: true }) ? leavingCrewOf(w.crews, me.id, w.today) : null;
  const mine = crewOf(w.crews, me.id, { pending: true }) ?? (leaving ? { crew: leaving, me: 'passenger' as const } : null);
  // Riding in a crew: only my driver (nothing else on the list could be acted on).
  const riding = mine?.me === 'passenger' ? mine.crew.driverId : null;
  return fits(me, w).flatMap((f) => {
    if (riding && f.other.id !== riding) return [];
    const inMine = mine?.me === 'driver' ? mine.crew.passengers.find((p) => p.employeeId === f.other.id) : mine && mine.crew.driverId === f.other.id ? { state: 'confirmed' as const } : undefined;
    const theirs = crewOf(w.crews, f.other.id);
    if (theirs && theirs.crew.id !== mine?.crew.id && !(inMine && inMine.state !== 'declined' && inMine.state !== 'left' && inMine.state !== 'removed')) {
      // Rides with someone else, or drives their own crew (cannot ride with me).
      if (theirs.me === 'passenger' || f.role === 'passenger') return [];
      // A driver whose seats are all taken or invited, unless I already asked them.
      const askedThem = theirs.crew.passengers.some((p) => p.employeeId === me.id && p.state === 'asked');
      if (holdingSeat(theirs.crew).length >= theirs.crew.seats && !askedThem) return [];
    }
    // A driver I asked for a ride (10 Dec, "Ask to ride"), waiting for their answer.
    const asked = !(mine && !isPendingCrew(mine.crew)) && f.role === 'driver' && w.crews.some((c) => isLiveCrew(c) && c.driverId === f.other.id && c.passengers.some((p) => p.employeeId === me.id && p.state === 'asked'));
    const state =
      inMine?.state === 'confirmed' ? 'inCrew' : inMine?.state === 'invited' ? 'invited' : inMine?.state === 'asked' ? 'asksYou' : asked ? 'asked' : undefined;
    const good = f.detourMin <= f.limit / 2 && f.arriveGapMin === 0 && f.departGapMin === 0;
    return [
      {
        matchId: matchIdOf(me.id, f.other.id),
        displayName: displayNameOf(f.other),
        area: f.other.home.town,
        role: f.role,
        detourMin: f.detourMin,
        detourPct: f.detourPct,
        arriveGapMin: f.arriveGapMin,
        departGapMin: f.departGapMin,
        fit: good ? 'good' : 'ok',
        daysInCommon: f.days,
        ...(state ? { state } : {}),
      } satisfies CarpoolMatch,
    ];
  });
}

/** The colleague behind one of my match ids, or null. */
export function matchTarget(me: Employee, matchId: string, w: MatchWorld): { employee: Employee; role: 'driver' | 'passenger' } | null {
  const f = fits(me, w).find((x) => matchIdOf(me.id, x.other.id) === matchId);
  return f ? { employee: f.other, role: f.role } : null;
}

// --- Views ----------------------------------------------------------------------------------------------

/**
 * The crew as one of its members sees it. Names: the driver and riding passengers see each other's
 * full names (both accepted); an invited colleague shows as first name and initial.
 */
export function myCrewView(crew: CarpoolCrew, me: EmployeeId, args: { employee(id: EmployeeId): Employee | undefined; today: IsoDate; driverPriceChf?: number; config: CarpoolConfig; /** The passenger's occasional days a month (their quota rule). */ passengerDays?: number }): MyCrew {
  const role: 'driver' | 'passenger' = crew.driverId === me ? 'driver' : 'passenger';
  const driver = args.employee(crew.driverId);
  const shown = crew.passengers.filter((p) => p.state === 'confirmed' || p.state === 'invited' || (role === 'driver' && p.state === 'asked') || (role === 'passenger' && p.employeeId === me));
  const status = crewStatusOn(crew, args.today);
  return {
    crew: {
      id: crew.id,
      status,
      seats: crew.seats,
      ...(crew.permitRequestId ? { permitRequestId: crew.permitRequestId } : {}),
      ...(crew.graceUntil ? { graceUntil: crew.graceUntil } : {}),
      ...(crew.plate && role === 'driver' ? { plate: crew.plate } : {}),
      ...(crew.grantId ? { grantId: crew.grantId } : {}),
    },
    me: role,
    driver: { name: driver ? fullName(driver) : crew.driverId },
    passengers: shown.map((p) => {
      const e = args.employee(p.employeeId);
      const dn = e ? displayNameOf(e) : '?';
      return {
        displayName: dn,
        ...(p.state === 'confirmed' && e ? { name: fullName(e) } : {}),
        state: p.state,
        ...(p.joinedOn ? { joinedOn: p.joinedOn } : {}),
        // R1: the first day a rider asked for, so the driver sees it before taking them along.
        ...((p.state === 'asked' || p.state === 'invited') && p.startOn ? { startOn: p.startOn } : {}),
        // Usage sim (run 3): the driver sees when an invitation went out and when it was last reminded.
        ...(role === 'driver' && p.state === 'invited' ? { invitedAt: p.invitedAt, ...(p.remindedAt ? { remindedAt: p.remindedAt } : {}) } : {}),
        ...(p.employeeId === me ? { isMe: true } : {}),
      };
    }),
    ...(role === 'driver' && args.driverPriceChf !== undefined ? { driverPriceChf: args.driverPriceChf } : {}),
    ...(role === 'passenger' && args.passengerDays !== undefined ? { passengerPerks: { occasionalDaysPerMonth: args.passengerDays } } : {}),
    seatsLeft: Math.max(0, crew.seats - holdingSeat(crew).length),
    ...(() => {
      const mine = role === 'passenger' ? crew.passengers.find((p) => p.employeeId === me) : undefined;
      return mine?.state === 'left' && mine.leftOn && mine.leftOn >= args.today ? { leavesOn: mine.leftOn } : mine?.state === 'confirmed' && mine.joinedOn && mine.joinedOn > args.today ? { startsOn: mine.joinedOn } : {};
    })(),
    ...(daysOffFrom(crew, args.today).length ? { daysOff: daysOffFrom(crew, args.today) } : {}),
  };
}

/** B4 (QW7): the driver's days off from a date on, in order. */
export const daysOffFrom = (crew: Pick<CarpoolCrew, 'daysOff'>, from: IsoDate): IsoDate[] => [...new Set(crew.daysOff ?? [])].filter((d) => d >= from).sort();

/**
 * B4 (QW7): the crew after the driver released (`off`) or took back their carpool space on a date.
 * Null when the grant is not a crew driver's or nothing changes.
 */
export function withDayOff(crews: CarpoolCrew[], grant: Pick<Grant, 'id' | 'crewId' | 'crewRole'>, date: IsoDate, off: boolean): CarpoolCrew | null {
  if (grant.crewRole !== 'driver') return null;
  const crew = crews.find((c) => c.id === grant.crewId || c.grantId === grant.id);
  if (!crew || !isLiveCrew(crew)) return null;
  const has = (crew.daysOff ?? []).includes(date);
  if (has === off) return null;
  const daysOff = off ? [...(crew.daysOff ?? []), date].sort() : (crew.daysOff ?? []).filter((d) => d !== date);
  return { ...crew, daysOff };
}

/** B4 (Q1): a pending crew with nobody left who asked or was taken along ends (it never held a permit). */
export function closeIfEmpty(crew: CarpoolCrew, today: IsoDate): CarpoolCrew {
  if (!isPendingCrew(crew) || crew.status === 'ended') return crew;
  return crew.passengers.some((p) => p.state === 'asked' || p.state === 'confirmed' || p.state === 'invited') ? crew : { ...crew, status: 'ended', endedOn: today };
}

/** Passengers outside the exclusion zone who would otherwise need a space of their own. */
export function spacesFreedOf(crew: CarpoolCrew, args: { commuteOf(id: EmployeeId): CommuteRecord | null; zone: CompanyConfig['exclusionZone'] }): number {
  return aboard(crew).filter((p) => outsideZone(args.commuteOf(p.employeeId), args.zone) ?? true).length;
}

export function deskCrewRow(crew: CarpoolCrew, args: { employee(id: EmployeeId): Employee | undefined; commuteOf(id: EmployeeId): CommuteRecord | null; zone: CompanyConfig['exclusionZone']; today: IsoDate }): DeskCrewRow {
  const name = (id: EmployeeId) => {
    const e = args.employee(id);
    return e ? fullName(e) : id;
  };
  return {
    crew: { ...crew, status: crewStatusOn(crew, args.today) },
    driver: { id: crew.driverId, name: name(crew.driverId) },
    passengers: crew.passengers.map((p) => ({ id: p.employeeId, name: name(p.employeeId), state: p.state })),
    spacesFreed: spacesFreedOf(crew, args),
  };
}

// --- Crew changes after the grant ------------------------------------------------------------------------

/**
 * A passenger leaves (or is removed) with `lastDay` as their last day: their grant ends; when no
 * passenger rides any more, the crew enters its grace period. Before the grant there is nothing
 * to end. Returns the crew and the grants that change.
 */
export function leaveCrew(crew: CarpoolCrew, passengerId: EmployeeId, state: 'left' | 'removed' | 'declined', lastDay: IsoDate, grants: Grant[], cfg: CarpoolConfig, now: string): { crew: CarpoolCrew; grants: Grant[] } {
  const changed: Grant[] = [];
  const passengers = crew.passengers.map((p) => {
    if (p.employeeId !== passengerId || (p.state !== 'confirmed' && p.state !== 'invited')) return p;
    // R1 (K-06): every passenger grant of this crew that runs after the last day ends (next year's too).
    const theirs = grants.filter((x) => x.employeeId === passengerId && x.crewRole === 'passenger' && (x.id === p.grantId || x.crewId === crew.id) && !(x.endedOn && x.endedOn < x.from));
    for (const g of theirs) if (!(g.endedOn && g.endedOn <= lastDay) && g.to > lastDay) changed.push({ ...g, endedOn: lastDay < g.from ? addDays(g.from, -1) : lastDay, endReason: state === 'removed' ? 'withdrawn' : 'returned' });
    // M2: their own permit, on leave while they rode, comes back the next day.
    if (p.state === 'confirmed') changed.push(...liftCarpoolLeave(grants, passengerId, lastDay < (p.joinedOn ?? lastDay) ? addDays(p.joinedOn!, -1) : lastDay));
    const answered = p.state === 'invited' ? { answeredAt: now } : {};
    return { ...p, ...answered, state, ...(p.state === 'confirmed' ? { leftOn: lastDay } : {}) };
  });
  let next: CarpoolCrew = { ...crew, passengers };
  if (crew.grantId && (crew.status === 'active' || crew.status === 'forming') && aboard(next).length === 0) next = { ...next, status: 'grace', graceUntil: addDays(lastDay, cfg.graceDays) };
  return { crew: next, grants: changed };
}

/**
 * A passenger confirms after the permit was granted: they join from the later of tomorrow and the
 * permit's start; their own permit ends the day before. A crew in its grace period is active again.
 */
export function joinGranted(crew: CarpoolCrew, passengerId: EmployeeId, driver: Grant, today: IsoDate, ctx: Pick<ProcessContext, 'grants' | 'groups'>): { crew: CarpoolCrew; grants: Grant[]; ended: Grant[] } {
  const tomorrow = addDays(today, 1);
  const p = crew.passengers.find((x) => x.employeeId === passengerId)!;
  // R1 (K-02): from the day the passenger chose, never before tomorrow or the permit's start.
  const from = [tomorrow, driver.from, p.startOn].reduce<IsoDate>((a, b) => (b && b > a ? b : a), tomorrow);
  const g = passengerGrant(driver, crew, p, from);
  const ended = passengerGivesUp(passengerId, from, g.to, ctx);
  const passengers = crew.passengers.map((x) => (x.employeeId === passengerId ? { ...x, state: 'confirmed' as const, joinedOn: from, grantId: g.id } : x));
  const back = crew.status === 'grace' && (!crew.graceUntil || crew.graceUntil >= today);
  const { graceUntil: _g, ...rest } = crew;
  return { crew: back ? { ...rest, status: 'active', passengers } : { ...crew, passengers }, grants: [g], ended };
}

/** M2: the last day of the year after a date's year ("2027-12-31" for any day of 2026). */
/** M2: days before its end that a riding crew's carpool permit is extended (from 1 December for a 31 December end). */
export const RENEW_AHEAD_DAYS = 31;
const endOfNextYear = (d: IsoDate): IsoDate => `${Number(d.slice(0, 4)) + 1}-12-31`;

/**
 * Settles crews on a date:
 * - a passenger whose grant ended (the desk ended it, another grant replaced it) has left the crew
 *   on its last day, and their own permit comes back (M2);
 * - M2: a carpool permit is not a calendar-year permit: while the crew has a riding passenger (or
 *   is in its grace period), it is extended by a year once its year ran out, with every riding
 *   passenger's grant. A renewal already granted for the next year is taken over instead;
 * - a grace period that ran out moves the driver to the standard price (the carpool permit ends on
 *   the last grace day, a standard permit takes the same space to the end of that year, not renewed);
 * - a crew whose driver no longer holds the permit ends with every passenger's grant.
 */
export function settleCrew(crew: CarpoolCrew, today: IsoDate, ctx: Pick<ProcessContext, 'grants' | 'offers'> & { config: CarpoolConfig }): { crew: CarpoolCrew; grants: Grant[] } | null {
  if (!crew.grantId || crew.status === 'ended') return null;
  let driver = ctx.grants.find((g) => g.id === crew.grantId);
  if (!driver) return null;
  const out: Grant[] = [];
  const put = (g: Grant) => {
    const i = out.findIndex((x) => x.id === g.id);
    if (i >= 0) out[i] = g;
    else out.push(g);
  };
  const grantOf = (id: string | undefined) => (id ? (out.find((x) => x.id === id) ?? ctx.grants.find((x) => x.id === id)) : undefined);
  let next: CarpoolCrew = crew;
  let changed = false;

  // M2: a passenger grant that ended before the driver's permit: that passenger left the crew.
  const driverEnd = driver.endedOn ?? driver.to;
  const gone: IsoDate[] = [];
  next = {
    ...next,
    passengers: next.passengers.map((p) => {
      if (p.state !== 'confirmed') return p;
      const g = grantOf(p.grantId);
      if (!g?.endedOn || g.endedOn >= driverEnd || (g.endedOn >= g.to)) return p;
      const lastDay = g.endedOn < g.from ? addDays(g.from, -1) : g.endedOn;
      for (const x of liftCarpoolLeave([...out, ...ctx.grants.filter((y) => !out.some((o) => o.id === y.id))], p.employeeId, lastDay)) put(x);
      gone.push(lastDay);
      changed = true;
      return { ...p, state: 'left' as const, leftOn: lastDay };
    }),
  };
  if (gone.length && (next.status === 'active' || next.status === 'forming') && aboard(next).length === 0) {
    const last = gone.reduce((m, d) => (d > m ? d : m), gone[0]!);
    next = { ...next, status: 'grace', graceUntil: addDays(last, ctx.config.graceDays) };
  }

  // M2: the yearly extension, while someone rides (or the grace period still runs into the new year).
  // A crew that rides is extended in place from the permit's last month (1 December), so day bookings
  // and daily rounds for January already see the space held; a renewal grant already made for the
  // next year is taken over on its first day.
  while (!driver.endedOn && (next.status === 'active' || (next.status === 'grace' && !!next.graceUntil && next.graceUntil > driver.to))) {
    const from = addDays(driver.to, 1);
    const renewal = ctx.grants.find((g) => g.employeeId === driver!.employeeId && g.crewRole === 'driver' && g.crewId === crew.id && g.from === from && !(g.endedOn && g.endedOn < g.from));
    const due = today > driver.to || (!renewal && next.status === 'active' && today > addDays(driver.to, -RENEW_AHEAD_DAYS));
    if (!due) break;
    if (renewal) {
      next = {
        ...next,
        grantId: renewal.id,
        passengers: next.passengers.map((p) => {
          if (p.state !== 'confirmed') return p;
          const g = ctx.grants.find((x) => x.employeeId === p.employeeId && x.crewRole === 'passenger' && x.crewId === crew.id && x.from <= from && (x.endedOn ?? x.to) >= from && x.id !== p.grantId);
          return g ? { ...p, grantId: g.id } : p;
        }),
      };
      driver = renewal;
    } else {
      const to = endOfNextYear(driver.to);
      for (const p of aboard(next)) {
        const g = grantOf(p.grantId);
        if (g && !g.endedOn && g.to === driver.to) put({ ...g, to });
      }
      driver = { ...driver, to };
      put(driver);
    }
    changed = true;
  }

  const end = driver.endedOn ?? driver.to;
  if (next.status === 'grace' && next.graceUntil && today > next.graceUntil && end > next.graceUntil) {
    const std = standardOfferFor(ctx.offers, driver.carParkId);
    const price = std ? priceFor(std, driver.carParkId) : undefined;
    put({ ...driver, endedOn: next.graceUntil, endReason: 'switched', replacedBy: `${driver.id}-std` });
    const { crewId: _c, crewRole: _r, crew: _m, priceChf: _p, ...base } = driver;
    // M2: at the standard price to the end of the grace period's year, then the driver asks for a yearly permit.
    const stdTo = `${next.graceUntil.slice(0, 4)}-12-31` < end ? `${next.graceUntil.slice(0, 4)}-12-31` : end;
    put({ ...base, id: `${driver.id}-std`, kind: 'permit', offerId: std?.id ?? driver.offerId, from: addDays(next.graceUntil, 1), to: stdTo, ...(price !== undefined ? { priceChf: price } : {}) });
    return { crew: { ...next, status: 'standardPrice' }, grants: out };
  }
  // The driver gave the permit back, or it ran out: the crew ends with it.
  if (driver.endedOn && driver.endedOn < today && !activeOn(driver, today)) {
    for (const p of aboard(next)) {
      const g = grantOf(p.grantId);
      if (g && (g.endedOn ?? g.to) > driver.endedOn) put({ ...g, endedOn: driver.endedOn < g.from ? addDays(g.from, -1) : driver.endedOn, endReason: 'crewEnded' });
      // M2: the passenger's own permit comes back the next day.
      for (const x of liftCarpoolLeave(ctx.grants, p.employeeId, driver.endedOn)) put(x);
    }
    return { crew: { ...next, status: 'ended', endedOn: driver.endedOn }, grants: out };
  }
  // M2: a permit that ran out and was not extended (no passenger, grace over): the crew ends.
  if (!driver.endedOn && today > driver.to && next.status !== 'active') return { crew: { ...next, status: 'ended', endedOn: driver.to }, grants: out };
  return changed ? { crew: next, grants: out } : null;
}

/** Checks a profile body; returns the problems (empty = fine). */
export function profileProblems(e: Employee, b: Partial<CarpoolProfile>): string[] {
  const out: string[] = [];
  if (typeof b.optedIn !== 'boolean') out.push('optedIn is true or false');
  if (!b.optedIn) return out;
  if (!['driver', 'passenger', 'either'].includes(b.role as string)) out.push('role is driver, passenger or either');
  const time = /^\d{2}:\d{2}$/;
  for (const k of ['arrive', 'depart'] as const) {
    const w = b[k];
    if (!w || !time.test(w.from ?? '') || !time.test(w.to ?? '') || w.to < w.from) out.push(`${k} is { from, to } as HH:MM, from before to`);
  }
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  if (!Array.isArray(b.days) || b.days.length === 0 || b.days.some((d) => !days.includes(d))) out.push('days names at least one weekday (mon…sun)');
  if (!b.pickUp || !['home', 'station', 'parkRide', 'other'].includes(b.pickUp.kind)) out.push('pickUp.kind is home, station, parkRide or other');
  else if (b.pickUp.kind !== 'home' && !b.pickUp.location) out.push('a pick-up point other than home needs a location');
  if (b.role === 'driver' || b.role === 'either') {
    const plates = new Set([...(e.vehicles ?? []).map((v) => v.plate), ...(e.declared.plates ?? [])]);
    if (b.plate && !plates.has(b.plate)) out.push('plate must be one of your declared vehicles');
    const probe = { ...e, carpool: { ...(b as CarpoolProfile) } };
    const v = driverVehicle(probe);
    if (b.role === 'driver' && !v) out.push('a driver needs a declared vehicle');
    const max = Math.max(0, (v?.seats ?? 5) - 1);
    if (b.seatsOffered !== undefined && (!Number.isInteger(b.seatsOffered) || b.seatsOffered < 1 || b.seatsOffered > max)) out.push(`seatsOffered is 1 to ${max} (the vehicle's seats - 1)`);
  }
  return out;
}
