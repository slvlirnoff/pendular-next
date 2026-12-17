import { loadNova, national, type NovaData } from '@pareto/engine';
import type { Trip } from '@pareto/osdm/smapi';
import { stopNumberOf } from '@pareto/osdm/smapi';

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
