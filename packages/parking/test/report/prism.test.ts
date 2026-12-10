import { describe, expect, it } from 'vitest';
import { lv95ToWgs84 } from '@pareto/reach/geo';
import { loadFixtures } from '../../src/node/loadFixtures.js';
import { companyConfigOf } from '../../src/config.js';
import { buildReportData, prismSite } from '../../src/report/index.js';
import { REPORT_SECTIONS, renderReportPdf } from '../../src/report/pdf.js';
import { field } from './prismField.js';

/** The centre of a hectare of the field, in WGS84. */
const home = (x: number, y: number) => {
  const f = field();
  return lv95ToWgs84(f.meta.e0 + (x + 0.5) * 100, f.meta.n0 + (y + 0.5) * 100);
};

describe('H3: site access from Prism', () => {
  it('counts the staff homes on Prism\'s field', () => {
    const f = field();
    // Two on the walking hectare, one on the bus hectare, one far away (outside the field).
    const ps = prismSite(f, { id: 'hq', name: 'HQ' }, [home(580, 820), home(580, 820), home(590, 820), { lat: 47.4, lon: 8.5 }], '2026-12-10T00:00:00Z');
    expect(ps.placed).toBe(3);
    expect(ps.outside).toBe(1);
    expect(ps.w[0]).toBe(2);
    // Best way: the walking hectare on foot (index 0 of WAYS); the bus hectare by bike (15 min, within 20).
    expect(ps.stats.best[0]).toBe(2);
    expect(ps.stats.best[1]).toBe(1);
    expect(Object.keys(ps.maps)).toEqual(['best', 'time', 'ratio', 'zones', 'rail', 'ride']);
  });

  it('draws Prism pages in the climate PDF for a site with a field, and keeps the sections', async () => {
    const fx = loadFixtures();
    const site = fx.company.sites[0]!;
    const f = field();
    const input = { config: companyConfigOf(fx.company.company), employees: fx.employees.employees.filter((e) => e.siteId === site.id).slice(0, 40).map((e, i) => ({ ...e, home: { ...e.home, location: home(i % 2 ? 580 : 700, 820) } })), commutes: fx.commutes.records, grants: fx.seed.grants, survey: fx.seed.survey, sites: fx.company.sites, offers: fx.company.offers, bookings: fx.seed.bookings, releases: fx.seed.releases, today: fx.company.demoToday };
    const base = { insights: input, company: fx.company.company, sites: fx.company.sites, carParks: fx.company.carParks, pools: fx.company.pools, year: 2026, today: fx.company.demoToday, parking: null };
    const without = await renderReportPdf(buildReportData(base));
    const data = buildReportData({ ...base, prism: [{ siteId: site.id, generatedAt: '2026-12-10T00:00:00Z', field: f }] });
    expect(data.prism).toHaveLength(1);
    expect(data.prism[0]!.placed).toBe(40);
    const pdf = await renderReportPdf(data);
    expect(pdf.sections).toEqual([...REPORT_SECTIONS]);
    expect(pdf.pages).toBeGreaterThan(without.pages + 3);
  }, 30000);
});
