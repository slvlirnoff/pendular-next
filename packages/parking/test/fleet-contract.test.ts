import { describe, expect, it } from 'vitest';
import { travelPolicyOf, TRAVEL_DEFAULTS } from '../src/config.js';
import { licenceValid } from '../src/fleet/licence.js';
import { loadFixtures } from '../src/node/loadFixtures.js';
import { PENDING_ROUTES, ROUTES } from '../src/contract/index.js';

const fx = loadFixtures();

describe('fleet contract (F0)', () => {
  it('fills the travel policy with the tool defaults', () => {
    expect(travelPolicyOf(undefined)).toBe(TRAVEL_DEFAULTS);
    const p = travelPolicyOf({ travel: { ...TRAVEL_DEFAULTS, ownCar: { kmAllowanceChf: 0.6, allowed: 'always' }, categories: [] } });
    expect(p.ownCar.kmAllowanceChf).toBe(0.6);
    expect(p.categories.length).toBeGreaterThan(0);
    expect(p.fleet.bufferMin.ev).toBe(30);
  });

  it('reads a licence as seen and not expired', () => {
    expect(licenceValid({})).toBe(false);
    const licence = { categories: ['B'], seenAt: '2026-01-05T10:00:00+01:00', seenBy: 'desk-mobility', expiresOn: '2026-12-31' };
    expect(licenceValid({ licence }, '2026-12-09')).toBe(true);
    expect(licenceValid({ licence }, '2027-01-04')).toBe(false);
  });

  it('demo fleet: every vehicle has a known category, site and car park; places are unique', () => {
    const f = fx.fleet!;
    expect(f).toBeTruthy();
    const cats = new Set(TRAVEL_DEFAULTS.categories.map((c) => c.id));
    const sites = new Set(fx.company.sites.map((s) => s.id));
    const cps = new Map(fx.company.carParks.map((c) => [c.id, c.siteId]));
    for (const v of f.vehicles) {
      expect(cats.has(v.categoryId), v.id).toBe(true);
      expect(sites.has(v.siteId), v.id).toBe(true);
      expect(cps.get(v.carParkId), v.id).toBe(v.siteId);
    }
    expect(f.vehicles.filter((v) => v.kind === 'van')).toHaveLength(2);
    expect(f.vehicles.filter((v) => v.kind === 'ebike' || v.kind === 'cargoBike')).toHaveLength(6);
    expect(new Set(f.places.map((p) => p.id)).size).toBe(f.places.length);
  });

  // F5 landed the fleet desk routes (all but GET /api/fleet/bookings/:id, which F6's view builder fills).
  const ROUTES_F5 = Object.fromEntries(ROUTES.filter((r) => r.path.startsWith('/api/fleet/') && r.key !== 'GET /api/fleet/bookings/:id').map((r) => [r.key, 1]));
  it('every fleet route has landed (F5-F8)', () => {
    const fleet = ROUTES.filter((r) => /\/api\/(fleet|travel|places|me\/(trips|fleet-bookings|claims|pt-pass|places))|reports\/fleet|scope3-cat6/.test(r.path));
    // Run 3 (Marc): PUT /api/fleet/damage/:id corrects an open damage report.
    // 13 Dec: PUT /api/places/:id (Business trips › Places).
    // 14 Dec: POST /api/fleet/bookings/:id/check (return check).
    expect(fleet.length).toBe(53);
    const landed = new Set<string>([
      'POST /api/travel/policy/preview',
      ...Object.keys(ROUTES_F5),
      // F8 fleet report and Scope 3 category 6.
      'GET /api/reports/fleet', 'GET /api/exports/scope3-cat6.xlsx',
      // Fleet screens (11 Dec): the Fleet screen's header.
      'GET /api/fleet/overview',
      // Cyprien 14 Dec: the fleet manager's return check.
      'POST /api/fleet/bookings/:id/check',
      // B7 Y10: driving licences.
      'GET /api/fleet/licences', 'PUT /api/fleet/licences/:employeeId', 'DELETE /api/fleet/licences/:employeeId',
      'GET /api/me/claims', 'POST /api/me/claims', 'POST /api/me/claims/:id/answer', 'PUT /api/me/pt-pass', 'GET /api/travel/inbox', 'GET /api/travel/claims', 'POST /api/travel/claims/:id/decide', 'GET /api/travel/trips', 'GET /api/travel/trips/:id', 'POST /api/travel/trips/:id/decide',
      // F6 trips and bookings, and the desk's view of one booking (same builder).
      ...['GET /api/places', 'POST /api/places', 'PUT /api/places/:id', 'POST /api/me/places', 'POST /api/me/trips/search', 'GET /api/me/trips', 'GET /api/me/trips/:id', 'GET /api/me/trips/:id/fleet', 'POST /api/me/trips/:id/choose', 'DELETE /api/me/trips/:id', 'GET /api/me/fleet-bookings', 'GET /api/me/fleet-bookings/:id', 'POST /api/me/fleet-bookings/:id/checkout', 'POST /api/me/fleet-bookings/:id/return', 'POST /api/me/fleet-bookings/:id/damage', 'PUT /api/me/fleet-bookings/:id', 'DELETE /api/me/fleet-bookings/:id', 'GET /api/fleet/bookings/:id'],
    ]);
    for (const r of fleet) expect(landed.has(r.key), r.key).toBe(true);
    for (const k of landed) expect(PENDING_ROUTES[k as keyof typeof PENDING_ROUTES]).toBeUndefined();
  });
});
