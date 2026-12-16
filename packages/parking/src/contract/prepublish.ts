/**
 * The rules of publishing a round (T2) that the API and the browser mock share, so both answer
 * the pre-publish check the same way. Pure: no engine, no I/O.
 *
 * - Appeals only follow a published decision: a request with an open appeal is about an earlier
 *   decision, so a round never ranks, grants or closes it.
 * - Late requests (made after the round closed) are never ranked: they go to the end of the
 *   waitlist in arrival order. Daily rounds have no late list (later requests go first come).
 * - A carpool request waiting for a partner stays as it is; the check lists it.
 * - A request of the round's offer and period that is not in the round yet (its address could not
 *   be placed, or the desk still has to look at it) is not ranked: the check lists it with why,
 *   so the check is never clear while a request is left out (Claire, 14 Dec).
 */
import type { CarpoolCrew, CrewId, EmployeeId, ParkingRequest, Placement, Round, RoundResult, TextRef } from '../types.js';
import type { PrepublishCheck, PrepublishItem } from './dto.js';

const LIVE: ParkingRequest['status'][] = ['submitted', 'needsCheck', 'waitlisted'];

/** An appeal that waits for the desk: it is in the inbox (deciding it takes it out). */
export const hasOpenAppeal = (r: ParkingRequest): boolean => r.inbox.includes('appeal') && r.status !== 'cancelled';

/** Made after the round closed. Daily rounds never have late requests. */
export const isLateFor = (r: ParkingRequest, round: Pick<Round, 'kind' | 'closesAt'>): boolean =>
  round.kind !== 'daily' && !r.countsOnTime && (!!r.late || Date.parse(r.createdAt) > Date.parse(round.closesAt));

/**
 * A carpool request still waiting for a passenger. A K2 crew request (`crewId`) reads the crew: it
 * waits while no passenger has confirmed and one is still invited; else its inbox says so.
 */
export const isCarpoolPending = (r: ParkingRequest, crew?: Pick<CarpoolCrew, 'passengers'>): boolean => {
  if (!LIVE.includes(r.status)) return false;
  if (r.crewId && crew) return !crew.passengers.some((p) => p.state === 'confirmed') && crew.passengers.some((p) => p.state === 'invited');
  return r.inbox.includes('carpoolPartner');
};

/**
 * R6 (N-15): decided by the desk before the round published (granted or refused outside the round).
 * A round that has not published never set these statuses itself, so the round leaves them as they are.
 */
export const decidedOutside = (r: ParkingRequest, round: Pick<Round, 'status'>): boolean =>
  round.status !== 'published' && (r.status === 'granted' || r.status === 'refused') && !hasOpenAppeal(r);

/**
 * R6 (N-15): a yearly request whose proof the desk has not checked yet. The round leaves it out
 * (it is not ranked, granted or waitlisted); once the proof is valid the desk places it in its
 * tier (a reserve space, else the top of the waitlist), as for an upheld appeal.
 */
export const waitsForProof = (r: ParkingRequest, round: Pick<Round, 'kind'>): boolean =>
  round.kind !== 'daily' && r.inbox.includes('proofToCheck') && r.status !== 'granted' && r.status !== 'refused';

/**
 * Requests for the round's offer, car parks and period that a run does not look at because they
 * are not in the round (no `roundId`): an address the geocoders could not place keeps a yearly
 * request out until the desk fixes it, then it goes back with its original date (domain/address).
 */
export function outsideRound(round: Round, requests: ParkingRequest[]): ParkingRequest[] {
  if (round.kind === 'daily') return [];
  return requests.filter(
    (r) =>
      !r.roundId &&
      r.offerId === round.offerId &&
      (!r.kind || r.kind === 'offer') &&
      LIVE.includes(r.status) &&
      !r.dates?.length &&
      (!r.carParkId || round.carParkIds.includes(r.carParkId)) &&
      (!r.period || (r.period.from <= round.covers.to && r.period.to >= round.covers.from)),
  );
}

/** The requests of a round that a run looks at: its own, not cancelled, not under appeal, not decided by the desk, no proof waiting. */
export function roundEntrants(
  round: Round,
  requests: ParkingRequest[],
): { onTime: ParkingRequest[]; late: ParkingRequest[]; appealed: ParkingRequest[]; toCheck: ParkingRequest[]; decided: ParkingRequest[] } {
  const own = requests.filter((r) => r.roundId === round.id && r.status !== 'cancelled' && r.status !== 'expired');
  const appealed = own.filter(hasOpenAppeal);
  const decided = own.filter((r) => decidedOutside(r, round));
  const toCheck = own.filter((r) => !hasOpenAppeal(r) && !decidedOutside(r, round) && waitsForProof(r, round));
  const rest = own.filter((r) => !hasOpenAppeal(r) && !decidedOutside(r, round) && !waitsForProof(r, round));
  const late = rest.filter((r) => isLateFor(r, round)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return { onTime: rest.filter((r) => !isLateFor(r, round)), late, appealed, toCheck, decided };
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
export function prepublishCheck(
  round: Round,
  requests: ParkingRequest[],
  nameOf: (id: EmployeeId) => string,
  result: RoundResult | undefined = round.result,
  crews: Pick<CarpoolCrew, 'id' | 'passengers'>[] = [],
  /** R1 (D-07b): whose home may change their tier (a doubtful pin, a move or correction waiting). */
  homeDoubt: (id: EmployeeId) => 'doubtfulHome' | 'pendingMove' | 'pendingCorrection' | null = () => null,
  /** R6 (N-15): the demo day, to say when the period has already started. */
  today?: string,
): PrepublishCheck {
  void crews; // M2: carpool requests are not listed any more; the parameter stays for callers.
  const { onTime, late, appealed, toCheck, decided } = roundEntrants(round, requests);
  const inRound = [...onTime, ...late, ...appealed, ...toCheck];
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
    // Appeals on this round's own requests only (Cyprien 10 Dec): an appeal on last year's round does
    // not change this one and must not hold its publication.
    ...appealed.filter((r) => once('openAppeal', r)).map((r) => item('openAppeal', r, 'Open appeal: decide it first, the round leaves it as it is')),
    // M2: carpool never enters the yearly round (granted once a passenger confirms): no carpool line here.
    ...inRound.filter((r) => r.inbox.includes('proofToCheck') && once('proofToCheck', r)).map((r) => item('proofToCheck', r, 'Proof to check: the round leaves this request out; once the proof is valid it goes in its tier')),
    ...outsideRound(round, requests).map((r) =>
      r.inbox.includes('addressFailed')
        ? item('addressToFix', r, 'Address not found: this request is not in the round until the address is fixed; then it goes back with its original date')
        : item('notInRound', r, 'Not in the round: the desk decides this request first, the round leaves it out'),
    ),
    // Run 4 (Claire): the place the waitlist table shows (after the on-time waitlist), not the rank among late requests.
    ...late.map((r, i) => {
      const total = (result?.waitlist.length ?? 0) + Math.max(result?.late?.length ?? 0, late.length);
      const place = result?.late?.find((p) => p.requestId === r.id)?.rank ?? (result?.waitlist.length ?? 0) + i + 1;
      return item('lateRequest', r, `Late request: end of the waitlist, place ${place} of ${total}`, { n: place, of: total });
    }),
  ];
  const counts: PrepublishCheck['counts'] = { openAppeal: 0, carpoolPending: 0, proofToCheck: 0, addressToFix: 0, notInRound: 0, lateRequest: 0 };
  for (const i of items) counts[i.kind]++;
  const check: PrepublishCheck = { roundId: round.id, clear: items.length === 0, items, counts, notifies: outcomeCounts(result, onTime) };
  // R6 (N-15): decided by the desk outside the round: the round leaves them as they are (count only).
  if (decided.length) {
    const granted = decided.filter((r) => r.status === 'granted').length;
    check.outside = { granted, refused: decided.length - granted };
  }
  if (today && round.kind !== 'daily' && today > round.covers.from && today <= round.covers.to) check.late = { today, periodFrom: round.covers.from };
  const a = assignmentCheck(result);
  if (a) check.assignment = a;
  // T13: a request shortened to a last day inside the period (engine/employment.ts leaverEffects).
  const leavers = [...onTime, ...late]
    .filter((r) => r.period && r.period.to < round.covers.to && r.period.to >= round.covers.from)
    .map((r) => ({ requestId: r.id, employee: { id: r.employeeId, name: nameOf(r.employeeId) }, lastDay: r.period!.to }));
  if (leavers.length) check.leavers = leavers;
  const seenPeople = new Set<EmployeeId>();
  const addresses = [...onTime, ...late].flatMap((r) => {
    const why = seenPeople.has(r.employeeId) ? null : homeDoubt(r.employeeId);
    seenPeople.add(r.employeeId);
    return why ? [{ requestId: r.id, employee: { id: r.employeeId, name: nameOf(r.employeeId) }, why }] : [];
  });
  if (addresses.length) check.addresses = addresses;
  return check;
}

/**
 * What the assignment pass could not meet (K1), for the pre-publish check: reduced-mobility
 * holders on a standard space, EV wishes on a standard space (the EV waitlist). Not items to clear:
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
      fallback: `${ev} EV ${ev === 1 ? 'wish' : 'wishes'} on a standard space: on the EV waitlist, offered a swap when an EV space frees up`,
    });
  return { accessibleOverflow: acc, evList: ev, text };
}

/**
 * Requests of a published round that its published result does not rank (T-006, Claire): asked
 * after publication, they wait at the end of the waitlist or got a space the round left free, so
 * the round's tiers do not count them while its request count does.
 */
export const afterPublishOf = <T extends Pick<ParkingRequest, 'id'>>(round: Pick<Round, 'status' | 'result'>, requests: readonly T[]): T[] => {
  if (round.status !== 'published' || !round.result) return [];
  const r = round.result;
  const ranked = new Set([...r.tiers.flatMap((t) => t.placements), ...r.waitlist, ...(r.late ?? [])].map((p) => p.requestId));
  return requests.filter((x) => !ranked.has(x.id));
};
