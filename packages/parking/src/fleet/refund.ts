/**
 * F2: the reference price of a PT trip for work, and the check of a claim against it.
 *
 * Refund rule (review page): pay what the trip should cost by PT at the policy's class and basis,
 * minus what the employee's pass already covers. GA: nothing. Zone pass: only the rides outside its
 * zones (a ride is outside when any of its zones is; its price then counts whole, the "price from
 * the last stop inside" of the decision, at ride granularity). Route pass: rides between the route's
 * two stops are covered. Trips from home: the shorter of home and site to the place (company option).
 */
import type { Chf, ClaimKind, ClaimStop, IsoDate, IsoDateTime, PricedLeg, PtPass, RefundReference, TravelPolicy } from '../types.js';
import { addDays } from '../engine/dates.js';

/** One ride as the fare service priced it (`BusinessTripFile.fares[..].legs`). */
export interface FareLegInput {
  from: string;
  to: string;
  line?: string;
  zones?: string[];
  /** 2nd class price, at `halfFare` basis; NaN or absent = not priced. */
  second?: number;
  first?: number;
  halfFare: boolean;
}

/** One way of the trip: its rides and duration (the class rule reads it). */
export interface WayInput {
  label: 'out' | 'back';
  tripId?: string;
  durationMin: number;
  legs: FareLegInput[];
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Class and basis the company refunds for a way of this length. */
export function fareBasis(policy: TravelPolicy, durationMin: number): { fareClass: '1' | '2'; halfFare: boolean } {
  const first = policy.ptRefund.firstClassAboveMin;
  return { fareClass: first !== null && durationMin > first ? '1' : '2', halfFare: policy.ptRefund.basis === 'halfFare' };
}

/** A ride's price at a class and basis; null when the fare service gave none. */
export function legPrice(leg: FareLegInput, fareClass: '1' | '2', halfFare: boolean): Chf | null {
  // A missing 1st class price: 2nd x 1.7 (the usual Swiss ratio), said as partial by the caller.
  const base = fareClass === '1' ? (leg.first ?? (leg.second !== undefined ? leg.second * 1.7 : undefined)) : leg.second;
  if (base === undefined || Number.isNaN(base)) return null;
  const factor = leg.halfFare === halfFare ? 1 : halfFare ? 0.5 : 2;
  return round2(base * factor);
}

/** Is the ride covered by the pass, and by what ("GA", "Mobilis zones 11, 12")? */
export function legCovered(leg: Pick<FareLegInput, 'from' | 'to' | 'zones'>, pass: PtPass | null | undefined): string | null {
  if (!pass || pass.kind === 'none') return null;
  if (pass.kind === 'GA') return 'GA';
  if (pass.kind === 'zones' && pass.zones) {
    const zs = leg.zones ?? [];
    if (zs.length && zs.every((z) => pass.zones!.zones.includes(z))) return `${pass.zones.network} zones ${pass.zones.zones.join(', ')}`;
    return null;
  }
  if (pass.kind === 'route' && pass.route) {
    const ends = [pass.route.from, pass.route.to];
    if (ends.includes(leg.from) && ends.includes(leg.to)) return `${pass.route.from} – ${pass.route.to}`;
  }
  return null;
}

function priceWays(ways: WayInput[], pass: PtPass | null | undefined, policy: TravelPolicy) {
  const longest = Math.max(0, ...ways.map((w) => w.durationMin));
  const { fareClass, halfFare } = fareBasis(policy, longest);
  let partial = false;
  const priced = ways.map((w) => {
    const legs: PricedLeg[] = w.legs.map((l) => {
      const chf = legPrice(l, fareClass, halfFare);
      if (chf === null || (fareClass === '1' && l.first === undefined)) partial = true;
      const by = policy.passCoverage ? legCovered(l, pass) : null;
      return { from: l.from, to: l.to, ...(l.line ? { line: l.line } : {}), chf: chf ?? 0, covered: !!by, ...(by ? { coveredBy: by } : {}) };
    });
    return { label: w.label, ...(w.tripId ? { tripId: w.tripId } : {}), legs, chf: round2(legs.reduce((a, l) => a + l.chf, 0)) };
  });
  const fullChf = round2(priced.reduce((a, w) => a + w.chf, 0));
  const coveredChf = round2(priced.reduce((a, w) => a + w.legs.filter((l) => l.covered).reduce((x, l) => x + l.chf, 0), 0));
  return { fareClass, halfFare, ways: priced, fullChf, coveredChf, refundableChf: round2(fullChf - coveredChf), partial };
}

/**
 * The reference of a trip. `from: 'home'` with `siteWays` (the same place priced from the site)
 * applies the from-home rule; otherwise the ways are priced as given.
 */
export function refundReference(input: { ways: WayInput[]; at: IsoDateTime; pass?: PtPass | null; policy: TravelPolicy; from?: 'home' | 'site' | 'address'; siteWays?: WayInput[] }): RefundReference {
  const { policy, pass } = input;
  const own = priceWays(input.ways, pass, policy);
  let use = own;
  let fromHome: RefundReference['fromHome'];
  if (input.from === 'home' && input.siteWays) {
    const site = priceWays(input.siteWays, pass, policy);
    const rule = policy.fromHome;
    const pickSite = rule === 'site' || (rule === 'shorter' && site.refundableChf < own.refundableChf);
    use = pickSite ? site : own;
    fromHome = { rule, usedFrom: pickSite ? 'site' : 'home', homeChf: own.refundableChf, siteChf: site.refundableChf };
  }
  const basisText = {
    key: `travel.basis.${use.halfFare ? 'halfFare' : 'fullFare'}${use.fareClass}`,
    fallback: `${use.halfFare ? 'Half-fare' : 'Full fare'}, ${use.fareClass === '1' ? '1st' : '2nd'} class`,
  };
  return {
    source: 'paths',
    at: input.at,
    fareClass: use.fareClass,
    halfFare: use.halfFare,
    ways: use.ways,
    fullChf: use.fullChf,
    coveredChf: use.coveredChf,
    refundableChf: use.refundableChf,
    ...(use.partial ? { partial: true } : {}),
    ...(fromHome ? { fromHome } : {}),
    basisText,
  };
}

/** Own car: km both ways times the company's allowance. */
export function kmAllowance(kmBothWays: number, policy: TravelPolicy): Chf {
  return round2(kmBothWays * policy.ownCar.kmAllowanceChf);
}

export interface ClaimFacts {
  kind: ClaimKind;
  claimedChf: Chf;
  date: IsoDate;
  receipt?: string;
  coveredByPass?: boolean;
  /** The class on the receipt, when the desk or the person typed it. */
  receiptClass?: '1' | '2';
}

export interface ClaimCheck {
  autoApproved: boolean;
  /** What to pay when auto-approved (as claimed: a saver ticket below the reference is refunded as paid). */
  approvedChf: Chf | null;
  stops: ClaimStop[];
}

/**
 * Checks a claim against its reference. Auto-approved when nothing stops it and the amount is within
 * `claims.autoApproveWithinPct` of the reference; otherwise the reasons the desk sees.
 */
export function checkClaim(c: ClaimFacts, referenceChf: Chf | undefined, policy: TravelPolicy, ctx: { today: IsoDate; pass?: PtPass | null; reference?: Pick<RefundReference, 'halfFare' | 'fareClass'>; poolCarWasFree?: boolean }): ClaimCheck {
  if (c.coveredByPass) return { autoApproved: true, approvedChf: 0, stops: [] };
  const stops: ClaimStop[] = [];
  if (ctx.today > addDays(c.date, policy.claims.withinDays)) stops.push('late');
  if ((c.kind === 'ptTicket' || c.kind === 'parking') && !c.receipt) stops.push('noReceipt');
  if (c.kind === 'kmAllowance' && ctx.poolCarWasFree && policy.ownCar.allowed !== 'always') stops.push('poolCarFree');
  if (referenceChf === undefined) {
    if (c.kind !== 'other' && c.kind !== 'parking') stops.push('noReference');
  } else if (c.claimedChf > referenceChf * (1 + policy.claims.autoApproveWithinPct / 100) + 0.005) {
    const ratio = referenceChf > 0 ? c.claimedChf / referenceChf : Infinity;
    if (ctx.reference?.halfFare && !ctx.pass?.halfFare && ratio > 1.8 && ratio < 2.2) stops.push('fullFareNoHalfFare');
    else if (c.receiptClass === '1' && ctx.reference?.fareClass === '2') stops.push('firstClass');
    else stops.push('overReference');
  }
  if (c.kind === 'other') stops.push('other');
  return stops.length ? { autoApproved: false, approvedChf: null, stops } : { autoApproved: true, approvedChf: round2(c.claimedChf), stops };
}
