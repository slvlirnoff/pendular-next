import type { CommuteOption, OptionKind } from '@pendular/engine/types';
import { groupBest, ticketGroups, type TicketGroup } from '@web/lib/groups.js';

export type SortKey = 'cost' | 'time' | 'co2';
export const SORTS: SortKey[] = ['cost', 'time', 'co2'];

/** The ways people think of a commute. Each is one block of the table. */
export type FamilyId = 'transit' | 'bikeRide' | 'parkRide' | 'active' | 'car';

export const FAMILY_OF: Record<OptionKind, FamilyId> = {
  transit: 'transit',
  bikeRide: 'bikeRide',
  parkRail: 'parkRide',
  cityParkRide: 'parkRide',
  walk: 'active',
  bike: 'active',
  ebike: 'active',
  car: 'car',
};

/** One line of the table: a ticket (or a way without one) and its three figures. */
export interface Row {
  group: TicketGroup;
  cost: number;
  time: number;
  co2: number;
}

export interface Family {
  id: FamilyId;
  /** Best first for the chosen order. */
  rows: Row[];
}

/** A block shows this many lines; the others wait behind "n more". */
export const VISIBLE_ROWS = 2;

export function toRow(group: TicketGroup): Row {
  return {
    group,
    cost: group.yearly,
    time: group.minDuration,
    co2: groupBest(group, (o) => o.co2KgPerYear),
  };
}

/** The table: families ordered by their best line for the key, lines ordered the same way inside. */
export function families(options: CommuteOption[], sort: SortKey): Family[] {
  const byFamily = new Map<FamilyId, Row[]>();
  for (const g of ticketGroups(options)) {
    const id = FAMILY_OF[g.routes[0]!.kind];
    byFamily.set(id, [...(byFamily.get(id) ?? []), toRow(g)]);
  }
  // Ties go to the cheaper, then the faster line, so that the order never depends on chance.
  const order = (a: Row, b: Row) => a[sort] - b[sort] || a.cost - b.cost || a.time - b.time;
  return [...byFamily]
    .map(([id, rows]) => ({ id, rows: rows.sort(order) }))
    .sort((a, b) => order(a.rows[0]!, b.rows[0]!));
}

/** The lines a block shows: its best ones, all of them once opened, and always the selected one. */
export function visibleRows(family: Family, expanded: boolean, selected: string | null): Row[] {
  if (expanded) return family.rows;
  return family.rows.filter((r, i) => i < VISIBLE_ROWS || r.group.routes.some((o) => o.id === selected));
}

/** The line with the lowest value of each figure: the key of its group. */
export function bestOf(fams: Family[]): Record<SortKey, string | undefined> {
  const rows = fams.flatMap((f) => f.rows);
  const pick = (k: SortKey) => rows.reduce<Row | undefined>((m, r) => (!m || r[k] < m[k] ? r : m), undefined)?.group.key;
  return { cost: pick('cost'), time: pick('time'), co2: pick('co2') };
}

/** The group an option belongs to. */
export const groupOf = (fams: Family[], id: string | null): TicketGroup | undefined =>
  fams.flatMap((f) => f.rows).find((r) => r.group.routes.some((o) => o.id === id))?.group;

export const familyOf = (group: TicketGroup): FamilyId => FAMILY_OF[group.routes[0]!.kind];
