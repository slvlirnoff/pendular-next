/**
 * Carpool, the logic behind the invitation card (passenger) and the crew list (driver).
 * K2: the driver invites opted-in colleagues; names show as first name and initial until both
 * accepted (the API sends nothing more).
 */
import type { CarpoolInvitation, MyCrew } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';

/** Must match the API's REMIND_EVERY_H. */
export const REMIND_EVERY_H = 24;

/** What the invitation card says under its title: the state of the partner's answer and of the request. */
export type InvitationState = 'pending' | 'waitingOthers' | 'granted' | 'declined' | 'withdrawn' | 'closed';

export function invitationState(inv: CarpoolInvitation): InvitationState {
  if (inv.status === 'withdrawn') return 'withdrawn';
  if (inv.status === 'declined') return 'declined';
  if (inv.requestStatus === 'granted') return 'granted';
  if (inv.requestStatus === 'refused' || inv.requestStatus === 'expired') return 'closed';
  return inv.status === 'confirmed' ? 'waitingOthers' : 'pending';
}

/** Invitations worth a card on Home: the ones that wait for my answer. */
export const toAnswer = (invs: CarpoolInvitation[]) => invs.filter((i) => invitationState(i) === 'pending');

export type PartnerState = 'confirmed' | 'declined' | 'waiting';

export interface CrewRow {
  /** Full name once both accepted, else first name and initial (K2 privacy). */
  name: string;
  state: PartnerState;
  isMe?: boolean;
}

/** The driver's crew (K2: `GET /api/me/carpool/crew`), one row per passenger. */
export function crewRows(crew: MyCrew | null): CrewRow[] {
  return (crew?.passengers ?? []).map((p) => ({
    name: p.name ?? p.displayName,
    state: p.state === 'confirmed' ? 'confirmed' : p.state === 'invited' ? 'waiting' : 'declined',
    ...(p.isMe ? { isMe: true } : {}),
  }));
}

/**
 * Whether the driver can remind: an open request with a passenger still to answer. The API
 * allows one reminder per passenger every REMIND_EVERY_H hours and says when otherwise.
 */
export function remindState(r: ParkingRequest, crew: MyCrew | null): { can: boolean } {
  if (!['submitted', 'needsCheck', 'waitlisted', 'granted'].includes(r.status) || crew?.me !== 'driver') return { can: false };
  return { can: crewRows(crew).some((p) => p.state === 'waiting') };
}
