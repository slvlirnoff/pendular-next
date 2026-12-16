/** Exports: CSV (UTF-8 with BOM, semicolons, so Swiss Excel opens it), Excel, JSON, PDF for reports. */
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

export type Format = 'csv' | 'xlsx' | 'json' | 'pdf';
export interface Column { key: string; label: string; kind?: 'text' | 'chf' | 'int' | 'date' | 'datetime' | 'pct' }
export interface Sheet { title: string; columns: Column[]; rows: Record<string, unknown>[]; note?: string }

export const FORMATS: Format[] = ['csv', 'xlsx', 'json', 'pdf'];

const TZ = 'Europe/Zurich';
const pad = (n: number) => String(n).padStart(2, '0');
function zurich(v: unknown): Date | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}
/** dd.mm.yyyy (and HH:MM) in Europe/Zurich. */
export function fmtDate(v: unknown, time = false): string {
  const d = zurich(v);
  if (!d) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}.${p.month}.${p.year}${time ? ` ${p.hour}:${p.minute}` : ''}`;
}
function cell(v: unknown, kind: Column['kind']): string {
  if (v == null) return '';
  if (kind === 'chf') return Number(v).toFixed(2);
  if (kind === 'pct') return `${(Number(v) * 100).toFixed(1)} %`;
  if (kind === 'date') return fmtDate(v);
  if (kind === 'datetime') return fmtDate(v, true);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function toCsv(s: Sheet): string {
  const esc = (x: string) => (/[;"\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
  const lines = [s.columns.map((c) => esc(c.label)).join(';'), ...s.rows.map((r) => s.columns.map((c) => esc(cell(r[c.key], c.kind))).join(';'))];
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export async function toXlsx(sheets: Sheet[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Plaza Admin';
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.title.slice(0, 31));
    ws.columns = s.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(10, c.label.length + 4) }));
    for (const r of s.rows) {
      ws.addRow(Object.fromEntries(s.columns.map((c) => {
        const v = r[c.key];
        if (v == null) return [c.key, null];
        if (c.kind === 'chf' || c.kind === 'int' || c.kind === 'pct') return [c.key, Number(v)];
        if (c.kind === 'date' || c.kind === 'datetime') return [c.key, cell(v, c.kind)];
        return [c.key, typeof v === 'object' ? JSON.stringify(v) : v];
      })));
    }
    s.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      if (c.kind === 'chf') col.numFmt = '#,##0.00';
      if (c.kind === 'pct') col.numFmt = '0.0%';
    });
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPdf(title: string, subtitle: string, sheets: Sheet[]): Promise<Buffer> {
  return new Promise((ok, ko) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const parts: Buffer[] = [];
    doc.on('data', (b: Buffer) => parts.push(b));
    doc.on('end', () => ok(Buffer.concat(parts)));
    doc.on('error', ko);
    doc.font('Helvetica-Bold').fontSize(18).fillColor('#111827').text('P', { continued: true }).fillColor('#1d4ed8').text('laza', { continued: true }).fillColor('#111827').text(`  ${title}`);
    doc.font('Helvetica').fontSize(10).fillColor('#4b5563').text(subtitle).moveDown();
    const width = doc.page.width - 72;
    for (const s of sheets) {
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#111827').text(s.title).moveDown(0.3);
      const w = width / s.columns.length;
      const row = (vals: string[], bold: boolean) => {
        if (doc.y > doc.page.height - 60) doc.addPage();
        const y = doc.y;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#111827');
        vals.forEach((v, i) => {
          const right = ['chf', 'int', 'pct'].includes(s.columns[i]!.kind ?? '');
          doc.text(v, 36 + i * w, y, { width: w - 6, align: right ? 'right' : 'left', lineBreak: false, ellipsis: true });
        });
        doc.moveTo(36, y + 13).lineTo(36 + width, y + 13).strokeColor('#e5e7eb').lineWidth(0.5).stroke();
        doc.x = 36;
        doc.y = y + 17;
      };
      row(s.columns.map((c) => c.label), true);
      for (const r of s.rows) row(s.columns.map((c) => cell(r[c.key], c.kind)), false);
      if (s.note) doc.font('Helvetica').fontSize(8).fillColor('#4b5563').text(s.note, 36);
      doc.moveDown();
    }
    doc.end();
  });
}

/** One response for one table in the asked format. */
export async function exportBody(format: Format, s: Sheet, title = s.title, subtitle = ''): Promise<{ body: string | Uint8Array; type: string; ext: string }> {
  if (format === 'csv') return { body: toCsv(s), type: 'text/csv; charset=utf-8', ext: 'csv' };
  if (format === 'xlsx') return { body: new Uint8Array(await toXlsx([s])), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
  if (format === 'pdf') return { body: new Uint8Array(await toPdf(title, subtitle, [s])), type: 'application/pdf', ext: 'pdf' };
  return { body: JSON.stringify(s.rows, null, 2), type: 'application/json', ext: 'json' };
}
