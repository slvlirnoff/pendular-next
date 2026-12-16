/** Licence check at pick-up (Cyprien 14 Dec 2026): who must show a licence, by when, and what closes. */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '../../src/node/loadFixtures.js';
import { companyConfigOf, travelPolicyOf, travelPolicyProblems } from '../../src/config.js';
import { addMonths, coversCategory, licenceCheckDue, licenceCheckProblem, licenceDeadline, licenceNeededOf, licenceNoShowsDue } from '../../src/fleet/licence.js';
import type { DrivingLicence, FleetBooking, FleetVehicle } from '../../src/types.js';

const fx = loadFixtures();
const config = companyConfigOf(fx.company.company);
const car = { kind: 'ev', siteId: 'lausanne-hq' } as Pick<FleetVehicle, 'kind' | 'siteId' | 'licenceNeeded'>;
const lic = (seenAt: string, extra: Partial<DrivingLicence> = {}) => ({ licence: { categories: ['B'], seenAt: `${seenAt}T10:00:00+01:00`, seenBy: 'desk-fleet', ...extra } });
const booking = (from: string, to = from.replace('T09', 'T17')): Pick<FleetBooking, 'from' | 'to'> => ({ from, to });
const NOW = '2026-12-09T07:30:00+01:00';

describe('licence check at pick-up', () => {
  it('needs B for cars and vans, nothing for bikes, the vehicle setting when there is one', () => {
    expect(licenceNeededOf({ kind: 'van' })).toBe('B');
    expect(licenceNeededOf({ kind: 'ebike' })).toBeNull();
    expect(licenceNeededOf({ kind: 'van', licenceNeeded: 'c1' })).toBe('C1');
    expect(coversCategory(['BE'], 'B')).toBe(true);
    expect(coversCategory(['B'], 'C1')).toBe(false);
  });

  it('counts a licence seen within 12 months of the drive, not ended, of the right category', () => {
    expect(licenceCheckProblem(undefined, 'B', '2026-12-17', 12)).toBe('none');
    expect(licenceCheckProblem(lic('2026-03-03'), 'B', '2026-12-17', 12)).toBeNull();
    expect(licenceCheckProblem(lic('2025-12-17'), 'B', '2026-12-17', 12)).toBeNull();
    expect(licenceCheckProblem(lic('2025-12-16'), 'B', '2026-12-17', 12)).toBe('recheck');
    expect(licenceCheckProblem(lic('2026-03-03', { expiresOn: '2026-12-16' }), 'B', '2026-12-17', 12)).toBe('expired');
    expect(licenceCheckProblem(lic('2026-03-03'), 'C1', '2026-12-17', 12)).toBe('category');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-12-17', -12)).toBe('2025-12-17');
  });

  it('asks for it the working day before at 17:00, skipping the weekend; after that, before pick-up', () => {
    // Thu 17 Dec -> Wed 16 Dec 17:00; Mon 14 Dec -> Fri 11 Dec 17:00.
    expect(licenceDeadline('2026-12-17T09:00:00+01:00', config, 'lausanne-hq')).toBe('2026-12-16T17:00:00+01:00');
    expect(licenceDeadline('2026-12-14T09:00:00+01:00', config, 'lausanne-hq')).toBe('2026-12-11T17:00:00+01:00');
    const due = licenceCheckDue(undefined, car, booking('2026-12-14T09:00:00+01:00'), config, NOW)!;
    expect(due).toMatchObject({ reason: 'none', need: 'B', dueBy: '2026-12-11T17:00:00+01:00', late: false });
    // Booked on Fri 11 Dec at 18:00 for Monday: "before pick-up".
    const late = licenceCheckDue(undefined, car, booking('2026-12-14T09:00:00+01:00'), config, '2026-12-11T18:00:00+01:00')!;
    expect(late).toMatchObject({ late: true, dueBy: '2026-12-14T09:00:00+01:00' });
    expect(licenceCheckDue(lic('2026-06-01'), car, booking('2026-12-14T09:00:00+01:00'), config, NOW)).toBeNull();
    expect(licenceCheckDue(undefined, { kind: 'ebike', siteId: 'lausanne-hq' }, booking('2026-12-14T09:00:00+01:00'), config, NOW)).toBeNull();
  });

  it('follows the company setting, which the travel policy check validates', () => {
    const custom = { ...config, travel: { ...travelPolicyOf(config), fleet: { ...travelPolicyOf(config).fleet, licenceCheck: { recheckMonths: 6, deadline: { workingDaysBefore: 2, at: '12:00' } } } } };
    expect(licenceDeadline('2026-12-17T09:00:00+01:00', custom, 'lausanne-hq')).toBe('2026-12-15T12:00:00+01:00');
    expect(licenceCheckDue(lic('2026-05-01'), car, booking('2026-12-17T09:00:00+01:00'), custom, NOW)?.reason).toBe('recheck');
    expect(travelPolicyProblems(custom.travel)).toEqual([]);
    expect(travelPolicyProblems({ ...custom.travel, fleet: { ...custom.travel.fleet, licenceCheck: { recheckMonths: 0, deadline: { workingDaysBefore: 1, at: '25:00' } } } }).join()).toContain('licenceCheck');
  });

  it('closes a booking as a no-show once the key window (45 min) has ended without the licence seen', () => {
    const b = { id: 'FB-1', status: 'confirmed', vehicleId: 'FV-01', employeeId: 'E-9', from: '2026-12-14T09:00:00+01:00', to: '2026-12-14T17:00:00+01:00' } as FleetBooking;
    const lookup = { vehicle: () => car as FleetVehicle, employee: () => undefined };
    expect(licenceNoShowsDue([b], lookup, config, '2026-12-14T09:40:00+01:00')).toHaveLength(0);
    expect(licenceNoShowsDue([b], lookup, config, '2026-12-14T09:46:00+01:00')).toHaveLength(1);
    expect(licenceNoShowsDue([b], { ...lookup, employee: () => lic('2026-06-01') }, config, '2026-12-14T09:46:00+01:00')).toHaveLength(0);
  });
});
