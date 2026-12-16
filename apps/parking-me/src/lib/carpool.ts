/**
 * Carpool, the logic behind the invitation card (passenger) and the crew list (driver).
 * K2: the driver invites opted-in colleagues; names show as first name and initial until both
 * accepted (the API sends nothing more).
 */
import type { CarpoolInvitation, CarpoolMatch, CarpoolProfileBody, MyCrew } from '@pareto/parking/contract';
import type { CarpoolProfile, CarpoolRole, LatLon, ParkingRequest, Vehicle, Weekday } from '@pareto/parking/types';

/** Must match the API's REMIND_EVERY_H. */
export const REMIND_EVERY_H = 24;

/** What the invitation card says under its title: the state of the partner's answer and of the request. */
export type InvitationState = 'pending' | 'waitingOthers' | 'granted' | 'declined' | 'withdrawn' | 'closed';

export function invitationState(inv: CarpoolInvitation): InvitationState {
  if (inv.status === 'withdrawn') return 'withdrawn';
  if (inv.status === 'declined') return 'declined';
  if (inv.requestStatus === 'refused' || inv.requestStatus === 'expired') return 'closed';
  // U3: an invitee who has not answered keeps Confirm / Decline after another passenger confirmed
  // (the request is granted then), until they answer or the driver withdraws the invitation.
  if (inv.status === 'pending') return 'pending';
  return inv.requestStatus === 'granted' ? 'granted' : 'waitingOthers';
}

/** Invitations worth a card on Home: the ones that wait for my answer. */
export const toAnswer = (invs: CarpoolInvitation[]) => invs.filter((i) => invitationState(i) === 'pending');

export type PartnerState = 'confirmed' | 'declined' | 'waiting';

export interface CrewRow {
  /** Full name once both accepted, else first name and initial (K2 privacy). */
  name: string;
  state: PartnerState;
  isMe?: boolean;
  /** The driver's view of an invitation not answered yet: when it went out and when it was last reminded. */
  invitedAt?: string;
  remindedAt?: string;
}

/** The driver's crew (K2: `GET /api/me/carpool/crew`), one row per passenger. */
export function crewRows(crew: MyCrew | null): CrewRow[] {
  // B4: an ask to ride is answered on the crew card, not a passenger waiting on an invitation.
  return (crew?.passengers ?? []).filter((p) => p.state !== 'asked').map((p) => ({
    name: p.name ?? p.displayName,
    state: p.state === 'confirmed' ? 'confirmed' : p.state === 'invited' ? 'waiting' : 'declined',
    ...(p.isMe ? { isMe: true } : {}),
    ...(p.invitedAt ? { invitedAt: p.invitedAt } : {}),
    ...(p.remindedAt ? { remindedAt: p.remindedAt } : {}),
  }));
}

/**
 * Usage sim (run 3): a reminder goes to every invited passenger not reminded in the last
 * REMIND_EVERY_H hours. When none is due, the time the first one is due again (the button waits);
 * else null (Remind works now).
 */
export function remindAgainAt(crew: MyCrew | null, now: string): string | null {
  const waiting = (crew?.passengers ?? []).filter((p) => p.state === 'invited');
  if (!waiting.length || !now) return null;
  const t = Date.parse(now);
  const due = waiting.map((p) => (p.remindedAt ? Date.parse(p.remindedAt) + REMIND_EVERY_H * 3600_000 : 0));
  if (due.some((d) => d <= t)) return null;
  // The same wall-clock time a day later, in the reminder's own offset (what the person reads).
  const first = waiting.map((p) => p.remindedAt!).sort((a, b) => Date.parse(a) - Date.parse(b))[0]!;
  return new Date(Date.parse(first.slice(0, 10) + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10) + first.slice(10);
}

/** The invited passengers a reminder now goes to (first name and initial). */
export function remindedNow(crew: MyCrew | null, now: string): string[] {
  const t = Date.parse(now);
  return (crew?.passengers ?? []).filter((p) => p.state === 'invited' && (!p.remindedAt || Date.parse(p.remindedAt) + REMIND_EVERY_H * 3600_000 <= t)).map((p) => p.displayName);
}

/**
 * Whether the driver can remind: an open request with a passenger still to answer. The API
 * allows one reminder per passenger every REMIND_EVERY_H hours and says when otherwise.
 */
export function remindState(r: ParkingRequest, crew: MyCrew | null): { can: boolean } {
  if (isPending(crew)) return { can: false };
  if (!['submitted', 'needsCheck', 'waitlisted', 'granted'].includes(r.status) || crew?.me !== 'driver') return { can: false };
  return { can: crewRows(crew).some((p) => p.state === 'waiting') };
}

// ---------------------------------------------------------------------------------------------
// K3: the opt-in profile, the match list and the crew screen
// ---------------------------------------------------------------------------------------------


export const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

/** The profile form: what the PUT sends, with text fields as typed. */
export interface ProfileDraft {
  optedIn: boolean;
  role: CarpoolRole;
  plate: string;
  seatsOffered: number;
  days: Weekday[];
  arriveFrom: string;
  arriveTo: string;
  departFrom: string;
  departTo: string;
  pickUp: 'home' | 'station';
  pickUpName: string;
  pickUpAt?: LatLon;
}

const addMin = (hhmm: string, n: number) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const t = Math.max(0, Math.min(23 * 60 + 59, h * 60 + m + n));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

/** Cars a driver can drive a crew in (not a motorbike). */
export const carsOf = (vs: Vehicle[]) => vs.filter((v) => v.kind !== 'motorbike');

/** Passenger seats a car offers: its seats minus the driver. */
export const seatsMaxOf = (v: Vehicle | undefined) => Math.max(1, (v?.seats ?? 5) - 1);

/**
 * The form from the saved profile, or a first draft: off, either role, the first car, the
 * arrival window of the commute (else 07:30 to 08:30), leaving 9 hours later, Monday to Friday.
 */
export function profileDraft(p: CarpoolProfile | null, vehicles: Vehicle[], arrive?: { from: string; to: string }): ProfileDraft {
  const car = carsOf(vehicles)[0];
  const a = arrive ?? { from: '07:30', to: '08:30' };
  if (!p)
    return { optedIn: false, role: 'either', plate: car?.plate ?? '', seatsOffered: Math.min(3, seatsMaxOf(car)), days: [...WEEKDAYS], arriveFrom: a.from, arriveTo: a.to, departFrom: addMin(a.from, 9 * 60), departTo: addMin(a.to, 9 * 60), pickUp: 'home', pickUpName: '' };
  const v = vehicles.find((x) => x.plate === p.plate) ?? car;
  return {
    optedIn: p.optedIn,
    role: p.role,
    plate: p.plate ?? v?.plate ?? '',
    seatsOffered: p.seatsOffered ?? Math.min(3, seatsMaxOf(v)),
    days: [...p.days],
    arriveFrom: p.arrive.from,
    arriveTo: p.arrive.to,
    departFrom: p.depart.from,
    departTo: p.depart.to,
    pickUp: p.pickUp.kind === 'home' ? 'home' : 'station',
    pickUpName: p.pickUp.name ?? '',
    ...(p.pickUp.location ? { pickUpAt: p.pickUp.location } : {}),
  };
}

export const drives = (role: CarpoolRole) => role === 'driver' || role === 'either';

/** Translator keys of what keeps the profile from being saved (opting out always can). */
export function profileMissing(d: ProfileDraft, vehicles: Vehicle[]): string[] {
  if (!d.optedIn) return [];
  const out: string[] = [];
  if (!d.days.length) out.push('m.cpp.miss.days');
  const ok = (from: string, to: string) => /^\d{2}:\d{2}$/.test(from) && /^\d{2}:\d{2}$/.test(to) && from <= to;
  if (!ok(d.arriveFrom, d.arriveTo)) out.push('m.cpp.miss.arrive');
  if (!ok(d.departFrom, d.departTo)) out.push('m.cpp.miss.depart');
  if (d.pickUp === 'station' && !d.pickUpAt) out.push('m.cpp.miss.pickUp');
  if (d.role === 'driver' && !carsOf(vehicles).length) out.push('m.cpp.miss.car');
  return out;
}

/** The PUT body. A passenger sends no car; a driver without a car (role either) rides only. */
export function profileBody(d: ProfileDraft, vehicles: Vehicle[]): CarpoolProfileBody {
  const car = drives(d.role) ? carsOf(vehicles).find((v) => v.plate === d.plate) ?? carsOf(vehicles)[0] : undefined;
  return {
    optedIn: d.optedIn,
    role: d.role,
    ...(car ? { plate: car.plate, seatsOffered: Math.max(1, Math.min(d.seatsOffered, seatsMaxOf(car))) } : {}),
    days: WEEKDAYS.filter((w) => d.days.includes(w)),
    arrive: { from: d.arriveFrom, to: d.arriveTo },
    depart: { from: d.departFrom, to: d.departTo },
    pickUp: d.pickUp === 'home' || !d.pickUpAt ? { kind: 'home' } : { kind: 'station', name: d.pickUpName, location: d.pickUpAt },
  };
}

/** How colleagues see me in their matches: "Sofia M." and the commune, never the address. */
export const shownAs = (firstName: string, lastName: string) => `${firstName} ${lastName.trim().charAt(0).toUpperCase()}.`;

/** What a match card can offer: invite (driver with seats), ask for the permit first, full, or wait for a driver. */
export type MatchAction = 'invite' | 'invited' | 'inCrew' | 'askPermitFirst' | 'full' | 'waitForDriver' | 'askRide' | 'asked' | 'asksYou';

/** B4 (Q1): a crew of asks to a driver with no carpool permit yet. */
export const isPending = (crew: MyCrew | null): boolean => !!crew && crew.me === 'driver' && !crew.crew.permitRequestId;

export function matchAction(m: CarpoolMatch, crew: MyCrew | null): MatchAction {
  if (m.state === 'inCrew') return 'inCrew';
  if (m.state === 'invited') return 'invited';
  if (m.state === 'asked') return 'asked';
  if (m.state === 'asksYou') return 'asksYou';
  // A driver on my way (10 Dec, "Ask to ride"): I ask them, unless I already ride or drive (asks to me alone do not count).
  if (m.role === 'driver') return crew && !isPending(crew) ? 'waitForDriver' : 'askRide';
  if (!crew || crew.me !== 'driver' || isPending(crew)) return 'askPermitFirst';
  return crew.seatsLeft > 0 ? 'invite' : 'full';
}

/** Matches in the order shown: good fit first, then smaller detour, then more days in common. */
export const sortMatches = (ms: CarpoolMatch[]) => [...ms].sort((a, b) => (a.fit === b.fit ? 0 : a.fit === 'good' ? -1 : 1) || a.detourMin - b.detourMin || b.daysInCommon.length - a.daysInCommon.length);
