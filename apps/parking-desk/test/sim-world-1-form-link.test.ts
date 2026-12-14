/** Sim world 1 (T-003, Marc): a vehicle form opened from a link does not reopen on every reload. */
import { describe, expect, it } from 'vitest';
import { vehiclePageHash } from '../src/screens/fleet/Vehicles.js';

describe('vehicle form links are one-time', () => {
  it('drops the form part of the address', () => {
    expect(vehiclePageHash('#/fleet-vehicles/FV-0003/off')).toBe('#/fleet-vehicles/FV-0003');
    expect(vehiclePageHash('#/fleet-vehicles/FV-0003/off/DMG-12')).toBe('#/fleet-vehicles/FV-0003');
    expect(vehiclePageHash('#/fleet-vehicles/FV-0003/edit?x=1')).toBe('#/fleet-vehicles/FV-0003?x=1');
  });
  it('leaves the vehicle page and other screens alone', () => {
    expect(vehiclePageHash('#/fleet-vehicles/FV-0003')).toBeNull();
    expect(vehiclePageHash('#/fleet-vehicles')).toBeNull();
    expect(vehiclePageHash('#/fleet/list')).toBeNull();
  });
});
