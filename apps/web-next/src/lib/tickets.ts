import type { CommuteOption, CostComponent, FlexibleWorkRow, PricedProduct } from '@pendular/engine/types';
import { chf2 } from '@web/lib/format.js';
import type { K, T } from '../i18n/index.js';

/** One part of a price in words: "7 Mobilis zones", "Parking Lucens, annual pass", "Car, 30 km per trip at CHF 0.74/km". */
export function componentLabel(c: CostComponent, t: T, lang: string): string {
  const p = c.params ?? {};
  const unit = typeof p.unit === 'number' && typeof p.times === 'number' && p.times > 1 ? `${p.times} × ${chf2(p.unit, lang)}` : '';
  const where = typeof p.zones === 'number' ? t('product.zones', { n: p.zones }) : typeof p.km === 'number' && !c.key.startsWith('car') ? t('product.km', { km: p.km }) : '';
  if (c.key.startsWith('mobilis.') || c.key.startsWith('national.') || c.key.startsWith('ga.')) {
    return [where, unit, c.key.endsWith('vaudDiscount') ? t('cost.vaudDiscount') : ''].filter(Boolean).join(' · ');
  }
  // A zone network other than Mobilis: one phrase naming the network and its zones.
  if (c.key.startsWith('network.')) {
    const zones = typeof p.zones === 'number' ? p.zones : 0;
    return [t(c.key as K, { network: p.network ?? '', zones, n: zones }), unit].filter(Boolean).join(' · ');
  }
  const known = `cost.${c.key}` as K;
  const text = t(known, p as Record<string, string | number>);
  return text === known ? c.key : text;
}

/** The all-zones pass of a network other than Mobilis is named after that network. */
export function productName(p: PricedProduct, t: T): string {
  if (p.kind === 'zonePassAllYearly' && p.network && p.components[0]?.key.startsWith('network.')) return t('network.year.all', { network: p.network });
  return t(`product.${p.kind}`);
}

/** What a ticket is made of, without what its name already says. */
export function ticketDetail(p: PricedProduct, t: T, lang: string): string {
  return p.components
    .filter((c) => !c.key.startsWith('network.year.all'))
    .map((c) => componentLabel(c, t, lang))
    .filter(Boolean)
    .join(' + ');
}

/** The ticket in one line: its name and, where zones make the price, how many. */
export function headTicket(p: PricedProduct, t: T): string {
  const only = p.components.length === 1 ? p.components[0]! : undefined;
  if (only?.key.startsWith('network.') && !only.key.startsWith('network.year.all')) {
    const zones = typeof only.params?.zones === 'number' ? only.params.zones : 0;
    return t(only.key as K, { network: only.params?.network ?? '', zones, n: zones });
  }
  const zoned = p.components.find((c) => c.key.startsWith('mobilis.') && typeof c.params?.zones === 'number');
  return zoned ? `${productName(p, t)}, ${t('product.zones', { n: zoned.params!.zones as number })}` : productName(p, t);
}

/** The other tickets of a trip; a day pass at the price of two singles adds nothing to read. */
export const otherProducts = (products: PricedProduct[]) =>
  products.slice(1).filter((p, _i, list) => !(p.kind.includes('DayPass') && list.some((q) => q !== p && q.yearly === p.yearly)));

/** Consecutive numbers of days that need the same ticket at the same price are one line. */
export function flexGroups(rows: FlexibleWorkRow[]): { from: number; to: number; row: FlexibleWorkRow }[] {
  const out: { from: number; to: number; row: FlexibleWorkRow }[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (last && last.to === row.daysPerWeek - 1 && last.row.product.kind === row.product.kind && last.row.product.yearly === row.product.yearly) last.to = row.daysPerWeek;
    else out.push({ from: row.daysPerWeek, to: row.daysPerWeek, row });
  }
  return out;
}

/** The all-zones pass is worth a line when it costs at most this much more than the pass for the trip. */
export const ALL_ZONES_MAX_EXTRA = 0.3;

/** The pass for the whole network, when the trip calls for an annual zone pass and it costs little more. */
export function allZonesOffer(o: CommuteOption): { own: PricedProduct; all: PricedProduct; extra: number } | null {
  const own = o.cost.products[0];
  const all = o.cost.products.find((p) => p.kind === 'zonePassAllYearly');
  if (!own || own.kind !== 'zonePassYearly' || !all) return null;
  const extra = all.yearly - own.yearly;
  return extra > 0 && extra <= own.yearly * ALL_ZONES_MAX_EXTRA ? { own, all, extra } : null;
}
