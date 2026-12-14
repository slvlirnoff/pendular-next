/**
 * W1/W2: what people ask the tool for, beyond the daily car days, at 11:00 on working days.
 *
 * - Yearly round: someone who comes by car most days and has no permit or request for the next
 *   period asks for one before the round closes (most did already: the demo has them).
 * - After a yearly round is published: some of those refused or waitlisted appeal within the window,
 *   with a reason from their life (school run, bad PT).
 */
import type { IsoDate, ParkingRequest, Round } from '@pareto/parking';
import { addDays } from '@pareto/parking/dates';
import type { Tool } from '../api.js';
import type { World } from '../model.js';
import { stream } from '../rng.js';
import { ensureVehicles, proof } from './life.js';
import type { Person } from '../model.js';

/** The yearly form as a person fills it: plate, children, reduced mobility with the card, EV charging, shift rota. */
async function yearlyBody(tool: Tool, w: World, p: Person, offerId: string): Promise<Record<string, unknown>> {
  await ensureVehicles(tool, p);
  const r = stream(w.seed, p.id, offerId, 'form');
  const car = p.vehicles.find((v) => v.kind !== 'motorbike');
  const ev = car && (car.kind === 'ev' || car.kind === 'phev') && r.chance(0.8);
  const proofs = [
    ...(p.reducedMobility ? [await proof(tool, p.id, 'disabilityCard', 'carte_stationnement_handicap.pdf')] : []),
    ...(p.shift && r.chance(0.3) ? [await proof(tool, p.id, 'shiftSchedule', 'planning_equipes.pdf')] : []),
  ];
  return {
    offerId,
    declared: { ...(car ? { plates: [car.plate] } : {}), ...(p.household.dependants && r.chance(0.8) ? { dependants: p.household.dependants } : {}), ...(p.reducedMobility ? { reducedMobility: true } : {}) },
    ...(p.reducedMobility ? { needs: { reducedMobility: true } } : {}),
    ...(ev ? { wishes: { ev: true } } : {}),
    ...(proofs.length ? { proofs } : {}),
  };
}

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
  const published = rounds.filter((r) => r.kind === 'yearly' && r.status === 'published' && r.covers.from <= today && r.covers.to >= today);
  const crew = new Set((tool.db.all('grants') as { employeeId: string; kind: string; endedOn?: string; to: string }[]).filter((g) => g.kind === 'carpoolPermit' && !g.endedOn && g.to >= today).map((g) => g.employeeId));
  for (const p of w.people.values()) {
    if (leave.has(p.id)) continue;
    if ((p.employment.from && today < p.employment.from) || (p.employment.to && today > p.employment.to)) continue;
    const mine = bySite.get(p.id) ?? [];
    // Late: a joiner or someone who moved, who now drives, asks after their site's round (once).
    const since = [p.employment.from, p.movedOn].filter((d): d is string => !!d && d <= today).sort().at(-1);
    const late = published.find((r) => r.siteId === p.siteId);
    const holdsNow = mine.some((r) => r.offerId.startsWith('yearly-permit') && r.status === 'granted' && (r.period?.to ?? '') >= today);
    if (since && late && p.car && p.habit.mode === 'car' && !crew.has(p.id) && !holdsNow) {
      const age = (Date.parse(today) - Date.parse(since)) / 86_400_000;
      if (age >= 5 && age <= 45 && !mine.some((r) => r.offerId.startsWith('yearly-permit') && r.createdAt.slice(0, 10) >= since) && stream(w.seed, p.id, today, 'late').chance(0.12)) {
        const res = await tool.call('POST', '/api/me/requests', p.id, await yearlyBody(tool, w, p, late.offerId || yearlyOfferFor(p.siteId)));
        bump(res.status === 200 ? 'lateYearly' : 'lateYearlyRefused');
      }
    }
    // Yearly requests while a round of their site is open.
    const round = open.find((r) => r.siteId === p.siteId);
    if (round && p.car && !crew.has(p.id) && (p.habit.mode === 'car' || p.habit.carDaysPerWeek >= 3 || p.reducedMobility) && !mine.some((r) => r.roundId === round.id || (r.offerId.startsWith('yearly-permit') && r.status !== 'cancelled' && ((r.period?.from ?? '') >= round.covers.from || (round.opensAt !== undefined && r.createdAt >= round.opensAt))))) {
      const days = Math.max(1, Math.round((Date.parse(round.closesAt!) - Date.parse(tool.now)) / 86_400_000));
      // Most regular drivers ask while the round is open, more of them near its end.
      // World year run (13 Dec): this year's holders renew (before, any request of the same offer counted as done);
      // someone refused at once (no round: e.g. inside the exclusion zone) does not ask again in the same window.
      const holds = mine.some((r) => r.offerId.startsWith('yearly-permit') && r.status === 'granted');
      const keen = p.reducedMobility ? 1 : holds ? 0.4 : p.habit.mode === 'car' ? 0.25 : 0.08;
      if (stream(w.seed, p.id, today, 'yearly').chance(Math.min(1, keen / days + keen / 3))) {
        const res = await tool.call('POST', '/api/me/requests', p.id, await yearlyBody(tool, w, p, round.offerId || yearlyOfferFor(p.siteId)));
        bump(res.status === 200 ? 'yearly' : 'yearlyRefused');
      }
    }
    // Subsidies (from day one): the train for most who come by train and pay a pass, the bike for cyclists.
    const has = (type: string) => mine.some((r) => r.offerId === type && r.status !== 'cancelled' && r.status !== 'refused');
    if (p.habit.mode === 'pt' && (p.commute?.modes.pt?.yearlyChf ?? 0) > 300 && !has('pt-subsidy') && stream(w.seed, p.id, today, 'ptSub').chance(0.03)) {
      // The pass receipt goes with the request (most); the desk's spot check reads it.
      const y = today.slice(0, 4);
      const pass = Math.round(p.commute?.modes.pt?.yearlyChf ?? 1200);
      const proofs = stream(w.seed, p.id, 'ptReceipt').chance(0.85) ? [await proof(tool, p.id, 'ptReceipt', `abonnement-${y}.pdf`, { amountChf: pass, documentDate: today, item: 'ptPass', coversPeriod: { from: today, to: `${Number(y) + 1}${today.slice(4)}` } })] : [];
      const res = await tool.call('POST', '/api/me/requests', p.id, { offerId: 'pt-subsidy', ...(proofs.length ? { proofs } : {}) });
      bump(res.status === 200 ? 'ptSubsidy' : 'ptSubsidyRefused');
    }
    if (p.habit.mode === 'bike' && !has('bike-subsidy') && stream(w.seed, p.id, today, 'bikeSub').chance(0.02)) {
      const b = stream(w.seed, p.id, 'bikeInvoice');
      const ebike = (p.commute?.modes.bike?.minutes ?? 99) > 25 || b.chance(0.5);
      const invoice = await proof(tool, p.id, 'bikeInvoice', ebike ? 'facture-velo-electrique.pdf' : 'facture-velo.pdf', { amountChf: ebike ? b.int(2400, 5200) : b.int(700, 1900), documentDate: addDays(today, -b.int(3, 60)), item: ebike ? 'ebike' : 'bike' });
      const res = await tool.call('POST', '/api/me/requests', p.id, { offerId: 'bike-subsidy', proofs: [invoice] });
      bump(res.status === 200 ? 'bikeSubsidy' : 'bikeSubsidyRefused');
    }
    // Appeals: within the window after a refusal or waitlist from a published yearly round.
    for (const r of mine) {
      if (r.status !== 'refused' && r.status !== 'waitlisted') continue;
      if (r.appeal || !r.decision?.at || !r.roundId || !r.offerId.startsWith('yearly-permit') || r.late) continue;
      const age = (Date.parse(tool.now) - Date.parse(r.decision.at)) / 86_400_000;
      if (age < 0.5 || age > 10) continue;
      const s = stream(w.seed, p.id, r.id, today, 'appeal');
      // Cyprien 13 Dec: an appeal says something true about the person. Children left off the form are a
      // new fact (people who notice it appeal more); the rest repeats what the round already counted.
      const kids = p.household.dependants > 0 && !(r.declared?.dependants ?? 0);
      const ptMin = p.commute?.modes.pt?.minutes ?? 0;
      const text = kids ? `I have ${p.household.dependants === 1 ? 'a child' : `${p.household.dependants} children`} and forgot to declare ${p.household.dependants === 1 ? 'it' : 'them'} in my request. ${p.household.schoolRun ? 'I drop them at school on the way.' : 'I pick them up from day care after work.'}`
        : p.shift ? 'My shift starts very early and the first train does not get me there in time.'
        : ptMin > 70 ? `By train it takes me ${ptMin} minutes each way.`
        : null;
      if (!text || !s.chance(kids ? 0.4 : 0.04)) continue;
      const res = await tool.call('POST', `/api/me/requests/${r.id}/appeal`, p.id, { text });
      bump(res.status === 200 ? 'appeal' : 'appealRefused');
    }
  }
  return out;
}
