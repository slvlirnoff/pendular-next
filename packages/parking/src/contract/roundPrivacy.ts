/**
 * Round results stay with the desk until the round is published (Cyprien, 11 Dec 2026): before
 * that, an employee sees no rank, tier, waitlist place, score or likely outcome of their request,
 * only that it was sent and when results come.
 *
 * The API and the mock pass every request they show an employee through `asEmployeeSeesIt`.
 * Requests are not meant to carry a result before publish at all; this is the last check.
 */
import type { ParkingRequest, Round } from '../types.js';

/** Whether a request's round is a yearly (tiered) round that is not published yet. */
export function roundUnpublished(r: Pick<ParkingRequest, 'roundId'>, round: Pick<Round, 'kind' | 'status'> | undefined): boolean {
  return !!r.roundId && !!round && round.kind !== 'daily' && round.status !== 'published';
}

/**
 * A request as its employee may see it: in a round not published yet, without placement, without
 * a system decision or placed/decided step from the round, and a waitlist state read as sent.
 * A decision the desk made by hand (outside the round) stays.
 */
export function asEmployeeSeesIt(r: ParkingRequest, round: Pick<Round, 'kind' | 'status'> | undefined): ParkingRequest {
  if (!roundUnpublished(r, round)) return r;
  if (!r.placement && r.status !== 'waitlisted') return r;
  // A refusal on the rules when it was sent is not a round result; a placement or waitlist is.
  const systemDecision = !!r.decision && r.decision.by === 'system' && r.decision.outcome !== 'refused';
  const { placement: _p, decision: _d, ...rest } = r;
  return {
    ...rest,
    ...(r.decision && !systemDecision ? { decision: r.decision } : {}),
    status: r.status === 'waitlisted' ? (r.inbox.length ? 'needsCheck' : 'submitted') : r.status,
    history: r.history.filter((h) => !(h.by === 'system' && (h.kind === 'placed' || h.kind === 'decided'))),
  };
}
