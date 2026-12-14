/** Sim world 1 (T-001, Marc): a service past its km reads "overdue by 10'767 km", not "in -10'767 km". */
import { describe, expect, it } from 'vitest';
import type { FleetOverview } from '@pareto/parking/contract';
import { marksOf } from '../src/screens/fleet/FleetParts.js';
import { DICTS } from '../src/i18n.js';

const fr = DICTS.fr as Record<string, string>;
const t = (k: string, p: Record<string, string | number> = {}) => (fr[k] ?? k).replace(/\{(\w+)\}/g, (_, n: string) => String(p[n] ?? ''));
const overview = (inKm: number) => ({ needsYou: [{ id: 'due-FV-0001-service', vehicleId: 'FV-0001', kind: 'due', due: 'service', inKm, by: 'km' }] }) as unknown as FleetOverview;

describe('fleet service due by km', () => {
  it('says overdue when the odometer is past the service km', () => {
    expect(marksOf(overview(-10767), t, 'fr')['FV-0001']!.due).toBe(`Service en retard de ${(10767).toLocaleString('de-CH')} km`);
  });
  it('keeps "in … km" while the service is ahead', () => {
    expect(marksOf(overview(800), t, 'fr')['FV-0001']!.due).toBe('Service dans 800 km');
  });
});
