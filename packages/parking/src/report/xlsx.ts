/**
 * A small XLSX writer (Office Open XML, SpreadsheetML), enough for the desk's exports: one sheet
 * per table, typed cells (numbers, CHF, dates, times, percentages), a bold header row that stays
 * frozen with a filter on it, column widths, and text sheets for notes. No formulas are ever
 * written. Runs in node and in the browser (mock mode): zipping is fflate's, the rest is strings.
 *
 * Formula injection (OWASP "CSV injection"): text is always written as an inline string, which a
 * spreadsheet never runs; text that starts with = + - @ tab or CR also gets the quote-prefix style,
 * so it stays text if someone edits the cell or saves the sheet again as CSV.
 */
import { strToU8, zipSync } from 'fflate';

export type ColType = 'text' | 'int' | 'num1' | 'num2' | 'chf' | 'date' | 'time' | 'pct';
export type CellValue = string | number | boolean | null | undefined;

export interface Column {
  header: string;
  type: ColType;
  /** Width in characters; a guess from the header and the values when left out. */
  width?: number;
}

export interface TableSheet {
  kind?: 'table';
  name: string;
  columns: Column[];
  rows: CellValue[][];
  /** Rows under the table (a total, say), in bold. Same columns. */
  footer?: CellValue[][];
}

/** A sheet of text lines: a title, then label and value pairs or paragraphs. */
export interface NotesSheet {
  kind: 'notes';
  name: string;
  title: string;
  lines: ([string] | [string, CellValue])[];
}

export type Sheet = TableSheet | NotesSheet;

// Style ids in cellXfs (see STYLES below).
const S = { text: 0, header: 1, int: 2, num1: 3, num2: 4, chf: 5, date: 6, time: 7, pct: 8, quoted: 9, title: 10, label: 11, wrap: 12, totalText: 13, totalNum2: 14, totalChf: 15, totalInt: 16, totalPct: 17 } as const;
const TOTAL_STYLE: Partial<Record<ColType, number>> = { text: S.totalText, int: S.totalInt, num1: S.totalNum2, num2: S.totalNum2, chf: S.totalChf, pct: S.totalPct };

/** Text a spreadsheet would read as a formula. */
export const RISKY_TEXT = /^[=+\-@\t\r]/;

const esc = (s: string) =>
  s
    // Characters XML 1.0 does not allow.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Column letters for a 0-based index: 0 -> A, 26 -> AA. */
export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Days since 1899-12-30 (the spreadsheet epoch), for a YYYY-MM-DD date. */
export function excelDate(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  return Math.round((Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!) - Date.UTC(1899, 11, 30)) / 86400000);
}

/** Fraction of a day for HH:MM. */
export function excelTime(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  return m ? (+m[1]! * 60 + +m[2]!) / 1440 : null;
}

function textCell(ref: string, s: string, style: number): string {
  const st = RISKY_TEXT.test(s) ? S.quoted : style;
  return `<c r="${ref}" t="inlineStr"${st ? ` s="${st}"` : ''}><is><t xml:space="preserve">${esc(s)}</t></is></c>`;
}

function cell(ref: string, v: CellValue, type: ColType, style?: number): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'boolean') return `<c r="${ref}" t="b"${style ? ` s="${style}"` : ''}><v>${v ? 1 : 0}</v></c>`;
  let n: number | null = null;
  if (typeof v === 'number') n = Number.isFinite(v) ? v : null;
  else if (type === 'date') n = excelDate(v);
  else if (type === 'time') n = excelTime(v);
  if (n === null || type === 'text') return textCell(ref, String(v), style ?? S.text);
  return `<c r="${ref}" s="${style ?? S[type]}"><v>${n}</v></c>`;
}

function widthOf(c: Column, rows: CellValue[][], i: number): number {
  if (c.width) return c.width;
  const base = { text: 10, int: 8, num1: 9, num2: 10, chf: 13, date: 11, time: 7, pct: 8 }[c.type];
  let w = Math.max(base, c.header.length + 2);
  if (c.type === 'text') for (const r of rows.slice(0, 500)) w = Math.max(w, Math.min(60, String(r[i] ?? '').length + 2));
  return w;
}

function tableXml(s: TableSheet): string {
  const ncol = s.columns.length;
  const last = colName(Math.max(0, ncol - 1));
  const nrow = 1 + s.rows.length;
  const cols = s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${widthOf(c, s.rows, i)}" customWidth="1"/>`).join('');
  const head = `<row r="1">${s.columns.map((c, i) => textCell(`${colName(i)}1`, c.header, S.header)).join('')}</row>`;
  const body = s.rows.map((r, ri) => `<row r="${ri + 2}">${s.columns.map((c, i) => cell(`${colName(i)}${ri + 2}`, r[i], c.type)).join('')}</row>`).join('');
  const foot = (s.footer ?? [])
    .map((r, fi) => {
      const rn = nrow + fi + 1;
      return `<row r="${rn}">${s.columns.map((c, i) => cell(`${colName(i)}${rn}`, r[i], c.type, TOTAL_STYLE[c.type] ?? S[c.type])).join('')}</row>`;
    })
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<dimension ref="A1:${last}${nrow + (s.footer?.length ?? 0)}"/>` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    (cols ? `<cols>${cols}</cols>` : '') +
    `<sheetData>${head}${body}${foot}</sheetData>` +
    (s.rows.length ? `<autoFilter ref="A1:${last}${nrow}"/>` : '') +
    `</worksheet>`
  );
}

function notesXml(s: NotesSheet): string {
  const rows = [`<row r="1">${textCell('A1', s.title, S.title)}</row>`];
  s.lines.forEach((l, i) => {
    const r = i + 3;
    if (l.length === 1) rows.push(`<row r="${r}">${textCell(`A${r}`, l[0], S.wrap)}</row>`);
    else rows.push(`<row r="${r}">${textCell(`A${r}`, l[0], S.label)}${typeof l[1] === 'number' ? cell(`B${r}`, l[1], 'num2') : l[1] === null || l[1] === undefined ? '' : textCell(`B${r}`, String(l[1]), S.wrap)}</row>`);
  });
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>` +
    `<cols><col min="1" max="1" width="34" customWidth="1"/><col min="2" max="2" width="100" customWidth="1"/></cols>` +
    `<sheetData>${rows.join('')}</sheetData></worksheet>`
  );
}

const STYLES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="5"><numFmt numFmtId="164" formatCode="#,##0.00 &quot;CHF&quot;"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="166" formatCode="hh:mm"/><numFmt numFmtId="167" formatCode="0.0%"/><numFmt numFmtId="168" formatCode="#,##0.0"/></numFmts>` +
  `<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font></fonts>` +
  `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFF4FF"/><bgColor indexed="64"/></patternFill></fill></fills>` +
  `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF94A3B8"/></top><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="18">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` + // 0 text
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` + // 1 header
  `<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 2 int
  `<xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 3 num1
  `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 4 num2
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 5 chf
  `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 6 date
  `<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 7 time
  `<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 8 pct
  `<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" quotePrefix="1"/>` + // 9 quoted text
  `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>` + // 10 title
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>` + // 11 label
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` + // 12 wrap
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>` + // 13 total text
  `<xf numFmtId="4" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyNumberFormat="1"/>` + // 14 total num2
  `<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyNumberFormat="1"/>` + // 15 total chf
  `<xf numFmtId="3" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyNumberFormat="1"/>` + // 16 total int
  `<xf numFmtId="167" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyNumberFormat="1"/>` + // 17 total pct
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

/** A sheet name Excel accepts: 31 characters, none of []:*?/\, unique in the workbook. */
function sheetNames(sheets: Sheet[]): string[] {
  const seen = new Set<string>();
  return sheets.map((s) => {
    const base = s.name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet';
    let name = base;
    for (let i = 2; seen.has(name.toLowerCase()); i++) name = `${base.slice(0, 28)} ${i}`;
    seen.add(name.toLowerCase());
    return name;
  });
}

/** The .xlsx file's bytes. */
export function writeXlsx(sheets: Sheet[], meta: { title?: string; creator?: string; created?: string } = {}): Uint8Array {
  if (!sheets.length) throw new Error('A workbook needs a sheet');
  const names = sheetNames(sheets);
  const created = meta.created ?? new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
        `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
        `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    ),
    'docProps/core.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:title>${esc(meta.title ?? '')}</dc:title><dc:creator>${esc(meta.creator ?? 'Pendular')}</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created></cp:coreProperties>`,
    ),
    'docProps/app.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Pendular</Application></Properties>`),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
        // The filter ranges, so spreadsheets show the filter buttons.
        `<definedNames>${sheets
          .map((s, i) => (s.kind !== 'notes' && s.rows.length ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i]!.replace(/'/g, "''"))}'!$A$1:$${colName(s.columns.length - 1)}$${s.rows.length + 1}</definedName>` : ''))
          .join('')}</definedNames></workbook>`.replace('<definedNames></definedNames>', ''),
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    'xl/styles.xml': strToU8(STYLES),
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(s.kind === 'notes' ? notesXml(s) : tableXml(s));
  });
  return zipSync(files, { level: 6, mtime: new Date('2026-01-01T00:00:00Z') });
}
