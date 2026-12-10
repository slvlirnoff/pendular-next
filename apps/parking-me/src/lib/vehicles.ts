/** K3: the vehicles form on My commute, without React. */
import { isPlate, normalPlate, type VehiclesBody } from '@pareto/parking/contract';
import type { Vehicle, VehicleKind } from '@pareto/parking/types';

export interface VehicleRow {
  plate: string;
  kind: VehicleKind;
  /** As typed; empty = the default for the kind. */
  seats: string;
  /** The desk checked this one (kept while plate and kind stay). */
  checked: boolean;
  /** B3 (QW3): a temporary car's first and last day (both set), else empty: the usual car. */
  from?: string;
  until?: string;
}

export const rowsOf = (vs: Vehicle[]): VehicleRow[] => vs.map((v) => ({ plate: v.plate, kind: v.kind, seats: v.seats ? String(v.seats) : '', checked: !!v.checkedAt, ...(v.from ? { from: v.from } : {}), ...(v.until ? { until: v.until } : {}) }));

export const emptyRow = (kind: VehicleKind = 'car'): VehicleRow => ({ plate: '', kind, seats: '', checked: false });

/** B3 (QW3): a temporary car row, From today until a week later by default. */
export const temporaryRow = (today: string, until: string): VehicleRow => ({ plate: '', kind: 'car', seats: '', checked: false, from: today, until });

/** B3 (QW3): a temporary car (From and Until), not the usual one. */
export const isTemporaryRow = (r: Pick<VehicleRow, 'from' | 'until'>) => r.from !== undefined || r.until !== undefined;

/** The usual car row and the motorbike row: one of each at most (the gate knows one plate a day). */
export const carRow = (rows: VehicleRow[]) => rows.findIndex((r) => r.kind !== 'motorbike' && !isTemporaryRow(r));
export const motoRow = (rows: VehicleRow[]) => rows.findIndex((r) => r.kind === 'motorbike');

/** Translator keys of what is wrong, one per problem kind. */
export function vehiclesMissing(rows: VehicleRow[], keepCar = false): string[] {
  const out = new Set<string>();
  if (keepCar && carRow(rows) < 0) out.add('m.veh.miss.keepCar');
  const seen = new Set<string>();
  for (const r of rows) {
    if (!isPlate(r.plate)) out.add('m.veh.miss.plate');
    else {
      const p = normalPlate(r.plate);
      if (seen.has(p)) out.add('m.veh.miss.twice');
      seen.add(p);
    }
    if (r.seats && !(Number.isInteger(Number(r.seats)) && Number(r.seats) >= 1 && Number(r.seats) <= 9)) out.add('m.veh.miss.seats');
    if (isTemporaryRow(r) && (!r.from || !r.until)) out.add('m.b3.veh.missDates');
    else if (isTemporaryRow(r) && r.until! < r.from!) out.add('m.b3.veh.untilBefore');
  }
  // One car a day: two temporary cars may not share a day.
  const temp = rows.filter((r) => isTemporaryRow(r) && r.from && r.until);
  if (temp.some((a, i) => temp.slice(i + 1).some((b) => a.from! <= b.until! && b.from! <= a.until!))) out.add('m.b3.veh.overlap');
  return [...out];
}

export const vehiclesBody = (rows: VehicleRow[]): VehiclesBody => ({
  vehicles: rows.map((r) => ({ plate: normalPlate(r.plate), kind: r.kind, ...(r.seats ? { seats: Number(r.seats) } : {}), ...(r.from ? { from: r.from } : {}), ...(r.until ? { until: r.until } : {}) })),
});

/** Whether a row changed against what is saved (its check would be lost). */
export const loosesCheck = (r: VehicleRow, saved: Vehicle[]) => {
  const v = saved.find((x) => normalPlate(x.plate) === normalPlate(r.plate));
  return !!v?.checkedAt && v.kind !== r.kind;
};
