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
}

export const rowsOf = (vs: Vehicle[]): VehicleRow[] => vs.map((v) => ({ plate: v.plate, kind: v.kind, seats: v.seats ? String(v.seats) : '', checked: !!v.checkedAt }));

export const emptyRow = (kind: VehicleKind = 'car'): VehicleRow => ({ plate: '', kind, seats: '', checked: false });

/** The car row and the motorbike row: one of each at most (the gate knows one plate). */
export const carRow = (rows: VehicleRow[]) => rows.findIndex((r) => r.kind !== 'motorbike');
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
  }
  return [...out];
}

export const vehiclesBody = (rows: VehicleRow[]): VehiclesBody => ({
  vehicles: rows.map((r) => ({ plate: normalPlate(r.plate), kind: r.kind, ...(r.seats ? { seats: Number(r.seats) } : {}) })),
});

/** Whether a row changed against what is saved (its check would be lost). */
export const loosesCheck = (r: VehicleRow, saved: Vehicle[]) => {
  const v = saved.find((x) => normalPlate(x.plate) === normalPlate(r.plate));
  return !!v?.checkedAt && v.kind !== r.kind;
};
