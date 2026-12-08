import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { translator } from '../src/i18n/index.js';
import { cellIndex, placeOnField, readRows } from '../src/lib/dataset.js';
import { count, type Slices, type View } from '../src/lib/stats.js';
import { buildSheets, withinReach, type WorkbookInput } from '../src/lib/workbook.js';
import { colName, esc, sheetName, writeXlsx, type Cell, type Sheet } from '../src/lib/xlsx.js';
import { VIEW, field } from './fixture.js';

const t = translator('en');
const LIST = 'id;lat;lon;team\nE1;46.51965;6.63275;A\nE2;47.3769;8.5417;B\nE3;x;y;C\n';

function input(view: View = VIEW, slices: Slices = {}, withList = false): WorkbookInput {
  const f = field();
  const own = withList ? { ...readRows(LIST), total: 3 } : null;
  const ownOn = own ? placeOnField(f, cellIndex(f), own.rows) : null;
  const stats = count(f, ownOn ? ownOn.w : f.res, view, new Uint8Array(f.n), slices);
  return { field: f, stats, view, weight: ownOn ? 'own' : 'res', counted: ownOn ? 'staff' : 'All residents', slices, own, ownOn, site: 'CHUV', url: 'https://example.org/en/?site=1', made: '2026-12-08 10:00', t };
}
const value = (c: Cell | undefined): unknown => (c !== null && typeof c === 'object' ? c.v : c);
const rowsOf = (s: Sheet): unknown[][] => Array.from({ length: s.n }, (_, i) => s.row(i).map(value));
const named = (sheets: Sheet[], name: string): Sheet => sheets.find((s) => s.name === name)!;

describe('the workbook', () => {
  it('has a sheet about the analysis, one per chart, and the hectares', () => {
    const sheets = buildSheets(input());
    expect(sheets.map((s) => s.name)).toEqual(['About', 'Best way', 'Reach', 'PT by duration', 'PT compared to car', 'PT by changes', 'PT by frequency', 'Fare zones (Mobilis)', 'Fare zones (Frimobil)', 'P+Rail', 'P+Ride', 'Hectares']);
    const about = rowsOf(sheets[0]!);
    expect(about).toContainEqual(['Site', 'CHUV']);
    expect(about).toContainEqual(['Maximum duration', '45 min']);
    expect(about).toContainEqual(['Selection', 'None']);
    expect(about).toContainEqual(['This analysis', 'https://example.org/en/?site=1']);
  });

  it('writes the figures of each chart as the page counts them', () => {
    const inp = input();
    const sheets = buildSheets(inp);
    const best = rowsOf(named(sheets, 'Best way'));
    expect(best[0]).toEqual(['Best way', 'All residents', 'Share']);
    expect(best.slice(1).map((r) => r[1])).toEqual(inp.stats.best);
    const reach = rowsOf(named(sheets, 'Reach'));
    expect(reach).toHaveLength(122); // the names, then minutes 0 to 120
    const pt = (reach[0] as string[]).indexOf('Good public transport');
    expect(reach[46]![pt]).toBe(inp.stats.cumPt[45]);
    // On foot the figures stop at an hour.
    expect(reach[61]![1]).toBe(inp.stats.cumWalk[60]);
    expect(reach[62]![1]).toBeNull();
    const zones = rowsOf(named(sheets, 'Fare zones (Mobilis)'));
    expect(zones[0]).toEqual(['Zones', 'All residents', 'Cumulative', 'Yearly pass, adult, CHF']);
    expect(zones[1]).toEqual(['2', 300, 300, 700]);
    expect(zones.at(-1)![0]).toBe('outside Mobilis');
    const rail = rowsOf(named(sheets, 'P+Rail'));
    expect(rail[5]![0]).toBe('Car park');
    // A chart on each, drawn from its own cells.
    for (const s of sheets.slice(1, -1)) expect(s.charts?.length ?? 0).toBeLessThanOrEqual(1);
    expect(named(sheets, 'Best way').charts![0]!.cats).toEqual({ c: 0, r0: 1, r1: 7 });
  });

  it('lists the hectares within the minutes allowed, with their commune and their times', () => {
    const inp = input();
    const h = rowsOf(named(buildSheets(inp), 'Hectares'));
    const head = h[0] as string[];
    const at = (name: string): number => head.indexOf(name);
    // Three hectares within 45 minutes by some way; the fourth is 70 minutes by car.
    expect(Array.from(withinReach(inp.field, VIEW))).toEqual([0, 1, 2]);
    expect(h).toHaveLength(4);
    expect(h.slice(1).map((r) => r[at('Commune')])).toEqual(['Lausanne', 'Lausanne', 'Lucens']);
    expect(h[1]![at('E (LV95)')]).toBe(2538000);
    expect(h[1]![at('N (LV95)')]).toBe(1152000);
    expect(h.slice(1).map((r) => r[at('Public transport (min)')])).toEqual([5, 20, 50]);
    expect(h.slice(1).map((r) => r[at('Best way')])).toEqual(['On foot', 'Bike', 'P+Ride']);
    expect(h.slice(1).map((r) => r[at('Best way (min)')])).toEqual([6, 15, 36]);
    expect(h[3]![at('P+Rail car park')]).toBe('Far');
    // What the page counts within reach is the sum of the column counted.
    expect(h.slice(1).reduce((s, r) => s + (r[at('All residents')] as number), 0)).toBe(inp.stats.any);
    // Further with two hours allowed; and no column about a selection without one.
    expect(rowsOf(named(buildSheets(input({ ...VIEW, D: 120 })), 'Hectares'))).toHaveLength(5);
    expect(at('In the selection')).toBe(-1);
  });

  it('says which hectares are in the selection', () => {
    const h = rowsOf(named(buildSheets(input(VIEW, { best: [0] })), 'Hectares'));
    const k = (h[0] as string[]).indexOf('In the selection');
    expect(h.slice(1).map((r) => r[k])).toEqual([1, 0, 0]);
  });

  it('keeps the rows of the list with their columns, and gives each the times of its hectare', () => {
    const sheets = buildSheets(input(VIEW, {}, true));
    const own = rowsOf(named(sheets, 'Points analysed'));
    const head = own[0] as string[];
    expect(head.slice(0, 8)).toEqual(['id', 'lat', 'lon', 'team', 'Counted', 'Location', 'Latitude', 'Longitude']);
    expect(own[1]!.slice(0, 6)).toEqual(['E1', '46.51965', '6.63275', 'A', 1, 'Located']);
    expect(own[1]![head.indexOf('Commune')]).toBe('Lausanne');
    expect(own[1]![head.indexOf('Public transport (min)')]).toBe(5);
    expect(own[2]!.slice(0, 6)).toEqual(['E2', '47.3769', '8.5417', 'B', 1, 'Outside the area analysed']);
    expect(own[3]!.slice(0, 8)).toEqual(['E3', 'x', 'y', 'C', 1, 'Not located', null, null]);
    expect(own[2]).toHaveLength(8);
    // The hectares say how many of the list each holds.
    const h = rowsOf(named(sheets, 'Hectares'));
    expect(h[1]![(h[0] as string[]).indexOf('Points analysed')]).toBe(1);
  });

  it('is written in the language of the page', () => {
    const sheets = buildSheets({ ...input(), t: translator('fr') });
    expect(sheets.map((s) => s.name).slice(0, 3)).toEqual(['À propos', 'Meilleur moyen', 'Portée']);
  });
});

describe('the xlsx file', () => {
  it('names columns and sheets as Excel does', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(colName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
    expect(sheetName('Fare zones [A/B]: a very long name that goes on')).toBe('Fare zones A B a very long name');
    expect(esc('a<b & "c"\u0001')).toBe('a&lt;b &amp; &quot;c&quot;');
  });

  it('holds every sheet, its cells, its strings once and its charts', async () => {
    const sheets = buildSheets(input(VIEW, {}, true));
    const parts = await writeXlsx(sheets);
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    const files = unzipSync(bytes);
    const text = (path: string): string => strFromU8(files[path]!);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml', `xl/worksheets/sheet${sheets.length}.xml`, 'xl/charts/chart1.xml', 'xl/drawings/drawing2.xml']));
    expect(text('xl/workbook.xml')).toContain('<sheet name="P+Rail"');
    // The first sheet says the site; the string is held once however often it is written.
    const strings = text('xl/sharedStrings.xml');
    expect(strings.match(/<t>Lausanne<\/t>/g)).toHaveLength(1);
    const hectares = text(`xl/worksheets/sheet${sheets.length}.xml`);
    expect(hectares).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(hectares).toContain('<c r="A2"><v>2538000</v></c>');
    expect(hectares).toContain('<autoFilter ref="A1:');
    // A chart reads the cells of its own sheet.
    expect(text('xl/charts/chart1.xml')).toContain("<c:f>'Best way'!$B$2:$B$8</c:f>");
    expect(text('[Content_Types].xml')).toContain('/xl/charts/chart1.xml');
  });
});
