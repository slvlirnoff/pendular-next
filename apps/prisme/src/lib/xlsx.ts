import { Deflate } from 'fflate';

/**
 * A workbook written in the browser: sheets of text and numbers with a header that stays in
 * view, and charts drawn from their cells. Rows are asked one at a time and compressed as they
 * come, so that a sheet of two hundred thousand hectares never stands whole in memory.
 */
export type Style = 'head' | 'title' | 'note' | 'int' | 'dec' | 'pct' | 'bold';
export type Value = string | number | null;
export type Cell = Value | { v: Value; s: Style };

/** Cells of a sheet, by column and row from 0: `r1` is the last row. */
export interface Range {
  c: number;
  r0: number;
  r1: number;
}

/** A chart on a sheet, drawn from its cells. */
export interface ChartSpec {
  kind: 'column' | 'bar' | 'line';
  title: string;
  /** Where its top-left corner is (column and row from 0), and how many columns and rows it covers. */
  at: [number, number];
  size: [number, number];
  cats: Range;
  /** The categories are numbers (minutes), not names. */
  numeric?: boolean;
  series: { name: string; values: Range; color?: string; dashed?: boolean }[];
  /** The series one on the other, not side by side. */
  stacked?: boolean;
  /** A colour per bar, for a chart of one series. */
  colors?: string[];
  xTitle?: string;
  yTitle?: string;
}

export interface Sheet {
  /** At most 31 characters, none of []:*?/\ . */
  name: string;
  /** The widths of the columns, in characters. */
  widths: number[];
  /** Rows of header: bold, and kept in view above the others. */
  head: number;
  /** The columns of the last header row filter the rows under it. */
  filter?: boolean;
  /** The style of the cells of each column under the header, where a cell names none. */
  styles?: (Style | undefined)[];
  n: number;
  row(i: number): Cell[];
  charts?: ChartSpec[];
}

const STYLES: Style[] = ['head', 'title', 'note', 'int', 'dec', 'pct', 'bold'];
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** Text as XML: its markup escaped, the characters XML cannot hold left out. */
export const esc = (s: string): string =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** "A", "B", … "Z", "AA": the name of a column. */
export function colName(c: number): string {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** A sheet name Excel accepts: no []:*?/\ , 31 characters at most. */
export const sheetName = (s: string): string => s.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31);

const STYLES_XML = `${XML}<styleSheet xmlns="${MAIN}">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0"/></numFmts>
<fonts count="4">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="16"/><color rgb="FF1D4ED8"/><name val="Calibri"/><family val="2"/></font>
<font><sz val="11"/><color rgb="FF636B78"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEAF0FD"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** A range as a formula: 'Sheet name'!$A$2:$A$9. */
const ref = (sheet: string, r: Range): string => `'${sheet.replace(/'/g, "''")}'!$${colName(r.c)}$${r.r0 + 1}:$${colName(r.c)}$${r.r1 + 1}`;

/** A chart as DrawingML: what Excel and LibreOffice both draw. */
function chartXml(sheet: string, ch: ChartSpec, id: number): string {
  const fill = (hex: string): string => `<a:solidFill><a:srgbClr val="${hex.replace('#', '').toUpperCase()}"/></a:solidFill>`;
  const text = (s: string, size = 1000, bold = false): string => `<c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}"/></a:pPr><a:r><a:rPr lang="en-US" sz="${size}" b="${bold ? 1 : 0}"/><a:t>${esc(s)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/>`;
  const line = ch.kind === 'line';
  const ser = ch.series
    .map((s, i) => {
      const color = s.color ?? ch.colors?.[0] ?? '#1d4ed8';
      const shape = line
        ? `<c:spPr><a:ln w="22225" cap="rnd">${fill(color)}${s.dashed ? '<a:prstDash val="dash"/>' : ''}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>`
        : `<c:spPr>${fill(color)}</c:spPr><c:invertIfNegative val="0"/>`;
      // One colour per bar, where the bars are classes with a colour each.
      const points = !line && ch.colors && ch.series.length === 1 ? ch.colors.map((c, k) => `<c:dPt><c:idx val="${k}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/><c:spPr>${fill(c)}</c:spPr></c:dPt>`).join('') : '';
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${esc(s.name)}</c:v></c:tx>${shape}${points}<c:cat>${ch.numeric ? '<c:numRef>' : '<c:strRef>'}<c:f>${esc(ref(sheet, ch.cats))}</c:f>${ch.numeric ? '</c:numRef>' : '</c:strRef>'}</c:cat><c:val><c:numRef><c:f>${esc(ref(sheet, s.values))}</c:f></c:numRef></c:val>${line ? '<c:smooth val="0"/>' : ''}</c:ser>`;
    })
    .join('');
  const a1 = 10 * id + 1;
  const a2 = 10 * id + 2;
  const plot = line
    ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/><c:axId val="${a1}"/><c:axId val="${a2}"/></c:lineChart>`
    : `<c:barChart><c:barDir val="${ch.kind === 'bar' ? 'bar' : 'col'}"/><c:grouping val="${ch.stacked ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="60"/>${ch.stacked ? '<c:overlap val="100"/>' : ''}<c:axId val="${a1}"/><c:axId val="${a2}"/></c:barChart>`;
  const grey = '<c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="C2C7CE"/></a:solidFill></a:ln></c:spPr>';
  const grid = '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E7E9EC"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>';
  const flat = ch.kind === 'bar';
  return `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart><c:title>${text(ch.title, 1200, true)}</c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}<c:catAx><c:axId val="${a1}"/><c:scaling><c:orientation val="${flat ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? 'l' : 'b'}"/>${ch.xTitle ? `<c:title>${text(ch.xTitle)}</c:title>` : ''}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${grey}<c:crossAx val="${a2}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>${line ? '<c:tickLblSkip val="15"/><c:tickMarkSkip val="15"/>' : ''}<c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="${a2}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? 't' : 'l'}"/>${grid}${ch.yTitle ? `<c:title>${text(ch.yTitle)}</c:title>` : ''}<c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:crossAx val="${a1}"/><c:crosses val="${flat ? 'max' : 'autoZero'}"/><c:crossBetween val="${line ? 'midCat' : 'between'}"/></c:valAx><c:spPr><a:noFill/></c:spPr></c:plotArea>${ch.series.length > 1 ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>`;
}

/** Where the charts of a sheet stand on it. */
function drawingXml(charts: ChartSpec[]): string {
  const anchors = charts
    .map(
      (ch, i) =>
        `<xdr:twoCellAnchor><xdr:from><xdr:col>${ch.at[0]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.at[1]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${ch.at[0] + ch.size[0]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.at[1] + ch.size[1]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`,
    )
    .join('');
  return `${XML}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}">${anchors}</xdr:wsDr>`;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/**
 * A zip archive written a file at a time. Each file is compressed as its text comes and its
 * header written once its size is known: the plain layout every reader of .xlsx accepts (a
 * header that leaves the size for later is refused by some).
 */
class ZipOut {
  readonly parts: Uint8Array[] = [];
  private at = 0;
  private readonly entries: { name: Uint8Array; crc: number; size: number; packed: number; at: number }[] = [];
  private readonly enc = new TextEncoder();
  private readonly stamp: [number, number];

  constructor(now: Date = new Date()) {
    this.stamp = [(now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()];
  }

  private put(b: Uint8Array): void {
    this.parts.push(b);
    this.at += b.length;
  }

  /** A file of the archive: text is pushed as it comes, `end` closes it. */
  file(path: string): { push: (text: string) => void; end: (text?: string) => void } {
    const chunks: Uint8Array[] = [];
    let crc = ~0;
    let size = 0;
    let packed = 0;
    const deflate = new Deflate({ level: 6 }, (chunk) => {
      chunks.push(chunk);
      packed += chunk.length;
    });
    const feed = (text: string, last: boolean): void => {
      const b = this.enc.encode(text);
      for (let i = 0; i < b.length; i++) crc = CRC[(crc ^ b[i]!) & 0xff]! ^ (crc >>> 8);
      size += b.length;
      deflate.push(b, last);
    };
    return {
      push: (text) => feed(text, false),
      end: (text = '') => {
        feed(text, true);
        const name = this.enc.encode(path);
        const e = { name, crc: ~crc >>> 0, size, packed, at: this.at };
        this.entries.push(e);
        const h = new DataView(new ArrayBuffer(30));
        h.setUint32(0, 0x04034b50, true);
        h.setUint16(4, 20, true);
        h.setUint16(8, 8, true);
        h.setUint16(10, this.stamp[0], true);
        h.setUint16(12, this.stamp[1], true);
        h.setUint32(14, e.crc, true);
        h.setUint32(18, packed, true);
        h.setUint32(22, size, true);
        h.setUint16(26, name.length, true);
        this.put(new Uint8Array(h.buffer));
        this.put(name);
        for (const c of chunks) this.put(c);
      },
    };
  }

  /** Closes the archive: the list of its files. */
  end(): Uint8Array[] {
    const start = this.at;
    for (const e of this.entries) {
      const h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true);
      h.setUint16(4, 20, true);
      h.setUint16(6, 20, true);
      h.setUint16(10, 8, true);
      h.setUint16(12, this.stamp[0], true);
      h.setUint16(14, this.stamp[1], true);
      h.setUint32(16, e.crc, true);
      h.setUint32(20, e.packed, true);
      h.setUint32(24, e.size, true);
      h.setUint16(28, e.name.length, true);
      h.setUint32(42, e.at, true);
      this.put(new Uint8Array(h.buffer));
      this.put(e.name);
    }
    const h = new DataView(new ArrayBuffer(22));
    h.setUint32(0, 0x06054b50, true);
    h.setUint16(8, this.entries.length, true);
    h.setUint16(10, this.entries.length, true);
    h.setUint32(12, this.at - start, true);
    h.setUint32(16, start, true);
    this.put(new Uint8Array(h.buffer));
    return this.parts;
  }
}

export interface WriteOptions {
  /** Called as the rows are written, with the rows done and those of all the sheets. */
  onProgress?: (done: number, total: number) => void;
  /** Awaited between batches of rows, so that the page can draw; none in a test. */
  pause?: () => Promise<void>;
}

/** Writes a workbook; resolves with the bytes of the .xlsx file, in parts. */
export async function writeXlsx(sheets: Sheet[], opts: WriteOptions = {}): Promise<Uint8Array[]> {
  const zip = new ZipOut();
  const file = (path: string, text: string): void => zip.file(path).end(text);
  const names = sheets.map((s) => sheetName(s.name));
  const strings = new Map<string, number>();
  const shared = (s: string): number => {
    let i = strings.get(s);
    if (i === undefined) {
      i = strings.size;
      strings.set(s, i);
    }
    return i;
  };
  const styleOf = (s: Style | undefined): string => (s ? ` s="${STYLES.indexOf(s) + 1}"` : '');
  const total = sheets.reduce((n, s) => n + s.n, 0);
  let done = 0;
  let used = 0; // strings written in cells, repeats counted
  let charts = 0;

  for (let k = 0; k < sheets.length; k++) {
    const sh = sheets[k]!;
    const cols = sh.widths.map((_, c) => colName(c));
    const f = zip.file(`xl/worksheets/sheet${k + 1}.xml`);
    const pane = sh.head > 0 ? `<pane ySplit="${sh.head}" topLeftCell="A${sh.head + 1}" activePane="bottomLeft" state="frozen"/>` : '';
    let buf = `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0"${k === 0 ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${sh.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>`;
    for (let i = 0; i < sh.n; i++) {
      const row = sh.row(i);
      buf += `<row r="${i + 1}">`;
      for (let c = 0; c < row.length; c++) {
        const cell = row[c]!;
        const own = cell !== null && typeof cell === 'object';
        const v = own ? cell.v : (cell as Value);
        const st = own ? cell.s : i < sh.head ? 'head' : sh.styles?.[c];
        if (v === null || v === '') {
          // A header cell keeps its colour even when empty.
          if (st === 'head') buf += `<c r="${cols[c] ?? colName(c)}${i + 1}"${styleOf(st)}/>`;
          continue;
        }
        if (typeof v === 'number') {
          if (Number.isFinite(v)) buf += `<c r="${cols[c] ?? colName(c)}${i + 1}"${styleOf(st)}><v>${v}</v></c>`;
        } else {
          used++;
          buf += `<c r="${cols[c] ?? colName(c)}${i + 1}"${styleOf(st)} t="s"><v>${shared(v)}</v></c>`;
        }
      }
      buf += '</row>';
      if (buf.length > 1 << 18) {
        f.push(buf);
        buf = '';
        opts.onProgress?.(done + i + 1, total);
        if (opts.pause) await opts.pause();
      }
    }
    done += sh.n;
    const last = Math.max(sh.n, 1);
    buf += `</sheetData>${sh.filter && sh.head > 0 ? `<autoFilter ref="A${sh.head}:${colName(sh.widths.length - 1)}${last}"/>` : ''}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>${sh.charts?.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
    f.end(buf);
    if (sh.charts?.length) {
      const first = charts;
      file(`xl/worksheets/_rels/sheet${k + 1}.xml.rels`, `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${k + 1}.xml"/></Relationships>`);
      file(`xl/drawings/drawing${k + 1}.xml`, drawingXml(sh.charts));
      file(`xl/drawings/_rels/drawing${k + 1}.xml.rels`, `${XML}<Relationships xmlns="${PKG}">${sh.charts.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/chart" Target="../charts/chart${first + i + 1}.xml"/>`).join('')}</Relationships>`);
      for (const ch of sh.charts) file(`xl/charts/chart${++charts}.xml`, chartXml(names[k]!, ch, charts));
    }
  }
  opts.onProgress?.(total, total);

  // The strings of the cells, each once.
  const ss = zip.file('xl/sharedStrings.xml');
  let sbuf = `${XML}<sst xmlns="${MAIN}" count="${used}" uniqueCount="${strings.size}">`;
  for (const s of strings.keys()) {
    sbuf += `<si><t${/^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : ''}>${esc(s)}</t></si>`;
    if (sbuf.length > 1 << 18) {
      ss.push(sbuf);
      sbuf = '';
    }
  }
  ss.end(`${sbuf}</sst>`);

  file('xl/styles.xml', STYLES_XML);
  file(
    'xl/workbook.xml',
    `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="17000"/></bookViews><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
  );
  file(
    'xl/_rels/workbook.xml.rels',
    `${XML}<Relationships xmlns="${PKG}">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId${names.length + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  );
  file('_rels/.rels', `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  const ct = (part: string, type: string): string => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`;
  file(
    '[Content_Types].xml',
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${ct('/xl/workbook.xml', 'spreadsheetml.sheet.main')}${names.map((_, i) => ct(`/xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet')).join('')}${ct('/xl/styles.xml', 'spreadsheetml.styles')}${ct('/xl/sharedStrings.xml', 'spreadsheetml.sharedStrings')}${sheets.map((s, i) => (s.charts?.length ? ct(`/xl/drawings/drawing${i + 1}.xml`, 'drawing') : '')).join('')}${Array.from({ length: charts }, (_, i) => ct(`/xl/charts/chart${i + 1}.xml`, 'drawingml.chart')).join('')}</Types>`,
  );
  return zip.end();
}
