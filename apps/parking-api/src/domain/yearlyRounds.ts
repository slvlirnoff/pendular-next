/**
 * Yearly rounds of a site (T16, 10 Dec): work out the next period (`nextYearlyPeriod`, no fixed
 * year), and keep one coming round per site: as soon as an active yearly offer has its tier policy,
 * its next round is drafted (Cyprien 10 Dec, `ensureYearlyRounds`), and again each time one is published.
 */
import { followingCampaign, idProblem, newId, nextYearlyPeriod, offerRoundDates, roundDatesProblem, roundWindow, sameRoundDates, withRoundDates, type RoundDates, yearlyRoundName, type CreateRoundBody, type NextRoundView } from '@pareto/parking/contract';
import { holdsCars, policyIdOf, poolPurposeOf, pullIntoRound, roundSite, yearlyRoundSpaces } from '@pareto/parking';
import type { Offer, Round } from '@pareto/parking/types';
import { passMiss } from '../state.js';
import { badRequest, conflict, type Service } from '../service.js';
import { at } from '../util.js';

function yearlyOfferAt(svc: Service, siteId: string, offerId?: string): Offer {
  const site = svc.site(siteId);
  const offer = offerId ? svc.offer(offerId) : svc.db.all('offers').find((o) => o.type === 'yearlyPermit' && o.active && o.siteIds.includes(site.id));
  if (!offer) badRequest(`No active yearly permit offer at ${site.name}: add one first`);
  // Sites (10 Dec): the round of a site decides that site's yearly offer.
  if (!offer!.siteIds.includes(site.id)) badRequest(`${offer!.name.en ?? offer!.name.fr} is not an offer of ${site.name}`);
  return offer!;
}

function parksOf(svc: Service, siteId: string, offer: Offer): string[] {
  const yearlyPools = svc.db.all('pools').filter((p) => poolPurposeOf(p) === 'yearly' && holdsCars(p));
  return svc.db
    .all('carParks')
    .filter((c) => c.siteId === siteId && (!offer.carParkIds.length || offer.carParkIds.includes(c.id)) && yearlyPools.some((p) => p.carParkId === c.id))
    .map((c) => c.id);
}

// B1 (Y13): motorbike-only pools are not handed out by the yearly round.
const capacityOf = (svc: Service, parks: string[]) => yearlyRoundSpaces(svc.db.all('pools'), parks);

/** A round still as it was made: open, not simulated, no request, no override. */
function untouchedDraft(svc: Service, r: Round): boolean {
  return r.status === 'open' && !r.result && !r.overrides.length && !svc.db.all('requests').some((q) => q.roundId === r.id);
}

/** GET /api/sites/:id/next-round: the period and dates the site's next yearly round would have. */
export function nextRoundFor(svc: Service, siteId: string, offerId?: string): NextRoundView {
  const site = svc.site(siteId);
  const offer = yearlyOfferAt(svc, site.id, offerId);
  const n = nextYearlyPeriod({ offer, siteId: site.id, rounds: svc.db.all('rounds'), carParks: svc.db.all('carParks'), today: svc.today(), fiscalYearStartMonth: svc.db.meta.company.fiscalYearStartMonth });
  const own = policyIdOf(offer, site.id);
  const policyId = own && svc.db.get('roundPolicies', own) ? own : undefined;
  return {
    siteId: site.id,
    offerId: offer.id,
    ...(policyId ? { policyId } : {}),
    name: yearlyRoundName(n.covers, site.name),
    label: n.label,
    covers: n.covers,
    opensAt: at(n.opensOn, '00:00'),
    closesAt: at(n.closesOn, '23:59'),
    runsAt: at(n.runsOn, '06:00'),
    late: n.late,
    ...(n.after ? { after: n.after } : {}),
    capacity: capacityOf(svc, parksOf(svc, site.id, offer)),
  };
}

/** POST /api/rounds: the yearly round of a site; without dates, its next period. */
export function createYearlyRound(svc: Service, b: CreateRoundBody, extra: Partial<Pick<Round, 'campaign' | 'offerDates'>> = {}): Round {
  if (!b || b.kind !== 'yearly') badRequest('Only the yearly round of a site is created here (daily rounds are made by the clock)');
  const site = svc.site(b.siteId);
  const offer = yearlyOfferAt(svc, site.id, b.offerId);
  const policyId = b.policyId ?? policyIdOf(offer, site.id);
  if (!policyId) badRequest(`policyId is required: ${offer.name.en ?? offer.name.fr} names no tier policy`);
  const policy = svc.db.get('roundPolicies', policyId!) ?? badRequest(`policy ${policyId} does not exist`);
  const given = [b.covers, b.opensAt, b.closesAt, b.runsAt].filter((x) => x !== undefined).length;
  if (given && given < 4) badRequest('Give covers, opensAt, closesAt and runsAt together, or none for the next period');
  const next = given ? undefined : nextRoundFor(svc, site.id, offer.id);
  const covers = b.covers ?? next!.covers;
  const opensAt = b.opensAt ?? next!.opensAt;
  const closesAt = b.closesAt ?? next!.closesAt;
  const runsAt = b.runsAt ?? next!.runsAt;
  for (const [k, v] of [['opensAt', opensAt], ['closesAt', closesAt], ['runsAt', runsAt]] as const) if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) badRequest(`${k} is a date and time`);
  if (!(Date.parse(opensAt) < Date.parse(closesAt) && Date.parse(closesAt) <= Date.parse(runsAt))) badRequest('opensAt before closesAt, and closesAt no later than runsAt');
  if (!covers?.from || !covers?.to || covers.from > covers.to) badRequest('covers needs from and to, from first');
  const parks = b.carParkIds ?? parksOf(svc, site.id, offer);
  for (const c of parks) if (svc.db.get('carParks', c)?.siteId !== site.id) badRequest(`${c} is not a car park of ${site.name}`);
  if (!parks.length) badRequest(`${site.name} has no car park with a yearly pool`);
  // Sites (10 Dec): one yearly round per site and period.
  const allParks = svc.db.all('carParks');
  const twin = svc.db.all('rounds').find((r) => r.kind === 'yearly' && roundSite(r, allParks) === site.id && r.covers.from <= covers.to && r.covers.to >= covers.from);
  // 10 Dec: a round made on its own that nobody worked on yet (open, no request, never simulated) gives way.
  if (twin && untouchedDraft(svc, twin)) svc.db.remove('rounds', twin.id);
  else if (twin) conflict('roundExists', `${site.name} already has a yearly round for this period (${twin.id})`);
  const year = covers.from.slice(0, 4);
  const taken = (id: string) => !!svc.db.get('rounds', id);
  if (b.id) {
    const p = idProblem(b.id, taken);
    if (p) badRequest(p);
  }
  const id = b.id ?? newId(`round-yearly-${year}-${site.id}`, taken, 'round');
  const capacity = b.capacity ?? capacityOf(svc, parks);
  if (!(Number.isInteger(capacity) && capacity >= 0)) badRequest('capacity is a whole number, 0 or more');
  const round: Round = {
    id,
    kind: 'yearly',
    offerId: offer.id,
    name: b.name ?? yearlyRoundName(covers, site.name),
    carParkIds: parks,
    siteId: site.id,
    opensAt,
    closesAt,
    runsAt,
    covers: { ...covers },
    status: 'open',
    policy: structuredClone(policy!),
    capacity,
    overrides: [],
    // B1 (Y13): dates taken from the offer follow later edits of the offer's dates.
    ...(next ? { offerDates: offerRoundDates(offer) } : {}),
    ...extra,
  };
  svc.db.put('rounds', round);
  pullWaiting(svc, round);
  return svc.db.get('rounds', round.id)!;
}

/**
 * PUT /api/rounds/:id/dates (B1, Y13): the desk moves a yearly round's dates before it runs.
 * Requests that waited for a round of that period join it.
 */
export function moveRoundDates(svc: Service, r: Round, body: RoundDates | undefined): Round {
  if (r.kind !== 'yearly') badRequest('Only a yearly round has dates to set; daily rounds follow their policy');
  if (r.status === 'published') conflict('published', 'A published round cannot change');
  if (r.status !== 'open') conflict('ran', 'This round has run: publish it or run it again; its dates stay');
  const d: RoundDates = { opensAt: body?.opensAt ?? r.opensAt, closesAt: body?.closesAt ?? r.closesAt, runsAt: body?.runsAt ?? r.runsAt, covers: body?.covers ?? r.covers };
  const bad = roundDatesProblem(d);
  if (bad) badRequest(bad);
  const carParks = svc.db.all('carParks');
  const site = roundSite(r, carParks);
  const twin = svc.db.all('rounds').find((x) => x.kind === 'yearly' && x.id !== r.id && roundSite(x, carParks) === site && x.covers.from <= d.covers.to && x.covers.to >= d.covers.from);
  if (twin) conflict('roundExists', `${twin.id} already covers part of this period`);
  const moved = withRoundDates(r, d);
  const sameYear = moved.covers.from.slice(0, 4) === r.covers.from.slice(0, 4) && moved.covers.to.slice(0, 4) === r.covers.to.slice(0, 4);
  const siteName = site ? svc.site(site).name : '';
  svc.db.put('rounds', sameYear || !site ? moved : { ...moved, name: yearlyRoundName(moved.covers, siteName) });
  pullWaiting(svc, svc.db.get('rounds', r.id)!);
  return svc.db.get('rounds', r.id)!;
}

/** B1 (Y13): requests that waited for a round of their site and period join this one. */
export function pullWaiting(svc: Service, round: Round): number {
  const pulled = pullIntoRound(round, svc.db.all('requests'), svc.db.all('carParks'));
  for (const r of pulled) svc.db.put('requests', r);
  return pulled.length;
}

/**
 * B1 (Y13): a round made from its offer's dates follows an edit of those dates while it has not
 * run (open). Its period start stays; the dates the offer leaves empty or that are past come from
 * the late-setup rule (`roundWindow`).
 */
function followOfferDates(svc: Service, round: Round, offer: Offer): Round | undefined {
  if (round.status !== 'open' || !round.offerDates) return undefined;
  const now = offerRoundDates(offer);
  if (sameRoundDates(round.offerDates, now)) return undefined;
  const w = roundWindow(offer, round.covers.from, svc.today());
  const moved = withRoundDates(round, { opensAt: at(w.opensOn, '00:00'), closesAt: at(w.closesOn, '23:59'), runsAt: at(w.runsOn, '06:00'), covers: round.covers });
  return svc.db.put('rounds', { ...moved, offerDates: now });
}

/**
 * Cyprien 10 Dec: publishing a yearly round drafts the following one for the same site and offer
 * (period after it, dates from the offer's calendar, the offer's tier policy, the desk's campaign
 * messages carried over). Nothing is drafted when the site already has a later round, or the offer
 * is no longer active.
 */
export function draftFollowingRound(svc: Service, published: Round): Round | undefined {
  if (published.kind !== 'yearly') return undefined;
  const carParks = svc.db.all('carParks');
  const siteId = roundSite(published, carParks);
  const offer = svc.db.get('offers', published.offerId);
  if (!siteId || !offer?.active) return undefined;
  const later = svc.db.all('rounds').some((r) => r.kind === 'yearly' && r.id !== published.id && roundSite(r, carParks) === siteId && r.covers.to > published.covers.to);
  if (later) return undefined;
  const own = policyIdOf(offer, siteId);
  const policyId = own && svc.db.get('roundPolicies', own) ? own : svc.db.get('roundPolicies', published.policy.id) ? published.policy.id : undefined;
  if (!policyId) return undefined;
  const next = nextRoundFor(svc, siteId, offer.id);
  const id = newId(`round-yearly-${next.covers.from.slice(0, 4)}-${siteId}`, (x) => !!svc.db.get('rounds', x), 'round');
  const campaign = followingCampaign(published, { id, opensAt: next.opensAt, closesAt: next.closesAt });
  return createYearlyRound(svc, { kind: 'yearly', id, siteId, offerId: offer.id, policyId, covers: next.covers, opensAt: next.opensAt, closesAt: next.closesAt, runsAt: next.runsAt }, { ...(campaign ? { campaign } : {}), offerDates: offerRoundDates(offer) });
}

/**
 * Cyprien 10 Dec: rounds are made, not created by hand. Every active yearly offer decided by a
 * round, with its tier policy, keeps one coming round at each of its sites: when a site has none,
 * or its latest is published, the next period's round is drafted (dates from the offer's calendar,
 * opening today when they are past; campaign messages carried over from the round before). The
 * desk edits the draft's dates, campaign and tiers on the Rounds screen. Run after every change
 * that can make a round possible (offer, policy, site, car park saved), on load and when the clock moves.
 * Returns the rounds made.
 */
export function ensureYearlyRounds(svc: Service): Round[] {
  // B1 (Y14): a setup change can also make daily rounds possible (a tier-based occasional offer,
  // its policy, an occasional pool): the next working day's round at each car park, at once.
  svc.ensureDailyRounds();
  const made: Round[] = [];
  const carParks = svc.db.all('carParks');
  for (const offer of svc.db.all('offers')) {
    if (!offer.active || offer.type !== 'yearlyPermit' || offer.process !== 'tieredRound') continue;
    for (const siteId of offer.siteIds) {
      const policyId = policyIdOf(offer, siteId);
      if (!policyId || !svc.db.get('roundPolicies', policyId)) continue;
      if (!svc.db.meta.sites.some((s) => s.id === siteId) || !parksOf(svc, siteId, offer).length) continue;
      const mine = svc.db
        .all('rounds')
        .filter((r) => r.kind === 'yearly' && roundSite(r, carParks) === siteId)
        .sort((a, b) => a.covers.to.localeCompare(b.covers.to));
      const latest = mine[mine.length - 1];
      if (latest && latest.status !== 'published') {
        if (latest.offerId === offer.id && followOfferDates(svc, latest, offer)) made.push(svc.db.get('rounds', latest.id)!);
        continue;
      }
      try {
        const r = latest ? draftFollowingRound(svc, latest) : createYearlyRound(svc, { kind: 'yearly', siteId, offerId: offer.id, policyId } as CreateRoundBody);
        if (r) made.push(r);
      } catch (err) {
        passMiss(err);
        // Not possible yet (no yearly pool, dates the offer cannot give): the setup checklist says what is missing.
      }
    }
  }
  // B1 (Y13): requests that waited for a round join the one now taking them.
  if (svc.db.all('requests').some((q) => q.awaitsRound)) for (const r of svc.db.all('rounds')) if (r.kind === 'yearly' && r.status !== 'published') pullWaiting(svc, r);
  return made;
}
