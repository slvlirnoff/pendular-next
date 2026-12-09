/**
 * E2 my commute, without React: Pareto's yearly options for the person as rows, sorted by the
 * measure chosen, with the one they use now marked and what the offers change.
 */
import type { CommuteView, OfferEffect } from '@pareto/parking/contract';
import type { CompareResult } from './home.js';

export type Measure = 'minutes' | 'yearlyChf' | 'co2Kg';

export type RowKind = 'pt' | 'car' | 'parkRail' | 'ebike' | 'bike' | 'walk' | 'bikeRide';

export interface CommuteRow {
  id: string;
  kind: RowKind;
  /** Pareto's own title ("P+Rail Echallens", "Villars-le-Terroir → Lausanne HQ"). */
  title: string;
  minutes: number;
  changes: number;
  yearlyChf: number;
  co2Kg: number;
  hoursPerYear: number;
  /** Tags from Pareto's verdict. */
  best: ('cheapest' | 'fastest' | 'greenest')[];
  current: boolean;
  /** Offers that lower the yearly cost of this row, with the cost after. */
  effects: OfferEffect[];
}

const KIND: Record<string, RowKind> = { transit: 'pt', car: 'car', parkRail: 'parkRail', cityParkRide: 'parkRail', ebike: 'ebike', bike: 'bike', walk: 'walk', bikeRide: 'bikeRide' };

/** Which row an offer acts on: the PT subsidy on PT, the bike subsidy on bikes, permits on the car. */
const EFFECT_ON: Record<string, RowKind[]> = {
  'pt-subsidy': ['pt'],
  'bike-subsidy': ['ebike', 'bike'],
  'yearly-permit': ['car'],
  carpool: ['car'],
};

export function commuteRows(pareto: CompareResult | null, record: CommuteView['record'], current: CommuteView['current'], effects: OfferEffect[]): CommuteRow[] {
  const cur: RowKind | null = current === 'carpool' ? 'car' : current === 'parkRail' ? 'parkRail' : (current as RowKind | null);
  if (pareto?.options.length) {
    const v = pareto.verdict;
    const seen = new Set<RowKind>();
    return pareto.options
      .map((o): CommuteRow => {
        const kind = KIND[o.kind] ?? 'pt';
        return {
          id: o.id,
          kind,
          title: o.title,
          minutes: o.durationMin,
          changes: o.changes,
          yearlyChf: Math.round(o.cost.yearly),
          co2Kg: Math.round(o.co2KgPerYear),
          hoursPerYear: Math.round(o.hoursPerYear),
          best: (['cheapest', 'fastest', 'greenest'] as const).filter((b) => v[b] === o.id),
          current: false,
          effects: effects.filter((e) => EFFECT_ON[e.offerId]?.includes(kind)),
        };
      })
      .map((r) => {
        // Only the first option of the kind in use is "now" (Pareto may list several PT routes).
        if (r.kind === cur && !seen.has(r.kind)) {
          seen.add(r.kind);
          return { ...r, current: true };
        }
        return r;
      });
  }
  if (!record) return [];
  // No Pareto comparison for this person: the commute record's figures, same shape.
  const rows: CommuteRow[] = [];
  const modes = record.modes;
  const add = (kind: RowKind, m: (typeof modes)[keyof typeof modes]) => {
    if (!m) return;
    rows.push({ id: `rec-${kind}`, kind, title: '', minutes: m.minutes, changes: m.changes, yearlyChf: m.yearlyChf, co2Kg: m.co2KgPerYear, hoursPerYear: 0, best: [], current: kind === cur, effects: effects.filter((e) => EFFECT_ON[e.offerId]?.includes(kind)) });
  };
  add('pt', modes.pt);
  add('car', modes.car);
  add('parkRail', modes.parkRail);
  add('ebike', modes.ebike);
  add('bike', modes.bike);
  add('walk', modes.walk);
  return rows;
}

export const measureOf = (r: CommuteRow, m: Measure): number => (m === 'minutes' ? r.minutes : m === 'yearlyChf' ? r.yearlyChf : r.co2Kg);

/** Sorted by the measure, smallest first; the cost after an offer counts when there is one. */
export function sortRows(rows: CommuteRow[], m: Measure): CommuteRow[] {
  const v = (r: CommuteRow) => (m === 'yearlyChf' && r.effects.length ? Math.min(r.yearlyChf, ...r.effects.map((e) => e.yearlyChfAfter)) : measureOf(r, m));
  return [...rows].sort((a, b) => v(a) - v(b) || a.minutes - b.minutes);
}

/** Bar length 0-1 against the largest value shown. */
export function barShare(rows: CommuteRow[], r: CommuteRow, m: Measure): number {
  const max = Math.max(1, ...rows.map((x) => measureOf(x, m)));
  return measureOf(r, m) / max;
}
