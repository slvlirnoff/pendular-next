import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Trip, TripLeg } from '@pareto/paths/types';

const LAUSANNE = { lat: 46.5168, lon: 6.6291 };
const leg = (mode: TripLeg['mode'], zone = 'odv_31', at: { lat: number; lon: number } = LAUSANNE): TripLeg => ({
  mode,
  ...(mode === 'walk' ? {} : { line: { name: 'X' } }),
  ...(mode === 'onDemand' ? { onDemand: { zone } as unknown as TripLeg['onDemand'] } : {}),
  from: { name: 'A', ...at },
  to: { name: 'B', ...at },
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
  it('books trains, and its own shuttles with whatever goes with them', async () => {
    const { shopSells } = await load('https://plaza.example');
    expect(shopSells(trip('walk', 'rail', 'walk', 'rail'))).toBe('all');
    expect(shopSells(trip('rail', 'walk', 'onDemand'))).toBe('all');
    expect(shopSells(trip('bus', 'onDemand'))).toBe('all');
  });

  it('elsewhere has no Book button for a trip with a bus, a tram, a boat or a cable car', async () => {
    const { shopSells } = await load('https://plaza.example');
    expect(shopSells(trip('rail', 'walk', 'bus'))).toBeNull();
    expect(shopSells(trip('tram'))).toBeNull();
    expect(shopSells(trip('rail', 'cableway'))).toBeNull();
  });

  it('sells the train alone beside a shuttle of another zone', async () => {
    const { shopSells, bookLink } = await load('https://plaza.example');
    expect(shopSells(other('rail', 'walk', 'onDemand'))).toBe('trains');
    expect(shopSells(other('bus', 'onDemand'))).toBeNull();
    expect(shopSells(other('onDemand'))).toBeNull();
    const link = bookLink(other('rail', 'walk', 'onDemand'), 'en', { adults: 1, children: [] });
    expect(link?.label).toBe('p.trip.bookTrain');
    const payload = JSON.parse(Buffer.from(new URL(link!.href, 'https://plaza.example').searchParams.get('payload')!, 'base64url').toString());
    expect(payload.legs.map((l: { mode?: string }) => l.mode ?? 'pt')).toEqual(['pt']);
  });

  it('sells all public transport for a trip that starts or ends in the Gotthard region', async () => {
    const { shopSells } = await load('https://plaza.example');
    const goeschenen = { lat: 46.6676, lon: 8.5878 };
    const altdorf = { lat: 46.8804, lon: 8.6442 };
    const g = (from: typeof altdorf, to: typeof altdorf, ...modes: TripLeg['mode'][]) =>
      ({ id: 't', legs: modes.map((m, i) => ({ ...leg(m), from: { name: 'A', ...(i === 0 ? from : LAUSANNE) }, to: { name: 'B', ...(i === modes.length - 1 ? to : LAUSANNE) } })) }) as unknown as Trip;
    expect(shopSells(g(goeschenen, altdorf, 'rail', 'walk', 'bus'))).toBe('all');
    expect(shopSells(g(altdorf, goeschenen, 'bus'))).toBe('all');
    // Altdorf alone is 13 km north of the region: trains only there.
    expect(shopSells(g(altdorf, altdorf, 'bus'))).toBeNull();
  });

  it('offers Plaza rides only in its own zones', async () => {
    const { shopRides } = await load('https://plaza.example');
    expect(shopRides('odv_31')).toBe(true);
    expect(shopRides('odv_32')).toBe(false);
    expect((await load('')).shopRides('odv_32')).toBe(true);
  });

  it('leaves Paths on its own selling any trip through its ticket shop', async () => {
    const { shopSells } = await load('');
    expect(shopSells(trip('rail', 'bus'))).toBe('all');
  });
});
