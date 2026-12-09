/**
 * The rules of publishing a round (T2) that the API and the browser mock share, so both answer
 * the pre-publish check the same way. Pure: no engine, no I/O.
 *
 * - Appeals only follow a published decision: a request with an open appeal is about an earlier
 *   decision, so a round never ranks, grants or closes it.
 * - Late requests (made after the round closed) are never ranked: they go to the end of the
 *   waitlist in arrival order. Daily rounds have no late list (later requests go first come).
 * - A carpool request waiting for a partner stays as it is; the check lists it.
 */
import type { CarpoolCrew, CrewId, EmployeeId, ParkingRequest, Placement, Round, RoundResult, TextRef } from '../types.js';
import type { PrepublishCheck, PrepublishItem } from './dto.js';

const LIVE: ParkingRequest['status'][] = ['submitted', 'needsCheck', 'waitlisted'];

/** An appeal that waits for the desk: it is in the inbox (deciding it takes it out). */
export const hasOpenAppeal = (r: ParkingRequest): boolean => r.inbox.includes('appeal') && r.status !== 'cancelled';

/** Made after the round closed. Daily rounds never have late requests. */
export const isLateFor = (r: ParkingRequest, round: Pick<Round, 'kind' | 'closesAt'>): boolean =>
  round.kind !== 'daily' && (!!r.late || Date.parse(r.createdAt) > Date.parse(round.closesAt));

/**
 * A carpool request still waiting for a passenger or partner. A K2 crew request (`crewId`) reads
 * the crew: it waits while no passenger has confirmed and one is still invited (the old T3
 * `carpool.partners` on it are ignored). Older requests read their partners.
 */
export const isCarpoolPending = (r: ParkingRequest, crew?: Pick<CarpoolCrew, 'passengers'>): boolean => {
  if (!LIVE.includes(r.status)) return false;
  if (r.crewId && crew) return !crew.passengers.some((p) => p.state === 'confirmed') && crew.passengers.some((p) => p.state === 'invited');
  return r.inbox.includes('carpoolPartner') || !!r.carpool?.partners.some((p) => !p.confirmed && !p.declinedAt);
};

/** The people a carpool request waits on: the crew's invited passengers, else the old partners. */
const carpoolPeople = (r: ParkingRequest, crew?: Pick<CarpoolCrew, 'passengers'>): EmployeeId[] =>
  r.crewId && crew ? crew.passengers.filter((p) => p.state === 'invited' || p.state === 'confirmed').map((p) => p.employeeId) : (r.carpool?.partners ?? []).map((p) => p.employeeId);

/** A request for the round's car parks (or any) over part of the period the round covers. */
const overlaps = (r: ParkingRequest, round: Round): boolean =>
  (!r.carParkId || round.carParkIds.includes(r.carParkId)) && !!r.period && r.period.from <= round.covers.to && r.period.to >= round.covers.from;

/** The requests of a round that a run looks at: its own, not cancelled, not under appeal. */
export function roundEntrants(round: Round, requests: ParkingRequest[]): { onTime: ParkingRequest[]; late: ParkingRequest[]; appealed: ParkingRequest[] } {
  const own = requests.filter((r) => r.roundId === round.id && r.status !== 'cancelled' && r.status !== 'expired');
  const appealed = own.filter(hasOpenAppeal);
  const rest = own.filter((r) => !hasOpenAppeal(r));
  const late = rest.filter((r) => isLateFor(r, round)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return { onTime: rest.filter((r) => !isLateFor(r, round)), late, appealed };
}

/** Where a result leaves people: granted, waitlisted (late ones included), and who has no place. */
export function outcomeCounts(result: RoundResult | undefined, onTime: ParkingRequest[]): PrepublishCheck['notifies'] {
  if (!result) return { granted: 0, waitlisted: 0, refused: 0 };
  const placed = new Map<EmployeeId, Placement>();
  for (const t of result.tiers) for (const p of t.placements) if (p.granted) placed.set(p.employeeId, p);
  for (const p of result.waitlist) if (!placed.has(p.employeeId)) placed.set(p.employeeId, p);
  let granted = 0;
  for (const p of placed.values()) if (p.granted) granted++;
  const late = (result.late ?? []).filter((p) => !placed.has(p.employeeId)).length;
  // On-time requests with no place and nothing to check are refused (not eligible).
  const people = new Set(onTime.filter((r) => r.status !== 'needsCheck' && !r.inbox.includes('proofToCheck')).map((r) => r.employeeId));
  let refused = 0;
  for (const id of people) if (!placed.has(id)) refused++;
  return { granted, waitlisted: placed.size - granted + late, refused };
}

/**
 * GET /api/rounds/:id/prepublish. `result` is the one the desk is about to publish (defaults to
 * the round's stored one); `nameOf` gives the employee's name; `crews` the K2 crews (K4: a crew
 * request is pending on its crew's passengers, not on the old T3 partner list).
 */
export function prepublishCheck(round: Round, requests: ParkingRequest[], nameOf: (id: EmployeeId) => string, result: RoundResult | undefined = round.result, crews: Pick<CarpoolCrew, 'id' | 'passengers'>[] = []): PrepublishCheck {
  const crewById = new Map<CrewId, Pick<CarpoolCrew, 'id' | 'passengers'>>(crews.map((c) => [c.id, c]));
  const crewOf = (r: ParkingRequest) => (r.crewId ? crewById.get(r.crewId) : undefined);
  const { onTime, late, appealed } = roundEntrants(round, requests);
  const inRound = [...onTime, ...late, ...appealed];
  const people = new Set(inRound.map((r) => r.employeeId));
  const item = (kind: PrepublishItem['kind'], r: ParkingRequest, fallback: string, params?: Record<string, string | number>): PrepublishItem => ({
    kind,
    requestId: r.id,
    employee: { id: r.employeeId, name: nameOf(r.employeeId) },
    text: { key: `prepublish.${kind}`, ...(params ? { params } : {}), fallback },
    link: `/requests/${r.id}`,
  });
  const seen = new Set<string>();
  const once = (kind: string, r: ParkingRequest) => {
    const k = `${kind}|${r.id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  const items: PrepublishItem[] = [
    // Appeals of anyone in the round, on this round's request or an earlier decision.
    ...requests.filter((r) => people.has(r.employeeId) && hasOpenAppeal(r) && once('openAppeal', r)).map((r) => item('openAppeal', r, 'Open appeal: decide it first, the round leaves it as it is')),
    // Carpool requests waiting for a partner that touch the round: someone in it, or the same car parks and period (a crew takes spaces too).
    ...requests
      .filter((r) => isCarpoolPending(r, crewOf(r)) && (people.has(r.employeeId) || carpoolPeople(r, crewOf(r)).some((id) => people.has(id)) || overlaps(r, round)) && once('carpoolPending', r))
      .map((r) => item('carpoolPending', r, 'Carpool passenger has not confirmed: the round leaves the request as it is')),
    ...inRound.filter((r) => r.inbox.includes('proofToCheck') && once('proofToCheck', r)).map((r) => item('proofToCheck', r, 'Proof to check: without it the request stays to check')),
    ...late.map((r, i) => item('lateRequest', r, `Late request: end of the waitlist (${i + 1} of ${late.length})`, { n: i + 1, of: late.length })),
  ];
  const counts: PrepublishCheck['counts'] = { openAppeal: 0, carpoolPending: 0, proofToCheck: 0, lateRequest: 0 };
  for (const i of items) counts[i.kind]++;
  const check: PrepublishCheck = { roundId: round.id, clear: items.length === 0, items, counts, notifies: outcomeCounts(result, onTime) };
  const a = assignmentCheck(result);
  if (a) check.assignment = a;
  // T13: a request shortened to a last day inside the period (engine/employment.ts leaverEffects).
  const leavers = [...onTime, ...late]
    .filter((r) => r.period && r.period.to < round.covers.to && r.period.to >= round.covers.from)
    .map((r) => ({ requestId: r.id, employee: { id: r.employeeId, name: nameOf(r.employeeId) }, lastDay: r.period!.to }));
  if (leavers.length) check.leavers = leavers;
  return check;
}

/**
 * What the assignment pass could not meet (K1), for the pre-publish check: reduced-mobility
 * holders on a standard space, EV wishes on a standard space (the EV list). Not items to clear:
 * the desk may mark more spaces accessible or EV, or publish as is. Absent when nothing is missed.
 */
export function assignmentCheck(result: RoundResult | undefined): PrepublishCheck['assignment'] | undefined {
  const acc = result?.assignment?.accessibleOverflow.length ?? 0;
  const ev = result?.assignment?.evList.length ?? 0;
  if (acc === 0 && ev === 0) return undefined;
  const text: TextRef[] = [];
  if (acc > 0)
    text.push({
      key: 'prepublish.accessibleOverflow',
      params: { n: acc },
      fallback: `${acc} reduced-mobility ${acc === 1 ? 'holder is' : 'holders are'} on a standard space: mark more spaces accessible, or publish as is`,
    });
  if (ev > 0)
    text.push({
      key: 'prepublish.evList',
      params: { n: ev },
      fallback: `${ev} EV ${ev === 1 ? 'wish' : 'wishes'} on a standard space: on the EV list, offered a swap when an EV space frees up`,
    });
  return { accessibleOverflow: acc, evList: ev, text };
}
