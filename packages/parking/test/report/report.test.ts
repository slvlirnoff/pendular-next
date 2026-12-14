import { describe, expect, it } from 'vitest';
import { loadFixtures } from '../../src/node/loadFixtures.js';
import { companyConfigOf } from '../../src/config.js';
import { scope3, type InsightsInput } from '../../src/insights/index.js';
import { buildReportData, colName, excelDate, excelTime, scope3Workbook, writeXlsx, accessWorkbook } from '../../src/report/index.js';
import { PARKING_COSTS_SECTIONS, REPORT_SECTIONS, renderParkingCostsPdf, renderReportPdf } from '../../src/report/pdf.js';
import { readXlsx, values } from './readXlsx.js';

describe('XLSX writer', () => {
  it('writes typed cells, a frozen header with a filter, and no formula', () => {
    const bytes = writeXlsx([
      {
        name: 'Data: [one]/two?',
        columns: [
          { header: 'Text', type: 'text' },
          { header: 'Date', type: 'date' },
          { header: 'Time', type: 'time' },
          { header: 'CHF', type: 'chf' },
          { header: 'Share', type: 'pct' },
        ],
        rows: [
          ['plain', '2026-12-09', '07:30', 110.5, 0.25],
          ['=HYPERLINK("http://evil","x")', null, undefined, -4, 0],
          ['+41 21 000', '2026-01-01', '18:00', 0, 1],
          ['@SUM(A1)', '', '', 1, 0.5],
        ],
        footer: [['Total', null, null, 107.5, null]],
      },
      { kind: 'notes', name: 'Notes', title: 'Notes', lines: [['Source', 'Pendular'], ['-1 is text here']] },
    ]);
    const { sheets, files } = readXlsx(bytes);
    expect(sheets.map((s) => s.name)).toEqual(['Data   one  two', 'Notes']);
    const s = sheets[0]!;
    expect(s.xml).toContain('state="frozen"');
    expect(s.xml).toContain('<autoFilter ref="A1:E5"/>');
    expect(Object.values(files).join('')).not.toMatch(/<f>|<f /);
    // Dates and times are numbers (spreadsheet serials), CHF a number.
    expect(s.rows[1]![1]).toMatchObject({ t: 'n', v: excelDate('2026-12-09') });
    expect(s.rows[1]![2]).toMatchObject({ t: 'n', v: excelTime('07:30') });
    expect(s.rows[1]![3]).toMatchObject({ t: 'n', v: 110.5 });
    // Formula-looking text stays text, with the quote-prefix style (9).
    for (const r of [2, 3, 4]) expect(s.rows[r]![0]).toMatchObject({ t: 's', s: 9 });
    expect(s.rows[2]![0]!.v).toBe('=HYPERLINK("http://evil","x")');
    expect(s.rows[1]![0]!.s).toBe(0);
    expect(files['xl/styles.xml']).toContain('quotePrefix="1"');
    expect(values(sheets[1]!).at(-1)).toEqual(['-1 is text here']);
  });

  it('counts dates and columns like a spreadsheet', () => {
    expect(excelDate('1900-03-01')).toBe(61);
    expect(excelDate('2026-12-09')).toBe(46365);
    expect(excelTime('12:00')).toBe(0.5);
    expect([colName(0), colName(25), colName(26), colName(701)]).toEqual(['A', 'Z', 'AA', 'ZZ']);
  });

  it('sorts the access list by arrival and gives each car park a sheet', () => {
    const rows = [
      { date: '2026-12-09', carParkId: 'a', carParkName: 'Garage', plate: 'VD 2', arrival: '08:00', leaves: '17:00', part: 'full', why: 'permit', employeeId: 'E-2', name: 'B' },
      { date: '2026-12-09', carParkId: 'a', carParkName: 'Garage', plate: 'VD 1', arrival: '06:00', leaves: '14:30', part: 'full', why: 'permit', employeeId: 'E-1', name: 'A' },
      { date: '2026-12-09', carParkId: 'b', carParkName: 'Lot', plate: null, arrival: null, leaves: null, part: 'am', why: 'visitor', employeeId: 'E-3', name: 'C', visitor: 'Guest' },
    ];
    const { sheets } = readXlsx(accessWorkbook(rows, { date: '2026-12-09', generatedAt: '2026-12-09T10:00:00Z', company: 'Demo SA' }));
    expect(sheets.map((s) => s.name)).toEqual(['Garage', 'Lot', 'Notes']);
    expect(values(sheets[0]!).slice(1).map((r) => r[3])).toEqual(['VD 1', 'VD 2']);
    expect(values(sheets[0]!)[0]).toContain('Expected arrival');
  });
});

describe('report from the demo data', () => {
  const fx = loadFixtures();
  const input: InsightsInput = {
    config: companyConfigOf(fx.company.company),
    employees: fx.employees.employees,
    commutes: fx.commutes.records,
    grants: fx.seed.grants,
    survey: fx.seed.survey,
    sites: fx.company.sites,
    offers: fx.company.offers,
    bookings: fx.seed.bookings,
    releases: fx.seed.releases,
    today: fx.company.demoToday,
  };
  const data = buildReportData({ insights: input, company: fx.company.company, sites: fx.company.sites, carParks: fx.company.carParks, pools: fx.company.pools, year: 2026, today: fx.company.demoToday, parking: null });

  it('has the same CO2 as the A10 screen, and a lower direct-only figure', () => {
    const screen = scope3(input, 2026);
    expect(data.co2.total).toBeCloseTo(screen.reduce((a, r) => a + r.tCo2e, 0), 1);
    expect(data.co2.totalDirect).toBeGreaterThan(0);
    expect(data.co2.totalDirect).toBeLessThan(data.co2.total);
    expect(data.totals.headcount).toBe(fx.employees.employees.length);
    expect(data.sites.reduce((a, s) => a + s.headcount, 0)).toBe(data.totals.headcount);
    const bySource = data.co2.bySource;
    expect(bySource.surveyed + bySource.benefit + bySource.extrapolated + bySource.modelled).toBeCloseTo(100, 0);
    // Direct factors: zero for electric modes, below the life cycle for fuel.
    const f = Object.fromEntries(data.factors.map((x) => [x.key, x]));
    expect(f.rail_regional!.direct).toBeLessThan(1);
    expect(f.car!.direct).toBeCloseTo(180.78, 1);
    expect(f.ebike!.direct).toBe(0);
  });

  it('writes a Scope 3 workbook whose totals match the rows', () => {
    const { sheets } = readXlsx(scope3Workbook(data, { generatedAt: '2026-12-09T10:00:00Z' }));
    expect(sheets.map((s) => s.name)).toEqual(['Scope 3 cat 7 (life cycle)', 'Direct only', 'By mode', 'By site', 'Factors', 'Notes']);
    const lc = values(sheets[0]!);
    const body = lc.slice(1, -1);
    expect(body).toHaveLength(data.co2.rows.length);
    const t = body.reduce((a, r) => a + Number(r[4]), 0);
    expect(lc.at(-1)![4]).toBeCloseTo(t, 1);
    expect(lc.at(-1)![4]).toBeCloseTo(data.co2.total, 1);
    expect(values(sheets[1]!).at(-1)![4]).toBeCloseTo(data.co2.totalDirect, 1);
    expect(values(sheets[3]!).at(-1)![5]).toBeCloseTo(data.co2.total, 1);
    expect(values(sheets[5]!).map((r) => r[0])).toEqual(expect.arrayContaining(['Headline figure', 'Direct only', 'Method', 'Life cycle factors', 'Direct factors']));
  });

  it('review fixes (10 Dec): splits on the days on site, drive alone from the CO2 basis, one trend value for this year', () => {
    for (const parts of [data.split.basis, data.split.survey, ...data.sites.map((s) => s.declared)]) {
      expect(parts.some((p) => p.label === 'telework')).toBe(false);
      expect(parts.reduce((a, p) => a + p.pct, 0)).toBeCloseTo(100, 0);
    }
    expect(data.carDriverPct).toBe(data.split.basis.find((p) => p.label === 'carAlone')!.pct);
    // Outside review C4: the same figure as the CO2 workbook's person-days (drive alone / days on site).
    const onSite = data.co2.rows.filter((r) => r.mode !== 'telework').reduce((a, r) => a + r.days, 0);
    const alone = data.co2.rows.filter((r) => r.mode === 'car').reduce((a, r) => a + r.days, 0);
    expect(data.carDriverPct).toBeCloseTo((alone / onSite) * 100, 1);
    expect(data.split.trend.at(-1)).toEqual({ year: 2026, pct: data.carDriverPct });
    // Benefits held: among the days with a benefit; no "unknown" part.
    expect(data.split.observed.some((p) => p.label === 'unknown')).toBe(false);
    expect(data.split.observedKnownPct).toBeGreaterThan(0);
    // No Prism field: the best option comes from the commute records.
    expect(data.split.bestSource).toBe('records');
    // The carpool measure no longer says "price split".
    expect(data.measures.find((m) => m.id === 'carpool')!.name).toBe('Carpool permits');
  });

  it('benefits held: override a survey answered before the benefit, and stand in for people without an answer', () => {
    const run = (i: InsightsInput) => buildReportData({ insights: i, company: fx.company.company, sites: fx.company.sites, carParks: fx.company.carParks, pools: fx.company.pools, year: 2026, today: fx.company.demoToday, parking: null });
    expect(data.totals.benefit).toBeGreaterThan(0);
    expect(data.totals.answered).toBe(data.totals.surveyed + data.totals.benefitAfterSurvey);
    expect(data.co2.bySource.benefit).toBeGreaterThan(0);
    // Telework stays in the year: benefit people keep their own or their colleagues' telework.
    expect(data.teleworkPct).toBeGreaterThan(0);
    // A respondent with no benefit gets a PT subsidy after answering: their answer is overridden.
    const held = new Set(fx.seed.grants.filter((g) => g.from <= fx.company.demoToday && fx.company.demoToday <= (g.endedOn ?? g.to)).map((g) => g.employeeId));
    const a = fx.seed.survey.find((x) => x.year === 2026 && !held.has(x.employeeId) && Object.values(x.week).some((d) => d?.main === 'carAlone'))!;
    const pt = fx.seed.grants.find((g) => fx.company.offers.find((o) => o.id === g.offerId)?.type === 'ptSubsidy')!;
    const late = { ...pt, id: 'G-test-late', employeeId: a.employeeId, from: a.submittedAt.slice(0, 10) < fx.company.demoToday ? fx.company.demoToday : a.submittedAt.slice(0, 10), to: '2027-12-31', endedOn: undefined };
    const after = run({ ...input, grants: [...input.grants, late] });
    expect(after.totals.benefitAfterSurvey).toBe(data.totals.benefitAfterSurvey + 1);
    expect(after.totals.surveyed).toBe(data.totals.surveyed - 1);
    // The same subsidy dated before the answer leaves the answer as it is.
    const early = run({ ...input, grants: [...input.grants, { ...late, from: '2026-01-01' }] });
    expect(early.totals.surveyed).toBe(data.totals.surveyed);
  });

  it('renders the climate PDF with all its sections (no annex without a Prism field), with business travel and cost centres', async () => {
    const { createClient, createFixtureApi, fixtureFetch } = await import('../../src/contract/index.js');
    const client = createClient({ user: 'desk-mobility', fetch: fixtureFetch(createFixtureApi(loadFixtures())) });
    const climate = await client.call('GET /api/reports/climate', { query: { year: 2026 } });
    expect(climate.travel.trips).toBeGreaterThan(0);
    // Pool vehicles headline Scope 1 and 2: below the life cycle, Scope 2 above zero for the electric cars.
    expect(climate.fleet.scope1T).toBeGreaterThan(0);
    expect(climate.fleet.scope2T).toBeGreaterThan(0);
    expect(climate.fleet.scope1T + climate.fleet.scope2T).toBeLessThan(climate.fleet.tCo2e);
    expect(climate.policy.claims.waiting).toBeGreaterThanOrEqual(0);
    // Per person on one basis: the life cycle of all three.
    expect(climate.perPersonKg).toBeCloseTo(((climate.commuting.tCo2e + climate.travel.tCo2e + climate.fleet.tCo2e) * 1000) / climate.staff, 0);
    const pdf = await renderReportPdf({ ...data, climate });
    expect(pdf.sections).toEqual(REPORT_SECTIONS.slice(0, -1));
    const costs = await renderParkingCostsPdf({ ...data, costCentres: [{ costCentre: 'CC-1', parkingChf: 100, subsidiesChf: 0, fleetChf: 20, claimsChf: 5 }] });
    expect(costs.sections).toEqual([...PARKING_COSTS_SECTIONS]);
  }, 30000);

  it('renders the PDF without business travel', async () => {
    const pdf = await renderReportPdf(data);
    expect(pdf.sections).toEqual(REPORT_SECTIONS.slice(0, -1));
    expect(pdf.pages).toBeGreaterThanOrEqual(10);
    const head = new TextDecoder().decode(pdf.bytes.slice(0, 8));
    expect(head).toBe('%PDF-1.3');
    const text = new TextDecoder('latin1').decode(pdf.bytes);
    expect(text.match(/\/Type \/Page\b/g)?.length).toBe(pdf.pages);
  }, 30000);
});

describe('mock mode', () => {
  it('downloads the XLSX exports through the typed client over the fixture API', async () => {
    const { createClient, createFixtureApi, fixtureFetch } = await import('../../src/contract/index.js');
    const client = createClient({ user: 'desk-mobility', fetch: fixtureFetch(createFixtureApi(loadFixtures())) });
    const s3 = await client.download('GET /api/exports/scope3.xlsx', { query: { year: 2026 }, reason: 'test' });
    expect(s3.contentType).toContain('spreadsheetml');
    expect(readXlsx(s3.bytes).sheets[0]!.name).toBe('Scope 3 cat 7 (life cycle)');
    const pay = await client.download('GET /api/exports/payroll.xlsx', { query: { month: '2026-11' }, reason: 'test' });
    expect(readXlsx(pay.bytes).sheets[0]!.name).toBe('Payroll 2026-11');
    const acc = await client.download('GET /api/exports/access.xlsx', { query: { date: '2026-12-09' }, reason: 'test' });
    expect(readXlsx(acc.bytes).sheets.at(-1)!.name).toBe('Notes');
    // R5: the mock answers like the API: one sheet per car park, the same rows as its gate list.
    const fx = loadFixtures();
    const accSheets = readXlsx(acc.bytes).sheets;
    expect(accSheets.map((x) => x.name)).toEqual([...fx.company.carParks.map((c) => c.name), 'Notes']);
    for (const [i, cp] of fx.company.carParks.entries()) {
      const g = await client.call('GET /api/occupancy/gate', { query: { carParkId: cp.id, date: '2026-12-09' } });
      expect(values(accSheets[i]!).length - 1, cp.id).toBe(g.rows.length);
    }
    await expect(client.download('GET /api/exports/report.pdf', { query: { year: 2026 }, reason: 'test' })).rejects.toThrow(/501/);
  });
});
