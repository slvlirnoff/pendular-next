/**
 * Grant forms fit the offer: a subsidy or budget is an amount (the offer's rule by default), a
 * parking offer is a car park and a space.
 */
import type { Offer, OfferType } from '@pareto/parking';
import { formatChf } from '@pareto/parking-ui';

const SUBSIDY: OfferType[] = ['ptSubsidy', 'bikeSubsidy', 'mobilityBudget'];

export const isSubsidyOffer = (o: Pick<Offer, 'type'> | undefined): boolean => !!o && SUBSIDY.includes(o.type);

/** "50% of the pass, up to CHF 600.00 a year"; '' when the offer has no subsidy rule. */
export function subsidyRule(t: (k: string, p?: Record<string, string | number>) => string, o: Offer | undefined, lang: string): string {
  const s = o?.subsidy;
  if (!s) return '';
  const chf = (x: number) => formatChf(x, lang as never);
  const caps = Object.values(s.itemCaps ?? {}).filter((x): x is number => typeof x === 'number');
  const cap = s.capChf ?? (caps.length ? Math.max(...caps) : undefined);
  const parts = s.fixedChf !== undefined ? [chf(s.fixedChf)] : [s.pct !== undefined ? t('d.b3.rule.pct', { pct: s.pct }) : '', cap !== undefined ? t('d.b3.rule.cap', { chf: chf(cap) }) : ''].filter(Boolean);
  return parts.length ? `${parts.join(', ')} ${t(`d.b3.rule.per.${s.per}`)}` : '';
}
