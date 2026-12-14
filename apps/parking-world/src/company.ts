/**
 * The company the world runs (demo companies, 14 Dec): which car park each site's staff use, which
 * yearly offer they ask for, and which modules are on. Read once from the fixtures; Demo SA keeps its
 * own extras (contractors, closures, story people), the other demo companies get the generic world.
 */
import type { Fixtures } from '@pareto/parking/fixtures';

export interface CompanyShape {
  id: string;
  /** Demo SA: its contractors, closures, story people and calibrated pools. */
  demoSa: boolean;
  parking: boolean;
  fleet: boolean;
  travel: boolean;
  /** SV9: the company runs the commute survey in the tool. */
  survey: boolean;
  sites: string[];
  mainSite: string;
  /** The car park each site's staff drive to (the biggest one with day or yearly spaces). */
  park: Record<string, string>;
  /** The yearly permit offer of each site. */
  yearly: Record<string, string>;
}

export const shape: CompanyShape = {
  id: 'demo-sa',
  demoSa: true,
  parking: true,
  fleet: true,
  travel: true,
  survey: true,
  sites: ['lausanne-hq', 'renens'],
  mainSite: 'lausanne-hq',
  park: { 'lausanne-hq': 'lhq-garage', renens: 'renens-lot' },
  yearly: { 'lausanne-hq': 'yearly-permit-lhq', renens: 'yearly-permit-renens' },
};

export function useCompany(fx: Pick<Fixtures, 'company'>): CompanyShape {
  const c = fx.company;
  const modules = (c.company.config as { modules?: Record<string, boolean> } | undefined)?.modules ?? {};
  const on = (k: string) => modules[k] !== false;
  const park: Record<string, string> = {};
  for (const s of c.sites) {
    const parks = c.carParks
      .filter((cp) => cp.siteId === s.id)
      .map((cp) => ({ cp, spaces: c.pools.filter((p) => p.carParkId === cp.id && (p.purpose === 'occasional' || p.purpose === 'yearly')).reduce((a, p) => a + p.spaces, 0) }))
      .sort((a, b) => b.spaces - a.spaces || (a.cp.kind === 'owned' ? -1 : 1));
    if (parks[0]) park[s.id] = parks[0].cp.id;
  }
  const yearly: Record<string, string> = {};
  for (const o of c.offers) if (o.type === 'yearlyPermit' && o.active) for (const id of o.siteIds) yearly[id] ??= o.id;
  const parking = on('parking');
  Object.assign(shape, {
    id: c.company.id,
    demoSa: c.company.id === 'demo-sa',
    parking,
    fleet: on('fleet'),
    travel: on('travelExpense'),
    survey: on('survey'),
    sites: c.sites.map((s) => s.id),
    mainSite: c.company.config?.defaultSiteId ?? c.sites[0]?.id ?? '',
    park,
    yearly,
  } satisfies CompanyShape);
  return shape;
}

/** The car park a person of this site drives to. */
export const parkFor = (siteId: string): string => shape.park[siteId] ?? shape.park[shape.mainSite] ?? Object.values(shape.park)[0] ?? '';
/** The yearly permit offer of a site. */
export const yearlyOfferFor = (siteId: string): string => shape.yearly[siteId] ?? shape.yearly[shape.mainSite] ?? '';
