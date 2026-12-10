/** Plan a trip, feedback 10 Dec: the destination search asks Paths (MOTIS) as you type. */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { estimateBusinessTrip } from '@pareto/parking/contract';
import { createApp } from '../src/app.js';
import { suggestionOf } from '../src/live.js';

const fx = loadFixtures();

describe('Place search from Paths', () => {
  it('maps Paths places: a stop keeps what calls there, an address its postcode and town', () => {
    expect(suggestionOf({ name: 'Lucens', detail: 'Lucens', kind: 'stop', lat: 46.7, lon: 6.84, modes: ['rail', 'bus'] })).toEqual({ label: 'Lucens', town: 'Lucens', location: { lat: 46.7, lon: 6.84 }, kind: 'stop', detail: 'Lucens', modes: ['rail', 'bus'] });
    expect(suggestionOf({ name: 'Rue des Greniers 2', detail: '1522 Lucens', kind: 'address', lat: 46.71, lon: 6.84 })).toMatchObject({ label: 'Rue des Greniers 2, 1522 Lucens', town: 'Lucens', kind: 'address' });
    expect(suggestionOf({ name: 'Café de la Gare', detail: 'Place de la Gare, 1003 Lausanne', kind: 'place', lat: 46.52, lon: 6.63 }).town).toBe('Lausanne');
  });

  it('GET /api/places gives company places first, then what Paths suggests, near the point asked', async () => {
    const asked: unknown[] = [];
    const app = createApp(fx, {
      placeSuggest: async (q, near, lang) => {
        asked.push([q, near, lang]);
        return [suggestionOf({ name: 'Yverdon-les-Bains', detail: 'Yverdon-les-Bains', kind: 'stop', lat: 46.78, lon: 6.64, modes: ['rail'] })];
      },
    });
    const res = await app.request('/api/places?q=yverdon&near=46.52,6.63&lang=de', { headers: { 'X-Demo-User': 'E-0001' } });
    const hits = (await res.json()) as any[];
    const places = hits.filter((h) => h.place);
    expect(places.some((h) => h.place.id === 'PL-yverdon-atelier-nord')).toBe(true);
    expect(hits.slice(0, places.length).every((h) => h.place)).toBe(true);
    expect(hits.at(-1).address).toMatchObject({ label: 'Yverdon-les-Bains', kind: 'stop' });
    expect(asked).toEqual([['yverdon', { lat: 46.52, lon: 6.63 }, 'de']]);
    // No point asked: near the person's site.
    await app.request('/api/places?q=gare', { headers: { 'X-Demo-User': 'E-0001' } });
    const site = fx.company.sites.find((x) => x.id === fx.employees.employees.find((e) => e.id === 'E-0001')!.siteId)!;
    expect(asked[1]).toEqual(['gare', site.location, undefined]);
  });

  it('Paths not reachable: the geocoder answers instead', async () => {
    const app = createApp(fx, {
      placeSuggest: async () => {
        throw new Error('down');
      },
    });
    const res = await app.request('/api/places?q=yverdon', { headers: { 'X-Demo-User': 'E-0001' } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any[]).some((h) => h.place?.id === 'PL-yverdon-atelier-nord')).toBe(true);
  });

  it('trips for work ask the live Paths when it is configured (it was not passed to the service before)', async () => {
    const asked: string[] = [];
    const app = createApp(fx, {
      businessTrips: async (q) => {
        asked.push(q.to.label);
        return estimateBusinessTrip(q);
      },
    });
    const res = await app.request('/api/me/trips/search', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Demo-User': 'E-0001' }, body: JSON.stringify({ to: { label: 'Rue des Greniers 2, 1522 Lucens', location: { lat: 46.709, lon: 6.839 } }, date: '2026-12-17', arriveBy: '10:00', returnAt: '15:30' }) });
    const v = (await res.json()) as any;
    expect(res.status, JSON.stringify(v)).toBe(200);
    expect(asked).toEqual(['Rue des Greniers 2, 1522 Lucens']);
    expect(v.source).toBe('live');
    expect((v.hints ?? []).some((h: any) => h.key === 'travel.hint.estimate')).toBe(false);
  });

  it('a connection Paths did not price: the reference still covers there and back', async () => {
    const search = async (drop: 'none' | 'pick' | 'allBack' | 'noBack', pick: string[] = []) => {
      const app = createApp(fx, {
        businessTrips: async (q) => {
          const f = estimateBusinessTrip(q);
          const fares = { ...f.fares };
          const backIds = (f.back?.trips ?? []).map((t) => t.id);
          if (drop === 'allBack') for (const id of backIds) delete fares[id];
          if (drop === 'pick') for (const id of pick) delete fares[id];
          if (drop === 'noBack') { const { back: _b, ...rest } = f; return { ...rest, fares }; }
          return { ...f, fares };
        },
      });
      const res = await app.request('/api/me/trips/search', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Demo-User': 'E-0001' }, body: JSON.stringify({ to: { placeId: 'PL-yverdon-atelier-nord' }, date: '2026-12-17', arriveBy: '10:00', returnAt: '15:30' }) });
      const v = (await res.json()) as any;
      return v.options.find((o: any) => o.mode === 'pt');
    };
    const full = await search('none');
    expect(full.reference.ways).toHaveLength(2);
    const picks = [full.ptTripIds.out, full.ptTripIds.back];
    expect(picks.every(Boolean)).toBe(true);
    for (const drop of ['pick', 'allBack', 'noBack'] as const) {
      const pt = await search(drop, picks);
      expect(pt.reference.ways, drop).toHaveLength(2);
      expect(pt.costChf, drop).toBeCloseTo(full.costChf, 1);
    }
  });
});
