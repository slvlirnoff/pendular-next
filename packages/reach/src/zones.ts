import { loadNetworks, type Networks } from '../../engine/src/fares/networks.js';
import { loadNova, type NovaData } from '../../engine/src/fares/nova.js';
import { gtfsStationNumber, zonalPassPlans } from '../../engine/src/fares/segmentTags.js';
import { zoneGraph, type ZoneGraph } from '../../engine/src/fares/zonePaths.js';

/** The fare zones around one site: how many zones a pass from a stop to the site needs. */
export interface SiteZoning {
  /** The fare network of the site ("mobilis") and its name ("Mobilis"). */
  network: string;
  label: string;
  /** Zones of a pass that stays at the site. */
  site: number;
  /** Adult yearly pass, second class, by number of zones (index); null where the tariff has none. */
  yearly: (number | null)[];
  /** Zones of the smallest pass between this stop and the site; 0 when the stop is outside the network. */
  zonesFor(stopId: string): number;
  /**
   * The fare zone a stop is in, as an index into `names` ("15", or "11/12" for a stop in two
   * zones sold together); 0 when the stop is outside the network. Names grow as stops are asked.
   */
  zoneOf(stopId: string): number;
  /** Zone of the site's own stop, an index into `names`. */
  siteZone: number;
  /** The names of the zones met, by index; index 0 is "outside the network" (""). */
  names: string[];
}

export interface Zoning {
  /**
   * `stopIds`: the stops at the site, nearest first. Every fare network with zones at the nearest
   * of them that has any: a site on the edge of two networks (Lucens: Mobilis and Frimobil) is
   * in both, and a pass from the west is one of the first, from the east one of the second.
   * Empty when the site is in no fare network with zones.
   */
  forSite(stopIds: string[]): SiteZoning[];
}

/** Station number of a stop as the timetable names it ("ch_Parentch:1:sloid:10575"). */
const station = (stopId: string): number | null => gtfsStationNumber(stopId.replace(/^[A-Za-z0-9]+_/, ''));

/**
 * From every zone of the network, the fewest zones a pass to one of `from` needs: the cheapest
 * way through neighbouring zones, counted as the price counts (zones sold together, zone
 * factors). It is the smallest pass, not the zones of the fastest connection: a fast train can
 * cross more zones than a slower way round.
 */
export function zoneCounts(graph: ZoneGraph, from: number[]): Map<number, number> {
  const best = new Map<number, number>();
  const open: { zone: number; set: number[]; cost: number }[] = [];
  for (const z of from) open.push({ zone: z, set: [z], cost: graph.count([z]) });
  while (open.length > 0) {
    let at = 0;
    for (let i = 1; i < open.length; i++) if (open[i]!.cost < open[at]!.cost) at = i;
    const cur = open.splice(at, 1)[0]!;
    if (best.has(cur.zone)) continue;
    best.set(cur.zone, cur.cost);
    for (const s of graph.steps.get(cur.zone) ?? []) {
      if (best.has(s.to)) continue;
      const set = [...new Set([...cur.set, s.to, ...s.via])];
      open.push({ zone: s.to, set, cost: graph.count(set) });
    }
  }
  return best;
}

export function createZoning(nova: NovaData, networks: Networks): Zoning {
  const plans = zonalPassPlans(nova, networks);
  return {
    forSite(stopIds) {
      const numbers = stopIds.map(station).filter((n): n is number => n !== null);
      // The networks of the site: those that have zones for its nearest stop that has any.
      for (const n of numbers) {
        const found: SiteZoning[] = [];
        for (const [alliance, plan] of plans) {
          const net = networks.get(alliance);
          const graph = zoneGraph(nova, alliance, plan, net);
          const siteZones = graph.zonesOfStop(String(n));
          if (siteZones.length === 0) continue;
          const counts = zoneCounts(graph, siteZones);
          const yearly: (number | null)[] = [null];
          for (let z = 1; z <= 12; z++) yearly.push(net ? net.pass('year', net.paidZones(z, 'pass'), { category: 'adult', travelClass: 2 }) : null);
          const memo = new Map<string, number>();
          // The zones a stop is in, named as the network does: "11/12" for two sold together.
          const names = [''];
          const nameIndex = new Map<string, number>();
          const indexOf = (zones: number[]): number => {
            if (zones.length === 0) return 0;
            const name = [...new Set(zones)].sort((a, b) => a - b).join('/');
            let i = nameIndex.get(name);
            if (i === undefined) {
              i = names.push(name) - 1;
              nameIndex.set(name, i);
            }
            return i;
          };
          const zoneMemo = new Map<string, number>();
          found.push({
            names,
            siteZone: indexOf(siteZones),
            zoneOf(stopId) {
              let v = zoneMemo.get(stopId);
              if (v === undefined) {
                const s = station(stopId);
                v = indexOf(s === null ? [] : graph.zonesOfStop(String(s)));
                zoneMemo.set(stopId, v);
              }
              return v;
            },
            network: alliance,
            label: net?.label ?? alliance,
            site: Math.min(...siteZones.map((z) => counts.get(z)!)),
            yearly,
            zonesFor(stopId) {
              let v = memo.get(stopId);
              if (v === undefined) {
                const s = station(stopId);
                const zones = s === null ? [] : graph.zonesOfStop(String(s));
                v = Math.min(Infinity, ...zones.map((z) => counts.get(z) ?? Infinity));
                if (!Number.isFinite(v)) v = 0;
                memo.set(stopId, v);
              }
              return v;
            },
          });
        }
        if (found.length > 0) return found;
      }
      return [];
    },
  };
}

/** The zoning of the engine's fare data (packages/engine/data/nova, tariffs). */
export const loadZoning = (): Zoning => createZoning(loadNova(), loadNetworks());
