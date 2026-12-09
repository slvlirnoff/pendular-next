/**
 * Carpool (T3), the logic behind the invitation card (partner) and the crew list (requester).
 * Privacy: the partner sees the requester's name, car park and period only (the API sends
 * nothing else); the requester sees the partners they picked.
 */
import type { CarpoolInvitation } from '@pareto/parking/contract';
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
  employeeId: string;
  state: PartnerState;
  remindedAt?: string;
}

/** The requester's view of the crew, one row per partner. */
export function crewRows(r: ParkingRequest): CrewRow[] {
  return (r.carpool?.partners ?? []).map((p) => ({
    employeeId: p.employeeId,
    state: p.confirmed ? 'confirmed' : p.declinedAt ? 'declined' : 'waiting',
    ...(p.remindedAt ? { remindedAt: p.remindedAt } : {}),
  }));
}

/**
 * Whether the requester can remind now: an open request with someone still to answer who was
 * not reminded in the last REMIND_EVERY_H hours. `nextAt` is when they can, otherwise.
 */
export function remindState(r: ParkingRequest, now: string): { can: boolean; nextAt?: string } {
  if (!['submitted', 'needsCheck'].includes(r.status)) return { can: false };
  const waiting = crewRows(r).filter((p) => p.state === 'waiting');
  if (!waiting.length) return { can: false };
  const due = (p: CrewRow) => !p.remindedAt || Date.parse(now) - Date.parse(p.remindedAt) >= REMIND_EVERY_H * 3600_000;
  if (waiting.some(due)) return { can: true };
  const next = Math.min(...waiting.map((p) => Date.parse(p.remindedAt!) + REMIND_EVERY_H * 3600_000));
  return { can: false, nextAt: new Date(next).toISOString() };
}
