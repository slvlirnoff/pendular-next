import type { AnonymousPassengerSpecification, CardReference, PassengerSpecification } from '@pareto/osdm/smapi';
import { newId } from '../shared/log.js';

/**
 * myBuxi Gotthardregion tariff (mybuxi.ch/gotthardregion, valid from 16.12.2023, read 16.12.2026), per person:
 *   single ride CHF 8 for one zone (each further zone CHF 5), weekly pass CHF 60 (further zone CHF 35),
 *   monthly pass CHF 90 (further zone CHF 60), 10-ride card CHF 55 (one field per zone);
 *   children under 12 ride free with an adult, young people up to 16 pay half;
 *   Gotthard Member Club (ski pass Andermatt-Sedrun-Disentis) 10 % off single rides;
 *   Andermatt guest card 10 % off single rides (andermatt-sedrun-disentis.ch), not with other discounts.
 * Half Fare and GA are not accepted. The demo zone (GTFS-Flex odv_31) counts as one fare zone, so passes
 * here are one-zone passes; the real Gotthard tariff has several zones (Andermatt-Hospental, Realp-Zumdorf,
 * Göschenen, Wassen).
 */

export const ISSUER = '9039';
export const SINGLE_CHF = Number(process.env.ONDEMAND_FARE_CHF ?? 8);

export type PassProduct = 'MYBUXI_WEEK' | 'MYBUXI_MONTH' | 'MYBUXI_10';
export type DiscountCard = 'GOTTHARD_MEMBER' | 'ANDERMATT_GUEST';

export const PASS_PRODUCTS: Record<PassProduct, { name: string; chf: number; type: CardReference['type']; days?: number; rides?: number; personal: boolean }> = {
  MYBUXI_WEEK: { name: 'myBuxi Gotthard weekly pass', chf: 60, type: 'TRAVEL_PASS', days: 7, personal: true },
  MYBUXI_MONTH: { name: 'myBuxi Gotthard monthly pass', chf: 90, type: 'TRAVEL_PASS', days: 30, personal: true },
  MYBUXI_10: { name: 'myBuxi Gotthard 10-ride card', chf: 55, type: 'MULTI_RIDE', rides: 10, personal: false },
};
export const DISCOUNT_CARDS: Record<DiscountCard, { name: string; percent: number }> = {
  GOTTHARD_MEMBER: { name: 'Gotthard Member Club', percent: 10 },
  ANDERMATT_GUEST: { name: 'Andermatt guest card', percent: 10 },
};

export const isPassProduct = (x: unknown): x is PassProduct => typeof x === 'string' && x in PASS_PRODUCTS;

export interface IssuedPass {
  number: string;
  product: PassProduct;
  /** Personal passes: the holder (the 10-ride card is transferable). */
  holder?: { firstName: string; lastName: string; dateOfBirth: string };
  validFrom: string;
  validUntil: string;
  /** 10-ride card: fields left. */
  left?: number;
  /** pending = booked, not paid yet. */
  status: 'pending' | 'valid' | 'refunded';
  bookingId: string;
  basketId?: string;
  /** Fields taken per ride booking (10-ride card), given back on a refund. */
  uses: { bookingId: string; passengerRef: string; fields: number; at: string; back?: boolean }[];
}

const PREFIX: Record<PassProduct, string> = { MYBUXI_WEEK: 'MBX-W', MYBUXI_MONTH: 'MBX-M', MYBUXI_10: 'MBX-10' };
export const passNumber = (p: PassProduct) => `${PREFIX[p]}-${newId('', 6).toUpperCase()}`;

/** Start of the day in Zürich (the pass validity starts at 00:00 local time). */
export function validity(product: PassProduct, from: string): { validFrom: string; validUntil: string } {
  const p = PASS_PRODUCTS[product];
  const day = from.slice(0, 10);
  const start = zurichMidnight(day);
  const end = p.days ? zurichMidnight(addDays(day, p.days)) : zurichMidnight(addDays(day, 365 * 2));
  return { validFrom: start.toISOString(), validUntil: end.toISOString() };
}
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function zurichMidnight(day: string): Date {
  // Europe/Zurich is UTC+1 in winter, UTC+2 in summer: try both, keep the one that reads 00:00 there.
  for (const h of [-1, -2]) {
    const t = new Date(Date.parse(`${day}T00:00:00Z`) + h * 3600_000);
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' }).format(t);
    if (local === '00') return t;
  }
  return new Date(`${day}T00:00:00Z`);
}

const norm = (s: string | undefined | null) => (s ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** What a rider pays and why. */
export interface RiderFare {
  centimes: number;
  summary: string;
  applied: CardReference[];
  /** A card the rider showed that does not count, and why. */
  refused?: string;
  /** 10-ride card fields this ride takes. */
  fields?: { number: string; n: number };
}

export class Passes {
  issued = new Map<string, IssuedPass>();
  reset() {
    this.issued.clear();
  }

  /** A card of the operator the rider holds (OSDM CardReference with issuer 9039, or a discount card code). */
  static operatorCard(p: AnonymousPassengerSpecification): CardReference | undefined {
    return (p.cards ?? []).find((c) => c.issuer === ISSUER || (c.code ? c.code in PASS_PRODUCTS || c.code in DISCOUNT_CARDS : false));
  }

  /**
   * The fare of each rider. Children under 12 ride free with someone 16 or older, 12-15 pay half.
   * fieldsTaken: 10-ride card fields other riders of the same request already take (one card for the family).
   */
  fares(pax: AnonymousPassengerSpecification[], ageOf: (p: AnonymousPassengerSpecification) => number, rideAt: Date, self?: { bookingId?: string }): RiderFare[] {
    const adult = pax.some((p) => ageOf(p) >= 16);
    const taken = new Map<string, number>();
    return pax.map((p) => {
      const age = ageOf(p);
      const base = age < 12 && adult ? 0 : age < 16 ? SINGLE_CHF * 50 : SINGLE_CHF * 100;
      const who = age < 12 && adult ? 'child under 12 with an adult, free' : age < 16 ? 'young person 12-15, half price' : 'adult';
      const card = Passes.operatorCard(p);
      if (!card || base === 0) return { centimes: base, summary: `myBuxi ride, ${who}${card && base === 0 ? ' (no card needed)' : ''}`, applied: [] };
      const code = card.code ?? '';
      if (code in DISCOUNT_CARDS) {
        const d = DISCOUNT_CARDS[code as DiscountCard];
        if (!card.number || !/^[A-Z0-9-]{4,24}$/i.test(card.number)) return { centimes: base, summary: `myBuxi ride, ${who}`, applied: [], refused: `${d.name}: enter the card number` };
        const c = Math.round((base * (100 - d.percent)) / 100 / 10) * 10;
        return { centimes: c, summary: `myBuxi ride, ${who}, ${d.percent} % off with the ${d.name}`, applied: [card] };
      }
      const pass = card.number ? this.issued.get(card.number.trim().toUpperCase()) : undefined;
      const why = this.invalid(pass, card, p, rideAt, taken, self);
      if (why || !pass) return { centimes: base, summary: `myBuxi ride, ${who}`, applied: [], refused: why ?? 'pass not found' };
      const def = PASS_PRODUCTS[pass.product];
      if (pass.product === 'MYBUXI_10') {
        taken.set(pass.number, (taken.get(pass.number) ?? 0) + 1);
        return { centimes: 0, summary: `myBuxi ride, ${who}, one field of the 10-ride card ${pass.number}`, applied: [{ ...card, type: 'MULTI_RIDE', issuer: ISSUER, code: pass.product, number: pass.number }], fields: { number: pass.number, n: 1 } };
      }
      return { centimes: 0, summary: `myBuxi ride, ${who}, covered by the ${def.name} ${pass.number}`, applied: [{ ...card, type: 'TRAVEL_PASS', issuer: ISSUER, code: pass.product, number: pass.number }] };
    });
  }

  private invalid(pass: IssuedPass | undefined, card: CardReference, p: AnonymousPassengerSpecification, at: Date, taken: Map<string, number>, self?: { bookingId?: string }): string | null {
    if (!card.number) return 'enter the pass number';
    if (!pass) return `pass ${card.number} not found at myBuxi`;
    if (card.code && card.code in PASS_PRODUCTS && card.code !== pass.product) return `${card.number} is a ${PASS_PRODUCTS[pass.product].name}`;
    if (pass.status !== 'valid') return `pass ${pass.number} was refunded`;
    const t = at.getTime();
    if (t < Date.parse(pass.validFrom)) return `pass ${pass.number} starts on ${pass.validFrom.slice(0, 10)}`;
    if (t >= Date.parse(pass.validUntil)) return `pass ${pass.number} ended on ${pass.validUntil.slice(0, 10)}`;
    if (pass.holder && p.dateOfBirth && p.dateOfBirth !== pass.holder.dateOfBirth) return `pass ${pass.number} belongs to someone else (date of birth)`;
    if (pass.product === 'MYBUXI_10') {
      const left = (pass.left ?? 0) + (self?.bookingId ? pass.uses.filter((u) => u.bookingId === self.bookingId && !u.back).reduce((s, u) => s + u.fields, 0) : 0);
      if (left - (taken.get(pass.number) ?? 0) < 1) return `10-ride card ${pass.number} has no field left`;
    }
    return null;
  }

  /** Personal passes: the name on the booking must be the holder's. */
  holderMismatch(specs: PassengerSpecification[]): string | null {
    for (const s of specs) {
      const c = Passes.operatorCard(s);
      const pass = c?.number ? this.issued.get(c.number.trim().toUpperCase()) : undefined;
      if (!pass?.holder || !s.detail) continue;
      if (norm(s.detail.firstName) !== norm(pass.holder.firstName) || norm(s.detail.lastName) !== norm(pass.holder.lastName)) return `Pass ${pass.number} belongs to ${pass.holder.firstName} ${pass.holder.lastName}, not to ${s.detail.firstName} ${s.detail.lastName}`;
    }
    return null;
  }
}
