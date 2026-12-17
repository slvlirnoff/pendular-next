import type { AnonymousPassengerSpecification, CardReference, PassengerSpecification } from '@pareto/osdm/smapi';
import { newId } from '../shared/log.js';

/**
 * myBuxi Gotthardregion tariff (mybuxi.ch/gotthardregion, valid from 16.12.2023, read 16.12.2026), per person:
 *   single ride CHF 8 for one zone (each further zone CHF 5), weekly pass CHF 60 (further zone CHF 35),
 *   monthly pass CHF 90 (further zone CHF 60), 10-ride card CHF 55 (one field per zone);
 *   children under 12 ride free with an adult, young people up to 16 pay half;
 *   Gotthard Member Club (ski pass Andermatt-Sedrun-Disentis) 10 % off single rides;
 *   Andermatt guest card 10 % off single rides (andermatt-sedrun-disentis.ch), not with other discounts.
 * The demo zone (GTFS-Flex odv_31) counts as one fare zone, so passes here are one-zone passes; the real
 * Gotthard tariff has several zones (Andermatt-Hospental, Realp-Zumdorf, Göschenen, Wassen).
 *
 * Demo assumptions, not on mybuxi.ch: the monthly pass runs 30 days; the 10-ride card is valid 2 years;
 * Half Fare and GA give nothing (the page does not mention them); passes cost the same for 12-15 year olds;
 * a pass is refunded in full before its first day and while no ride uses it, a 10-ride card while unused.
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
  /** pending = booked, not paid yet; cancelled = myBuxi withdrew it (its back office, or the Perron portal). */
  status: 'pending' | 'valid' | 'refunded' | 'cancelled';
  bookingId: string;
  basketId?: string;
  /** Ride bookings that use the pass (fields: 10-ride card fields taken, 0 for a personal pass), given back on a release or refund. */
  uses: { bookingId: string; passengerRef: string; fields: number; at: string; back?: boolean }[];
}

const PREFIX: Record<PassProduct, string> = { MYBUXI_WEEK: 'MBX-W', MYBUXI_MONTH: 'MBX-M', MYBUXI_10: 'MBX-10' };
/** The pass the mock holds from the start (bought at myBuxi, not in Plaza). */
export const SEEDED_PASS = 'MBX-M-MIA621';
export const passNumber = (p: PassProduct) => `${PREFIX[p]}-${newId('', 6).toUpperCase()}`;

/** Start of the day in Zürich (the pass validity starts at 00:00 local time). */
export function validity(product: PassProduct, from: string): { validFrom: string; validUntil: string } {
  const p = PASS_PRODUCTS[product];
  // The day in Zurich (00:30 Zurich is still the previous day in UTC).
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date(from));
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
  /** The pass this ride uses, and the 10-ride card fields it takes (0 for a personal pass). */
  use?: { number: string; fields: number };
}

export class Passes {
  issued = new Map<string, IssuedPass>();
  reset() {
    this.issued.clear();
    // A pass bought outside Plaza (at myBuxi): Mia's monthly pass, to link in a wallet by its number.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
    const v = validity('MYBUXI_MONTH', `${addDays(day, -5)}T12:00:00Z`);
    this.issued.set(SEEDED_PASS, { number: SEEDED_PASS, product: 'MYBUXI_MONTH', holder: { firstName: 'Mia', lastName: 'Keller', dateOfBirth: '2009-06-21' }, ...v, status: 'valid', bookingId: 'outside-plaza', uses: [] });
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
      taken.set(pass.number, (taken.get(pass.number) ?? 0) + 1);
      if (pass.product === 'MYBUXI_10') {
        return { centimes: 0, summary: `myBuxi ride, ${who}, one field of the 10-ride card ${pass.number}`, applied: [{ ...card, type: 'MULTI_RIDE', issuer: ISSUER, code: pass.product, number: pass.number }], use: { number: pass.number, fields: 1 } };
      }
      return { centimes: 0, summary: `myBuxi ride, ${who}, covered by the ${def.name} ${pass.number}`, applied: [{ ...card, type: 'TRAVEL_PASS', issuer: ISSUER, code: pass.product, number: pass.number }], use: { number: pass.number, fields: 0 } };
    });
  }

  private invalid(pass: IssuedPass | undefined, card: CardReference, p: AnonymousPassengerSpecification, at: Date, taken: Map<string, number>, self?: { bookingId?: string }): string | null {
    if (!card.number) return 'enter the pass number';
    if (!pass) return `pass ${card.number} not found at myBuxi`;
    if (card.code && card.code in PASS_PRODUCTS && card.code !== pass.product) return `${card.number} is a ${PASS_PRODUCTS[pass.product].name}`;
    if (pass.status !== 'valid') return `pass ${pass.number} was ${pass.status === 'cancelled' ? 'cancelled by myBuxi' : 'refunded'}`;
    const t = at.getTime();
    if (t < Date.parse(pass.validFrom)) return `pass ${pass.number} starts on ${pass.validFrom.slice(0, 10)}`;
    if (t >= Date.parse(pass.validUntil)) return `pass ${pass.number} ended on ${pass.validUntil.slice(0, 10)}`;
    // No hint of whose pass it is: anyone can type a number.
    if (pass.holder && p.dateOfBirth !== pass.holder.dateOfBirth) return `pass ${pass.number} is personal and belongs to someone else`;
    // A personal pass covers one rider of a ride.
    if (pass.holder && (taken.get(pass.number) ?? 0) > 0) return `pass ${pass.number} already covers another rider of this ride`;
    if (pass.product === 'MYBUXI_10') {
      const left = (pass.left ?? 0) + (self?.bookingId ? pass.uses.filter((u) => u.bookingId === self.bookingId && !u.back).reduce((s, u) => s + u.fields, 0) : 0);
      if (left - (taken.get(pass.number) ?? 0) < 1) return `10-ride card ${pass.number} has no field left`;
    }
    return null;
  }

  /**
   * Personal passes: the name on the booking must be the holder's, for the riders the offer let ride on it
   * (`used`: externalRef → pass number). A pass the offer refused costs the full fare and is not checked again.
   * The answer names no holder.
   */
  holderMismatch(specs: PassengerSpecification[], used: Map<string, string>): string | null {
    for (const s of specs) {
      const num = used.get(s.externalRef);
      const pass = num ? this.issued.get(num) : undefined;
      if (!pass?.holder) continue;
      if (!s.detail || norm(s.detail.firstName) !== norm(pass.holder.firstName) || norm(s.detail.lastName) !== norm(pass.holder.lastName)) return `Pass ${pass.number} is personal and the name of ${s.detail?.firstName ?? 'this traveller'} does not match its holder`;
    }
    return null;
  }
}
