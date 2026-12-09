/** A tiny XLSX reader for tests: sheet names, cells (value, type, style) by sheet, as the writer writes them. */
import { strFromU8, unzipSync } from 'fflate';

export interface Cell { v: string | number; t: 'n' | 's' | 'b'; s: number }
export interface ReadSheet { name: string; rows: Cell[][]; xml: string }

const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const colIndex = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export function readXlsx(bytes: Uint8Array): { sheets: ReadSheet[]; files: Record<string, string> } {
  const zip = unzipSync(bytes);
  const files = Object.fromEntries(Object.entries(zip).map(([k, v]) => [k, strFromU8(v)]));
  const names = [...files['xl/workbook.xml']!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => unesc(m[1]!));
  const sheets = names.map((name, i) => {
    const xml = files[`xl/worksheets/sheet${i + 1}.xml`]!;
    const rows: Cell[][] = [];
    for (const rm of xml.matchAll(/<row r="(\d+)">(.*?)<\/row>/g)) {
      const row: Cell[] = [];
      for (const cm of rm[2]!.matchAll(/<c r="([A-Z]+\d+)"([^>]*)>(.*?)<\/c>/g)) {
        const attrs = cm[2]!;
        const s = Number(/ s="(\d+)"/.exec(attrs)?.[1] ?? 0);
        if (attrs.includes('t="inlineStr"')) row[colIndex(cm[1]!)] = { v: unesc(/<t[^>]*>(.*?)<\/t>/s.exec(cm[3]!)?.[1] ?? ''), t: 's', s };
        else if (attrs.includes('t="b"')) row[colIndex(cm[1]!)] = { v: Number(/<v>(.*?)<\/v>/.exec(cm[3]!)![1]), t: 'b', s };
        else row[colIndex(cm[1]!)] = { v: Number(/<v>(.*?)<\/v>/.exec(cm[3]!)![1]), t: 'n', s };
      }
      rows[Number(rm[1]) - 1] = row;
    }
    return { name, rows, xml };
  });
  return { sheets, files };
}

/** Sheet rows as plain values, header first, empty rows left out. */
export function values(sheet: ReadSheet): (string | number | undefined)[][] {
  return sheet.rows.filter(Boolean).map((r) => Array.from(r, (c) => c?.v));
}
