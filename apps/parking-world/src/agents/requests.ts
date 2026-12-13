/**
 * W1/W2: what people ask the tool for, beyond the daily car days, at 11:00 on working days.
 *
 * - Yearly round: someone who comes by car most days and has no permit or request for the next
 *   period asks for one before the round closes (most did already: the demo has them).
 * - After a yearly round is published: some of those refused or waitlisted appeal within the window,
 *   with a reason from their life (school run, bad PT).
 */
import type { IsoDate, ParkingRequest, Round } from '@pareto/parking';
import type { Tool } from '../api.js';
import type { World } from '../model.js';
import { stream } from '../rng.js';

const yearlyOfferFor = (siteId: string) => (siteId === 'renens' ? 'yearly-permit-renens' : 'yearly-permit-lhq');

export async function ask(tool: Tool, w: World, today: IsoDate, leave: Set<string>): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const bump = (k: string) => (out[k] = (out[k] ?? 0) + 1);
  const requests = tool.db.all('requests') as ParkingRequest[];
  const rounds = tool.db.all('rounds') as Round[];
  const bySite = new Map<string, ParkingRequest[]>();
  for (const r of requests) (bySite.get(r.employeeId) ?? bySite.set(r.employeeId, []).get(r.employeeId)!).push(r);
  // Open now: from its opening date (a drafted next round is 'open' long before people can see it) to its close.
  const open = rounds.filter((r) => r.kind === 'yearly' && r.status === 'open' && r.closesAt && Date.parse(r.closesAt) > Date.parse(tool.now) && (!r.opensAt || Date.parse(r.opensAt) <= Date.parse(tool.now)));
  for (const p of w.people.values()) {
    if (leave.has(p.id)) continue;
    const mine = bySite.get(p.id) ?? [];
    // Yearly requests while a round of their site is open.
    const round = open.find((r) => r.siteId === p.siteId);
    if (round && p.car && (p.habit.mode === 'car' || p.habit.carDaysPerWeek >= 3) && !mine.some((r) => r.roundId === round.id || (r.offerId.startsWith('yearly-permit') && r.status !== 'cancelled' && ((r.period?.from ?? '') >= round.covers.from || (round.opensAt !== undefined && r.createdAt >= round.opensAt))))) {
      const days = Math.max(1, Math.round((Date.parse(round.closesAt!) - Date.parse(tool.now)) / 86_400_000));
      // Most regular drivers ask while the round is open, more of them near its end.
      // World year run (13 Dec): this year's holders renew (before, any request of the same offer counted as done);
      // someone refused at once (no round: e.g. inside the exclusion zone) does not ask again in the same window.
      const holds = mine.some((r) => r.offerId.startsWith('yearly-permit') && r.status === 'granted');
      const keen = holds ? 0.4 : p.habit.mode === 'car' ? 0.25 : 0.08;
      if (stream(w.seed, p.id, today, 'yearly').chance(Math.min(1, keen / days + keen / 3))) {
        const res = await tool.call('POST', '/api/me/requests', p.id, { offerId: round.offerId || yearlyOfferFor(p.siteId) });
        bump(res.status === 200 ? 'yearly' : 'yearlyRefused');
      }
    }
    // Subsidies (from day one): the train for most who come by train and pay a pass, the bike for cyclists.
    const has = (type: string) => mine.some((r) => r.offerId === type && r.status !== 'cancelled' && r.status !== 'refused');
    if (p.habit.mode === 'pt' && (p.commute?.modes.pt?.yearlyChf ?? 0) > 300 && !has('pt-subsidy') && stream(w.seed, p.id, today, 'ptSub').chance(0.03)) {
      const res = await tool.call('POST', '/api/me/requests', p.id, { offerId: 'pt-subsidy' });
      bump(res.status === 200 ? 'ptSubsidy' : 'ptSubsidyRefused');
    }
    if (p.habit.mode === 'bike' && !has('bike-subsidy') && stream(w.seed, p.id, today, 'bikeSub').chance(0.02)) {
      const res = await tool.call('POST', '/api/me/requests', p.id, { offerId: 'bike-subsidy' });
      bump(res.status === 200 ? 'bikeSubsidy' : 'bikeSubsidyRefused');
    }
    // Appeals: within the window after a refusal or waitlist from a published yearly round.
    for (const r of mine) {
      if (r.status !== 'refused' && r.status !== 'waitlisted') continue;
      if (r.appeal || !r.decision?.at || !r.roundId || !r.offerId.startsWith('yearly-permit') || r.late) continue;
      const age = (Date.parse(tool.now) - Date.parse(r.decision.at)) / 86_400_000;
      if (age < 0.5 || age > 10) continue;
      const s = stream(w.seed, p.id, r.id, today, 'appeal');
      if (!s.chance(0.06)) continue;
      const text = p.household.schoolRun ? 'I drop my children at school on the way, there is no train that makes it in time.' : p.commute && (p.commute.modes.pt?.minutes ?? 0) > 70 ? 'By train it takes me well over an hour each way.' : 'I need the car for my shifts.';
      const res = await tool.call('POST', `/api/me/requests/${r.id}/appeal`, p.id, { text });
      bump(res.status === 200 ? 'appeal' : 'appealRefused');
    }
  }
  return out;
}
