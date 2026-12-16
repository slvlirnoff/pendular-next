import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import type { FleetBooking } from '@pareto/parking';
import { Tool } from '../src/api.js';
import { buildWorld } from '../src/model.js';
import { runWorld } from '../src/run.js';
import { stream } from '../src/rng.js';

describe('world engine (W0-W3)', () => {
  it('draws the same numbers for the same key, whatever the order', () => {
    const a = stream(7, 'E-0001', '2026-12-10', 'mode').next();
    stream(7, 'other').next();
    expect(stream(7, 'E-0001', '2026-12-10', 'mode').next()).toBe(a);
    expect(stream(8, 'E-0001', '2026-12-10', 'mode').next()).not.toBe(a);
  });

  it('lives three working days through the API: commutes, desk, trips, round published', async () => {
    const fx = loadFixtures();
    const tool = await Tool.open(fx);
    expect((await tool.call('POST', '/api/demo/scenario', 'desk-mobility', { name: 'open-round-2027' })).status).toBe(200);
    const w = buildWorld(fx, 7, { from: '2026-12-14', to: '2026-12-16' });
    // Ines's HR file lacks what she knows: the world keeps her real address.
    expect(w.people.get('E-0044')?.home.truthDiffers).toBe(true);
    const days = await runWorld(tool, w, '2026-12-14', '2026-12-16');
    expect(days).toHaveLength(3);
    for (const d of days) {
      expect(d.arrive!.present).toBeGreaterThan(400);
      expect(d.arrive!.byMode.car).toBeGreaterThan(50);
    }
    const calls = tool.log.calls;
    const count = (prefix: string) => Object.entries(calls).filter(([k]) => k.startsWith(prefix)).reduce((s, [, n]) => s + n, 0);
    expect(Object.keys(calls).filter((k) => k.endsWith(' 500'))).toEqual([]);
    expect(count('POST /api/me/releases 200')).toBeGreaterThan(50);
    expect(count('POST /api/me/bookings 200')).toBeGreaterThan(50);
    expect(count('POST /api/me/trips/search 200')).toBeGreaterThan(5);
    expect(days.find((d) => d.date === '2026-12-15')!.ran).toContain('round-yearly-2027-lhq');
    expect(count('POST /api/rounds/round-yearly-2027-lhq/publish 200')).toBe(1);
    // Pool cars come back with more km than they left with.
    for (const b of tool.db.all('fleetBookings') as FleetBooking[]) if (b.returned && b.checkOut) expect(b.returned.odometerKm).toBeGreaterThanOrEqual(b.checkOut.odometerKm);
    expect(tool.log.refusals.length).toBeLessThan(10);
  }, 120_000);
});
