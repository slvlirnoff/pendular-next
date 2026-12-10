/**
 * The commuting and parking report as a PDF (T10), node only (pdfkit). Twelve sections, laid out
 * as a Vaud/Geneva mobility-plan diagnostic and evaluation with a GHG Protocol Scope 3 category 7
 * page that a sustainability team can lift into its climate report:
 *
 *  1 Cover · 2 Summary · 3 Scope and organisation · 4 Site accessibility · 5 Modal split ·
 *  6 Distances and days · 7 CO2, Scope 3 category 7 · 8 Parking · 9 Shift potential ·
 *  10 Measures and targets · 11 Methodology and data quality · 12 Appendix
 *
 * Headline CO2 uses mobitool's full life-cycle factors; the direct-only figure is shown next to
 * it. Counts and hectare cells only: no employee is named (the report leaves the desk).
 */
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { SplitPart } from '../contract/dto.js';
import { MODE_NAMES, type ReportData } from './data.js';
import { fmtChf, fmtNumber } from '../format.js';

export const REPORT_SECTIONS = [
  'Cover',
  'Summary',
  'Scope and organisation',
  'Site accessibility',
  'Modal split',
  'Distances and days',
  'CO2: GHG Protocol Scope 3 category 7',
  'Parking',
  'Shift potential',
  'Measures and targets',
  'Methodology and data quality',
  'Appendix',
] as const;

const FONT_DIR = fileURLToPath(new URL('./fonts/', import.meta.url));

// PathWorks Tech design system: one blue for emphasis, slate text, hairlines.
const C = {
  ink: '#0f172a',
  text: '#334155',
  muted: '#64748b',
  line: '#e2e8f0',
  soft: '#f1f5f9',
  blue: '#1d4ed8',
  blueSoft: '#eaf0fd',
} as const;

/** Same hues as the desk's A10 screen (apps/parking-desk/src/reports/model.ts). */
const MODE_COLOR: Record<string, string> = {
  car: '#a84c2b',
  carAlone: '#a84c2b',
  motorbike: '#a84c2b',
  permit: '#a84c2b',
  carpool: '#d98a3d',
  parkRail: '#c2703a',
  pt: '#1d4ed8',
  ptSubsidy: '#1d4ed8',
  bike: '#00897b',
  ebike: '#26a69a',
  bikeSubsidy: '#00897b',
  walk: '#4db6ac',
  budget: '#8a63c9',
  telework: '#cbd5e1',
  none: '#cbd5e1',
};
const SEGMENT_COLOR = { goodPt: '#1d4ed8', cycling: '#00897b', noAlternative: '#d98a3d' } as const;
const SEGMENT_NAME = { goodPt: 'Good PT', cycling: 'Cycling distance', noAlternative: 'No alternative' } as const;

const PAGE = { w: 595.28, h: 841.89, m: 50 } as const;
const W = PAGE.w - 2 * PAGE.m;

// One format with the screens (R4): "1’000", "CHF 1’000".
const nf = (n: number, d = 0) => fmtNumber(n, d);
const chf = (n: number) => fmtChf(Math.round(n), { decimals: 0 });
const pct = (n: number, d = 0) => `${nf(n, d)}%`;

type Doc = InstanceType<typeof PDFDocument>;

class Writer {
  readonly doc: Doc;
  readonly sections: string[] = [];
  constructor(readonly d: ReportData) {
    this.doc = new PDFDocument({ size: 'A4', margins: { top: PAGE.m, bottom: PAGE.m, left: PAGE.m, right: PAGE.m }, bufferPages: true, info: { Title: `Commuting and parking report ${d.year}, ${d.company.name}`, Author: 'Pendular', Subject: 'Commuting, parking and GHG Scope 3 category 7', Creator: 'Pendular' } });
    this.doc.registerFont('R', `${FONT_DIR}Inter-400.ttf`);
    this.doc.registerFont('M', `${FONT_DIR}Inter-600.ttf`);
    this.doc.registerFont('B', `${FONT_DIR}Inter-700.ttf`);
    this.doc.font('R');
  }

  get y() {
    return this.doc.y;
  }
  set y(v: number) {
    this.doc.y = v;
  }

  /** Room left on the page. */
  room() {
    return PAGE.h - PAGE.m - 24 - this.y;
  }
  need(h: number) {
    if (this.room() < h) this.page();
  }
  page() {
    this.doc.addPage();
    this.y = PAGE.m;
  }

  section(n: number, sub?: string) {
    const title = REPORT_SECTIONS[n - 1]!;
    this.sections.push(title);
    if (n > 1) this.page();
    const doc = this.doc;
    doc.font('M').fontSize(9).fillColor(C.blue).text(`${String(n).padStart(2, '0')}`, PAGE.m, this.y, { characterSpacing: 1 });
    doc.font('B').fontSize(20).fillColor(C.ink).text(title, PAGE.m, this.y + 2, { width: W });
    if (sub) doc.font('R').fontSize(10).fillColor(C.muted).text(sub, PAGE.m, this.y + 4, { width: W });
    this.y += 14;
  }

  h2(t: string) {
    this.need(60);
    this.y += 6;
    this.doc.font('M').fontSize(11.5).fillColor(C.ink).text(t, PAGE.m, this.y, { width: W });
    this.y += 4;
  }

  p(t: string, opts: { size?: number; color?: string; width?: number; x?: number } = {}) {
    this.doc
      .font('R')
      .fontSize(opts.size ?? 9.5)
      .fillColor(opts.color ?? C.text)
      .text(t, opts.x ?? PAGE.m, this.y, { width: opts.width ?? W, lineGap: 2 });
    this.y += 5;
  }

  note(t: string) {
    this.p(t, { size: 8, color: C.muted });
  }

  bullets(items: string[]) {
    for (const it of items) {
      this.need(24);
      const y0 = this.y;
      this.doc.circle(PAGE.m + 3, y0 + 5.5, 1.6).fill(C.blue);
      this.doc.font('R').fontSize(9.5).fillColor(C.text).text(it, PAGE.m + 12, y0, { width: W - 12, lineGap: 2 });
      this.y += 3;
    }
    this.y += 2;
  }

  /** KPI tiles in a row. */
  tiles(ts: { label: string; value: string; sub?: string; accent?: boolean }[]) {
    const gap = 10;
    const tw = (W - gap * (ts.length - 1)) / ts.length;
    const h = 78;
    this.need(h + 10);
    const y0 = this.y;
    ts.forEach((t, i) => {
      const x = PAGE.m + i * (tw + gap);
      this.doc.roundedRect(x, y0, tw, h, 6).fillAndStroke(t.accent ? C.blueSoft : '#ffffff', t.accent ? '#c7d7fb' : C.line);
      this.doc.font('R').fontSize(8).fillColor(C.muted).text(t.label, x + 10, y0 + 10, { width: tw - 20 });
      this.doc.font('B').fontSize(18).fillColor(t.accent ? C.blue : C.ink).text(t.value, x + 10, y0 + 28, { width: tw - 20 });
      if (t.sub) this.doc.font('R').fontSize(7.5).fillColor(C.muted).text(t.sub, x + 10, y0 + 54, { width: tw - 20 });
    });
    this.y = y0 + h + 12;
  }

  /** A simple table: header row, hairlines, right-aligned numbers. */
  table(cols: { h: string; w: number; align?: 'left' | 'right' }[], rows: (string | number)[][], opts: { total?: (string | number)[]; size?: number } = {}) {
    const size = opts.size ?? 8.5;
    const scale = W / cols.reduce((a, c) => a + c.w, 0);
    const ws = cols.map((c) => c.w * scale);
    const rowH = size + 8;
    const drawRow = (r: (string | number)[], font: 'R' | 'M', color: string) => {
      let x = PAGE.m;
      const y0 = this.y;
      let h = rowH;
      r.forEach((v, i) => {
        const s = typeof v === 'number' ? nf(v) : v;
        this.doc.font(font).fontSize(size);
        h = Math.max(h, this.doc.heightOfString(s, { width: ws[i]! - 6 }) + 8);
      });
      r.forEach((v, i) => {
        const s = typeof v === 'number' ? nf(v) : v;
        this.doc.font(font).fontSize(size).fillColor(color).text(s, x + 3, y0 + 4, { width: ws[i]! - 6, align: cols[i]!.align ?? (i === 0 ? 'left' : 'right') });
        x += ws[i]!;
      });
      this.y = y0 + h;
      return h;
    };
    const header = () => {
      this.doc.rect(PAGE.m, this.y, W, rowH + 2).fill(C.soft);
      const y0 = this.y;
      let x = PAGE.m;
      cols.forEach((c, i) => {
        this.doc.font('M').fontSize(size - 0.5).fillColor(C.muted).text(c.h, x + 3, y0 + 4, { width: ws[i]! - 6, align: c.align ?? (i === 0 ? 'left' : 'right') });
        x += ws[i]!;
      });
      this.y = y0 + rowH + 2;
    };
    this.need(rowH * 3);
    header();
    for (const r of rows) {
      if (this.room() < rowH + 4) {
        this.page();
        header();
      }
      drawRow(r, 'R', C.text);
      this.doc.moveTo(PAGE.m, this.y).lineTo(PAGE.m + W, this.y).lineWidth(0.5).stroke(C.line);
    }
    if (opts.total) {
      this.doc.moveTo(PAGE.m, this.y).lineTo(PAGE.m + W, this.y).lineWidth(0.8).stroke('#94a3b8');
      drawRow(opts.total, 'M', C.ink);
    }
    this.y += 10;
  }

  /** One 100% stacked bar with a label on the left and the share in each segment. */
  stack(label: string, sub: string, parts: SplitPart[]) {
    const lw = 130;
    const bw = W - lw;
    const h = 20;
    this.need(h + 18);
    const y0 = this.y;
    this.doc.font('M').fontSize(9).fillColor(C.ink).text(label, PAGE.m, y0 + 1, { width: lw - 8 });
    this.doc.font('R').fontSize(7).fillColor(C.muted).text(sub, PAGE.m, this.y, { width: lw - 8 });
    const total = parts.reduce((a, p) => a + p.pct, 0) || 1;
    let x = PAGE.m + lw;
    for (const p of parts) {
      const w = (p.pct / total) * bw;
      if (w <= 0) continue;
      this.doc.rect(x, y0, w, h).fill(MODE_COLOR[p.label] ?? '#94a3b8');
      if (w > 24) this.doc.font('M').fontSize(7.5).fillColor(p.label === 'none' || p.label === 'telework' ? C.ink : '#ffffff').text(`${Math.round(p.pct)}%`, x, y0 + 6.5, { width: w, align: 'center' });
      x += w;
    }
    this.y = Math.max(this.y, y0 + h) + 10;
  }

  legend(keys: string[]) {
    let x = PAGE.m;
    const y0 = this.y;
    for (const k of keys) {
      const name = MODE_NAMES[k] ?? k;
      this.doc.font('R').fontSize(7.5);
      const w = this.doc.widthOfString(name) + 18;
      if (x + w > PAGE.m + W) break;
      this.doc.rect(x, y0 + 1.5, 7, 7).fill(MODE_COLOR[k] ?? '#94a3b8');
      this.doc.fillColor(C.text).text(name, x + 10, y0, { lineBreak: false });
      x += w + 4;
    }
    this.y = y0 + 16;
  }

  /** Horizontal bars with values at the end. */
  hbars(items: { label: string; value: number; color?: string; text?: string }[], opts: { lw?: number; max?: number } = {}) {
    const lw = opts.lw ?? 130;
    this.doc.font('M').fontSize(8);
    const tw = Math.max(40, ...items.map((i) => this.doc.widthOfString(i.text ?? nf(i.value))));
    const bw = W - lw - tw - 10;
    const max = opts.max ?? Math.max(1e-9, ...items.map((i) => i.value));
    const h = 13;
    this.need(items.length * (h + 5) + 8);
    for (const it of items) {
      const y0 = this.y;
      this.doc.font('R').fontSize(8.5).fillColor(C.text).text(it.label, PAGE.m, y0 + 2, { width: lw - 8, lineBreak: false, ellipsis: true });
      const w = Math.max(0.5, (it.value / max) * bw);
      this.doc.rect(PAGE.m + lw, y0, w, h).fill(it.color ?? C.blue);
      this.doc.font('M').fontSize(8).fillColor(C.ink).text(it.text ?? nf(it.value), PAGE.m + lw + w + 5, y0 + 2.5, { lineBreak: false });
      this.y = y0 + h + 5;
    }
    this.y += 6;
  }

  /** Vertical columns with labels under them. */
  columns(items: { label: string; value: number; text?: string; color?: string }[], opts: { h?: number; max?: number } = {}) {
    const h = opts.h ?? 110;
    this.need(h + 40);
    const y0 = this.y + 12;
    const max = opts.max ?? Math.max(1e-9, ...items.map((i) => i.value));
    const slot = W / items.length;
    const bw = Math.min(46, slot * 0.6);
    this.doc.moveTo(PAGE.m, y0 + h).lineTo(PAGE.m + W, y0 + h).lineWidth(0.6).stroke('#94a3b8');
    items.forEach((it, i) => {
      const bh = (it.value / max) * h;
      const x = PAGE.m + i * slot + (slot - bw) / 2;
      if (bh > 0) this.doc.rect(x, y0 + h - bh, bw, bh).fill(it.color ?? C.blue);
      this.doc.font('M').fontSize(8).fillColor(C.ink).text(it.text ?? nf(it.value), PAGE.m + i * slot, y0 + h - bh - 11, { width: slot, align: 'center' });
      this.doc.font('R').fontSize(7.5).fillColor(C.muted).text(it.label, PAGE.m + i * slot, y0 + h + 4, { width: slot, align: 'center' });
    });
    this.y = y0 + h + 26;
  }

  footer() {
    const range = this.doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      if (i === 0) continue;
      this.doc.switchToPage(i);
      const y = PAGE.h - PAGE.m + 14;
      // Writing below the bottom margin would add a page: lift the margin for the footer.
      const bottom = this.doc.page.margins.bottom;
      this.doc.page.margins.bottom = 0;
      this.doc.moveTo(PAGE.m, y - 6).lineTo(PAGE.m + W, y - 6).lineWidth(0.5).stroke(C.line);
      this.doc.font('R').fontSize(7.5).fillColor(C.muted).text(`${this.d.company.name} · Commuting and parking report ${this.d.year} · ${this.d.scopeName}`, PAGE.m, y, { width: W - 60, lineBreak: false });
      this.doc.text(`${i + 1} / ${range.count}`, PAGE.m + W - 60, y, { width: 60, align: 'right', lineBreak: false });
      this.doc.page.margins.bottom = bottom;
    }
  }
}

function cover(w: Writer) {
  const { doc, d } = w;
  w.sections.push(REPORT_SECTIONS[0]);
  doc.rect(0, 0, PAGE.w, 300).fill(C.blue);
  doc.font('B').fontSize(13).fillColor('#ffffff').text('Pendular', PAGE.m, 60);
  doc.font('B').fontSize(30).fillColor('#ffffff').text(`Commuting and parking report ${d.year}`, PAGE.m, 150, { width: W });
  doc.font('R').fontSize(13).fillColor('#dbe6fd').text(`${d.company.name} · ${d.scopeName}`, PAGE.m, doc.y + 8, { width: W });
  w.y = 340;
  const rows: [string, string][] = [
    ['Company', `${d.company.name} (${d.company.legalEntities.join(', ')})`],
    ['Sites', d.sites.map((s) => `${s.name}, ${s.address}`).join('\n')],
    ['Reporting period', `1 January to 31 December ${d.year} (figures up to ${d.today})`],
    ['Base year', `${d.baseYear} (first year in Pendular)`],
    ['Report date', d.today],
    ['Standard', 'GHG Protocol Scope 3, category 7 (employee commuting), distance-based method'],
    ['Emission factors', `${d.factorVersion}; full life cycle for the headline, direct only alongside`],
    ['Prepared for', 'Mobility plan diagnostic and evaluation (Vaud, Geneva), and the Scope 3 disclosure of the climate report'],
  ];
  for (const [k, v] of rows) {
    const y0 = w.y;
    doc.font('M').fontSize(9).fillColor(C.muted).text(k, PAGE.m, y0, { width: 120 });
    doc.font('R').fontSize(10).fillColor(C.ink).text(v, PAGE.m + 130, y0, { width: W - 130, lineGap: 2 });
    w.y = Math.max(doc.y, y0 + 12) + 9;
    doc.moveTo(PAGE.m, w.y - 5).lineTo(PAGE.m + W, w.y - 5).lineWidth(0.5).stroke(C.line);
  }
  doc.font('R').fontSize(8).fillColor(C.muted).text('The report shows counts and hectare cells only: no employee is named.', PAGE.m, PAGE.h - PAGE.m - 20, { width: W });
}

function summary(w: Writer) {
  const d = w.d;
  w.section(2, `${d.company.name}, ${d.scopeName}, ${d.year}`);
  const prev = d.split.trend.filter((t) => t.year < d.year).at(-1);
  w.tiles([
    { label: 'Scope 3 cat. 7, life cycle', value: `${nf(d.co2.total)} t`, sub: `Direct only: ${nf(d.co2.totalDirect)} t CO2e`, accent: true },
    { label: 't CO2e per FTE', value: nf(d.co2.perFte, 2), sub: `${nf(d.totals.fte)} FTE, ${nf(d.totals.headcount)} staff` },
    { label: 'Drive alone', value: pct(d.carDriverPct, 1), sub: prev ? `${nf(d.carDriverPct - prev.carSharePct, 1)} pts vs ${prev.year}` : 'Declared, extrapolated to all staff' },
    { label: 'Spaces per 100 FTE', value: d.parking ? nf(d.parking.spacesPer100Fte, 1) : nf((d.totals.spaces / (d.totals.fte || 1)) * 100, 1), sub: `${nf(d.totals.spaces)} spaces in ${d.sites.length} site${d.sites.length > 1 ? 's' : ''}` },
  ]);
  w.note(d.split.trend.filter((t) => t.year < d.year).length ? '' : `No earlier year in Pendular: ${d.year} is the base year, so the changes against last year and the base year start with the next report.`);
  w.h2('What the year shows');
  const car = d.co2.byMode.find((m) => m.mode === 'car');
  const couldSwitch = d.potential.finders.find((f) => f.id === 'couldSwitch');
  w.bullets([
    `Commuting caused ${nf(d.co2.total)} t CO2e over the full life cycle (${nf(d.co2.totalDirect)} t direct only). Driving alone is ${car && d.co2.total ? pct((car.t / d.co2.total) * 100) : '0%'} of it; ${pct(d.co2.top80StaffPct)} of staff cause 80% of the tonnes.`,
    `${pct(d.carDriverPct, 1)} of commuting days are driven alone, against ${pct(d.split.modelled.find((s) => s.label === 'carAlone')?.pct ?? 0, 1)} if everyone took their best modelled option${d.split.observedCarPct !== null ? `; car parks show at most ${pct(d.split.observedCarPct, 1)} of staff a day` : ''}.`,
    `${nf(couldSwitch?.count ?? 0)} permit holders have a public transport trip under 1.3 times their car time; moving their car days would save about ${nf(d.potential.couldSwitchT)} t CO2e a year.`,
    d.parking
      ? `${nf(d.totals.spaces)} spaces for ${nf(d.totals.fte)} FTE; ${nf(d.parking.releases.released)} released space-days this year, ${nf(d.parking.releases.rebooked)} of them used again by a colleague.`
      : `${nf(d.totals.spaces)} spaces for ${nf(d.totals.fte)} FTE.`,
  ]);
  w.h2('Coverage');
  w.p(`${nf(d.totals.surveyed)} of ${nf(d.totals.headcount)} staff answered this year's mobility survey (${pct(d.split.coverage.surveyedPct, 1)}); the others take the shares of similar colleagues. ${nf(d.totals.withAddress)} home addresses were routed. Section 11 gives the method and the data quality.`);
}

function scope(w: Writer) {
  const d = w.d;
  w.section(3, 'Who and what the report covers');
  w.table(
    [
      { h: 'Site', w: 3 },
      { h: 'Headcount', w: 1.3 },
      { h: 'FTE', w: 1.1 },
      { h: 'Address routed', w: 1.5 },
      { h: 'Survey answer', w: 1.5 },
      { h: 'Extrapolated', w: 1.5 },
      { h: 'Spaces', w: 1.1 },
    ],
    d.sites.map((s) => [s.name, s.headcount, nf(s.fte, 1), s.withAddress, s.surveyed, s.headcount - s.surveyed, s.spaces]),
    { total: ['All', d.totals.headcount, nf(d.totals.fte, 1), d.totals.withAddress, d.totals.surveyed, d.totals.headcount - d.totals.surveyed, d.totals.spaces] },
  );
  w.h2('Boundary');
  w.bullets([
    `Staff: everyone in the HR file of ${d.company.legalEntities.join(' and ')} during ${d.year}, including part-time staff (FTE from the contract %).`,
    `Trips: home to work and back, on the days each person works on site. ${d.options.workingWeeksPerYear} working weeks a year.`,
    'Telework: counted as days not on site. Its home energy is left out (optional in the GHG Protocol guidance).',
    'Modes: car alone, carpool, Park and Rail, public transport, e-bike, bike, walking.',
  ]);
  w.h2('Left out, with the reason');
  w.table(
    [
      { h: 'What', w: 2 },
      { h: 'Why', w: 4, align: 'left' },
      { h: 'Estimated size', w: 2, align: 'left' },
    ],
    [
      ['Business travel', 'Scope 3 category 6, a separate disclosure', 'Not estimated here'],
      ['Visitors', 'Not employees; their trips are not known', 'Small: visitor bookings only'],
      ['Contractors and temporary staff', 'Not in the HR file', 'Depends on the site'],
      ['Telework home energy', 'Optional in the guidance; no factor agreed yet', 'Under 1% of the total (guess)'],
    ],
  );
}

function access(w: Writer) {
  const d = w.d;
  w.section(4, 'How well each site can be reached, and where staff live');
  for (const s of d.sites) {
    w.h2(`${s.name}`);
    w.table(
      [
        { h: 'Staff who reach the site within', w: 3 },
        { h: '30 min', w: 1 },
        { h: '45 min', w: 1 },
        { h: '60 min', w: 1 },
      ],
      (['pt', 'bike', 'car'] as const).map((m) => [m === 'pt' ? 'Public transport' : m === 'bike' ? 'Bike' : 'Car', pct(s.within[m].m30), pct(s.within[m].m45), pct(s.within[m].m60)]),
    );
    w.p(`Mean PT/car time ratio: ${s.ptCarRatio === null ? 'not known' : nf(s.ptCarRatio, 2)} (1 = as fast as the car).`);
    dotMap(w, s);
  }
}

/** Hectare cells around the site, coloured by the main segment of the people in each. */
function dotMap(w: Writer, s: ReportData['sites'][number]) {
  if (!s.cells.length) return;
  const size = 180;
  w.need(size + 20);
  const { doc } = w;
  const x0 = PAGE.m;
  const y0 = w.y;
  // 30 km around the site, people further away on the edge.
  const R = 30000;
  doc.rect(x0, y0, size, size).fillAndStroke('#fbfcfe', C.line);
  for (const r of [5000, 10000, 20000]) doc.circle(x0 + size / 2, y0 + size / 2, (r / R) * (size / 2)).lineWidth(0.4).dash(2, { space: 2 }).stroke('#cbd5e1').undash();
  const maxP = Math.max(...s.cells.map((c) => c.people));
  doc.save();
  doc.rect(x0, y0, size, size).clip();
  for (const c of s.cells) {
    const k = (size / 2) / R;
    const cx = Math.max(-R, Math.min(R, c.dx));
    const cy = Math.max(-R, Math.min(R, c.dy));
    doc.circle(x0 + size / 2 + cx * k, y0 + size / 2 - cy * k, 1.2 + 3 * Math.sqrt(c.people / maxP)).fillOpacity(0.75).fill(SEGMENT_COLOR[c.segment]).fillOpacity(1);
  }
  doc.restore();
  doc.rect(x0 + size / 2 - 3, y0 + size / 2 - 3, 6, 6).fill(C.ink);
  // Legend on the right.
  let ly = y0 + 4;
  doc.font('M').fontSize(9).fillColor(C.ink).text('Homes by hectare', x0 + size + 20, ly);
  ly += 16;
  for (const k of Object.keys(SEGMENT_COLOR) as (keyof typeof SEGMENT_COLOR)[]) {
    doc.circle(x0 + size + 24, ly + 4, 3.5).fill(SEGMENT_COLOR[k]);
    doc.font('R').fontSize(8.5).fillColor(C.text).text(SEGMENT_NAME[k], x0 + size + 34, ly);
    ly += 14;
  }
  doc.font('R').fontSize(8).fillColor(C.muted).text(`Black square: the site. Rings at 5, 10 and 20 km; homes beyond 30 km sit on the edge. Dot size: people in the cell. ${nf(s.cells.reduce((a, c) => a + c.people, 0))} people in ${nf(s.cells.length)} cells.`, x0 + size + 20, ly + 6, { width: W - size - 20, lineGap: 2 });
  w.y = y0 + size + 14;
}

function split(w: Writer) {
  const d = w.d;
  w.section(5, 'Main commute mode: the benefit held, the best option, and what people declare');
  w.stack('Allocated', 'Benefit each person holds', d.split.allocated);
  w.stack('Modelled', 'Best option from routing', d.split.modelled);
  w.stack('Declared', 'Survey, extrapolated to all staff', d.split.declared);
  w.legend([...new Set([...d.split.allocated, ...d.split.modelled, ...d.split.declared].map((p) => p.label))]);
  if (d.split.observedCarPct !== null) w.note(`Observed in the car parks: at most ${pct(d.split.observedCarPct, 1)} of staff a day. ${d.split.observedBasis ?? ''}`);
  w.note(`Declared shares are per commuting day. Survey coverage: ${pct(d.split.coverage.surveyedPct, 1)} surveyed, ${pct(d.split.coverage.extrapolatedPct, 1)} extrapolated, ${pct(d.split.coverage.modelledPct, 1)} modelled.`);
  w.h2('Declared split by site');
  for (const s of d.sites) w.stack(s.name, `${nf(s.headcount)} staff`, s.declared);
  w.h2('Drive-alone share over the years');
  if (d.split.trend.length > 1) w.columns(d.split.trend.map((t) => ({ label: String(t.year), value: t.carSharePct, text: pct(t.carSharePct, 1), color: MODE_COLOR.car })), { h: 90, max: 100 });
  else w.p(`Only ${d.split.trend[0]?.year ?? d.year} is in Pendular so far (${pct(d.split.trend[0]?.carSharePct ?? d.carDriverPct, 1)} drive alone): the trend starts with the next survey.`);
}

function distances(w: Writer) {
  const d = w.d;
  w.section(6, 'How far staff live, and how many days they come');
  w.h2(`One-way road distance (median ${nf(d.medianKm, 1)} km, mean ${nf(d.meanKm, 1)} km)`);
  w.columns(d.distanceBands.map((b) => ({ label: b.label, value: b.people })), { h: 120 });
  w.h2(`Days on site a week (telework ${pct(d.teleworkPct, 1)} of working days)`);
  w.columns(d.daysOnSite.map((x) => ({ label: `${x.days} day${x.days === 1 ? '' : 's'}`, value: x.people, color: '#5b86e5' })), { h: 110 });
  w.note('Days from the survey week; people who did not answer take the shares of similar colleagues, rounded to whole days.');
}

function co2(w: Writer) {
  const d = w.d;
  w.section(7, `Employee commuting, ${d.year}, distance-based method`);
  w.tiles([
    { label: 'Total, full life cycle', value: `${nf(d.co2.total, 1)} t`, sub: 'Headline figure (mobitool "sum")', accent: true },
    { label: 'Total, direct only', value: `${nf(d.co2.totalDirect, 1)} t`, sub: 'Tank-to-wheel (mobitool "direct")' },
    { label: 'Per FTE', value: `${nf(d.co2.perFte, 2)} t`, sub: `Per commuter ${nf(d.co2.perCommuter, 2)} t` },
    { label: 'Staff causing 80%', value: pct(d.co2.top80StaffPct), sub: 'of the life-cycle tonnes' },
  ]);
  w.h2('By mode, t CO2e (life cycle, direct only)');
  w.hbars(
    d.co2.byMode.filter((m) => m.mode !== 'telework').map((m) => ({ label: MODE_NAMES[m.mode] ?? m.mode, value: m.t, color: MODE_COLOR[m.mode], text: `${nf(m.t, 1)} t (${nf(m.tDirect, 1)} t direct)` })),
    { lw: 120 },
  );
  w.h2('By site');
  w.table(
    [
      { h: 'Site', w: 3 },
      { h: 'FTE', w: 1 },
      { h: 't CO2e life cycle', w: 1.6 },
      { h: 't CO2e direct', w: 1.4 },
      { h: 't per FTE', w: 1.2 },
    ],
    d.sites.map((s) => [s.name, nf(s.fte, 1), nf(s.tCo2e, 1), nf(s.tCo2eDirect, 1), s.fte ? nf(s.tCo2e / s.fte, 2) : '-']),
    { total: ['All', nf(d.totals.fte, 1), nf(d.co2.total, 1), nf(d.co2.totalDirect, 1), nf(d.co2.perFte, 2)] },
  );
  w.h2('Disclosure (GHG Protocol Scope 3 Standard, ch. 11)');
  w.table(
    [
      { h: 'Item', w: 2 },
      { h: 'Value', w: 5, align: 'left' },
    ],
    [
      ['Category', '7, employee commuting'],
      ['Total', `${nf(d.co2.total, 1)} t CO2e (life cycle); ${nf(d.co2.totalDirect, 1)} t CO2e direct only. No offsets netted.`],
      ['Method', 'Distance-based: one-way routed km x 2 x days a year by mode x factor per person-km'],
      ['Factors', `${d.factorVersion}, GWP100a`],
      ['Data', `Survey (${pct(d.split.coverage.surveyedPct, 1)} answered), HR file, routed home addresses`],
      ['Primary data', `${pct(d.co2.bySource.surveyed, 1)} of tonnes from surveyed staff, ${pct(d.co2.bySource.extrapolated, 1)} extrapolated, ${pct(d.co2.bySource.modelled, 1)} modelled`],
      ['Base year', `${d.baseYear}; recalculated when headcount or the boundary changes by more than 5%, or the factor version changes`],
      ['Bridge to base year', d.baseYear === d.year ? 'Starts next year (headcount, mode shift, distance, factors)' : `From ${d.baseYear}`],
    ],
    { size: 8 },
  );
}

function parking(w: Writer) {
  const d = w.d;
  w.section(8, 'Supply, allocation, use and money');
  const pk = d.parking;
  if (!pk) {
    w.p('Parking figures need the parking engine (not available in mock mode).');
    return;
  }
  w.tiles([
    { label: 'Spaces per 100 FTE', value: nf(pk.spacesPer100Fte, 1), sub: `${nf(d.totals.spaces)} spaces`, accent: true },
    { label: 'Mean occupancy', value: pct(pk.byCarPark.reduce((a, c) => a + c.avgOccupancyPct * c.spaces, 0) / (pk.byCarPark.reduce((a, c) => a + c.spaces, 0) || 1)), sub: `Working days ${pk.from} to ${pk.to}` },
    { label: 'Released space-days', value: nf(pk.releases.released), sub: `${nf(pk.releases.rebooked)} used again (${pct((pk.releases.rebooked / (pk.releases.released || 1)) * 100)})` },
    { label: 'On the waitlist', value: nf(pk.waitlist), sub: 'Permit requests waiting today' },
  ]);
  w.h2('Car parks');
  w.table(
    [
      { h: 'Car park', w: 3 },
      { h: 'Kind', w: 1.2, align: 'left' },
      { h: 'Spaces', w: 1 },
      { h: 'Permits', w: 1 },
      { h: 'Mean use', w: 1.2 },
      { h: 'Peak day', w: 1.2 },
    ],
    pk.byCarPark.map((c) => [c.name, c.kind, c.spaces, c.permits, pct(c.avgOccupancyPct), pct(c.peakOccupancyPct)]),
    { total: ['All', '', pk.byCarPark.reduce((a, c) => a + c.spaces, 0), pk.byCarPark.reduce((a, c) => a + c.permits, 0), '', ''] },
  );
  w.h2('Occupancy by weekday');
  w.columns(pk.occupancyByWeekday.map((x) => ({ label: x.weekday.charAt(0).toUpperCase() + x.weekday.slice(1), value: x.pct, text: pct(x.pct) })), { h: 80, max: 100 });
  w.h2('Permits by tier family');
  const CAT: Record<string, string> = { yearly: 'Yearly (open tier)', reducedMobility: 'Reduced mobility (need tier)', carpool: 'Carpool crews', occasional: 'Occasional', visitor: 'Visitor', reserve: 'Reserve', other: 'Other' };
  w.hbars(pk.permitsByCategory.map((c) => ({ label: CAT[c.category] ?? c.category, value: c.count })), { lw: 160 });
  w.h2('Money, year to date');
  const KIND: Record<string, string> = { permitFee: 'Permit fees', occasionalFee: 'Occasional days', visitorCharge: 'Visitor charges', releaseCredit: 'Release credits', closureCredit: 'Closure credits', ptSubsidy: 'PT subsidies', bikeSubsidy: 'Bike subsidies', mobilityBudget: 'Mobility budgets', travelRefund: 'Business travel refunds', rentedSpaces: 'Rented spaces' };
  w.table(
    [
      { h: 'Line', w: 3 },
      { h: 'CHF', w: 2 },
    ],
    pk.finance.lines.filter((l) => l.chf !== 0).map((l) => [KIND[l.kind] ?? l.kind, chf(l.chf)]),
    { total: ['Net (revenue less costs)', chf(pk.finance.netChf)] },
  );
  w.note('Parking revenue can fund the mobility plan (Vaud employer manual, step 4).');
}

function potential(w: Writer) {
  const d = w.d;
  w.section(9, 'Who could commute differently, and what it would save');
  const f = (id: string) => d.potential.finders.find((x) => x.id === id)?.count ?? 0;
  w.table(
    [
      { h: 'Lever', w: 3 },
      { h: 'People', w: 1 },
      { h: 'What it means', w: 4, align: 'left' },
    ],
    [
      ['Could switch to PT', f('couldSwitch'), `Hold a permit, with a PT trip under 1.3x the car time; about ${nf(d.potential.couldSwitchT, 1)} t CO2e a year if they switch`],
      ['Bike potential', f('bikePotential'), `Live within bike or e-bike range, without a big climb; about ${nf(d.potential.bikeT, 1)} t CO2e a year if their car days move to the e-bike`],
      ['Park and Rail', f('parkRail'), 'A station on the way makes the train the faster option for most of the trip'],
      ['Carpool potential', f('carpoolPotential'), `${nf(d.potential.carpool.crews)} possible crews on ${nf(d.potential.carpool.corridors)} corridors, ${nf(d.potential.carpool.spacesFreed)} spaces freed`],
      ['Shuttle candidates', d.potential.shuttles.people, `${nf(d.potential.shuttles.count)} lines, ${chf(d.potential.shuttles.yearlyCostChf)} a year, ${nf(d.potential.shuttles.spacesFreed)} spaces freed`],
      ['Bad PT', f('badPt'), 'No realistic PT trip: keep a space for them (need tier)'],
      ['Shift gap', f('shiftGap'), 'Start before the first PT trip arrives'],
    ],
  );
  w.h2('What staff say would make them switch (survey)');
  const LEVER: Record<string, string> = { ptSubsidy75: 'PT subsidy at 75%', carpoolPartner: 'A carpool partner', guaranteedRideHome: 'Guaranteed ride home', bikeParking: 'Secure bike parking and showers', shuttle: 'A shuttle from the station', flexibleStart: 'Start 30 min later' };
  w.hbars(
    d.potential.willingness.map((l) => ({ label: LEVER[l.lever] ?? l.lever, value: l.realistic, text: `${nf(l.realistic)} realistic (${nf(l.yes)} yes, ${nf(l.maybe)} maybe)` })),
    { lw: 160 },
  );
  w.note('"Realistic": yes or maybe, from people whose modelled alternative fits the lever. CO2 savings use each person\'s modelled yearly kg by car and by the alternative.');
}

function measures(w: Writer) {
  const d = w.d;
  w.section(10, 'What is in place, what it costs, and the targets to set');
  w.table(
    [
      { h: 'Measure', w: 3 },
      { h: 'People or days', w: 1.2 },
      { h: 'CHF year to date', w: 1.5 },
      { h: 'Note', w: 3.5, align: 'left' },
    ],
    d.measures.map((m) => [m.name, m.holders, m.chfYear === null ? '-' : chf(m.chfYear), m.note]),
  );
  w.h2('Targets');
  w.p('No targets are set in Pendular yet. Each objective of the action plan should name its indicator, the value to reach and the year (Vaud employer manual, step 4). The indicators below are the ones this report tracks every year:');
  w.table(
    [
      { h: 'Indicator', w: 3 },
      { h: `${d.year}`, w: 1.3 },
      { h: 'Target', w: 1.3 },
      { h: 'Year', w: 1 },
    ],
    [
      ['Commuting t CO2e (life cycle)', nf(d.co2.total, 1), 'to set', '-'],
      ['t CO2e per FTE', nf(d.co2.perFte, 2), 'to set', '-'],
      ['Drive-alone share of commuting days', pct(d.carDriverPct, 1), 'to set', '-'],
      ['Parking spaces per 100 FTE', d.parking ? nf(d.parking.spacesPer100Fte, 1) : '-', 'to set', '-'],
      ['PT subsidy holders', nf(d.measures.find((m) => m.id === 'ptSubsidy')?.holders ?? 0), 'to set', '-'],
      ['Released space-days used again', d.parking ? pct((d.parking.releases.rebooked / (d.parking.releases.released || 1)) * 100) : '-', 'to set', '-'],
    ],
  );
}

function method(w: Writer) {
  const d = w.d;
  w.section(11, 'How the figures are made');
  w.bullets([
    'Standard: GHG Protocol Scope 3 Standard, category 7, distance-based method (technical guidance, ch. 7). Average-data fallback: staff without a routed address take their site\'s median distance per mode.',
    `Boundary: all staff in the HR file, all sites in the scope, calendar year ${d.year}. Telework counted as days off site, without home energy. Contractors and business travel out (section 3).`,
    `Activity data: home addresses from the HR file and the employee app, routed per mode (car, PT, bike) by the PathWorks engines; one-way distance x 2 x days a week x ${d.options.workingWeeksPerYear} weeks. Straight line x ${d.options.roadFactor} where a mode has no route.`,
    'Mode per person, in this order: the survey week (declared); for people who did not answer, the shares of similar people who did (same site, PT segment, permit or not); else the best modelled option.',
    `Car: factor per vehicle-km, 1 occupant alone, the survey's occupants in a carpool (else ${d.options.carpoolOccupants}), electric when declared. PT: ${Object.entries(d.options.ptMix).map(([k, v]) => `${Math.round(v * 100)}% ${k}`).join(', ')}, as legs are not known per person. Park and Rail: car to the station, then regional train.`,
    `Emission factors: ${d.factorVersion}, GWP100a, all Kyoto gases. Headline: full life cycle (column "sum": direct, energy chain, vehicle, maintenance, end of life, road), as SBB reports. Alongside: direct only (columns "direct" and "direct, non-exhaust"), as the federal Exemplary Energy and Climate group reports. The car's life-cycle factor is 65% above its direct one; trains and trams are almost all upstream.`,
    `Base year ${d.baseYear}. Recalculated when headcount or the boundary changes by more than 5%, or when the factor version changes.`,
  ]);
  w.h2('Data quality');
  w.table(
    [
      { h: 'Source of the person\'s figure', w: 4 },
      { h: 'Share of staff', w: 1.5 },
      { h: 'Share of t CO2e', w: 1.5 },
    ],
    [
      ['Surveyed (declared this year)', pct((d.totals.surveyed / (d.totals.headcount || 1)) * 100, 1), pct(d.co2.bySource.surveyed, 1)],
      ['Extrapolated from similar colleagues', pct((d.totals.extrapolated / (d.totals.headcount || 1)) * 100, 1), pct(d.co2.bySource.extrapolated, 1)],
      ['Modelled best option', pct(((d.totals.headcount - d.totals.surveyed - d.totals.extrapolated) / (d.totals.headcount || 1)) * 100, 1), pct(d.co2.bySource.modelled, 1)],
    ],
  );
  w.h2('Limits');
  w.bullets([
    'Declared modes are what people say about a typical week; car park counts give an upper bound for driving (section 5).',
    'The bus factor is a 13 m diesel city bus (mobitool has no regional fleet average): likely high for electric city lines.',
    'Motorbikes are counted as cars (no motorbike row in the factors used).',
  ]);
}

function appendix(w: Writer) {
  const d = w.d;
  w.section(12, 'Tables per site and mode, factors, glossary');
  const siteName = (id: string) => d.sites.find((s) => s.siteId === id)?.name ?? id;
  const direct = new Map(d.co2.directRows.map((r) => [`${r.siteId}|${r.mode}`, r.tCo2e]));
  w.table(
    [
      { h: 'Site', w: 2 },
      { h: 'Mode', w: 2, align: 'left' },
      { h: 'Person-km', w: 1.6 },
      { h: 'Days', w: 1.2 },
      { h: 'g/pkm', w: 1 },
      { h: 't LC', w: 1 },
      { h: 't direct', w: 1.1 },
      { h: 'Surveyed', w: 1.2 },
    ],
    d.co2.rows.map((r) => [siteName(r.siteId), MODE_NAMES[r.mode] ?? r.mode, r.personKm, r.days, nf(r.factor.gPerPkm, 1), nf(r.tCo2e, 1), nf(direct.get(`${r.siteId}|${r.mode}`) ?? 0, 1), pct(r.coverage.surveyedPct)]),
    { size: 7.5, total: ['All', '', d.co2.rows.reduce((a, r) => a + r.personKm, 0), d.co2.rows.reduce((a, r) => a + r.days, 0), '', nf(d.co2.total, 1), nf(d.co2.totalDirect, 1), ''] },
  );
  w.h2('Emission factors, g CO2e');
  w.table(
    [
      { h: 'Row', w: 4 },
      { h: 'Life cycle', w: 1.3 },
      { h: 'Direct only', w: 1.3 },
    ],
    d.factors.map((f) => [f.label, nf(f.lifecycle, 2), nf(f.direct, 2)]),
    { size: 8 },
  );
  w.note(`${d.factorVersion}. Car rows per vehicle-km (per person-km x 1.6 occupants); the others per person-km.`);
  w.h2('Glossary');
  w.table(
    [
      { h: 'English', w: 2 },
      { h: 'Français', w: 2, align: 'left' },
      { h: 'Deutsch', w: 2, align: 'left' },
    ],
    [
      ['Commuting', 'Pendularité', 'Pendlerverkehr'],
      ['Mobility plan', 'Plan de mobilité', 'Mobilitätsplan'],
      ['Modal split', 'Répartition modale', 'Modalsplit'],
      ['Public transport (PT)', 'Transports publics (TP)', 'Öffentlicher Verkehr (ÖV)'],
      ['Park and Rail', 'P+Rail', 'P+Rail'],
      ['Carpool', 'Covoiturage', 'Fahrgemeinschaft'],
      ['Parking permit', 'Macaron / autorisation de parking', 'Parkbewilligung'],
      ['Full-time equivalent (FTE)', 'Équivalent plein temps (EPT)', 'Vollzeitäquivalent (VZÄ)'],
      ['Person-km', 'Voyageur-km', 'Personenkilometer'],
      ['Life cycle', 'Cycle de vie', 'Lebenszyklus'],
      ['Direct emissions', 'Émissions directes', 'Direkte Emissionen'],
      ['Base year', "Année de référence", 'Basisjahr'],
    ],
    { size: 8 },
  );
}

/** Renders the report. `sections` lists the section titles drawn, in order (all twelve). */
export async function renderReportPdf(d: ReportData): Promise<{ bytes: Uint8Array; sections: string[]; pages: number }> {
  const w = new Writer(d);
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    w.doc.on('data', (c: Buffer) => chunks.push(c));
    w.doc.on('end', () => resolve());
    w.doc.on('error', reject);
  });
  cover(w);
  summary(w);
  scope(w);
  access(w);
  split(w);
  distances(w);
  co2(w);
  parking(w);
  potential(w);
  measures(w);
  method(w);
  appendix(w);
  w.footer();
  const pages = w.doc.bufferedPageRange().count;
  w.doc.end();
  await done;
  return { bytes: new Uint8Array(Buffer.concat(chunks)), sections: w.sections, pages };
}
