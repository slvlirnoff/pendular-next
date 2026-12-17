import { describe, expect, it } from 'vitest';
import type { CataloguePlace } from '../src/api';
import { fromPlace, PICKED } from '../src/ridePlace';

const ps: CataloguePlace[] = [
  { id: 'andermatt-station', zone: 'gotthard', name: 'Andermatt', stop: '8505165', coord: [8.5947, 46.6366] },
  { id: 'hospental', zone: 'gotthard', name: 'Hospental', stop: '8505164', coord: [8.5694, 46.6191] },
];

describe('fromPlace (/ride from Paths)', () => {
  it('takes a list stop by its very name even when Paths places it more than 150 m away', () => {
    // Paths' Hospental stop was ~250 m from the list's point: it used to come back as a second "Hospental".
    const r = fromPlace(ps, '46.62108,8.57096', 'Hospental');
    expect(r.picked).toBeUndefined();
    expect(r.hit?.id).toBe('hospental');
  });

  it('keeps a place picked on the map away from the list, under its name', () => {
    const r = fromPlace(ps, '46.6245,8.5690', 'Hofacher, Hospental');
    expect(r.picked).toMatchObject({ id: PICKED, name: 'Hofacher, Hospental' });
    expect(r.hit?.id).toBe(PICKED);
  });

  it('snaps a picked place close to a list place, and ignores a same name far away', () => {
    expect(fromPlace(ps, '46.6370,8.5950', 'Care home, Andermatt').hit?.id).toBe('andermatt-station');
    const far = fromPlace(ps, '46.70,8.70', 'Hospental');
    expect(far.picked?.id).toBe(PICKED);
  });

  it('a name alone, or nothing usable', () => {
    expect(fromPlace(ps, null, 'Andermatt').hit?.id).toBe('andermatt-station');
    expect(fromPlace(ps, '8505164', null).hit?.id).toBe('hospental');
  });
});
