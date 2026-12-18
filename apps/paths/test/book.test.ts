import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Trip, TripLeg } from '@pareto/paths/types';

const leg = (mode: TripLeg['mode'], zone = 'odv_31'): TripLeg => ({
  mode,
  ...(mode === 'walk' ? {} : { line: { name: 'X' } }),
  ...(mode === 'onDemand' ? { onDemand: { zone } as unknown as TripLeg['onDemand'] } : {}),
  from: { name: 'A', lat: 46.5, lon: 6.6 },
  to: { name: 'B', lat: 46.5, lon: 6.6 },
  departure: '2026-12-19T09:00:00Z',
  arrival: '2026-12-19T10:00:00Z',
  scheduledDeparture: '2026-12-19T09:00:00Z',
  scheduledArrival: '2026-12-19T10:00:00Z',
  realTime: false,
  durationMin: 60,
  distanceM: 0,
});
const trip = (...modes: TripLeg['mode'][]) => ({ id: 't', legs: modes.map((m) => leg(m)) }) as unknown as Trip;

/** book.ts reads the shop from the build's settings when it loads: load it again for each. */
async function load(plaza: string) {
  vi.resetModules();
  vi.stubEnv('VITE_PATHS_PLAZA_URL', plaza);
  return import('../src/lib/book.js');
}
afterEach(() => vi.unstubAllEnvs());

const other = (...modes: TripLeg['mode'][]) => ({ id: 't', legs: modes.map((m) => leg(m, 'odv_12')) }) as unknown as Trip;

describe('what Plaza sells from Paths', () => {
  it('books all public transport, and its own shuttles with it', async () => {
    const { shopSells } = await load('https://plaza.example');
    expect(shopSells(trip('walk', 'rail', 'walk', 'rail'))).toBe('all');
    expect(shopSells(trip('bus', 'walk', 'rail'))).toBe('all');
    expect(shopSells(trip('tram'))).toBe('all');
    expect(shopSells(trip('rail', 'boat', 'cableway'))).toBe('all');
    expect(shopSells(trip('rail', 'walk', 'onDemand'))).toBe('all');
    expect(shopSells(trip('bus', 'onDemand'))).toBe('all');
  });

  it('books the public transport without a shuttle of another zone', async () => {
    const { shopSells, bookLink } = await load('https://plaza.example');
    expect(shopSells(other('rail', 'walk', 'onDemand'))).toBe('transit');
    expect(shopSells(other('onDemand', 'bus', 'rail'))).toBe('transit');
    expect(shopSells(other('onDemand'))).toBeNull();
    const link = bookLink(other('onDemand', 'walk', 'bus', 'rail'), 'en', { adults: 1, children: [] });
    expect(link?.label).toBe('p.trip.bookTransit');
    const payload = JSON.parse(Buffer.from(new URL(link!.href, 'https://plaza.example').searchParams.get('payload')!, 'base64url').toString());
    expect(payload.legs.map((l: { mode?: string }) => l.mode ?? 'pt')).toEqual(['pt', 'pt']);
  });

  it('offers Plaza rides only in its own zones', async () => {
    const { shopRides } = await load('https://plaza.example');
    expect(shopRides('odv_31')).toBe(true);
    expect(shopRides('odv_32')).toBe(false);
    expect((await load('')).shopRides('odv_32')).toBe(true);
  });

  it("hides the operator's booking page only where Plaza sells the rides", async () => {
    const { shopSellsZone } = await load('https://plaza.example');
    expect(shopSellsZone('odv_31')).toBe(true);
    expect(shopSellsZone('odv_32')).toBe(false);
    expect((await load('')).shopSellsZone('odv_31')).toBe(false);
  });

  it('leaves Paths on its own selling any trip through its ticket shop', async () => {
    const { shopSells } = await load('');
    expect(shopSells(other('rail', 'onDemand'))).toBe('all');
  });
});
