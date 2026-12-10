/** Vehicle rules of 10 Dec: one car + one motorbike, the last car kept while a request is decided, the motorbike plate. */
import { describe, expect, it } from 'vitest';
import { motorbikePlate, plateChangesAfter } from '@pareto/parking/contract';
import type { Grant, Offer } from '@pareto/parking/types';
import { asksPlate, firstPlate } from '../src/lib/offers.js';
import { emptyRow, vehiclesMissing } from '../src/lib/vehicles.js';

describe('vehicle rules', () => {
  it('asks the motorbike ticket for the motorbike plate', () => {
    const vs = [{ plate: 'VD 1', kind: 'car' as const }, { plate: 'VD 2', kind: 'motorbike' as const }];
    expect(firstPlate(vs)).toBe('VD 1');
    expect(firstPlate(vs, true)).toBe('VD 2');
    expect(firstPlate([vs[0]!], true)).toBe('');
    expect(asksPlate({ type: 'motorbike', declaredFields: [] } as unknown as Offer)).toBe(true);
  });

  it('adds or replaces the motorbike from the plate typed, never the car', () => {
    const e = { vehicles: [{ plate: 'VD 1', kind: 'car' as const }, { plate: 'VD 2', kind: 'motorbike' as const }] };
    expect(motorbikePlate(e, undefined)).toEqual({ plate: 'VD 2' });
    expect(motorbikePlate({ vehicles: [e.vehicles[0]!] }, undefined)).toBe('noMotorbike');
    expect(motorbikePlate(e, 'vd 1')).toBe('isCar');
    expect(motorbikePlate(e, 'nope')).toBe('notAPlate');
    expect(motorbikePlate(e, 'vd 9')).toEqual({ plate: 'VD 9', vehicles: [e.vehicles[0], { plate: 'VD 9', kind: 'motorbike' }] });
  });

  it('keeps a car row while a request is decided', () => {
    expect(vehiclesMissing([{ ...emptyRow('motorbike'), plate: 'VD 2' }], true)).toContain('m.veh.miss.keepCar');
    expect(vehiclesMissing([{ ...emptyRow('car'), plate: 'VD 1' }], true)).toEqual([]);
  });

  it('moves the gate plate to the car, never the motorbike', () => {
    const g = { id: 'G', employeeId: 'E', kind: 'permit', from: '2026-01-01', to: '2026-12-31', plate: 'VD 1' } as unknown as Grant;
    const out = plateChangesAfter([g], 'E', [{ plate: 'VD 2', kind: 'motorbike' }, { plate: 'VD 3', kind: 'car' }], '2026-12-10');
    expect(out.map((x) => x.plate)).toEqual(['VD 3']);
    expect(plateChangesAfter([g], 'E', [{ plate: 'VD 2', kind: 'motorbike' }], '2026-12-10')).toEqual([]);
  });
});
