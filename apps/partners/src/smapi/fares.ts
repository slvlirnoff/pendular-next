import { loadNova, national, type NovaData } from '@pareto/engine';
import type { Trip } from '@pareto/osdm/smapi';
import { fareRideOf, stopNumberOf, type FareRide } from '@pareto/osdm/smapi';

/**
 * Prices from the national tariff already in packages/engine: tariff km of each train leg from NOVA
 * (T601 line areas), then the T601 distance table (edition 01.06.2026). Parts priced in an operator's own
 * steps (unit PREIS, e.g. MGB) are approximated with the same table. Good enough for a demo, not a quote.
 */
export interface FareQuote {
  km: number;
  tariff: string;
  /** CHF for one adult. */
  price(cls: 1 | 2, half: boolean): number;
  /** The price is a saver ticket ("Sparbillett"): valid only on these trains. */
  saver?(cls: 1 | 2, half: boolean): boolean;
  /** Where the price comes from: the national fares (NOVA, through OJP Fare) or the T601 table. */
  source?(cls: 1 | 2, half: boolean): 'ojp' | 'T601';
  approximate: boolean;
}

let nova: NovaData | null = null;
function data(): NovaData {
  nova ??= loadNova();
  return nova;
}

export function stopName(n: string): string {
  try { return data().stopName(n) ?? `Stop ${n}`; } catch { return `Stop ${n}`; }
}

export function fareFor(trip: Trip): FareQuote {
  // One ticket for the whole trip: the kilometres of every train leg added up, priced once (a change
  // of train does not make it dearer). Parts in an operator's own steps are priced each on their own.
  let through = 0;
  const kmParts: number[] = [];
  let approximate = false;
  for (const l of trip.legs) {
    const tl = l.timedLeg;
    if (!tl) continue;
    const a = stopNumberOf((tl.start.stopPlaceRef as { stopPlaceRef?: string }).stopPlaceRef);
    const b = stopNumberOf((tl.end.stopPlaceRef as { stopPlaceRef?: string }).stopPlaceRef);
    if (!a || !b) continue;
    let t = null;
    try { t = data().tariffKmBetween(a, b, { tariff: 'T601' }); } catch { t = null; }
    if (!t) { approximate = true; continue; }
    let km = 0;
    for (const p of t.parts) {
      if (p.unit === 'KILOMETER') km += p.km;
      else { approximate = true; kmParts.push(p.km); }
    }
    through += km;
  }
  if (through) kmParts.unshift(through);
  const km = kmParts.reduce((s, x) => s + x, 0);
  const priceOf = (cls: 1 | 2, half: boolean) => {
    if (!kmParts.length) return half ? 6.4 : 12.8;
    const sum = kmParts.reduce((s, k) => s + (national.distanceSingle(Math.max(1, Math.min(1000, k)), { travelClass: cls, half }) ?? 0), 0);
    return Math.round(sum * 10) / 10;
  };
  return { km, tariff: 'T601', price: priceOf, approximate: approximate || !kmParts.length };
}

/** A class's price from NOVA, as the otd gateway gives it (apps/otd-gateway/src/fares.ts). */
type ClassFare = { chf: number; saver?: true };
type GatewayFare = { first?: ClassFare; second?: ClassFare; partial?: true };

/**
 * Prices from the national fares (NOVA) through OJP Fare, asked from the otd gateway (OTD_FARES_URL, Pareto's
 * `otd` service, which holds the opentransportdata.swiss key, keeps prices six hours and keeps to the key's
 * rate limit). NOVA ignores age and knows only the Half Fare card: a full-fare and a half-fare price are asked,
 * as the passengers need them; a child pays the half-fare price. Where NOVA gives no price (a ride it does not
 * know, a stop abroad, the gateway busy or slow), that price comes from the T601 table (`fareFor`).
 */
export class OjpFares {
  constructor(
    private readonly o: {
      /** The otd gateway ("http://otd:8090"). */
      url: string;
      /** How long an offer waits for a price; then the table. */
      waitMs?: number;
      fetch?: typeof fetch;
    },
  ) {}

  /** The rides of a trip for NOVA; null when a train leg lacks its operator, category or stops (then the table). */
  static rides(trip: Trip): FareRide[] | null {
    const timed = trip.legs.filter((l) => l.timedLeg);
    if (!timed.length) return null;
    const rides = timed.map((l) => fareRideOf(l.timedLeg!));
    return rides.every(Boolean) ? (rides as FareRide[]) : null;
  }

  private async ask(rides: FareRide[], halfFare: boolean): Promise<GatewayFare | null> {
    const id = 'smapi';
    try {
      const res = await (this.o.fetch ?? fetch)(`${this.o.url.replace(/\/$/, '')}/fares`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trips: [{ id, legs: rides }], halfFare }),
        signal: AbortSignal.timeout(this.o.waitMs ?? 2500),
      });
      if (!res.ok) return null;
      const f = ((await res.json()) as { fares?: Record<string, GatewayFare | null> }).fares?.[id];
      // A price for some rides only is not the trip's: the table prices it whole.
      return f && !f.partial && (f.first || f.second) ? f : null;
    } catch {
      return null;
    }
  }

  /** The quote of a trip: NOVA's prices where it gave them, the T601 table's for the rest. */
  async quote(trip: Trip, need: { full: boolean; half: boolean }): Promise<FareQuote> {
    const table = fareFor(trip);
    const rides = OjpFares.rides(trip);
    if (!rides) return table;
    const [full, half] = await Promise.all([need.full ? this.ask(rides, false) : null, need.half ? this.ask(rides, true) : null]);
    if (!full && !half) return table;
    const nova = (cls: 1 | 2, h: boolean) => (h ? half : full)?.[cls === 1 ? 'first' : 'second'];
    return {
      km: table.km,
      tariff: 'NOVA (OJP Fare)',
      price: (cls, h) => nova(cls, h)?.chf ?? table.price(cls, h),
      saver: (cls, h) => !!nova(cls, h)?.saver,
      source: (cls, h) => (nova(cls, h) ? 'ojp' : 'T601'),
      approximate: false,
    };
  }
}
