/**
 * Allocation rounds over the years (reports review U3, Cyprien 14 Dec): per yearly round, demand
 * against capacity, per tier, and what the waitlist did afterwards (how many got a permit from it,
 * after how long, how many still wait at each month end).
 */
import type { EmployeeId, IsoDate, Localized, ParkingRequest, Round, RoundStatus, SiteId } from '../types.js';
import { percentile } from './parkingUse.js';

export interface RoundYearTier {
  tierId: string;
  name: Localized;
  candidates: number;
  granted: number;
  /** Rank of the last person granted when the tier ran out of spaces. */
  cutOffRank: number | null;
}

export interface RoundYear {
  roundId: string;
  name: Localized;
  siteId?: SiteId;
  /** First day of the permits it hands out. */
  from: IsoDate;
  status: RoundStatus;
  capacity: number;
  /** Requests in the round (withdrawn ones left out), and refused before it ran (rules, desk). */
  requests: number;
  refusedBefore: number;
  /** At the run: granted and waitlisted. Absent while the round has not run. */
  granted?: number;
  waitlisted?: number;
  /** Requests after the round closed. */
  late?: number;
  tiers: RoundYearTier[];
  /** Waitlisted at the run, granted later; median days they waited. */
  fromWaitlist: number;
  waitDaysMedian: number | null;
  /** Requests waiting at each month end after the run (up to today). */
  waitingByMonth: { month: string; waiting: number }[];
}

export interface RoundYearsView {
  rounds: RoundYear[];
}

const day = (t: string) => t.slice(0, 10) as IsoDate;
const daysBetween = (a: IsoDate, b: IsoDate) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Status of a request at the end of a day, from its history. */
function statusOn(r: ParkingRequest, d: IsoDate): string | undefined {
  let s: string | undefined;
  for (const h of r.history) {
    if (day(h.at) > d) break;
    if (h.status) s = h.status;
  }
  // A late request is waitlisted without a history line: it waits from the day it came.
  if (s === 'submitted' && r.status === 'waitlisted' && !r.history.some((h) => h.status && h.status !== 'submitted')) return 'waitlisted';
  return s;
}

function monthEnds(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  for (let i = 0; i < 36; i++) {
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) as IsoDate;
    out.push(end < to ? end : to);
    if (end >= to) break;
    m++;
    if (m > 12) [m, y] = [1, y + 1];
  }
  return out;
}

/** U3: the yearly rounds, newest first. */
export function roundYears(input: { rounds: Round[]; requests: ParkingRequest[]; today: IsoDate; siteId?: SiteId | undefined; /** Each person's site, to tell refused requests apart when sites share an offer. */ siteOf?: ReadonlyMap<EmployeeId, SiteId> }): RoundYearsView {
  const yearly = input.rounds.filter((r) => r.kind === 'yearly' && (!input.siteId || r.siteId === input.siteId));
  const rounds = yearly.map((round): RoundYear => {
    const mine = input.requests.filter((q) => q.roundId === round.id && q.status !== 'cancelled');
    const opens = day(round.opensAt);
    const runs = round.result ? day(round.result.ranAt) : day(round.runsAt ?? round.closesAt);
    // Refused before it ran: same offer, same car parks (or, without one, the person's site is the round's).
    const ofRound = (q: ParkingRequest) => (q.carParkId ? round.carParkIds.includes(q.carParkId) : !round.siteId || !input.siteOf || input.siteOf.get(q.employeeId) === round.siteId);
    const refusedBefore = input.requests.filter((q) => !q.roundId && q.offerId === round.offerId && q.status === 'refused' && day(q.createdAt) >= opens && day(q.createdAt) <= runs && ofRound(q)).length;
    const res = round.result;
    const tierName = (id: string) => round.policy.tiers.find((t) => t.id === id)?.name ?? { fr: id };
    const tiers: RoundYearTier[] = (res?.tiers ?? []).map((t) => ({ tierId: t.tierId, name: tierName(t.tierId), candidates: t.candidates, granted: t.granted, cutOffRank: t.cutOffRank ?? null }));
    // After the run: who waited, who got a permit from the waitlist and when.
    const waited = res ? mine.filter((q) => statusOn(q, runs) === 'waitlisted' || res.waitlist.some((p) => p.requestId === q.id)) : [];
    const waits: number[] = [];
    for (const q of waited) {
      const g = q.history.find((h) => h.status === 'granted' && day(h.at) > runs);
      if (g) waits.push(daysBetween(runs, day(g.at)));
    }
    const lastDay = input.today < round.covers.to ? input.today : round.covers.to;
    const after = res ? mine.filter((q) => day(q.createdAt) > runs || waited.includes(q)) : [];
    return {
      roundId: round.id,
      name: round.name,
      ...(round.siteId ? { siteId: round.siteId } : {}),
      from: round.covers.from,
      status: round.status,
      capacity: res?.capacity ?? round.capacity ?? 0,
      requests: mine.length,
      refusedBefore,
      ...(res ? { granted: tiers.reduce((a, t) => a + t.granted, 0), waitlisted: res.waitlist.length, late: mine.filter((q) => day(q.createdAt) > runs).length } : {}),
      tiers,
      fromWaitlist: waits.length,
      waitDaysMedian: waits.length ? Math.round(percentile([...waits].sort((a, b) => a - b), 0.5)) : null,
      waitingByMonth: res && runs < lastDay ? monthEnds(runs, lastDay).map((d) => ({ month: d.slice(0, 7), waiting: after.filter((q) => statusOn(q, d) === 'waitlisted').length })) : [],
    };
  });
  rounds.sort((a, b) => (a.from === b.from ? (a.roundId < b.roundId ? -1 : 1) : a.from < b.from ? 1 : -1));
  return { rounds };
}
