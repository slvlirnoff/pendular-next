import { describe, expect, it } from 'vitest';
import { TRAVEL_DEFAULTS } from '../../src/config.js';
import { clashesOf, type FleetState } from '../../src/fleet/index.js';
import { loadFixtures } from '../../src/node/loadFixtures.js';

const fx = loadFixtures();
const f = fx.fleet!;

describe('demo fleet history (F1)', () => {
  it('8 cars, 2 vans and 6 bikes; cars and vans hold a fleet pool space of their car park', () => {
    const cars = f.vehicles.filter((v) => v.kind === 'car' || v.kind === 'ev');
    expect(cars).toHaveLength(8);
    expect(f.vehicles.filter((v) => v.kind === 'van')).toHaveLength(2);
    expect(f.vehicles.filter((v) => v.kind === 'ebike' || v.kind === 'cargoBike')).toHaveLength(6);
    for (const v of f.vehicles.filter((x) => x.poolId)) {
      const pool = fx.company.pools.find((p) => p.id === v.poolId)!;
      expect(pool.purpose).toBe('fleet');
      expect(pool.carParkId).toBe(v.carParkId);
      expect(pool.namedSpaces).toContain(v.space);
    }
  });

  it('no two live bookings of a vehicle overlap, buffers included, and none falls in an applied block', () => {
    const live = f.bookings.filter((b) => b.status !== 'cancelled' && b.status !== 'noShow');
    for (const b of live) {
      const s: FleetState = { vehicles: f.vehicles, bookings: live, blocks: f.blocks, policy: TRAVEL_DEFAULTS };
      const v = f.vehicles.find((x) => x.id === b.vehicleId)!;
      expect(clashesOf(v, { from: b.from, to: b.returned?.at ?? b.to }, s, { bookingId: b.id }), b.id).toEqual([]);
    }
  });

  it('a booking made from a trip is created when the fleet vehicle was chosen on it (sim T-003)', () => {
    const trips = new Map(f.trips.map((t) => [t.id, t]));
    for (const b of f.bookings) {
      const t = b.tripId ? trips.get(b.tripId) : undefined;
      if (!t?.chosen || b.madeBy) continue;
      expect(b.createdAt, b.id).toBe(t.chosen.at);
      expect(t.createdAt <= b.createdAt, b.id).toBe(true);
    }
  });

  it('tells the persona stories', () => {
    const ines = f.bookings.find((b) => b.employeeId === 'E-0001' && b.from.startsWith('2026-12-17'))!;
    expect(ines).toMatchObject({ vehicleId: 'FV-01', status: 'confirmed', reason: { kind: 'equipment' } });
    expect(f.trips.find((t) => t.id === ines.tripId)?.to.placeId).toBe('PL-yverdon-atelier-nord');
    const lea = f.claims.find((c) => c.employeeId === 'E-0002')!;
    expect(lea).toMatchObject({ status: 'sent', stops: ['fullFareNoHalfFare'] });
    // Léa's full fare, the 1st class to Geneva, and Ines's Morges ticket the desk asked about (10 Dec).
    expect(f.claims.filter((c) => c.status === 'sent')).toHaveLength(3);
    expect(f.claims.find((c) => c.employeeId === 'E-0001' && c.questions?.length)?.questions?.[0]?.answer).toBeUndefined();
    expect(f.trips.filter((t) => t.approval === 'pending')).toHaveLength(1);
    const zoe = f.blocks.find((b) => b.vehicleId === 'FV-02' && b.reason === 'service')!;
    expect(zoe.status).toBe('applied');
    expect(f.bookings.some((b) => b.moved?.some((m) => m.blockId === zoe.id))).toBe(true);
    expect(f.damage.filter((d) => d.status === 'open')).toHaveLength(2);
    expect(f.bookings.some((b) => b.employeeId === 'E-0007' && b.vehicleId === 'FV-15')).toBe(true);
  });

  it('claims: approved ones are paid with a payroll month; every PT claim carries its Paths reference', () => {
    for (const c of f.claims) {
      if (c.status === 'approved' || c.status === 'paid') expect(c.payrollMonth, c.id).toBeTruthy();
      if (c.kind === 'ptTicket') expect(c.reference?.ways.length, c.id).toBeGreaterThan(0);
    }
    expect(f.passes!['E-0002']).toMatchObject({ kind: 'zones', halfFare: false });
  });
});
