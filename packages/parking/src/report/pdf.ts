/**
 * The climate report as a PDF (G5, was the T10 commuting and parking report), node only (pdfkit):
 * GHG Protocol Scope 3 category 7 (commuting) and 6 (business travel) in one report, as the
 * federal Exemplary Energy and Climate report puts business and commuting travel in one section.
 * Fleet vehicles are shown beside category 6 as Scope 1 and 2. Ten sections:
 *
 *  1 Cover · 2 Summary · 3 Scope and boundary · 4 Commuting (splits by source, distances and
 *  days, reach and best way per site) · 5 Business travel and travel policy · 6 Survey results ·
 *  7 CO2: Scope 3 categories 7 and 6 (fleet vehicles as Scope 1 and 2) · 8 Shift potential,
 *  measures and targets · 9 Method, factors and glossary · 10 Annex: site access in detail
 *  (Prism's other pages; only with a recorded field). Review fixes of 10 Dec 2026 (Cyprien).
 *
 * Parking supply, use and money moved to the parking and costs report (`renderParkingCostsPdf`,
 * from Finance). Headline CO2 uses mobitool's full life-cycle factors; the direct-only figure is
 * shown next to it. Counts and hectare cells only: no employee is named (the report leaves the desk).
 */
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { SplitPart } from '../contract/dto.js';
import { MODE_NAMES, type ReportData, type CostCentreYear } from './data.js';
import { fmtChf, fmtNumber } from '../format.js';
import { prismAnnexPages, prismPages } from './prismPages.js';

export const REPORT_SECTIONS = [
  'Cover',
  'Summary',
  'Scope and boundary',
  'Commuting',
  'Business travel and travel policy',
  'Survey results',
  'CO2: GHG Protocol Scope 3 categories 7 and 6',
  'Shift potential, measures and targets',
  'Method, factors and glossary',
  'Annex: site access in detail',
] as const;

/** G7: the parking and costs report (from Finance). */
export const PARKING_COSTS_SECTIONS = ['Cover', 'Summary', 'Supply and use', 'Money and car parks', 'Costs by cost centre'] as const;

const FONT_DIR = fileURLToPath(new URL('./fonts/', import.meta.url));

// PathWorks Tech design system: one blue for emphasis, slate text, hairlines.
export const C = {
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
  parkRail: '#7a5ba8',
  parkRide: '#b39ddb',
  pt: '#1d4ed8',
  ptSubsidy: '#1d4ed8',
  bike: '#00897b',
  ebike: '#26a69a',
  bikeSubsidy: '#00897b',
  walk: '#8bc34a',
  budget: '#8a63c9',
  telework: '#94a3b8',
  none: '#cbd5e1',
  unknown: '#e2e8f0',
  noWay: '#e2e8f0',
};
const TRAVEL_COLOR: Record<string, string> = { pt: '#1d4ed8', fleetCar: '#41618b', ownCar: '#a84c2b', fleetBike: '#2f7d5b', partner: '#7a5ba8', video: '#8a94a6' };
const TRAVEL_NAME: Record<string, string> = { pt: 'Train and bus', fleetCar: 'Fleet car', ownCar: 'Own car', fleetBike: 'Fleet e-bike', partner: 'Car sharing', video: 'Held by video' };
const KIND_NAME: Record<string, string> = { car: 'Petrol car', van: 'Van', ev: 'Electric car', ebike: 'E-bike', cargoBike: 'Cargo bike' };
const CLAIM_NAME: Record<string, string> = { ptTicket: 'PT tickets', kmAllowance: 'Km allowance (own car)', parking: 'Parking', other: 'Other' };
const SEGMENT_COLOR = { goodPt: '#1d4ed8', cycling: '#00897b', noAlternative: '#d98a3d' } as const;
const SEGMENT_NAME = { goodPt: 'Good PT', cycling: 'Cycling distance', noAlternative: 'No alternative' } as const;

export const PAGE = { w: 595.28, h: 841.89, m: 50 } as const;
export const W = PAGE.w - 2 * PAGE.m;

// One format with the screens (R4): "1’000", "CHF 1’000".
export const nf = (n: number, d = 0) => fmtNumber(n, d);
const chf = (n: number) => fmtChf(Math.round(n), { decimals: 0 });
export const pct = (n: number, d = 0) => `${nf(n, d)}%`;

type Doc = InstanceType<typeof PDFDocument>;

export class Writer {
  readonly doc: Doc;
  readonly sections: string[] = [];
  constructor(
    readonly d: ReportData,
    readonly title = `Climate report ${d.year}`,
    readonly list: readonly string[] = REPORT_SECTIONS,
  ) {
    this.doc = new PDFDocument({ size: 'A4', margins: { top: PAGE.m, bottom: PAGE.m, left: PAGE.m, right: PAGE.m }, bufferPages: true, info: { Title: `${title}, ${d.company.name}`, Author: 'Pendular', Subject: list === REPORT_SECTIONS ? 'Commuting and business travel, GHG Scope 3 categories 7 and 6' : 'Parking supply, use and costs', Creator: 'Pendular' } });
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
    const title = this.list[n - 1]!;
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

  /** Height a list of bullets takes. */
  bulletsHeight(items: string[]): number {
    this.doc.font('R').fontSize(9.5);
    return items.reduce((a, it) => a + this.doc.heightOfString(it, { width: W - 12, lineGap: 2 }) + 3, 2);
  }

  /** `keep`: the list stays on one page (moved whole to the next page when it does not fit). */
  bullets(items: string[], keep = false) {
    if (keep) {
      const h = this.bulletsHeight(items);
      if (h < PAGE.h / 2) this.need(h);
    }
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
    // A label or sub line that wraps makes every tile of the row taller, so nothing spills out of its box.
    this.doc.font('R').fontSize(8);
    const lineH = this.doc.heightOfString('X', { width: tw - 20 });
    const extra = Math.max(0, ...ts.map((t) => this.doc.heightOfString(t.label, { width: tw - 20 }))) - lineH;
    this.doc.fontSize(7.5);
    const subH = Math.max(0, ...ts.map((t) => (t.sub ? this.doc.heightOfString(t.sub, { width: tw - 20 }) : 0)));
    const h = Math.max(78, 54 + extra + subH + 8);
    this.need(h + 10);
    const y0 = this.y;
    ts.forEach((t, i) => {
      const x = PAGE.m + i * (tw + gap);
      this.doc.roundedRect(x, y0, tw, h, 6).fillAndStroke(t.accent ? C.blueSoft : '#ffffff', t.accent ? '#c7d7fb' : C.line);
      this.doc.font('R').fontSize(8).fillColor(C.muted).text(t.label, x + 10, y0 + 10, { width: tw - 20 });
      // The value stays on one line: a long value gets a smaller font rather than wrapping into the sub line.
      let size = 18;
      this.doc.font('B');
      while (size > 11 && this.doc.fontSize(size).widthOfString(t.value) > tw - 20) size -= 1;
      this.doc.fontSize(size).fillColor(t.accent ? C.blue : C.ink).text(t.value, x + 10, y0 + 28 + extra + (18 - size) / 2, { width: tw - 20, lineBreak: false });
      if (t.sub) this.doc.font('R').fontSize(7.5).fillColor(C.muted).text(t.sub, x + 10, y0 + 54 + extra, { width: tw - 20 });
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
    // A heading stays on one line: a slightly smaller font first; one still too long wraps and the header row grows.
    this.doc.font('M');
    const hSize = cols.map((c, i) => {
      let f = size - 0.5;
      while (f > size - 2 && this.doc.fontSize(f).widthOfString(c.h) > ws[i]! - 6) f -= 0.5;
      return f;
    });
    const headH = Math.max(rowH + 2, ...cols.map((c, i) => this.doc.fontSize(hSize[i]!).heightOfString(c.h, { width: ws[i]! - 6 }) + 10));
    const header = () => {
      this.doc.rect(PAGE.m, this.y, W, headH).fill(C.soft);
      const y0 = this.y;
      let x = PAGE.m;
      cols.forEach((c, i) => {
        this.doc.font('M').fontSize(hSize[i]!).fillColor(C.muted).text(c.h, x + 3, y0 + 4, { width: ws[i]! - 6, align: c.align ?? (i === 0 ? 'left' : 'right') });
        x += ws[i]!;
      });
      this.y = y0 + headH;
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
      if (w > 24) this.doc.font('M').fontSize(7.5).fillColor(['none', 'unknown', 'noWay', 'walk', 'parkRide'].includes(p.label) ? C.ink : '#ffffff').text(`${Math.round(p.pct)}%`, x, y0 + 6.5, { width: w, align: 'center' });
      x += w;
    }
    this.y = Math.max(this.y, y0 + h) + 10;
  }

  /** Swatch and name of each key, on as many lines as it takes. */
  legend(keys: string[]) {
    let x = PAGE.m;
    let y0 = this.y;
    for (const k of keys) {
      const name = MODE_NAMES[k] ?? k;
      this.doc.font('R').fontSize(7.5);
      const w = this.doc.widthOfString(name) + 18;
      if (x + w > PAGE.m + W) {
        x = PAGE.m;
        y0 += 12;
      }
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
  /** `x`, `width`: a narrower chart (two side by side); the caller sets `y` back for the second. */
  columns(items: { label: string; value: number; text?: string; color?: string }[], opts: { h?: number; max?: number; x?: number; width?: number } = {}) {
    const h = opts.h ?? 110;
    const x0 = opts.x ?? PAGE.m;
    const width = opts.width ?? W;
    this.need(h + 40);
    const y0 = this.y + 12;
    const max = opts.max ?? Math.max(1e-9, ...items.map((i) => i.value));
    const slot = width / items.length;
    const bw = Math.min(46, slot * 0.6);
    this.doc.moveTo(x0, y0 + h).lineTo(x0 + width, y0 + h).lineWidth(0.6).stroke('#94a3b8');
    items.forEach((it, i) => {
      const bh = (it.value / max) * h;
      const x = x0 + i * slot + (slot - bw) / 2;
      if (bh > 0) this.doc.rect(x, y0 + h - bh, bw, bh).fill(it.color ?? C.blue);
      this.doc.font('M').fontSize(8).fillColor(C.ink).text(it.text ?? nf(it.value), x0 + i * slot, y0 + h - bh - 11, { width: slot, align: 'center' });
      this.doc.font('R').fontSize(7.5).fillColor(C.muted).text(it.label, x0 + i * slot, y0 + h + 4, { width: slot, align: 'center' });
    });
    this.y = y0 + h + 26;
  }

  /**
   * U1 (reports review): one bar per working day (booked car spaces), the car spaces as a dashed
   * line, and a red tick under the days with day requests left waiting. Month initials under it.
   */
  strip(days: { date: string; used: number; spaces: number; unmet: number }[], opts: { h?: number; label?: string } = {}) {
    const h = opts.h ?? 70;
    this.need(h + 40);
    const y0 = this.y + 6;
    const cap = Math.max(1, ...days.map((d) => d.spaces), ...days.map((d) => d.used));
    const lo = Math.floor(Math.min(cap, ...days.map((d) => d.used)) * 0.6);
    const yOf = (v: number) => y0 + h - ((v - lo) / (cap - lo || 1)) * h;
    const lw = 26;
    const bw = (W - lw) / Math.max(1, days.length);
    this.doc.font('R').fontSize(7).fillColor(C.muted).text(nf(cap), PAGE.m, yOf(cap) - 4, { width: lw - 4, align: 'right' });
    this.doc.text(nf(lo), PAGE.m, y0 + h - 4, { width: lw - 4, align: 'right' });
    days.forEach((d, i) => {
      const x = PAGE.m + lw + i * bw;
      const top = yOf(Math.max(lo, d.used));
      if (y0 + h - top > 0) this.doc.rect(x, top, Math.max(bw - 0.4, 0.4), y0 + h - top).fill(C.blue);
      if (d.unmet > 0) this.doc.rect(x, y0 + h + 2, Math.max(bw - 0.4, 0.4), Math.min(2 + d.unmet / 3, 6)).fill('#c2410c');
    });
    this.doc.moveTo(PAGE.m + lw, yOf(cap)).lineTo(PAGE.m + W, yOf(cap)).dash(2, { space: 2 }).lineWidth(0.6).stroke(C.ink).undash();
    let last = '';
    days.forEach((d, i) => {
      const m = d.date.slice(5, 7);
      if (m === last) return;
      last = m;
      this.doc.font('R').fontSize(7).fillColor(C.muted).text(MONTHS[Number(m) - 1]!.slice(0, 3), PAGE.m + lw + i * bw, y0 + h + 10, { lineBreak: false });
    });
    this.y = y0 + h + 24;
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
      this.doc.font('R').fontSize(7.5).fillColor(C.muted).text(`${this.d.company.name} · ${this.title} · ${this.d.scopeName}`, PAGE.m, y, { width: W - 60, lineBreak: false });
      this.doc.text(`${i + 1} / ${range.count}`, PAGE.m + W - 60, y, { width: 60, align: 'right', lineBreak: false });
      this.doc.page.margins.bottom = bottom;
    }
  }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "9 December 2026": one date format in the report. */
export const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
/** W2: a factor version with its ISO date written out ("mobitool-Faktoren v3.1 (8 April 2025)"). */
const versionText = (v: string) => v.replace(/\d{4}-\d\d-\d\d/g, (x) => day(x));
/** "9 Sep" */
const dayShort = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]!.slice(0, 3)}`;

function cover(w: Writer, standard: string, purpose: string, co2 = true) {
  const { doc, d } = w;
  w.sections.push(w.list[0]!);
  doc.rect(0, 0, PAGE.w, 300).fill(C.blue);
  doc.font('B').fontSize(13).fillColor('#ffffff').text(co2 ? 'Mobility and climate' : 'Mobility', PAGE.m, 60);
  doc.font('B').fontSize(30).fillColor('#ffffff').text(w.title, PAGE.m, 150, { width: W });
  doc.font('R').fontSize(13).fillColor('#dbe6fd').text(`${d.company.name} · ${d.scopeName}`, PAGE.m, doc.y + 8, { width: W });
  w.y = 340;
  const entities = d.company.legalEntities.filter((x) => x !== d.company.name);
  const ty = d.travelYear;
  const rows: [string, string][] = [
    ['Company', entities.length ? `${d.company.legalEntities.join(' and ')}` : d.company.name],
    ['Sites', d.sites.map((s) => `${s.name}, ${s.address}`).join('\n')],
    ['Reporting period', `1 January to 31 December ${d.year}; data up to ${day(d.today)}`],
    ...(co2 && d.climate && ty && ty.factor > 1 ? [['Business travel', `Trips from ${day(ty.from)} to ${day(ty.to)}, the first in the trip search: the measured tonnes, and a full-year estimate beside them`] as [string, string]] : []),
    ...(co2 ? [['Base year', `${d.baseYear} (first year on record)`] as [string, string]] : []),
    ['Report date', day(d.today)],
    ['Standard', standard],
    ...(co2 ? [['Emission factors', `${versionText(d.factorVersion)}; full life cycle for the headline, direct only alongside${d.modules.fleet ? '; fleet vehicles as Scope 1 and 2' : ''}`] as [string, string]] : []),
    ['Prepared for', purpose],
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

/** Trips actually made (held by video is a meeting, not a trip). */
function tripsMade(d: ReportData): { made: number; pt: number; video: number } {
  const c = d.climate;
  if (!c) return { made: 0, pt: 0, video: 0 };
  const video = c.travel.byMode.find((m) => m.mode === 'video')?.trips ?? 0;
  return { made: c.travel.trips + c.fleet.trips - video, pt: c.travel.byMode.find((m) => m.mode === 'pt')?.trips ?? 0, video };
}

/** "about 20.1 t for a full year" when the travel data covers part of the year. */
function fullYear(d: ReportData, t: number, digits = 1): string {
  const f = d.travelYear?.factor ?? 1;
  return f > 1 ? `about ${nf(t * f, digits)} t for a full year` : '';
}

function summary(w: Writer) {
  const d = w.d;
  const c = d.climate;
  const ty = d.travelYear;
  w.section(2, `${d.company.name}, ${d.scopeName}, ${d.year}`);
  const prev = d.split.trend.filter((t) => t.year < d.year).at(-1);
  const fleetT = c ? c.fleet.scope1T + c.fleet.scope2T : 0;
  // Modules (14 Dec): parts of a switched-off module go, unless they hold figures from before the switch.
  const m = d.modules;
  const fleetOn = m.fleet || !!c?.fleet.trips;
  const claimsOn = m.travelExpense || !!c?.policy.claims.sent;
  w.tiles([
    { label: 'Commuting, cat. 7', value: `${nf(d.co2.total)} t`, sub: `Life cycle, ${nf(d.co2.perFte, 2)} t per FTE; direct ${nf(d.co2.totalDirect)} t`, accent: true },
    c
      ? { label: 'Business travel, cat. 6', value: `${nf(c.travel.tCo2e, 1)} t`, sub: ty && ty.factor > 1 ? `${dayShort(ty.from)} to ${dayShort(ty.to)}; ${fullYear(d, c.travel.tCo2e)}` : 'Trips in the trip search' }
      : { label: 't CO2e per FTE', value: nf(d.co2.perFte, 2), sub: `${nf(d.totals.fte)} FTE, ${nf(d.totals.headcount)} staff` },
    c && fleetOn ? { label: 'Fleet vehicles, Scope 1-2', value: `${nf(fleetT, 1)} t`, sub: `Fuel and electricity; ${nf(c.fleet.tCo2e, 1)} t over the life cycle` } : { label: 'Staff', value: nf(d.totals.headcount), sub: `${nf(d.totals.fte)} FTE` },
    { label: 'Drive alone', value: pct(d.carDriverPct, 1), sub: prev ? `${nf(d.carDriverPct - prev.pct, 1)} pts vs ${prev.year}` : 'Of the days on site' },
  ]);
  if (!d.split.trend.some((t) => t.year < d.year)) w.note(`No earlier year on record: ${d.year} is the base year, so the changes against last year and the base year start with the next report.`);
  w.h2('What the year shows');
  const car = d.co2.byMode.find((m) => m.mode === 'car');
  const couldSwitch = d.potential.finders.find((f) => f.id === 'couldSwitch');
  const t = tripsMade(d);
  const bestCar = d.split.best.find((s) => s.label === 'carAlone')?.pct ?? 0;
  const noWay = d.split.best.find((s) => s.label === 'noWay')?.pct ?? 0;
  const obsCar = d.split.observed.find((s) => s.label === 'carAlone')?.pct ?? 0;
  w.bullets([
    `Commuting caused ${nf(d.co2.total)} t CO2e over the full life cycle (${nf(d.co2.totalDirect)} t direct only), ${nf(d.co2.perFte, 2)} t per full-time post. Driving alone is ${car && d.co2.total ? pct((car.t / d.co2.total) * 100) : '0%'} of it; ${pct(d.co2.top80StaffPct)} of staff cause 80% of the tonnes.`,
    ...(c
      ? [
          `Business travel${ty && ty.factor > 1 ? ` from ${day(ty.from)}` : ''}: ${nf(t.made)} trips, ${pct(t.made ? (t.pt / t.made) * 100 : 0)} by train and bus, and ${nf(t.video)} meetings held by video instead. ${nf(c.travel.tCo2e, 1)} t CO2e in category 6${ty && ty.factor > 1 ? ` (${fullYear(d, c.travel.tCo2e)})` : ''}${fleetOn ? ` and ${nf(fleetT, 1)} t from fleet vehicles (Scope 1 and 2)` : ''}. Flights and hotels are not included yet.`,
          `Travel policy: ${pct(c.policy.trips ? (c.policy.within / c.policy.trips) * 100 : 0)} of trips within it; ${nf(c.policy.approvedOutside)} approved outside it${claimsOn ? `; ${pct(c.policy.claims.sent ? (c.policy.claims.auto / c.policy.claims.sent) * 100 : 0)} of claims approved on sending` : ''}.`,
        ]
      : []),
    d.split.bestSource === 'prism'
      ? `${pct(d.carDriverPct, 1)} of the days on site are driven alone. On the best way of each home within the company's limits (Prism), the car would be the pick for ${pct(bestCar, 1)} of staff, and ${pct(noWay, 1)} have no way within the limits.${m.parking ? ` On the days someone has a grant, ${pct(obsCar, 1)} are parking days.` : ''}`
      : `${pct(d.carDriverPct, 1)} of the days on site are driven alone, against ${pct(bestCar, 1)} if everyone took their best option${m.parking ? `; on the days someone has a grant, ${pct(obsCar, 1)} are parking days` : ''}.`,
    ...(m.parking ? [`${nf(couldSwitch?.count ?? 0)} space holders have a public transport trip under 1.3 times their car time; moving their car days would save about ${nf(d.potential.couldSwitchT)} t CO2e a year.`] : []),
  ]);
  w.h2('Coverage');
  const rest = Math.max(0, d.totals.headcount - d.totals.surveyed - d.totals.benefit);
  w.p(`${nf(d.totals.answered)} of ${nf(d.totals.headcount)} staff answered this year's mobility survey (${pct((d.totals.answered / Math.max(1, d.totals.headcount)) * 100, 1)}). ${m.parking || d.totals.benefit ? `${nf(d.totals.benefit)} take the mode of a grant they have (permit, carpool permit, PT or bike subsidy)${d.totals.benefitAfterSurvey ? `, ${nf(d.totals.benefitAfterSurvey)} of them because they got it after answering` : ''}. ` : ''}The other ${nf(rest)} take the survey shares of similar colleagues. ${nf(d.totals.withAddress)} home addresses were routed. Section 9 gives the method and the data quality.`);
}

function scope(w: Writer) {
  const d = w.d;
  w.section(3, 'Who and what the report covers');
  // Modules (14 Dec): grants are parking's (permits, subsidies); no parking and none held, no column.
  const grants = d.modules.parking || d.totals.benefit > 0;
  const g = <T,>(x: T[]): T[] => (grants ? x : []);
  w.table(
    [
      { h: 'Site', w: 3 },
      { h: 'Headcount', w: 1.2 },
      { h: 'FTE', w: 1 },
      { h: 'Address routed', w: 1.4 },
      { h: 'Survey answer', w: 1.4 },
      ...g([{ h: 'Attribution', w: 1.4 }]),
      { h: 'Like colleagues', w: 1.4 },
    ],
    d.sites.map((s) => [s.name, s.headcount, nf(s.fte, 1), s.withAddress, s.surveyed, ...g([s.benefit]), s.headcount - s.surveyed - s.benefit]),
    { total: ['All', d.totals.headcount, nf(d.totals.fte, 1), d.totals.withAddress, d.totals.surveyed, ...g([d.totals.benefit]), d.totals.headcount - d.totals.surveyed - d.totals.benefit] },
  );
  w.h2('Boundary');
  w.bullets([
    `Staff: everyone in the HR file of ${d.company.legalEntities.join(' and ')} during ${d.year}, including part-time staff (FTE from the contract %).`,
    `Commuting (category 7): home to work and back, on the days each person works on site. ${d.options.workingWeeksPerYear} working weeks a year. Car alone, carpool, Park and Rail, public transport, e-bike, bike, walking.`,
    'Business travel (category 6): work trips planned in the trip search (train and bus, own car, car sharing), with their claims; meetings held by video instead are counted, with no emissions.' + (d.modules.fleet ? ' Fleet vehicles are the company\'s own: Scope 1 and 2, shown beside it.' : ''),
    'Telework: counted as days not on site. Its home energy is left out (optional in the GHG Protocol guidance).',
  ]);
  w.h2('Left out, with the reason');
  w.table(
    [
      { h: 'What', w: 2 },
      { h: 'Why', w: 4, align: 'left' },
      { h: 'Estimated size', w: 2, align: 'left' },
    ],
    [
      ['Flights and hotels', 'Booked outside the trip search; an import from the travel agency comes later', 'Often the largest part of category 6'],
      ['Trains booked elsewhere', 'Not through the trip search; the SBB Business report can be imported later', 'Small against flights'],
      ['Visitors', 'Not employees; their trips are not known', 'Small: visitor bookings only'],
      ['Contractors and temporary staff', 'Not in the HR file', 'Depends on the site'],
      ['Telework home energy', 'Optional in the guidance; no factor agreed yet', 'Under 1% of the total (guess)'],
    ],
  );
}

function commuting(w: Writer) {
  const d = w.d;
  const s = d.split;
  w.section(4, 'How staff come to work: mode, distance, days and access');
  w.h2('Main commute mode, by source');
  const grants = d.modules.parking || d.totals.benefit > 0;
  w.stack('Used for CO2', grants ? 'Survey, attribution, else like colleagues' : 'Survey, else like colleagues', s.basis);
  if (s.survey.length) w.stack('Survey', `Survey week, ${nf(d.totals.surveyed)} answers (${pct(s.coverage.surveyedPct)})`, s.survey);
  if (s.observed.length && grants) w.stack('Attributions', `${pct(s.observedKnownPct)} of working days with an attribution`, s.observed);
  w.stack('Best option', s.bestSource === 'prism' ? `Prism, best way of each home within the limits` : 'Commute records, best option', s.best);
  w.legend([...new Set([s.basis, s.survey, s.observed, s.best].flat().map((p) => p.label))]);
  w.note(
    [
      `Shares of the days on site, each person split by their days; telework (${pct(d.teleworkPct, 1)} of working days) is shown with the days on site below.`,
      'Survey: what people say about their survey week.',
      grants
        ? `Used for CO2: each person's survey week, unless they got an attribution after answering (a space means driving, a PT or bike subsidy PT or bike, on their days on site); without an answer, the attribution they have (telework share of similar colleagues); else the survey shares of similar colleagues${s.coverage.modelledPct > 0 ? `, else their best option (${pct(s.coverage.modelledPct, 1)})` : ''}.`
        : `Used for CO2: each person's survey week; without an answer, the survey shares of similar colleagues${s.coverage.modelledPct > 0 ? `, else their best option (${pct(s.coverage.modelledPct, 1)})` : ''}.`,
      grants && s.observedFrom && s.observedTo ? `Attributions: weekdays from ${day(s.observedFrom)} to ${day(s.observedTo)} on which a person has one: a space not released or a day booking is a car day, a PT or bike subsidy a PT or bike day.` : '',
      s.bestSource === 'prism' ? `Best option: the first way within the company's limits (on foot, ${d.prism[0]?.view.bikeOn || d.prism[0]?.view.ebikeOn ? 'bike, e-bike, ' : ''}good PT, a car park, the car), as Prism counts it below.${d.prism[0]?.view.bikeOn || d.prism[0]?.view.ebikeOn ? '' : ' Bike and e-bike are not counted as a best way (company setting); their reach is in the chart below.'}` : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
  w.h2('Used for CO2, by site');
  for (const x of d.sites) w.stack(x.name, `${nf(x.headcount)} staff`, x.declared);
  w.h2('Drive-alone share of the days on site, over the years');
  if (s.trend.length > 1) w.columns(s.trend.map((t) => ({ label: String(t.year), value: t.pct, text: pct(t.pct, 1), color: MODE_COLOR.car })), { h: 90, max: 100 });
  else w.p(`Only ${d.year} is on record so far (${pct(d.carDriverPct, 1)} drive alone): the trend starts with the next survey.`);
  distancesAndDays(w);
  access(w);
}

function access(w: Writer) {
  const d = w.d;
  // H3: a site with Prism's field recorded gets Prism's pages (reach and best way here; the rest in the annex).
  // They start on a page of their own, with the heading on top (not alone at the foot of the page before).
  if (d.prism.length) w.page();
  w.h2('How well each site can be reached');
  d.prism.forEach((ps, i) => prismPages(w, ps, i === 0));
  for (const s of d.sites.filter((x) => !d.prism.some((p) => p.siteId === x.siteId))) {
    w.h2(`${s.name}: staff who reach it in time`);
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



/** Distances and days on site side by side. */
function distancesAndDays(w: Writer) {
  const d = w.d;
  const half = (W - 24) / 2;
  const h = 90;
  w.need(h + 80);
  const y0 = w.y + 6;
  const title = (t: string, x: number) => w.doc.font('M').fontSize(10.5).fillColor(C.ink).text(t, x, y0, { width: half });
  title(`One-way road distance (median ${nf(d.medianKm, 1)} km)`, PAGE.m);
  title(`Days on site a week (telework ${pct(d.teleworkPct, 1)})`, PAGE.m + half + 24);
  const yc = y0 + 16;
  w.y = yc;
  w.columns(d.distanceBands.map((b) => ({ label: b.label.replace(' and more', '+').replace('under ', '< ').replace(' to ', '–'), value: b.people })), { h, x: PAGE.m, width: half });
  const yEnd = w.y;
  w.y = yc;
  w.columns(d.daysOnSite.map((x) => ({ label: `${x.days} day${x.days === 1 ? '' : 's'}`, value: x.people, color: '#5b86e5' })), { h, x: PAGE.m + half + 24, width: half });
  w.y = Math.max(yEnd, w.y);
  w.note(`People by one-way road distance (mean ${nf(d.meanKm, 1)} km) and by days on site a week, from the same sources as the mode (survey, attribution, like colleagues), rounded to whole days.`);
}

function businessTravel(w: Writer) {
  const d = w.d;
  const c = d.climate;
  const ty = d.travelYear;
  const fleetOn = d.modules.fleet || !!c?.fleet.trips;
  const claimsOn = d.modules.travelExpense || !!c?.policy.claims.sent;
  w.section(5, `Work trips in the trip search${fleetOn ? ', fleet vehicles' : ''}${claimsOn ? ', claims' : ''} and the travel policy, ${d.year}`);
  if (!c) {
    w.p('Business travel figures were not given to this report.');
    return;
  }
  const s = c.travelSplits;
  const t = tripsMade(d);
  w.tiles([
    { label: 'Trips', value: nf(t.made), sub: ty ? `${dayShort(ty.from)} to ${dayShort(ty.to)}${ty.factor > 1 ? ` (${pct((ty.weekdays / ty.yearWeekdays) * 100)} of the year)` : ''}` : 'None this year', accent: true },
    { label: 'Category 6', value: `${nf(c.travel.tCo2e, 2)} t`, sub: ty && ty.factor > 1 ? fullYear(d, c.travel.tCo2e) : `${nf(c.travel.pkm)} person-km` },
    ...(fleetOn ? [{ label: 'Fleet vehicles, Scope 1-2', value: `${nf(c.fleet.scope1T + c.fleet.scope2T, 2)} t`, sub: `${nf(c.fleet.pkm)} vehicle-km` }] : []),
    { label: 'Held by video', value: nf(t.video), sub: 'Meetings instead of a trip' },
  ]);
  if (ty && ty.factor > 1) w.note(`The trip search holds trips from ${day(ty.from)} only: the tonnes are those measured. The full-year estimate scales them by the year's weekdays (${nf(ty.factor, 1)} times); it is not added to the disclosure.`);
  w.h2('Trips by the way chosen (trip search)');
  w.hbars(s.searched.map((x) => ({ label: TRAVEL_NAME[x.mode] ?? x.mode, value: x.trips, color: TRAVEL_COLOR[x.mode], text: x.mode === 'video' ? `${nf(x.trips)} meetings` : `${nf(x.trips)} trips` })), { lw: 120 });
  if (s.expensed.length) {
    w.h2('Claims refunded (expensed)');
    w.table(
      [
        { h: 'Kind', w: 3 },
        { h: 'Claims', w: 1.2 },
        { h: 'Km', w: 1.2 },
        { h: 'CHF', w: 1.5 },
      ],
      s.expensed.map((x) => [CLAIM_NAME[x.kind] ?? x.kind, x.claims, x.km ? nf(x.km) : '-', chf(x.chf)]),
    );
  }
  w.note(`Imports (SBB Business emission report, travel agency file for flights and hotels): none yet. The CO2 (section 7) counts the trips of the trip search${fleetOn ? ', with the fleet vehicle odometer where a trip used one' : ''}${claimsOn ? '; claims say what was paid back' : ''}.`);
  const p = c.policy;
  const share = (n: number, of: number) => (of ? pct((n / of) * 100) : '-');
  w.h2('Travel policy');
  w.table(
    [
      { h: 'Item', w: 4 },
      { h: 'Count', w: 1.2 },
      { h: 'Share', w: 1.2 },
    ],
    [
      ['Trips within the policy', p.within, share(p.within, p.trips)],
      ['Outside the policy, approved by the desk', p.approvedOutside, share(p.approvedOutside, p.trips)],
      ...(p.refusedOutside ? [['Outside the policy, refused', p.refusedOutside, share(p.refusedOutside, p.trips)]] : []),
      ...(p.pendingOutside ? [['Outside the policy, waiting', p.pendingOutside, share(p.pendingOutside, p.trips)]] : []),
      ['Car where the train was the pick (reason or approval)', p.carOverPt, share(p.carOverPt, p.trips)],
      ...(claimsOn
        ? [
            ['Claims approved on sending (within the reference)', p.claims.auto, share(p.claims.auto, p.claims.sent)],
            ['Claims stopped for the desk', p.claims.checked, share(p.claims.checked, p.claims.sent)],
            ...(p.claims.waiting ? [['   of which still waiting for the desk', p.claims.waiting, share(p.claims.waiting, p.claims.sent)]] : []),
            ...(p.claims.refused ? [['Claims refused', p.claims.refused, share(p.claims.refused, p.claims.sent)]] : []),
          ]
        : []),
    ],
    { total: claimsOn ? ['Trips and meetings / claims sent', `${nf(p.trips)} / ${nf(p.claims.sent)}`, ''] : ['Trips and meetings', nf(p.trips), ''] },
  );
  w.note(`The policy picks the first allowed way in the company's order (train first); a car needs a reason or the desk's approval when the train is the pick.${claimsOn ? ' Claims within the reference price are approved on sending.' : ''}`);
}

/** Two-part bars: yes (dark) and maybe (light), with a text at the end. */
function yesMaybe(w: Writer, items: { label: string; yes: number; maybe: number; text: string }[], lw = 160) {
  const { doc } = w;
  doc.font('M').fontSize(8);
  const tw = Math.max(40, ...items.map((i) => doc.widthOfString(i.text)));
  const bw = W - lw - tw - 10;
  const max = Math.max(1, ...items.map((i) => i.yes + i.maybe));
  const h = 13;
  w.need(items.length * (h + 5) + 24);
  for (const it of items) {
    const y0 = w.y;
    doc.font('R').fontSize(8.5).fillColor(C.text).text(it.label, PAGE.m, y0 + 2, { width: lw - 8, lineBreak: false, ellipsis: true });
    const a = (it.yes / max) * bw;
    const b = (it.maybe / max) * bw;
    if (a > 0) doc.rect(PAGE.m + lw, y0, a, h).fill(C.blue);
    if (b > 0) doc.rect(PAGE.m + lw + a, y0, b, h).fill('#9db8f2');
    doc.font('M').fontSize(8).fillColor(C.ink).text(it.text, PAGE.m + lw + a + b + 5, y0 + 2.5, { lineBreak: false });
    w.y = y0 + h + 5;
  }
  const y0 = w.y + 2;
  doc.rect(PAGE.m + lw, y0 + 1.5, 7, 7).fill(C.blue);
  doc.font('R').fontSize(7.5).fillColor(C.text).text('Yes', PAGE.m + lw + 10, y0, { lineBreak: false });
  doc.rect(PAGE.m + lw + 40, y0 + 1.5, 7, 7).fill('#9db8f2');
  doc.fillColor(C.text).text('Maybe', PAGE.m + lw + 50, y0, { lineBreak: false });
  w.y = y0 + 18;
}

function surveyResults(w: Writer) {
  const d = w.d;
  const sv = d.survey;
  w.section(6, sv.year ? `Commute survey ${sv.year}` : 'Commute survey');
  if (!sv.on) {
    w.p('The company does not run the commute survey in this tool. Modes come from attributions and similar colleagues (section 9).');
    return;
  }
  w.tiles([
    { label: 'Answers', value: nf(sv.responded), sub: `of ${nf(sv.staff)} staff (${pct(sv.staff ? (sv.responded / sv.staff) * 100 : 0)})`, accent: true },
    ...d.sites.map((s) => ({ label: s.name, value: pct(s.headcount ? (s.surveyed / s.headcount) * 100 : 0), sub: `${nf(s.surveyed)} of ${nf(s.headcount)}` })).slice(0, 3),
  ]);
  const satN = sv.satisfaction.reduce((a, x) => a + x.people, 0);
  w.h2(`Satisfaction with the commute (1 = poor, 5 = very good; ${nf(satN)} answers)`);
  w.columns(sv.satisfaction.map((x) => ({ label: String(x.score), value: x.people, color: '#5b86e5' })), { h: 90 });
  if (sv.barriers.length) {
    const n = sv.barriers.reduce((a, b) => a + b.people, 0);
    w.h2(`Main barrier to another mode (${nf(n)} who named one)`);
    const BARRIER: Record<string, string> = { time: 'Travel time', children: 'Children', schedule: 'Working hours', comfort: 'Comfort', cost: 'Cost', health: 'Health', weather: 'Weather', safety: 'Safety', other: 'Other' };
    w.hbars(sv.barriers.slice(0, 8).map((b) => ({ label: BARRIER[b.choice] ?? b.choice, value: b.people, text: `${nf(b.people)} people` })), { lw: 160 });
  }
  if (sv.known.length) {
    const asked = sv.responded;
    w.h2(`Measures staff know about (${nf(asked)} answers)`);
    w.hbars(sv.known.map((k) => ({ label: k.label, value: k.people, text: `${nf(k.people)} (${pct(asked ? (k.people / asked) * 100 : 0)})` })), { lw: 160 });
  }
  if (sv.winter) w.note(`${nf(sv.winter)} people come another way in winter; their days count that mode for the months they gave.`);
  w.h2('What staff say would make them switch');
  const LEVER: Record<string, string> = { ptSubsidy: 'The PT subsidy', bikeSubsidy: 'The bike subsidy', ptSubsidy75: 'PT subsidy at 75%', carpoolPartner: 'A carpool partner', guaranteedRideHome: 'Guaranteed ride home', bikeParking: 'Secure bike parking and showers', shuttle: 'A shuttle from the station', flexibleStart: 'Start 30 min later' };
  yesMaybe(
    w,
    [...d.potential.willingness].sort((a, b) => b.yes - a.yes).map((l) => ({ label: LEVER[l.lever] ?? l.lever, yes: l.yes, maybe: l.maybe, text: `${nf(l.yes)} yes, ${nf(l.maybe)} maybe; ${nf(l.realistic)} realistic` })),
  );
  w.note('"Realistic": a yes or maybe from someone whose computed alternative fits the lever (a PT trip, a bike distance, a carpool crew). The survey has no business travel questions yet.');
}

function co2(w: Writer) {
  const d = w.d;
  const c = d.climate;
  const ty = d.travelYear;
  w.section(7, `Commuting (category 7) and business travel (category 6), ${d.year}, distance-based`);
  w.h2(`Category 7, employee commuting`);
  w.tiles([
    { label: 'Total, full life cycle', value: `${nf(d.co2.total, 1)} t`, sub: 'Headline figure (mobitool "sum")', accent: true },
    { label: 'Total, direct only', value: `${nf(d.co2.totalDirect, 1)} t`, sub: 'Tank-to-wheel (mobitool "direct")' },
    { label: 'Per FTE', value: `${nf(d.co2.perFte, 2)} t`, sub: `Life cycle, ${nf(d.totals.fte)} FTE` },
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
  perSiteMode(w);
  if (c) {
    w.h2('Category 6, business travel');
    const lines = c.travel.byMode.filter((m) => m.mode !== 'video');
    const trips = lines.reduce((a, m) => a + m.trips, 0);
    w.table(
      [
        { h: 'Mode', w: 3 },
        { h: 'Trips', w: 1 },
        { h: 'Person-km', w: 1.4 },
        { h: 't CO2e life cycle', w: 1.6 },
        { h: 't CO2e direct', w: 1.4 },
      ],
      lines.map((m) => [TRAVEL_NAME[m.mode] ?? m.mode, m.trips, nf(m.pkm), nf(m.tCo2e, 2), nf(m.tCo2eDirect, 2)]),
      { total: ['Category 6', trips, nf(c.travel.pkm), nf(c.travel.tCo2e, 2), nf(c.travel.tCo2eDirect, 2)] },
    );
    w.note(`Train and bus as Swiss rail (mobitool regional rail, long-distance rail from 40 km one way); own car and car sharing per vehicle-km, one person in the car.${tripsMade(d).video ? ` ${nf(tripsMade(d).video)} meetings held by video count no emissions.` : ''}${ty && ty.factor > 1 ? ` Trips from ${day(ty.from)} only: ${fullYear(d, c.travel.tCo2e, 2)}.` : ''}`);
    if (d.modules.fleet || c.fleet.trips) {
    w.h2('Fleet vehicles, Scope 1 and 2 (beside category 6)');
    w.table(
      [
        { h: 'Vehicle', w: 2.2 },
        { h: 'Scope', w: 0.8 },
        { h: 'Trips', w: 0.9 },
        { h: 'Vehicle-km', w: 1.3 },
        { h: 't CO2e Scope 1-2', w: 1.6 },
        { h: 't CO2e life cycle', w: 1.5 },
      ],
      c.fleet.byKind.map((k) => [KIND_NAME[k.kind] ?? k.kind, k.scope, k.trips, nf(k.km), nf(k.tScope, 2), nf(k.tCo2e, 2)]),
      { total: ['Fleet vehicles', '', c.fleet.trips, nf(c.fleet.pkm), nf(c.fleet.scope1T + c.fleet.scope2T, 2), nf(c.fleet.tCo2e, 2)] },
    );
    w.note('The company owns the fleet vehicles (GHG Protocol, ch. 4): the fuel they burn is Scope 1 (mobitool direct), the electricity they charge Scope 2 (mobitool energy chain, Swiss consumer mix: location-based). Building and keeping the vehicles is the rest of the life cycle, shown beside. Not category 6; shown here so business travel reads whole.');
    }
  }
  w.h2('Disclosure (GHG Protocol Scope 3 Standard, ch. 11)');
  w.table(
    [
      { h: 'Item', w: 2 },
      { h: 'Value', w: 5, align: 'left' },
    ],
    [
      ['Categories', `7, employee commuting${c ? '; 6, business travel planned in the trip search' : ''}`],
      ['Total', `Category 7: ${nf(d.co2.total, 1)} t CO2e (life cycle), ${nf(d.co2.totalDirect, 1)} t direct only.${c ? ` Category 6: ${nf(c.travel.tCo2e, 2)} t (${nf(c.travel.tCo2eDirect, 2)} t direct)${ty && ty.factor > 1 ? `, trips from ${day(ty.from)} only` : ''}.${d.modules.fleet || c.fleet.trips ? ` Fleet vehicles: Scope 1 ${nf(c.fleet.scope1T, 2)} t, Scope 2 ${nf(c.fleet.scope2T, 2)} t (location-based).` : ''}` : ''} No offsets netted.`],
      ['Method', 'Distance-based: commuting one-way routed km x 2 x days a year by mode x factor per person-km; business travel km of each trip x factor per km'],
      ['Out of the boundary', 'Flights, hotels and trips booked outside the trip search (no import yet); visitors; telework home energy'],
      ['Factors', `${versionText(d.factorVersion)}, GWP100a`],
      ['Data', `Survey (${pct(d.split.coverage.surveyedPct, 1)} answered), ${d.modules.parking || d.split.coverage.benefitPct ? `grants (${pct(d.split.coverage.benefitPct, 1)} of staff), ` : ''}HR file, routed home addresses`],
      ['Primary data', `${pct(d.co2.bySource.surveyed + d.co2.bySource.benefit, 1)} of the commuting tonnes from people's own survey answers or attributions (survey ${pct(d.co2.bySource.surveyed, 1)}, attribution ${pct(d.co2.bySource.benefit, 1)}), ${pct(d.co2.bySource.extrapolated, 1)} extrapolated${d.co2.bySource.modelled ? `, ${pct(d.co2.bySource.modelled, 1)} modelled` : ''}`],
      ['Base year', `${d.baseYear}; recalculated when headcount or the boundary changes by more than 5%, or the factor version changes`],
      ['Bridge to base year', d.baseYear === d.year ? 'Starts next year (headcount, mode shift, distance, factors)' : `From ${d.baseYear}`],
    ],
    { size: 8 },
  );
}

/** Category 7 per site and mode (the rows of the disclosure). */
function perSiteMode(w: Writer) {
  const d = w.d;
  w.h2('Category 7 per site and mode');
  const siteName = (id: string) => d.sites.find((s) => s.siteId === id)?.name ?? id;
  const direct = new Map(d.co2.directRows.map((r) => [`${r.siteId}|${r.mode}`, r.tCo2e]));
  const rows = d.co2.rows.filter((r) => r.personKm > 0);
  w.table(
    [
      { h: 'Site', w: 2 },
      { h: 'Mode', w: 2, align: 'left' },
      { h: 'Person-km', w: 1.6 },
      { h: 'Days', w: 1.2 },
      { h: 'g/pkm', w: 1 },
      { h: 't LC', w: 1 },
      { h: 't direct', w: 1.1 },
      { h: 'Own answer', w: 1.2 },
    ],
    rows.map((r) => [siteName(r.siteId), MODE_NAMES[r.mode] ?? r.mode, r.personKm, r.days, nf(r.factor.gPerPkm, 1), nf(r.tCo2e, 1), nf(direct.get(`${r.siteId}|${r.mode}`) ?? 0, 1), pct(r.coverage.surveyedPct + (r.coverage.benefitPct ?? 0))]),
    { size: 7.5, total: ['All', '', rows.reduce((a, r) => a + r.personKm, 0), rows.reduce((a, r) => a + r.days, 0), '', nf(d.co2.total, 1), nf(d.co2.totalDirect, 1), ''] },
  );
  w.note('Days on site a year by mode. g/pkm: the row\'s own factor (cars with their occupants and fuel averaged in). Own answer: share of the row\'s days from the survey or an attribution; the rest from similar colleagues. Telework days carry no km and are left out.');
}

function potential(w: Writer) {
  const d = w.d;
  w.section(8, 'Who could commute or travel differently, what is in place, and the targets to set');
  w.h2('Shift potential');
  const f = (id: string) => d.potential.finders.find((x) => x.id === id)?.count ?? 0;
  const sh = d.potential.shuttles;
  w.table(
    [
      { h: 'Lever', w: 3 },
      { h: 'People', w: 1 },
      { h: 'What it means', w: 4, align: 'left' },
    ],
    [
      ...(d.modules.parking ? [['Could switch to PT', f('couldSwitch'), `Hold a space, with a PT trip under 1.3x the car time; about ${nf(d.potential.couldSwitchT, 1)} t CO2e a year if they switch`]] : []),
      ['Bike potential', f('bikePotential'), `Live within ${nf(8)} km by bike or 15 km by e-bike, without a big climb; about ${nf(d.potential.bikeT, 1)} t CO2e a year if their car days move to the e-bike`],
      ['Park and Rail', f('parkRail'), 'A station on the way makes the train the faster option for most of the trip'],
      ['Carpool potential', f('carpoolPotential'), `${nf(d.potential.carpool.crews)} possible crews on ${nf(d.potential.carpool.corridors)} corridors${d.modules.parking ? `, ${nf(d.potential.carpool.spacesFreed)} spaces freed` : ''}`],
      ...(sh.people ? [['Shuttle candidates', sh.people, `${nf(sh.count)} lines, ${chf(sh.yearlyCostChf)} a year${d.modules.parking ? `, ${nf(sh.spacesFreed)} spaces freed` : ''}`]] : []),
      ['Bad PT', f('badPt'), d.modules.parking ? 'No realistic PT trip: keep a space for them (need tier)' : 'No realistic PT trip'],
      ['Shift gap', f('shiftGap'), 'No PT before the start or after the end'],
    ],
  );
  w.note(`One person can be in several levers, so the people and the tonnes do not add up. Bike potential counts by distance and climb (commute records); the best-way map of section 4 counts by minutes.${sh.people ? '' : ' No shuttle line reaches the minimum number of people.'}`);
  if (d.climate && d.climate.policy.carOverPt) w.note(`Business travel: ${nf(d.climate.policy.carOverPt)} trips went by car where the train was the policy's pick; ${nf(d.climate.policy.video)} meetings were held by video.`);
}

function measures(w: Writer) {
  const d = w.d;
  const c = d.climate;
  const ty = d.travelYear;
  w.h2('Measures in place');
  // Modules (14 Dec): the measures are the parking offers (permits, subsidies, budget, credits).
  if (!d.modules.parking && !d.measures.some((x) => x.holders || x.chfYear)) w.p('None in this tool: the company runs no parking or subsidy offers here.');
  else {
  w.table(
    [
      { h: 'Measure', w: 3 },
      { h: 'People', w: 1.2 },
      { h: 'CHF year to date', w: 1.5 },
      { h: 'Note', w: 3.5, align: 'left' },
    ],
    d.measures.map((m) => [m.name, m.id === 'releaseCredit' ? `${nf(m.holders)} days` : nf(m.holders), m.chfYear === null ? '-' : chf(m.chfYear), m.note]),
  );
  w.note('CHF: what the company received (space fees) or paid (subsidies, budgets and credits, negative) this year.');
  }
  w.need(250);
  w.h2('Targets');
  w.p('No targets are set yet. Each objective of the action plan should name its indicator, the value to reach and the year (Vaud employer manual, step 4). The indicators below are the ones this report tracks every year:');
  const t = tripsMade(d);
  w.table(
    [
      { h: 'Indicator', w: 3 },
      { h: `${d.year}`, w: 1.3 },
      { h: 'Target', w: 1.3 },
      { h: 'Year', w: 1 },
    ],
    [
      ['Commuting t CO2e (life cycle)', nf(d.co2.total, 1), 'to set', '-'],
      ['Commuting t CO2e per FTE', nf(d.co2.perFte, 2), 'to set', '-'],
      ['Drive-alone share of the days on site', pct(d.carDriverPct, 1), 'to set', '-'],
      ...(c
        ? [
            [`Business travel t CO2e, cat. 6${d.modules.fleet || c.fleet.trips ? ' and fleet vehicles' : ''}${ty && ty.factor > 1 ? ` (from ${dayShort(ty.from)})` : ''}`, nf(c.travel.tCo2e + c.fleet.scope1T + c.fleet.scope2T, 2), 'to set', '-'],
            ['Business trips by train and bus', pct(t.made ? (t.pt / t.made) * 100 : 0), 'to set', '-'],
          ]
        : []),
      ...(d.modules.parking
        ? [
            ['Parking spaces per 100 FTE', d.parking ? nf(d.parking.spacesPer100Fte, 1) : '-', 'to set', '-'],
            ['PT subsidy holders', nf(d.measures.find((m) => m.id === 'ptSubsidy')?.holders ?? 0), 'to set', '-'],
          ]
        : []),
    ],
  );
}

function method(w: Writer) {
  const d = w.d;
  w.section(9, 'How the figures are made, factors and glossary');
  w.bullets([
    'Standard: GHG Protocol Scope 3 Standard, category 7, distance-based method (technical guidance, ch. 7). Average-data fallback: staff without a routed address take their site\'s median distance per mode.',
    `Boundary: all staff in the HR file, all sites in the scope, calendar year ${d.year}. Telework counted as days off site, without home energy. Contractors out (section 3).`,
    `Activity data: home addresses from the HR file and the employee app, routed per mode (car, PT, bike) by the PathWorks engines; one-way distance x 2 x days a week x ${d.options.workingWeeksPerYear} weeks. Straight line x ${d.options.roadFactor} where a mode has no route.`,
    d.modules.parking || d.totals.benefit
      ? 'Mode per person, in this order: the survey week; overridden by an attribution the person got after answering (parking space: car alone; carpool space: carpool; PT subsidy: PT; bike subsidy: bike or e-bike), on their days on site with their own telework; without an answer, the attribution they have (telework share of similar colleagues); else the survey shares of similar people (same site, PT segment, parking space or not); else the best modelled option.'
      : 'Mode per person, in this order: the survey week, on their days on site with their own telework; without an answer, the survey shares of similar people (same site, PT segment); else the best modelled option.',
    `Car: factor per vehicle-km, 1 occupant alone, the survey's occupants in a carpool (else ${d.options.carpoolOccupants}), electric when declared. PT: ${Object.entries(d.options.ptMix).map(([k, v]) => `${Math.round(v * 100)}% ${k}`).join(', ')}, as legs are not known per person. Park and Rail: car to the station, then regional train.`,
    d.modules.fleet
      ? 'Business travel: trips planned in the trip search. Km from the fleet vehicle odometer, else the trip search as shown, else road km estimated. Train and bus as Swiss rail (regional, long-distance from 40 km one way); own car and car sharing per vehicle-km with one person. Fleet vehicles: Scope 1 = fuel (direct), Scope 2 = electricity (energy chain), vans as cars. Trips up to the report date.'
      : 'Business travel: trips planned in the trip search. Km from the trip search as shown, else road km estimated. Train and bus as Swiss rail (regional, long-distance from 40 km one way); own car and car sharing per vehicle-km with one person. Trips up to the report date.',
    `Emission factors: ${versionText(d.factorVersion)}, GWP100a, all Kyoto gases. Headline: full life cycle (column "sum": direct, energy chain, vehicle, maintenance, end of life, road), as SBB reports. Alongside: direct only (columns "direct" and "direct, non-exhaust"), as the federal Exemplary Energy and Climate group reports. The car's life-cycle factor is 65% above its direct one; trains and trams are almost all upstream.`,
    ...(d.modules.fleet ? ['Fleet vehicles are disclosed as Scope 1 and 2 (fuel burnt, electricity used), with their life cycle beside them. Any total across the three (commuting, business travel, fleet vehicles) and the CO2 per person use the life cycle for all three, so they add on one basis.'] : []),
    ...(d.prism.length
      ? [`Site access (section 4 and annex): Prism's field of each site, weekday timetable of ${d.prism.map((p) => day(p.field.meta.date)).filter((x, i, xs) => xs.indexOf(x) === i).join(', ')}, by hectare (100 m): each staff home takes the times of its hectare, or of the nearest inhabited one within 300 m. Limits from the company's settings: ${d.prism[0]!.view.D} min door to door; on foot ${d.prism[0]!.view.walk}, bike ${d.prism[0]!.view.bike}, e-bike ${d.prism[0]!.view.ebike} min${d.prism[0]!.view.bikeOn || d.prism[0]!.view.ebikeOn ? '' : ' (bike and e-bike in the reach chart only, not as best way)'}; good PT at most ${d.prism[0]!.view.cap} change${d.prism[0]!.view.cap === 1 ? '' : 's'}${d.prism[0]!.view.freq ? `, ${d.prism[0]!.view.freq} connections an hour` : ''}; ${d.prism[0]!.field.meta.parkMin} min to park at the site. Public transport: the fastest connection in the arrival window, searched every 5 minutes; car with rush-hour traffic; on foot and by bike along the paths, slopes counted. Timetable and car parks: opentransportdata.swiss; roads and paths: OpenStreetMap contributors.`]
      : []),
    `Base year ${d.baseYear}. Recalculated when headcount or the boundary changes by more than 5%, or when the factor version changes.`,
  ]);
  w.h2('Data quality');
  const hc = d.totals.headcount || 1;
  w.table(
    [
      { h: 'Source of the person\'s mode', w: 4 },
      { h: 'Share of staff', w: 1.5 },
      { h: 'Share of t CO2e', w: 1.5 },
    ],
    [
      ['Survey week (this year)', pct((d.totals.surveyed / hc) * 100, 1), pct(d.co2.bySource.surveyed, 1)],
      ...(d.modules.parking || d.totals.benefit ? [['Attribution (mode of the attribution)', pct((d.totals.benefit / hc) * 100, 1), pct(d.co2.bySource.benefit, 1)]] : []),
      ['Like similar colleagues (extrapolated)', pct((d.totals.extrapolated / hc) * 100, 1), pct(d.co2.bySource.extrapolated, 1)],
      ...(d.co2.bySource.modelled > 0 ? [['Modelled best option', pct(((hc - d.totals.surveyed - d.totals.benefit - d.totals.extrapolated) / hc) * 100, 1), pct(d.co2.bySource.modelled, 1)]] : []),
    ],
  );
  const limits = [
    'The survey is what people say about a typical week; an attribution gives one mode for every day on site, even when a space holder sometimes takes the train. The attributions split counts attributions, so a PT or bike subsidy reads as PT or bike on every working day (section 4).',
    'Business travel covers trips through the trip search only: flights, hotels and trains booked elsewhere are not in category 6 yet.',
    'The bus factor is a 13 m diesel city bus (mobitool has no regional fleet average): likely high for electric city lines.',
    'Motorbikes are counted as cars (no motorbike row in the factors used).',
  ];
  w.need(w.bulletsHeight(limits) + 30);
  w.h2('Limits');
  w.bullets(limits, true);
}

function appendix(w: Writer) {
  const d = w.d;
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
  w.note(`${versionText(d.factorVersion)}. Car rows per vehicle-km: mobitool's value per person-km times its load of 1.6 people, so a car driven alone counts its whole vehicle-km. The others per person-km. Fleet vehicles, Scope 1 and 2, g per vehicle-km: fuel car and van 180.78 (direct), electric car 30.77 and e-bike 0.96 (energy chain).`);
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
      ['Survey (mode survey)', 'Enquête mobilité', 'Mobilitätsumfrage'],
      ['Attributions', 'Attributions', 'Zuteilungen'],
      ['Best option', 'Meilleure option', 'Beste Option'],
      ['Public transport (PT)', 'Transports publics (TP)', 'Öffentlicher Verkehr (ÖV)'],
      ['Park and Rail (car to a station)', 'P+Rail', 'P+Rail'],
      ['Park and Ride (car to a city car park)', 'P+R', 'P+R'],
      ['Carpool', 'Covoiturage', 'Fahrgemeinschaft'],
      ['Parking space', 'Place de parc', 'Parkplatz'],
      ['Hectare (100 m square)', 'Hectare', 'Hektare'],
      ['Full-time equivalent (FTE)', 'Équivalent plein temps (EPT)', 'Vollzeitäquivalent (VZÄ)'],
      ['Person-km', 'Voyageur-km', 'Personenkilometer'],
      ['Scope 1 (own fuel)', 'Scope 1 (combustibles propres)', 'Scope 1 (eigene Treibstoffe)'],
      ['Scope 2 (bought electricity)', 'Scope 2 (électricité achetée)', 'Scope 2 (bezogener Strom)'],
      ['Scope 3 (value chain)', 'Scope 3 (chaîne de valeur)', 'Scope 3 (Wertschöpfungskette)'],
      ['Life cycle', 'Cycle de vie', 'Lebenszyklus'],
      ['Direct emissions (tank-to-wheel)', 'Émissions directes', 'Direkte Emissionen'],
      ['Base year', "Année de référence", 'Basisjahr'],
      ['Business travel', 'Déplacements professionnels', 'Geschäftsreisen'],
      ['Fleet vehicle', 'Véhicule de la flotte', 'Flottenfahrzeug'],
      ['Travel policy', 'Règlement des déplacements', 'Reiserichtlinie'],
    ],
    { size: 8 },
  );
}

/** Annex: the other Prism pages of each site (public transport, against the car, fare zones, car parks). */
function annex(w: Writer) {
  const d = w.d;
  if (!d.prism.length) return;
  w.section(10, 'Public transport, the car, fare zones and car parks, per site (Prism)');
  d.prism.forEach((ps, i) => prismAnnexPages(w, ps, i === 0));
}

/** U1 (reports review): one block per site, the figures a manager reads first. */
function parkingSummary(w: Writer) {
  const d = w.d;
  const pk = d.parking;
  if (!pk?.use) {
    w.section(2, `Parking, ${d.year}`);
    w.p('Parking figures need the parking engine (not available in mock mode).');
    return;
  }
  const use = pk.use;
  // A past year runs to its last day, not to today.
  w.section(2, `Parking, ${day(use.from)} to ${day(use.to)}`);
  const sites = d.sites.filter((s) => use.carParks.some((c) => c.siteId === s.siteId));
  for (const site of sites) {
    const parks = use.carParks.filter((c) => c.siteId === site.siteId);
    const money = (pk.money ?? []).filter((m) => parks.some((c) => c.carParkId === m.carParkId));
    const spaces = parks.reduce((a, c) => a + c.spaces, 0);
    const busiest = [...parks].sort((a, b) => b.spaces - a.spaces)[0]!; // the site's main car park
    // Days with a request waiting at any of the site's car parks (each day once).
    const unmetDays = new Set(parks.flatMap((c) => c.days.filter((x) => x.unmet > 0).map((x) => x.date))).size;
    const released = parks.reduce((a, c) => a + c.releases.released, 0);
    const rebooked = parks.reduce((a, c) => a + c.releases.rebooked, 0);
    const net = money.reduce((a, m) => a + m.netChf, 0);
    w.h2(`${site.name}`);
    w.tiles([
      { label: 'Car spaces', value: nf(spaces), sub: `${parks.length} car park${parks.length === 1 ? '' : 's'}, ${nf(parks.reduce((a, c) => a + c.permits, 0))} spaces` },
      { label: 'Busiest 5 % of days', value: nf(busiest.stats.p95), sub: `of ${nf(busiest.spaces)} in ${busiest.name}, median ${nf(busiest.stats.median)}`, accent: true },
      { label: 'Days with requests waiting', value: nf(unmetDays), sub: `of ${nf(use.days)} days; ${nf(parks.reduce((a, c) => a + c.unmet.requests, 0))} waiting, ${nf(parks.reduce((a, c) => a + c.refused.requests, 0))} refused` },
      { label: 'Released days rebooked', value: pct(released ? (rebooked / released) * 100 : 0), sub: `${nf(rebooked)} of ${nf(released)}` },
      { label: 'Net revenue', value: chf(net), sub: 'Fees and charges less credits, year to date' },
    ]);
    // Each car park on its own line, every site the same way: car parks of a site can differ in price and in cost.
    {
      w.table(
        [{ h: 'Car park', w: 3 }, { h: 'Car spaces', w: 1 }, { h: 'Permits', w: 1 }, { h: 'P95', w: 0.9 }, { h: 'Net revenue CHF', w: 1.4 }, { h: 'Per car space CHF', w: 1.4 }],
        parks.map((c) => {
          const m = money.find((x) => x.carParkId === c.carParkId);
          return [c.name, c.spaces, c.permits, c.stats.p95, m ? nf(Math.round(m.netChf)) : '-', m?.perSpaceChf != null ? nf(Math.round(m.perSpaceChf)) : '-'];
        }),
        { size: 8 },
      );
    }
  }
  w.note('Booked = car spaces held by a space (not released) or booked for the day, at the busiest time of the day; fleet vehicle and motorbike spaces left out. Busiest 5 % of days = the 95th percentile. Net revenue = space fees, day parking and visitor charges less release and closure credits. Space costs (rent, upkeep) are not included.');
}

function supplyAndUse(w: Writer) {
  const d = w.d;
  w.section(3, `Supply, allocation and use, ${d.year}`);
  const pk = d.parking;
  if (!pk) {
    w.p('Parking figures need the parking engine (not available in mock mode).');
    return;
  }
  const use = pk.use;
  w.tiles([
    { label: 'Spaces per 100 FTE', value: nf(pk.spacesPer100Fte, 1), sub: `${nf(d.totals.spaces)} spaces`, accent: true },
    { label: 'Mean occupancy', value: pct(pk.byCarPark.reduce((a, c) => a + c.avgOccupancyPct * c.spaces, 0) / (pk.byCarPark.reduce((a, c) => a + c.spaces, 0) || 1)), sub: `Working days ${day(pk.from)} to ${day(pk.to)}` },
    { label: 'Released space-days', value: nf(pk.releases.released), sub: `${nf(pk.releases.rebooked)} used again (${pct((pk.releases.rebooked / (pk.releases.released || 1)) * 100)})` },
    { label: 'Space waitlist', value: nf(pk.waitlist), sub: 'Space requests waiting today' },
  ]);
  w.h2('Car parks');
  if (use) {
    w.table(
      [
        { h: 'Car park', w: 3 },
        { h: 'Car spaces', w: 1.1 },
        { h: 'Permits', w: 1 },
        { h: 'Median', w: 1 },
        { h: 'P85', w: 0.9 },
        { h: 'P95', w: 0.9 },
        { h: 'Max', w: 0.9 },
        { h: 'Days 85 %+', w: 1.1 },
        { h: 'Waiting', w: 1 },
        { h: 'Refused', w: 1 },
      ],
      use.carParks.map((c) => [c.name, c.spaces, c.permits, c.stats.median, c.stats.p85, c.stats.p95, c.stats.max, c.stats.days85, c.unmet.requests, c.refused.requests]),
      { total: ['All', use.total.spaces, use.carParks.reduce((a, c) => a + c.permits, 0), use.total.stats.median, use.total.stats.p85, use.total.stats.p95, use.total.stats.max, use.total.stats.days85, use.total.unmet, use.total.refused], size: 8 },
    );
    w.note(`Booked car spaces a working day (${nf(use.days)} days). P85, P95: the day busier than 85 % (95 %) of the days. Waiting: day requests still waiting when the day came. Refused: day requests refused (monthly quota, by the desk).`);
    for (const c of use.carParks) {
      w.need(130);
      w.h2(`${c.name}: booked car spaces a day`);
      w.strip(c.days);
    }
    w.note('Dashed line: car spaces. Marks under a day: day requests left waiting.');
  } else {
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
  }
  w.h2('Occupancy by weekday');
  w.columns(pk.occupancyByWeekday.map((x) => ({ label: x.weekday.charAt(0).toUpperCase() + x.weekday.slice(1), value: x.pct, text: pct(x.pct) })), { h: 80, max: 100 });
  if (use) {
    w.h2('Released days rebooked, by weekday');
    const WD = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
    const share = (a: number, b: number) => (b ? pct((a / b) * 100) : '-');
    w.table(
      [{ h: 'Car park', w: 3 }, { h: 'Released', w: 1.1 }, { h: 'Rebooked', w: 1.1 }, ...WD.map((x) => ({ h: x.charAt(0).toUpperCase() + x.slice(1), w: 0.8 }))],
      use.carParks.filter((c) => c.releases.released > 0).map((c) => [c.name, nf(c.releases.released), share(c.releases.rebooked, c.releases.released), ...WD.map((x) => { const r = c.releases.byWeekday.find((y) => y.weekday === x); return r ? share(r.rebooked, r.released) : '-'; })]),
      { size: 8 },
    );
  }
  w.h2('Spaces by tier family');
  const CAT: Record<string, string> = { yearly: 'Yearly (open tier)', reducedMobility: 'Reduced mobility (need tier)', carpool: 'Carpool crews', occasional: 'Occasional', visitor: 'Visitor', reserve: 'Reserve', other: 'Other' };
  w.hbars(pk.permitsByCategory.map((c) => ({ label: CAT[c.category] ?? c.category, value: c.count })), { lw: 160 });
}

function costs(w: Writer) {
  const d = w.d;
  const pk = d.parking;
  w.section(4, `Money, year to date (${day(d.today)})`);
  if (pk) {
    w.h2('Money, year to date');
    const KIND: Record<string, string> = { permitFee: 'Space fees', occasionalFee: 'Occasional days', visitorCharge: 'Visitor charges', releaseCredit: 'Release credits', closureCredit: 'Closure credits', ptSubsidy: 'PT subsidies', bikeSubsidy: 'Bike subsidies', mobilityBudget: 'Mobility budgets', travelRefund: 'Business travel refunds' };
    w.table(
      [
        { h: 'Line', w: 3 },
        { h: 'CHF', w: 2 },
      ],
      pk.finance.lines.filter((l) => l.chf !== 0).map((l) => [KIND[l.kind] ?? l.kind, chf(l.chf)]),
      { total: ['Net (revenue less costs)', chf(pk.finance.netChf)] },
    );
    w.note('Parking revenue can fund the mobility plan (Vaud employer manual, step 4).');
    if (pk.money?.length) {
      w.h2('Per car park');
      // Plain numbers (CHF in the heading) so every amount fits its column on one line.
      const n0 = (n: number) => nf(Math.round(n));
      const keys = ['spaces', 'permits', 'permitFeesChf', 'dayParkingChf', 'visitorChf', 'releaseCreditsChf', 'releaseCreditsEmptyChf', 'closureCreditsChf', 'netChf'] as const;
      const all = Object.fromEntries(keys.map((k) => [k, pk.money!.reduce((a, m) => a + m[k], 0)])) as Record<(typeof keys)[number], number>;
      w.table(
        [
          { h: 'Car park', w: 2.3 },
          { h: 'Spaces', w: 0.8 },
          { h: 'Space fees', w: 1.1 },
          { h: 'Day bookings', w: 1.1 },
          { h: 'Visitors', w: 0.9 },
          { h: 'Credits', w: 1 },
          { h: 'Empty days', w: 1.1 },
          { h: 'Net', w: 1.1 },
          { h: 'Per space', w: 1 },
        ],
        pk.money.map((m) => [m.name, m.spaces, n0(m.permitFeesChf), n0(m.dayParkingChf), n0(m.visitorChf), n0(m.releaseCreditsChf + m.closureCreditsChf), n0(m.releaseCreditsEmptyChf), n0(m.netChf), m.perSpaceChf !== null ? n0(m.perSpaceChf) : '-']),
        { size: 8, total: ['All', all.spaces, n0(all.permitFeesChf), n0(all.dayParkingChf), n0(all.visitorChf), n0(all.releaseCreditsChf + all.closureCreditsChf), n0(all.releaseCreditsEmptyChf), n0(all.netChf), all.spaces ? n0(all.netChf / all.spaces) : '-'] },
      );
      w.note('CHF, year to date. Day bookings = fees for days booked. Credits = release and closure credits; empty days = the part of the release credits for days nobody rebooked. Space costs (rent, upkeep) are not included: set them against these figures per car park.');
    }
  } else w.p('Parking figures need the parking engine (not available in mock mode).');
}

/** The cost centres on their own page: parking net, fleet vehicles and travel claims of each. */
function costCentres(w: Writer) {
  const d = w.d;
  w.section(5, `Year to date (${day(d.today)})`);
  const cc = d.costCentres;
  if (!cc?.length) {
    w.p('No cost centre figures.');
    return;
  }
  w.h2('By cost centre: parking, subsidies, fleet vehicles, travel claims');
  const sum = (f: (x: CostCentreYear) => number) => cc.reduce((a, x) => a + f(x), 0);
  w.table(
    [
      { h: 'Cost centre', w: 1.6 },
      { h: 'Parking', w: 1.4 },
      { h: 'Subsidies', w: 1.4 },
      { h: 'Fleet vehicles', w: 1.4 },
      { h: 'Travel claims', w: 1.4 },
      { h: 'Total', w: 1.4 },
    ],
    cc.map((x) => [x.costCentre, chf(x.parkingChf), chf(x.subsidiesChf), chf(x.fleetChf), chf(x.claimsChf), chf(x.parkingChf + x.subsidiesChf + x.fleetChf + x.claimsChf)]),
    { total: ['All', chf(sum((x) => x.parkingChf)), chf(sum((x) => x.subsidiesChf)), chf(sum((x) => x.fleetChf)), chf(sum((x) => x.claimsChf)), chf(sum((x) => x.parkingChf + x.subsidiesChf + x.fleetChf + x.claimsChf))], size: 8 },
  );
  w.note('Parking = space fees, day bookings and visitor charges less release and closure credits. Subsidies = PT and bike subsidies and mobility budgets. Both by the cost centre of the person. Fleet vehicles at their internal price; claims as refunded. CO2 is in the climate report.');
}

async function render(w: Writer, draw: (w: Writer) => void): Promise<{ bytes: Uint8Array; sections: string[]; pages: number }> {
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    w.doc.on('data', (c: Buffer) => chunks.push(c));
    w.doc.on('end', () => resolve());
    w.doc.on('error', reject);
  });
  draw(w);
  w.footer();
  const pages = w.doc.bufferedPageRange().count;
  w.doc.end();
  await done;
  return { bytes: new Uint8Array(Buffer.concat(chunks)), sections: w.sections, pages };
}

/** Renders the climate report. `sections` lists the section titles drawn, in order (all ten). */
export async function renderReportPdf(d: ReportData): Promise<{ bytes: Uint8Array; sections: string[]; pages: number }> {
  return render(new Writer(d), (w) => {
    cover(w, `GHG Protocol Scope 3, categories 7 (employee commuting) and 6 (business travel), distance-based method${d.modules.fleet ? '; fleet vehicles as Scope 1-2' : ''}`, 'The Scope 3 disclosure of the climate report, and the mobility plan diagnostic and evaluation');
    summary(w);
    scope(w);
    commuting(w);
    businessTravel(w);
    surveyResults(w);
    co2(w);
    potential(w);
    measures(w);
    method(w);
    appendix(w);
    annex(w);
  });
}

/** G7: the parking and costs report (from Finance): car parks, use, permits, money and cost centres. */
export async function renderParkingCostsPdf(d: ReportData): Promise<{ bytes: Uint8Array; sections: string[]; pages: number }> {
  return render(new Writer(d, `Parking and costs report ${d.year}`, PARKING_COSTS_SECTIONS), (w) => {
    cover(w, 'Parking supply, allocation, use and money; mobility costs by cost centre', 'The mobility plan (parking supply and pricing; Geneva RPMob, Vaud employer manual step 4) and the cost-centre owners', false);
    parkingSummary(w);
    supplyAndUse(w);
    costs(w);
    costCentres(w);
  });
}
