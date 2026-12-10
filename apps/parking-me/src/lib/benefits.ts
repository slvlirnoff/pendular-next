/** N10: what "Mine" lists: the benefits I hold now and those that start later, not day bookings. */
import type { Grant } from '@pareto/parking';
import { isPeriodGrant } from '@pareto/parking';

export interface MineRow {
  grant: Grant;
  /** Running today, or starting later (a 2027 permit, a subsidy from a switch date). */
  when: 'now' | 'coming';
  /** The last day it runs (an early end counts). */
  lastDay: string;
}

export function mineOf(grants: Grant[], today: string): MineRow[] {
  return grants
    .filter((g) => isPeriodGrant(g))
    .map((g) => ({ grant: g, lastDay: g.endedOn ?? g.to, when: (g.from > today ? 'coming' : 'now') as MineRow['when'] }))
    .filter((r) => r.lastDay >= today && r.lastDay >= r.grant.from)
    .sort((a, b) => (a.when === b.when ? a.grant.from.localeCompare(b.grant.from) : a.when === 'now' ? -1 : 1));
}

/** The price that applies on a day, with the next change after it (U8: a rise for holders from a date). */
export function priceNow(g: Grant, today: string): { chf?: number; next?: { from: string; chf: number } } {
  const changes = [...(g.priceChanges ?? [])].sort((a, b) => a.from.localeCompare(b.from));
  const past = changes.filter((c) => c.from <= today).pop();
  const next = changes.find((c) => c.from > today);
  const chf = past?.priceChf ?? g.priceChf;
  return { ...(chf !== undefined ? { chf } : {}), ...(next ? { next: { from: next.from, chf: next.priceChf } } : {}) };
}
