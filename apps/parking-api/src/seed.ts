/**
 * The demo's starting state: data/demo/ (company, staff, commutes, and the December state in
 * seed.json that the personas' stories rely on), plus a simulated year of history for Demo SA so
 * occupancy and finance have something to show:
 *
 * - the 2026 yearly round, published in November 2025, with the 2026 permits as its result;
 * - every working day from 5 January to 30 November 2026: releases by holders, occasional
 *   bookings (on free occasional spaces, then on released days, then a waitlist), visitors;
 * - new PT subsidies month by month, bike subsidies in spring and summer;
 * - three appeals on the 2026 round, one granted from the reserve, two refused.
 *
 * Deterministic: the same files give the same state, byte for byte.
 */
import type { Condition, RuleSubject } from '@pareto/parking';
import type { Fixtures } from '@pareto/parking/fixtures';
import type { AddressChangeRequest, Booking, CarpoolCrew, Employee, Grant, Offer, IsoDate, ParkingRequest, Release, Round, RoundResult, TierResult } from '@pareto/parking/types';
import { COLLECTIONS, type Snapshot } from './state.js';
import { L, addDays, at, clone, days, isWorkingDay, nextWorkingDay, previousWorkingDay, rng, setTimeZone } from './util.js';
import { companyConfigOf, withPlaceSlots, offerOfType, personQuotaOf, offersWithConfig, settleAll, workCalendar } from '@pareto/parking';
import { evaluate, placementSentence, rankInTier } from '@pareto/parking';
import { withSampleFile } from '@pareto/parking/proofs';
import { affectedOf } from '@pareto/parking/contract';

const sampleFileUrl = (fileId: string) => `/api/files/${fileId}`;

export const SEED_GENERATOR = 'apps/parking-api/src/seed.ts v1';
const VISITORS = ['M. Laurent (supplier)', 'Mme Keller (auditor)', 'Dr Weber', 'J. Silva (candidate)', 'A. Moreau (client)', 'K. Brunner', 'S. Rossi (consultant)', 'P. Dubois'];

export function buildSeed(fx: Fixtures): Snapshot {
  const c = clone(fx.company);
  const s = clone(fx.seed);
  // B8 (AG7): homes the address stories need, over the recorded employees.json.
  const employees = clone(fx.employees.employees).map((e) => (s.homes?.[e.id] ? { ...e, home: clone(s.homes[e.id]!) } : e));
  const commutes = clone(fx.commutes.records);
  const year = Number(c.demoToday.slice(0, 4));
  // C1: everything company-specific from its configuration; offers by type, not by id.
  const config = withPlaceSlots(companyConfigOf(c.company), c);
  setTimeZone(config.timezone);
  const holidays = workCalendar(config);
  const offerId = (t: Parameters<typeof offerOfType>[1], fallback: string) => offerOfType(c.offers, t)?.id ?? fallback;
  const PT = offerId('ptSubsidy', 'pt-subsidy');
  const BIKE = offerId('bikeSubsidy', 'bike-subsidy');
  const ptOffer = c.offers.find((o) => o.id === PT);
  const rand = rng(year);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const HISTORY_FROM = nextWorkingDay(`${year}-01-02`, holidays);
  const HISTORY_TO = previousWorkingDay(`${year}-12-01`, holidays);

  // A demo company with an empty seed (data/demo/companies): no history to make, the world engine
  // sets it up through the API. Its staff, car parks, offers and fleet as they are.
  if (!s.rounds.length && !s.requests.length && !s.grants.length) {
    const blank: Snapshot = {
      meta: { company: c.company, sites: c.sites, deskUsers: c.deskUsers, demoToday: c.demoToday, now: at(c.demoToday, '10:00'), counters: {}, uploadMapping: {}, holidays: holidays.holidays(year - 1, year + 1), seed: { generator: SEED_GENERATOR, at: at(c.demoToday, '10:00') } },
      collections: {} as Snapshot['collections'],
    };
    const coll = blank.collections as Record<string, unknown[]>;
    for (const k of COLLECTIONS) coll[k] = [];
    Object.assign(coll, { employees, commutes, carParks: c.carParks, pools: c.pools, offers: offersWithConfig(c.offers, config, c.roundPolicies), exclusivityGroups: c.exclusivityGroups, roundPolicies: c.roundPolicies, savedRules: c.savedRules, survey: s.survey, fleetVehicles: fx.fleet?.vehicles ?? [], places: fx.fleet?.places ?? [] });
    return blank;
  }
  const empById = new Map(employees.map((e) => [e.id, e]));
  /** U10 (run 3, H-05): whether a person works here on `d` (a joiner has no history before their first day). */
  const startedBy = (e: Employee, d: IsoDate) => !e.employment?.from || e.employment.from <= d;
  const commuteOf = new Map(commutes.map((r) => [r.employeeId, r]));
  const requests: ParkingRequest[] = s.requests;
  const grants: Grant[] = s.grants;
  const bookings: Booking[] = s.bookings;
  const releases: Release[] = s.releases;
  const rounds: Round[] = s.rounds;

  // Bookings that reuse a released day sit in the holder's pool and point at the release.
  const bookingById = new Map(bookings.map((b) => [b.id, b]));
  const grantById = new Map(grants.map((g) => [g.id, g]));
  for (const r of releases) {
    const b = r.rebookedBy ? bookingById.get(r.rebookedBy) : undefined;
    const g = grantById.get(r.grantId);
    if (b && g?.poolId) {
      b.poolId = g.poolId;
      b.releaseId = r.id;
    }
  }

  let n = 0;
  const id = (p: string) => `${p}-H${String(++n).padStart(5, '0')}`;
  const subject = (e: Employee): RuleSubject => ({ employee: e, commute: commuteOf.get(e.id) ?? null, grants: [], checked: {}, config: { exclusionZone: config.exclusionZone, shiftArrivalBufferMin: config.shiftArrivalBufferMin } });

  // --- the 2026 yearly rounds, published: one per site (sites, 10 Dec) ---------------------------
  const reqById = new Map(requests.map((r) => [r.id, r]));
  const yearlyOffers = c.offers.filter((o) => o.type === 'yearlyPermit' && o.process === 'tieredRound');
  const siteOfPark = new Map(c.carParks.map((x) => [x.id, x.siteId]));
  const SITE_TAG: Record<string, string> = { 'lausanne-hq': 'lhq' };
  const rounds2026 = yearlyOffers.flatMap((offer): Round[] => {
    const siteId = offer.siteIds[0]!;
    const site = c.sites.find((x) => x.id === siteId);
    const policyNext = rounds.find((r) => r.kind === 'yearly' && r.offerId === offer.id)?.policy ?? c.roundPolicies.find((p) => p.id === offer.roundPolicyId) ?? c.roundPolicies[0]!;
    const permits = grants.filter((g) => g.offerId === offer.id && g.from === `${year}-01-01` && siteOfPark.get(g.carParkId ?? '') === siteId);
    if (!permits.length) return [];
    const siteName = site?.name ?? siteId;
    const round: Round = {
      id: `round-yearly-${year}-${SITE_TAG[siteId] ?? siteId}`,
      kind: 'yearly',
      offerId: offer.id,
      name: L(`Yearly permits ${year}, ${siteName}`, `Abonnements annuels ${year}, ${siteName}`, `Jahresbewilligungen ${year}, ${siteName}`, `Permessi annuali ${year}, ${siteName}`),
      carParkIds: offer.carParkIds,
      siteId,
      opensAt: at(`${year - 1}-10-01`, '00:00'),
      closesAt: at(`${year - 1}-10-31`, '23:59'),
      runsAt: at(`${year - 1}-11-15`, '06:00'),
      covers: { from: `${year}-01-01`, to: `${year}-12-31` },
      status: 'published',
      policy: { ...clone(policyNext), id: `${policyNext.id}-${year}`, name: L(`Tiers ${year}, ${siteName}`, `Paliers ${year}, ${siteName}`, `Stufen ${year}, ${siteName}`, `Livelli ${year}, ${siteName}`), lotterySeed: year },
      capacity: permits.length,
      overrides: [],
      publishedAt: at(`${year - 1}-11-16`, '09:00'),
    };
    const tiers: TierResult[] = round.policy.tiers.map((t) => ({ tierId: t.id, candidates: 0, granted: 0, cutOffRank: null, placements: [] }));
    const last = tiers[tiers.length - 1]!;
    for (const g of permits) {
      const e = empById.get(g.employeeId);
      if (!e) continue;
      const ti = round.policy.tiers.findIndex((t) => evaluate(t.who, subject(e)).pass);
      const tr = tiers[ti] ?? last;
      tr.placements.push({ employeeId: e.id, requestId: g.requestId, tierId: tr.tierId, rank: tr.placements.length + 1, key: commuteOf.get(e.id)?.ptCarRatio ?? '–', granted: true, poolId: g.poolId!, carParkId: g.carParkId!, sentence: L('', '') });
    }
    // Ranked inside each tier as the round ranks (keys, score, lottery), not in seed order (run 2, A1-06).
    for (const t of tiers) {
      const tier = round.policy.tiers.find((x) => x.id === t.tierId)!;
      const people = t.placements.flatMap((p) => {
        const request = reqById.get(p.requestId);
        return request ? [{ request, subject: subject(empById.get(p.employeeId)!) }] : [];
      });
      const ranked = new Map(rankInTier(tier, people, year).map((x) => [x.requestId, x]));
      t.placements = t.placements
        .map((p) => {
          const x = ranked.get(p.requestId);
          return x ? { ...p, rank: x.rank, key: x.key, ...(x.score ? { score: x.score } : {}) } : p;
        })
        .sort((a, b) => a.rank - b.rank);
      t.candidates = t.placements.length;
      t.granted = t.placements.length;
    }
    round.result = { roundId: round.id, ranAt: round.runsAt, capacity: round.capacity, ownPools: {}, tiers, waitlist: [], lottery: { seed: year, draws: [] } };
    return [round];
  });
  const round2026 = rounds2026.find((r) => r.siteId === 'lausanne-hq') ?? rounds2026[0]!;
  const lhqOffer = round2026.offerId;
  const result2026 = round2026.result!;
  const tiers = result2026.tiers;

  // Three appeals on the 2026 round: waitlisted in November, decided in December and January.
  const holders = new Set(grants.filter((g) => g.kind === 'permit' && g.from <= `${year}-06-30` && g.to >= `${year}-06-30`).map((g) => g.employeeId));
  const appellants = employees.filter((e) => e.siteId === 'lausanne-hq' && !holders.has(e.id) && !e.persona && (commuteOf.get(e.id)?.ptCarRatio ?? 0) > 1.8).slice(0, 3);
  const appealTexts = [
    'My partner works nights; I drop our son at the crèche at 07:00 and there is no bus before 07:20.',
    'I am on call two weeks a month and must reach the site within 30 minutes.',
    'My train connection at Puidoux was removed in the December timetable.',
  ];
  appellants.forEach((e, i) => {
    const reqId = `R-H-APPEAL-${i + 1}`;
    const granted = i === 0;
    const decidedAt = at(`${year}-01-${String(12 + i * 5).padStart(2, '0')}`, '10:30');
    const p = { employeeId: e.id, requestId: reqId, tierId: null, rank: i + 1, key: commuteOf.get(e.id)?.ptCarRatio ?? '–', granted: false, carParkId: 'lhq-garage', sentence: L('', '') };
    result2026.waitlist.push(p);
    // A refused appeal leaves the decision as it was: still on the waitlist, at the same rank.
    const sentence = granted
      ? L('Granted on appeal: a space from the reserve.', 'Accordé sur recours : une place de la réserve.', 'Auf Einsprache bewilligt: ein Platz aus der Reserve.', 'Concesso su ricorso: un posto dalla riserva.')
      : L(`Appeal refused: occasional days cover your situation. You stay number ${i + 1} on the waitlist.`, `Recours refusé : les jours occasionnels couvrent votre situation. Vous restez numéro ${i + 1} sur la liste d’attente.`, `Einsprache abgelehnt: Die gelegentlichen Tage decken Ihre Situation ab. Sie bleiben Nummer ${i + 1} auf der Warteliste.`, `Ricorso respinto: i giorni occasionali coprono la sua situazione. Resta il numero ${i + 1} in lista d’attesa.`);
    requests.push({
      id: reqId,
      employeeId: e.id,
      offerId: lhqOffer,
      status: granted ? 'granted' : 'waitlisted',
      createdAt: at(`${year - 1}-10-${String(10 + i).padStart(2, '0')}`, '09:00'),
      period: { from: `${year}-01-01`, to: `${year}-12-31` },
      carParkId: 'lhq-garage',
      declared: {},
      proofs: [],
      roundId: round2026.id,
      placement: p,
      inbox: [],
      appeal: { at: at(`${year - 1}-12-0${2 + i}`, '18:10'), text: appealTexts[i]!, proofs: [], outcome: granted ? 'upheld' : 'rejected', decidedAt },
      decision: { at: decidedAt, by: 'desk-mobility', outcome: granted ? 'granted' : 'waitlisted', reason: granted ? 'Childcare constraint checked' : 'Occasional days cover it', sentence },
      history: [
        { at: at(`${year - 1}-10-${String(10 + i).padStart(2, '0')}`, '09:00'), by: e.id, kind: 'submitted', status: 'submitted' },
        { at: round2026.runsAt, by: 'system', kind: 'placed', status: 'waitlisted' },
        { at: at(`${year - 1}-12-0${2 + i}`, '18:10'), by: e.id, kind: 'appealed', status: 'needsCheck' },
        { at: decidedAt, by: 'desk-mobility', kind: 'decided', status: granted ? 'granted' : 'waitlisted', text: sentence.en, sentence },
      ],
    });
    if (granted) grants.push({ id: `G-H-APPEAL-${i + 1}`, requestId: reqId, employeeId: e.id, offerId: lhqOffer, kind: 'permit', carParkId: 'lhq-garage', poolId: 'lhq-garage-reserve', from: `${year}-02-01`, to: `${year}-12-31`, priceChf: 110 });
  });
  // Waitlisted requests of the seed (Camille, who appeals hers now) follow, in their seeded rank.
  for (const r of requests.filter((x) => x.roundId === round2026.id && x.placement && !x.placement.granted && !result2026.waitlist.some((p) => p.requestId === x.id)).sort((a, b) => a.placement!.rank - b.placement!.rank)) {
    result2026.waitlist.push(r.placement!);
  }
  for (const p of [...tiers.flatMap((t) => t.placements), ...result2026.waitlist]) p.sentence = placementSentence(p, round2026, commuteOf.get(p.employeeId) ?? null);
  // A refused appeal leaves the decision as it stood: the waitlist sentence; the desk's words are its reason (R3).
  for (const r of requests) if (r.id.startsWith('R-H-APPEAL-') && r.status === 'waitlisted' && r.placement && r.decision) r.decision = { ...r.decision, sentence: r.placement.sentence };
  for (const r2026 of rounds2026) {
    if (r2026 !== round2026) for (const p of r2026.result!.tiers.flatMap((t) => t.placements)) p.sentence = placementSentence(p, r2026, commuteOf.get(p.employeeId) ?? null);
    const placementOf = new Map(r2026.result!.tiers.flatMap((t) => t.placements).map((p) => [p.requestId, p]));
    for (const r of requests) {
      const p = placementOf.get(r.id);
      if (p) {
        r.roundId = r2026.id;
        r.placement = p;
      }
    }
  }
  rounds.unshift(...rounds2026);

  // --- subsidies through the year ---------------------------------------------------------------
  const mainGroup = c.exclusivityGroups.find((x) => x.rule === 'oneOf' && x.offerIds.includes(PT));
  const mainBenefit = new Set(grants.filter((g) => (mainGroup?.offerIds ?? [PT]).includes(g.offerId)).map((g) => g.employeeId));
  const ptCandidates = employees.filter((e) => !e.persona && startedBy(e, HISTORY_FROM) && !mainBenefit.has(e.id) && commuteOf.get(e.id)?.segment === 'goodPt');
  for (let m = 2; m <= 11; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    for (let k = 0; k < 3 && ptCandidates.length; k++) {
      const e = ptCandidates.splice(Math.floor(rand() * ptCandidates.length), 1)[0]!;
      const pass = commuteOf.get(e.id)?.modes.pt?.yearlyChf ?? 1000;
      const chf = Math.min(ptOffer?.subsidy?.capChf ?? Number.POSITIVE_INFINITY, Math.round((pass * (ptOffer?.subsidy?.pct ?? 0)) / 100));
      const reqId = id('R');
      const created = at(addDays(`${month}-01`, -6), '12:00');
      requests.push({ id: reqId, employeeId: e.id, offerId: PT, status: 'granted', createdAt: created, period: { from: `${month}-01`, to: `${year}-12-31` }, declared: {}, proofs: [], inbox: [], decision: { at: created, by: 'system', outcome: 'granted', sentence: L(`Granted: CHF ${chf} a year towards your pass.`, `Accordé : CHF ${chf} par an pour votre abonnement.`, `Bewilligt: CHF ${chf} pro Jahr an Ihr Abo.`, `Concesso: CHF ${chf} all’anno per il suo abbonamento.`) }, history: [{ at: created, by: e.id, kind: 'submitted', status: 'granted' }] });
      grants.push({ id: id('G'), requestId: reqId, employeeId: e.id, offerId: PT, kind: 'subsidy', from: `${month}-01`, to: `${year}-12-31`, subsidyChf: chf });
    }
  }
  const bikers = new Set(grants.filter((g) => g.offerId === BIKE).map((g) => g.employeeId));
  const bikeCandidates = employees.filter((e) => !e.persona && startedBy(e, HISTORY_FROM) && !bikers.has(e.id) && commuteOf.get(e.id)?.segment === 'cycling');
  for (let m = 3; m <= 10; m++) {
    const count = 2 + Math.floor(rand() * 3);
    for (let k = 0; k < count && bikeCandidates.length; k++) {
      const e = bikeCandidates.splice(Math.floor(rand() * bikeCandidates.length), 1)[0]!;
      const date = `${year}-${String(m).padStart(2, '0')}-${String(3 + Math.floor(rand() * 24)).padStart(2, '0')}`;
      const chf = 300 + Math.round(rand() * 30) * 10;
      const reqId = id('R');
      const t = at(date, '19:00');
      requests.push({ id: reqId, employeeId: e.id, offerId: BIKE, status: 'granted', createdAt: t, declared: {}, proofs: [{ id: id('P'), kind: 'bikeInvoice', fileName: 'facture_velo.pdf', uploadedAt: t, checkedAt: at(addDays(date, 2), '10:00'), checkedBy: 'desk-mobility', ok: true }], inbox: [], decision: { at: at(addDays(date, 2), '10:00'), by: 'desk-mobility', outcome: 'granted', sentence: L(`Granted: CHF ${chf}.`, `Accordé : CHF ${chf}.`, `Bewilligt: CHF ${chf}.`, `Concesso: CHF ${chf}.`) }, history: [{ at: t, by: e.id, kind: 'submitted', status: 'needsCheck' }, { at: at(addDays(date, 2), '10:00'), by: 'desk-mobility', kind: 'decided', status: 'granted' }] });
      grants.push({ id: id('G'), requestId: reqId, employeeId: e.id, offerId: BIKE, kind: 'subsidy', from: date, to: addDays(addDays(date, 365 * 3), -1), subsidyChf: chf });
    }
  }

  // --- daily history: releases, occasional bookings, visitors ---------------------------------------
  const ptHolders = new Set(grants.filter((g) => g.kind === 'subsidy' && g.offerId === PT).map((g) => g.employeeId));
  const passengers = new Set(grants.filter((g) => g.crewRole === 'passenger').map((g) => g.employeeId));
  const occOffer = offerOfType(c.offers, 'occasional');
  // The occasional offer's quota rules by condition; the seed knows only these two holdings.
  const holdsField = (emp: string, cond: Condition) => 'field' in cond && cond.op === 'isTrue' && ((cond.field === 'holdsPtSubsidy' && ptHolders.has(emp)) || (cond.field === 'isCarpoolPassenger' && passengers.has(emp)));
  const quotaOf = (emp: string) => (occOffer ? personQuotaOf(occOffer, config, (cond) => holdsField(emp, cond)) : null) ?? 8;
  const used = new Map<string, number>();
  const sites: { carParkId: string; siteId: string }[] = [
    { carParkId: 'lhq-garage', siteId: 'lausanne-hq' },
    { carParkId: 'renens-lot', siteId: 'renens' },
  ];
  for (const site of sites) {
    const pools = c.pools.filter((p) => p.carParkId === site.carParkId);
    const occasional = pools.find((p) => p.category === 'occasional')!;
    const visitorPool = pools.find((p) => p.category === 'visitor');
    const held = grants.filter((g) => g.kind === 'permit' && g.carParkId === site.carParkId && g.to >= HISTORY_FROM && g.from <= HISTORY_TO);
    const heldBy = new Set(held.map((g) => g.employeeId));
    const staff = employees.filter((e) => e.siteId === site.siteId);
    const drivers = staff.filter((e) => !heldBy.has(e.id) && (commuteOf.get(e.id)?.ptCarRatio ?? 0) > 1.2);
    for (const d of days(HISTORY_FROM, HISTORY_TO)) {
      if (!isWorkingDay(d, holidays)) continue;
      const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
      const month = Number(d.slice(5, 7));
      const prev = previousWorkingDay(d, holidays);
      const p = (month === 7 || month === 8 ? 0.28 : month === 12 || month === 4 ? 0.14 : 0.08) + (wd === 5 ? 0.08 : wd === 1 ? 0.03 : 0);
      const freeRel: Release[] = [];
      for (const g of held) {
        if (g.from > d || g.to < d || rand() >= p) continue;
        const r: Release = { id: id('L'), grantId: g.id, employeeId: g.employeeId, carParkId: site.carParkId, date: d, part: rand() < 0.9 ? 'full' : rand() < 0.5 ? 'am' : 'pm', createdAt: at(prev, `1${7 + Math.floor(rand() * 3)}:${String(Math.floor(rand() * 60)).padStart(2, '0')}`) };
        releases.push(r);
        freeRel.push(r);
      }
      // Demand: about what there is, more on Tuesdays to Thursdays.
      const supply = occasional.spaces + freeRel.length;
      const demand = Math.round(supply * ((wd >= 2 && wd <= 4 ? 0.95 : 0.7) + rand() * 0.3));
      const pool = drivers.slice();
      let occLeft = occasional.spaces;
      for (let k = 0; k < demand && pool.length; k++) {
        const e = pool.splice(Math.floor(rand() * pool.length), 1)[0]!;
        const qk = `${e.id}|${d.slice(0, 7)}`;
        // U10: a joiner has no day before their first one (checked after the draw, so the rest of
        // the history stays the same).
        if ((used.get(qk) ?? 0) >= quotaOf(e.id) || !startedBy(e, d)) continue;
        const roll = rand();
        const b: Booking = { id: id('B'), employeeId: e.id, carParkId: site.carParkId, poolId: occasional.id, date: d, part: roll < 0.85 ? 'full' : roll < 0.95 ? 'am' : 'pm', status: 'granted', createdAt: at(prev, `${10 + Math.floor(rand() * 5)}:${String(Math.floor(rand() * 60)).padStart(2, '0')}`) };
        if (occLeft > 0) occLeft--;
        else {
          const r = freeRel.shift();
          if (r) {
            const g = held.find((x) => x.id === r.grantId)!;
            b.poolId = g.poolId!;
            b.releaseId = r.id;
            r.rebookedBy = b.id;
            // A half day released is rebooked for that half only (a full-day booking on a morning
            // release went over the pool's spaces in the afternoon's other half).
            if (r.part === 'am' || r.part === 'pm') b.part = r.part;
          } else b.status = 'waitlisted';
        }
        if (b.status === 'granted') used.set(qk, (used.get(qk) ?? 0) + 1);
        bookings.push(b);
      }
      if (visitorPool) {
        const nVisitors = Math.floor(rand() * (visitorPool.spaces * 0.45));
        for (let k = 0; k < nVisitors; k++) {
          const drawn = pick(staff);
          const host = startedBy(drawn, d) ? drawn : (staff.find((x) => startedBy(x, d)) ?? drawn);
          bookings.push({ id: id('B'), employeeId: host.id, visitor: pick(VISITORS), carParkId: site.carParkId, poolId: visitorPool.id, date: d, part: rand() < 0.6 ? 'full' : 'am', status: 'granted', createdAt: at(addDays(d, -3), '11:00') });
        }
      }
    }
  }

  const snapshot: Snapshot = {
    meta: {
      company: c.company,
      sites: c.sites,
      deskUsers: c.deskUsers,
      demoToday: c.demoToday,
      now: at(c.demoToday, '10:00'),
      counters: {},
      uploadMapping: {},
      holidays: holidays.holidays(year - 1, year + 1),
      seed: { generator: SEED_GENERATOR, at: at(c.demoToday, '10:00') },
      ...(s.surveys?.length ? { surveys: s.surveys } : {}),
    },
    collections: {} as Snapshot['collections'],
  };
  const coll = snapshot.collections as Record<string, unknown[]>;
  for (const k of COLLECTIONS) coll[k] = [];
  coll.employees = employees;
  coll.commutes = commutes;
  coll.carParks = c.carParks;
  coll.pools = c.pools;
  // Offers as the screens read them: the round time and release credit come from the configuration (C1).
  coll.offers = offersWithConfig(c.offers, config, c.roundPolicies);
  coll.exclusivityGroups = c.exclusivityGroups;
  coll.roundPolicies = c.roundPolicies;
  coll.savedRules = c.savedRules;
  coll.requests = requests;
  coll.grants = grants;
  coll.rounds = rounds;
  coll.bookings = bookings;
  coll.releases = releases;
  coll.survey = s.survey;
  coll.addressChanges = [...seedAddressChanges(employees, requests, grants, c.demoToday), ...(s.addressChanges ?? []).filter((a) => empById.has(a.employeeId))];
  coll.addressAsks = (s.addressAsks ?? []).filter((a) => empById.has(a.employeeId));
  coll.crews = s.crews ?? [];
  // P7: months HR closed (their lines are frozen by the service, which has the ledger).
  coll.payrollMonths = s.payrollMonths ?? [];
  // P2: calls and e-mails the desk logged; their files open a sample PDF like seeded proofs.
  coll.contacts = (s.contacts ?? []).map((x) => (x.files ? { ...x, files: x.files.map((p) => withSampleFile(p, sampleFileUrl)) } : x));
  coll.closures = s.closures ?? [];
  // P5: persona news and the e-mails they made (synth.ts).
  coll.notifications = s.notifications ?? [];
  coll.outbox = s.outbox ?? [];
  // F0: the fleet file (vehicles, places, history); passes and licences go on the employees.
  const fl = fx.fleet;
  coll.fleetVehicles = fl?.vehicles ?? [];
  coll.places = fl?.places ?? [];
  coll.vehicleBlocks = fl?.blocks ?? [];
  coll.fleetBookings = fl?.bookings ?? [];
  coll.damageReports = fl?.damage ?? [];
  coll.businessTrips = fl?.trips ?? [];
  coll.expenseClaims = fl?.claims ?? [];
  if (fl?.passes || fl?.licences) {
    for (const e of employees) {
      const pass = fl.passes?.[e.id];
      const licence = fl.licences?.[e.id];
      if (pass) e.ptPass = pass;
      if (licence) e.licence = licence;
    }
  }
  // T11: seeded proofs open a sample PDF (made on the fly by GET /api/files/:id).
  for (const r of requests) {
    r.proofs = r.proofs.map((p) => withSampleFile(p, sampleFileUrl));
    if (r.appeal) r.appeal = { ...r.appeal, proofs: r.appeal.proofs.map((p) => withSampleFile(p, sampleFileUrl)) };
  }
  // Grant model: every granted request has its grant (days, visitor, quota) and lists it.
  const settled = settleAll({ requests, offers: coll.offers as Offer[], grants, bookings, now: snapshot.meta.now });
  replaceById(requests, settled.requests);
  replaceById(grants, settled.grants);
  replaceById(bookings, settled.bookings);
  return snapshot;
}

/**
 * The same starting state as a SeedFile, for the fixture API (mock mode, R4): with the year of
 * history the API seeds, the browser shows the API's occupancy, quotas and first-screen numbers.
 */
export function seedFileOf(fx: Fixtures): Fixtures['seed'] {
  // Built once per fixtures object, a fresh copy each call (the mock changes what it is given).
  let kept = SEED_FILES.get(fx);
  if (kept === undefined) SEED_FILES.set(fx, (kept = JSON.stringify(buildSeedFile(fx))));
  return JSON.parse(kept) as Fixtures['seed'];
}
const SEED_FILES = new WeakMap<Fixtures, string>();

function buildSeedFile(fx: Fixtures): Fixtures['seed'] {
  const c = buildSeed(fx).collections;
  return { ...fx.seed, requests: c.requests, grants: c.grants, rounds: c.rounds, bookings: c.bookings, releases: c.releases, survey: c.survey, addressChanges: c.addressChanges, ...(c.crews.length ? { crews: c.crews } : {}), ...(c.closures.length ? { closures: c.closures } : {}), ...(c.contacts.length ? { contacts: c.contacts } : {}), ...(c.payrollMonths.length ? { payrollMonths: c.payrollMonths.map(({ lines: _l, frozen: _f, ...m }) => m) } : {}) } as Fixtures['seed'];
}

/**
 * T8 demo story: Ines (E-0001, permit for bad PT) asks to move to central Lausanne on Monday 14 Dec.
 * The desk approves; the move takes effect on that date (move the demo clock to it). Her home is then
 * 0.4 km from the HQ: her permit no longer passes its rules and goes to the desk with a note,
 * nothing is withdrawn on its own.
 */
function seedAddressChanges(employees: Employee[], requests: ParkingRequest[], grants: Grant[], today: IsoDate): AddressChangeRequest[] {
  const ines = employees.find((e) => e.persona === 'badPt') ?? employees.find((e) => e.id === 'E-0001');
  if (!ines) return [];
  // The Monday after the demo's today (Wed 9 Dec -> Mon 14 Dec).
  let monday = addDays(today, 1);
  while (new Date(`${monday}T12:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1);
  return [
    {
      id: 'AC-0001',
      employeeId: ines.id,
      createdAt: at(addDays(today, -1), '18:42'),
      current: clone(ines.home),
      requested: { address: 'Rue de Bourg 27', postcode: '1003', town: 'Lausanne', location: { lat: 46.52038, lon: 6.63472 }, quality: 'exact', geocoder: 'swisstopo' },
      effectiveOn: monday,
      status: 'pending',
      affects: affectedOf(requests.filter((r) => r.employeeId === ines.id), grants.filter((g) => g.employeeId === ines.id), today),
    },
  ];
}

/** Puts each changed document in place of the one with its id (or at the end). */
function replaceById<T extends { id: string }>(xs: T[], changed: T[]): void {
  const at = new Map(xs.map((x, i) => [x.id, i]));
  for (const c of changed) {
    const i = at.get(c.id);
    if (i === undefined) {
      at.set(c.id, xs.length);
      xs.push(c);
    } else xs[i] = c;
  }
}
