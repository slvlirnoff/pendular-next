import type { AdmissionOfferPart, AnonymousPassengerSpecification, Offer } from '@pareto/osdm/smapi';
import { chf, SWISS_CARDS } from '@pareto/osdm/smapi';
import { newId } from '../shared/log.js';
import { ageOf } from '../shared/osdm-core.js';

/**
 * SBB products that are not for a trip, sold through POST /offers with nonTripSearchCriteria (validFrom) and
 * offerSearchCriteria.productTags, booked and fulfilled like a train ticket (one ticket per traveller).
 *
 * Prices read 17.12.2026:
 *   Day Pass for Half Fare holders (sbb.ch "Day Pass for the Half Fare travelcard"): 2nd CHF 81, 1st CHF 134 (from 13.12.2026),
 *     over 16 with a Half Fare travelcard; valid on the day until 5 a.m. the next day (business.sbb.ch day passes).
 *   Saver Day Pass (sbb.ch "Saver Day Pass"): from CHF 52 / 88, with Half Fare from CHF 29 / 49; at least one day
 *     and at most six months ahead; free refund within 30 minutes only. Day Pass for Children 6-15: CHF 19 / 33.
 *   Swiss Travel Pass (myswitzerland.com): 3 days 254 / 405, 4 days 309 / 492, 8 days 439 / 697; youth (under 25)
 *     179 / 285, 218 / 346, 311 / 492; children 6-15 free with a parent who holds one (Swiss Family Card), else half.
 *
 * Demo assumptions, not from SBB: the Saver Day Pass always costs its "from" price (no quota); the Day Pass and the
 * Swiss Travel Pass are refunded in full before their first day and not after; a child with a Junior travelcard and
 * an adult in the party, a child under 6 and a GA holder get a CHF 0 ticket (nothing to buy, but everyone gets one);
 * the Swiss Travel Pass does not check where the traveller lives.
 */
export type SbbProduct = 'SBB_DAY_PASS' | 'SBB_SAVER_DAY_PASS' | 'SWISS_TRAVEL_PASS_3' | 'SWISS_TRAVEL_PASS_4' | 'SWISS_TRAVEL_PASS_8';

interface ProductDef {
  name: string;
  /** Adult CHF, [2nd, 1st]. */
  adult: [number, number];
  /** With a Half Fare travelcard (Saver Day Pass). */
  halfFare?: [number, number];
  /** Under 25 (Swiss Travel Pass). */
  youth?: [number, number];
  days: number;
  /** Bought at least one day ahead (Saver Day Pass). */
  ahead?: boolean;
  /** Only with a Half Fare travelcard (Day Pass). */
  needsHalfFare?: boolean;
  swissTravelPass?: boolean;
  /** Minutes after the purchase a refund is free; none after (Saver Day Pass). */
  refundMinutes?: number;
}

export const SBB_PRODUCTS: Record<SbbProduct, ProductDef> = {
  SBB_DAY_PASS: { name: 'Day Pass for Half Fare travelcard holders', adult: [81, 134], days: 1, needsHalfFare: true },
  SBB_SAVER_DAY_PASS: { name: 'Saver Day Pass', adult: [52, 88], halfFare: [29, 49], days: 1, ahead: true, refundMinutes: 30 },
  SWISS_TRAVEL_PASS_3: { name: 'Swiss Travel Pass, 3 days', adult: [254, 405], youth: [179, 285], days: 3, swissTravelPass: true },
  SWISS_TRAVEL_PASS_4: { name: 'Swiss Travel Pass, 4 days', adult: [309, 492], youth: [218, 346], days: 4, swissTravelPass: true },
  SWISS_TRAVEL_PASS_8: { name: 'Swiss Travel Pass, 8 days', adult: [439, 697], youth: [311, 492], days: 8, swissTravelPass: true },
};
const CHILD_DAY_PASS: [number, number] = [19, 33];

export const isSbbProduct = (x: unknown): x is SbbProduct => typeof x === 'string' && x in SBB_PRODUCTS;

const zurichDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(d);
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** A local time in Zürich on a day (UTC+1 in winter, UTC+2 in summer). */
function zurichAt(day: string, hour: number): Date {
  for (const h of [-1, -2]) {
    const t = new Date(Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`) + h * 3600_000);
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' }).format(t);
    if (Number(local) === hour) return t;
  }
  return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);
}

/** Day passes: the day from 00:00 to 05:00 the next day; Swiss Travel Pass: consecutive days, to 05:00 after the last one. */
export function productValidity(p: SbbProduct, from: string): { validFrom: string; validUntil: string; day: string } {
  const day = zurichDay(new Date(from));
  return { validFrom: zurichAt(day, 0).toISOString(), validUntil: zurichAt(addDays(day, SBB_PRODUCTS[p].days), 5).toISOString(), day };
}

/** Why the product cannot start that day, or null. */
export function startProblem(p: SbbProduct, day: string, now = new Date()): string | null {
  const today = zurichDay(now);
  if (day < today) return 'The first day is in the past';
  if (SBB_PRODUCTS[p].ahead && day <= today) return 'A Saver Day Pass is bought at least one day ahead';
  const max = addDays(today, SBB_PRODUCTS[p].ahead ? 183 : 60);
  if (day > max) return `${SBB_PRODUCTS[p].name} can be bought until ${max} at the latest`;
  return null;
}

/** One traveller's price and why; refused = cannot have this product (the offer is not made). */
export function productPrice(p: SbbProduct, cls: 1 | 2, pax: AnonymousPassengerSpecification, party: AnonymousPassengerSpecification[], on: Date): { amount: number; why: string } | { refused: string } {
  const def = SBB_PRODUCTS[p];
  const i = cls === 2 ? 0 : 1;
  const age = ageOf(pax, on);
  const codes = (pax.cards ?? []).map((c) => c.code);
  const grown = party.some((q) => q !== pax && ageOf(q, on) >= 16);
  if (age < 6) return { amount: 0, why: 'child under 6, travels free' };
  if (def.swissTravelPass) {
    if (age < 16) return grown ? { amount: 0, why: 'child with a parent, free with the Swiss Family Card' } : { amount: def.adult[i] / 2, why: 'child 6-15, half price' };
    return age < 25 ? { amount: def.youth![i], why: 'youth under 25' } : { amount: def.adult[i], why: 'adult' };
  }
  if (age < 16) {
    if (codes.includes(SWISS_CARDS.junior.code) && grown) return { amount: 0, why: 'Junior travelcard, free with a parent' };
    return { amount: CHILD_DAY_PASS[i], why: 'Day Pass for Children 6-15' };
  }
  if (codes.includes(SWISS_CARDS.ga1.code) || (cls === 2 && codes.includes(SWISS_CARDS.ga2.code))) return { amount: 0, why: 'covered by the GA' };
  const half = codes.includes(SWISS_CARDS.halfFare.code);
  if (def.needsHalfFare && !half) return { refused: 'sold only with a Half Fare travelcard' };
  if (def.halfFare && half) return { amount: def.halfFare[i], why: 'with the Half Fare travelcard' };
  return { amount: def.adult[i], why: def.needsHalfFare ? 'with the Half Fare travelcard' : 'adult' };
}

/** Offers in both classes for the products asked; problems name a traveller who cannot have one. */
export function productOffers(products: SbbProduct[], from: string, pax: AnonymousPassengerSpecification[]): { offers: Offer[]; problems: string[] } {
  const offers: Offer[] = [];
  const problems: string[] = [];
  const now = new Date();
  for (const product of products) {
    const def = SBB_PRODUCTS[product];
    const v = productValidity(product, from);
    const bad = startProblem(product, v.day, now);
    if (bad) { problems.push(bad); continue; }
    for (const cls of [2, 1] as const) {
      const prices = pax.map((p) => ({ p, r: productPrice(product, cls, p, pax, new Date(v.validFrom)) }));
      const no = prices.find((x) => 'refused' in x.r);
      if (no) {
        if (cls === 2) problems.push(`${def.name}: traveller ${no.p.externalRef} has no Half Fare travelcard; it is ${(no.r as { refused: string }).refused}`);
        continue;
      }
      const code = `${product}_${cls}`;
      const parts = prices.map(({ p, r }) => ({
        id: newId('aop_', 10), summary: `${def.name}, ${cls === 2 ? '2nd' : '1st'} class, ${(r as { why: string }).why}`, createdOn: now.toISOString(),
        validFrom: v.validFrom, validUntil: v.validUntil, price: chf((r as { amount: number }).amount), offerMode: 'INDIVIDUAL', passengerRefs: [p.externalRef],
        refundable: 'WITH_CONDITION', exchangeable: 'NO', products: [{ productId: code, legIds: [] }],
        availableFulfillmentOptions: [{ type: 'ETICKET', media: 'PDF_A4' }, { type: 'ETICKET', media: 'MOBILE_DEVICE' }],
      }) as unknown as AdmissionOfferPart);
      const total = parts.reduce((s, x) => s + x.price.amount, 0) / 100;
      offers.push({
        offerId: newId('of_', 16), summary: `${def.name}, ${cls === 2 ? '2nd' : '1st'} class${pax.length > 1 ? `, ${pax.length} travellers` : ''}`,
        createdOn: now.toISOString(), preBookableUntil: new Date(now.getTime() + 30 * 60_000).toISOString(), passengerRefs: pax.map((p) => p.externalRef),
        products: [{ id: code, code: product, owner: '1185', summary: def.name, flexibility: 'SEMI_FLEX', travelClass: cls === 2 ? 'SECOND' : 'FIRST', serviceClass: { type: 'STANDARD', name: cls === 2 ? '2nd class' : '1st class' }, isTrainBound: false }],
        admissionOfferParts: parts,
        offerSummary: { minimalPrice: chf(total), overallServiceClass: { type: 'STANDARD', name: cls === 2 ? '2nd class' : '1st class' }, overallTravelClass: cls === 2 ? 'SECOND' : 'FIRST', overallFlexibility: 'SEMI_FLEX' },
      } as Offer);
    }
  }
  return { offers, problems };
}

/** Refund fee of a product booking bought at `bookedAt`; null = not refundable any more. */
export function productRefundFee(p: SbbProduct, validFrom: string, bookedAt: string, now = Date.now()): number | null {
  const def = SBB_PRODUCTS[p];
  if (def.refundMinutes !== undefined) return now - Date.parse(bookedAt) <= def.refundMinutes * 60_000 ? 0 : null;
  return now < Date.parse(validFrom) ? 0 : null;
}
