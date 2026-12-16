/**
 * What the desk's person page needs from one Pareto comparison (POST /api/compare) beyond the
 * fastest option per mode: the zone pass the PT option costs (network, zones, yearly price) and
 * the P+Rail options Pareto found (station, drive, door to door, yearly cost). Used by the live
 * API (live.ts) and the recorder (data/demo/record.ts) so both write the same commute record.
 * Also the fallback for records recorded before these fields: the zone count of the home's
 * hectare in the site's Prism layer (hectares-<site>.json, within its radius only).
 */
import type { CommuteRecord, HectaresFile, ParkRailOption, ParetoZonePass } from './fixtures.js';

/** The parts of a Pareto option read here (the full type is @pareto/engine's CompareResult). */
export interface ParetoOptionLike {
  kind: string;
  durationMin: number;
  cost: { yearly: number; products?: { kind: string; yearly: number; network?: string; zones?: (number | string)[] }[] };
  itinerary: { legs: { mode: string; to: { name: string; lat: number; lon: number }; durationMin: number }[] };
}

/** The zone pass of the fastest PT option: the yearly zone pass product, else any product with zones. */
export function ptPassOf(options: ParetoOptionLike[]): ParetoZonePass | null {
  const pt = options.filter((o) => o.kind === 'transit').sort((a, b) => a.durationMin - b.durationMin)[0];
  const products = pt?.cost.products ?? [];
  const p = products.find((x) => x.kind === 'zonePassYearly' && x.zones?.length) ?? products.find((x) => x.zones?.length);
  if (!p?.zones?.length) return null;
  return { network: p.network ?? '', zones: p.zones.map(String), yearlyChf: Math.round(p.yearly) };
}

/** Up to `max` P+Rail options, one per station, fastest first. */
export function parkRailsOf(options: ParetoOptionLike[], max = 3): ParkRailOption[] {
  const out: ParkRailOption[] = [];
  for (const o of options.filter((x) => x.kind === 'parkRail').sort((a, b) => a.durationMin - b.durationMin)) {
    const drive = o.itinerary.legs.find((l) => l.mode === 'car');
    if (!drive || out.some((x) => x.station === drive.to.name)) continue;
    const zones = o.cost.products?.find((x) => x.kind === 'zonePassYearly' && x.zones?.length)?.zones?.length;
    out.push({ station: drive.to.name, driveMin: drive.durationMin, minutes: o.durationMin, yearlyChf: Math.round(o.cost.yearly), ...(zones ? { zones } : {}), location: { lat: drive.to.lat, lon: drive.to.lon } });
    if (out.length >= max) break;
  }
  return out;
}

/** A site's zone lookups from Prism's layer: by home hectare, and the yearly pass price of each zone count. */
export interface ZoneLookup {
  byHectare: Map<number, { zones: number; passChf: number | null }>;
  /** Yearly pass price (CHF) → zone count, from the same layer (one fare network per site). */
  byPassChf: Map<number, number>;
}

/** The zone lookups of one site's Prism layer; cells without PT are left out. */
export function hectareZones(file: Pick<HectaresFile, 'e' | 'n' | 'zones' | 'passChf'>): ZoneLookup {
  const byHectare = new Map<number, { zones: number; passChf: number | null }>();
  const byPassChf = new Map<number, number>();
  for (let i = 0; i < file.e.length; i++) {
    const z = file.zones[i]!;
    if (!(z > 0)) continue;
    const p = file.passChf[i]!;
    byHectare.set(Math.floor(file.e[i]! / 100) * 100000 + Math.floor(file.n[i]! / 100), { zones: z, passChf: p > 0 ? p : null });
    if (p > 0) byPassChf.set(p, z);
  }
  return { byHectare, byPassChf };
}

/**
 * Zone count (and pass price) of a record, best source first: Pareto's own pass when recorded;
 * else the home's hectare in the site's layer (within its radius); else the PT option's yearly
 * price when it is exactly a zone pass price of that network (Pareto priced a plain zone pass).
 */
export function zonesOfRecord(
  r: Pick<CommuteRecord, 'ptPass' | 'hectare' | 'modes'>,
  lookup?: ZoneLookup,
): { count: number; network?: string; passChf?: number; from: 'pareto' | 'hectare' | 'passPrice' } | null {
  if (r.ptPass?.zones.length) return { count: r.ptPass.zones.length, ...(r.ptPass.network ? { network: r.ptPass.network } : {}), passChf: r.ptPass.yearlyChf, from: 'pareto' };
  const h = r.hectare !== undefined ? lookup?.byHectare.get(r.hectare) : undefined;
  if (h) return { count: h.zones, ...(h.passChf !== null ? { passChf: h.passChf } : {}), from: 'hectare' };
  const chf = r.modes.pt?.yearlyChf;
  const z = chf ? lookup?.byPassChf.get(chf) : undefined;
  return z ? { count: z, passChf: chf!, from: 'passPrice' } : null;
}
