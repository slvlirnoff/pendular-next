import { describe, expect, it } from 'vitest';
import { loadNetworks } from '../../engine/src/fares/networks.js';
import { loadNova } from '../../engine/src/fares/nova.js';
import { zonalPassPlans } from '../../engine/src/fares/segmentTags.js';
import { zoneGraph, zonePaths } from '../../engine/src/fares/zonePaths.js';
import { createZoning, zoneCounts } from '../src/zones.js';

const nova = loadNova();
const networks = loadNetworks();

describe('zones of a site', () => {
  it('finds the network of a stop in Lausanne and counts the zones of a pass to it', () => {
    // Lausanne, César-Roux, as the timetable names it; Lucens and Geneva likewise.
    const [z] = createZoning(nova, networks).forSite(['ch_Parentch:1:sloid:10575']);
    if (!z) throw new Error('no zoning');
    expect(z.network).toBe('mobilis');
    expect(z.label).toBe('Mobilis');
    // Lausanne is zones 11 and 12, sold together.
    expect(z.site).toBe(2);
    expect(z.zonesFor('ch_Parentch:1:sloid:10575')).toBe(2);
    expect(z.zonesFor('ch_ch:1:sloid:4121:0:1')).toBeGreaterThan(4); // Lucens: further out
    expect(z.zonesFor('ch_Parentch:1:sloid:1008')).toBe(0); // Genève: another network
    expect(z.zonesFor('ch_46.5,6.6')).toBe(0);
    expect(z.yearly[2]).toBeGreaterThan(500);
    expect(z.yearly[3]!).toBeGreaterThan(z.yearly[2]!);
  });

  it('counts as the engine does when it lists the zone paths between two places', () => {
    const plan = zonalPassPlans(nova, networks).get('mobilis')!;
    const graph = zoneGraph(nova, 'mobilis', plan, networks.get('mobilis'));
    const from = graph.zonesOfStop('8510575');
    const counts = zoneCounts(graph, from);
    // The engine lists paths within a budget of steps, so far out it can miss the cheapest one
    // (two zones of 141, beyond 11 zones); it never finds a cheaper one.
    let same = 0;
    let lower = 0;
    for (const zone of graph.zones) {
      const paths = zonePaths(graph, from, [zone]);
      if (paths.length === 0) continue;
      const mine = counts.get(zone)!;
      expect(mine).toBeLessThanOrEqual(paths[0]!.count);
      if (mine === paths[0]!.count) same++;
      else {
        lower++;
        expect(mine).toBeGreaterThan(11);
      }
    }
    expect(same).toBeGreaterThan(130);
    expect(lower).toBeLessThan(5);
  });

  it('gives both networks of a site on the edge of two (Lucens: Frimobil and Mobilis)', () => {
    const both = createZoning(nova, networks).forSite(['ch_Parentch:1:sloid:4121']);
    expect(both.map((z) => z.network).sort()).toEqual(['frimobil', 'mobilis']);
    const mobilis = both.find((z) => z.network === 'mobilis')!;
    const frimobil = both.find((z) => z.network === 'frimobil')!;
    // Lausanne is in Mobilis only, Fribourg in Frimobil only.
    expect(mobilis.zonesFor('ch_Parentch:1:sloid:10575')).toBeGreaterThan(2);
    expect(frimobil.zonesFor('ch_Parentch:1:sloid:10575')).toBe(0);
    expect(frimobil.zonesFor('ch_Parentch:1:sloid:4100')).toBeGreaterThan(1);
    expect(mobilis.zonesFor('ch_Parentch:1:sloid:4100')).toBe(0);
  });

  it('answers nothing where no network has zones', () => {
    expect(createZoning(nova, networks).forSite(['ch_Parentch:1:sloid:99999', 'x'])).toEqual([]);
  });
});
