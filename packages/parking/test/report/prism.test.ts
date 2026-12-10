import { describe, expect, it } from 'vitest';
import { lv95ToWgs84 } from '@pareto/reach/geo';
import { loadFixtures } from '../../src/node/loadFixtures.js';
import { companyConfigOf } from '../../src/config.js';
import { buildReportData, prismSite, prismView, withParkMin } from '../../src/report/index.js';
import { siteAccessOf } from '../../src/config.js';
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
    // By default the bike and the e-bike are no best way (Cyprien, 10 Dec): the bus hectare goes to another way.
    expect(ps.stats.best[0]).toBe(2);
    expect(ps.stats.best[1]).toBe(0);
    expect(ps.stats.best[2]).toBe(0);
    expect(Object.keys(ps.maps)).toEqual(['best', 'time', 'ratio', 'zones', 'rail', 'ride']);
    // With the bike counting, the bus hectare is by bike (15 min, within 20).
    const homes = [home(580, 820), home(580, 820), home(590, 820)];
    const withBike = prismSite(f, { id: 'hq', name: 'HQ' }, homes, '2026-12-10T00:00:00Z', { ...siteAccessOf(undefined), bikeCounts: true });
    expect(withBike.stats.best[1]).toBe(1);
  });

  it('reads with the company\'s site access settings: limits, good PT, and its own minutes to park', () => {
    const f = field();
    const sa = { ...siteAccessOf(null), maxMin: 30, walkMin: 10, goodPtMaxChanges: 0 as const, parkMin: 2 };
    expect(prismView(sa)).toMatchObject({ D: 30, walk: 10, cap: 0, freq: 2 });
    // The fixture field has 10 minutes to park: car times move by the difference, UNREACHED stays.
    const g = withParkMin(f, 2);
    expect(g.meta.parkMin).toBe(2);
    for (let i = 0; i < f.n; i++) expect(g.car[i]).toBe(f.car[i] === 255 ? 255 : Math.max(1, f.car[i]! - 8));
    expect(withParkMin(f, 10)).toBe(f);
    const ps = prismSite(f, { id: 'hq', name: 'HQ' }, [home(580, 820)], '2026-12-10T00:00:00Z', sa);
    expect(ps.view.D).toBe(30);
    expect(ps.recordedParkMin).toBe(10);
    expect(ps.field.meta.parkMin).toBe(2);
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
    // The best option of the commuting split is Prism's best way of each home.
    expect(data.split.bestSource).toBe('prism');
    expect(data.split.best.reduce((a, p) => a + p.count, 0)).toBe(40);
    const pdf = await renderReportPdf(data);
    expect(pdf.sections).toEqual([...REPORT_SECTIONS]);
    expect(pdf.pages).toBeGreaterThan(without.pages + 3);
  }, 30000);
});
