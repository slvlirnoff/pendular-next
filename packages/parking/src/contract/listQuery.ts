/**
 * One list contract for the desk's lists (tables review, Cyprien 15 Dec 2026): every list route reads
 * `q`, `sort` (a column key, `-key` for descending), `page` and `pageSize`, then its own named filters,
 * and answers `{ rows, total, page, pageSize, counts }`. The same query, with `cols`, exports the whole
 * list (every matching row, not the page) as XLSX or CSV from GET /api/exports/list.xlsx|.csv.
 */
import type { CellValue, ColType } from '../report/xlsx.js';

export type SortDir = 'asc' | 'desc';
export interface ListSort {
  key: string;
  dir: SortDir;
}

/** Rows a page, and the most a page may ask for. */
export const LIST_PAGE_SIZE = 50;
export const LIST_PAGE_MAX = 200;

/** "town" → town A to Z, "-ratio" → highest ratio first; unknown keys are ignored. */
export function parseSort(v: string | null | undefined, keys: readonly string[]): ListSort | undefined {
  if (!v) return undefined;
  const desc = v.startsWith('-');
  const key = desc ? v.slice(1) : v;
  return keys.includes(key) ? { key, dir: desc ? 'desc' : 'asc' } : undefined;
}

export const sortParam = (s: ListSort | undefined): string | undefined => (s ? `${s.dir === 'desc' ? '-' : ''}${s.key}` : undefined);

/**
 * The next sort after a click on a column head: the column's first direction (numbers and dates
 * start with the highest or latest), then the other way, then back to the list's default.
 */
export function nextSort(cur: ListSort | undefined, key: string, firstDir: SortDir = 'asc'): ListSort | undefined {
  if (!cur || cur.key !== key) return { key, dir: firstDir };
  if (cur.dir === firstDir) return { key, dir: firstDir === 'asc' ? 'desc' : 'asc' };
  return undefined;
}

export type SortValue = string | number | null | undefined;

/**
 * Sorts by one key, stable: rows without a value go last whichever the direction, ties keep the order
 * the list had (its default order), so a sort never shuffles equal rows.
 */
export function sortRows<T>(rows: T[], sort: ListSort | undefined, value: (row: T, key: string) => SortValue): T[] {
  if (!sort) return rows;
  const keyed = rows.map((r, i) => ({ r, i, v: value(r, sort.key) }));
  const sign = sort.dir === 'desc' ? -1 : 1;
  keyed.sort((a, b) => {
    const an = a.v === null || a.v === undefined || a.v === '';
    const bn = b.v === null || b.v === undefined || b.v === '';
    if (an || bn) return an === bn ? a.i - b.i : an ? 1 : -1;
    const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), 'fr', { numeric: true, sensitivity: 'base' });
    return c ? c * sign : a.i - b.i;
  });
  return keyed.map((k) => k.r);
}

/** Page and page size from a query: `page`/`pageSize`, or the older `offset`/`limit`. */
export function pageOf(q: URLSearchParams, def = LIST_PAGE_SIZE, max = LIST_PAGE_MAX): { page: number; pageSize: number; offset: number } {
  const limit = Number(q.get('limit'));
  const pageSize = Math.min(max, Math.max(1, Number(q.get('pageSize')) || (limit > 0 ? limit : def)));
  const offsetQ = Number(q.get('offset'));
  const page = Math.max(1, Number(q.get('page')) || (offsetQ > 0 ? Math.floor(offsetQ / pageSize) + 1 : 1));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** PT/car ratio bands for the employees filter (set ranges, not a slider). */
export const RATIO_BANDS = ['lt15', '15to25', 'gt25'] as const;
export type RatioBand = (typeof RATIO_BANDS)[number];
export function ratioBand(r: number | null | undefined): RatioBand | null {
  if (r === null || r === undefined || !Number.isFinite(r)) return null;
  return r < 1.5 ? 'lt15' : r <= 2.5 ? '15to25' : 'gt25';
}

/* ---------- Export of a whole list ---------- */

/** The lists GET /api/exports/list.xlsx can export. */
export const EXPORT_LISTS = ['employees', 'grants', 'requests'] as const;
export type ExportList = (typeof EXPORT_LISTS)[number];

/** A column asked for: its key in the list and the header the desk shows (in the desk's language). */
export interface ExportColumn {
  key: string;
  label: string;
}

/** The `cols` parameter: "key:Label|key:Label" (labels may hold ':' but not '|'). */
export function parseExportColumns(v: string | null | undefined, keys: readonly string[]): ExportColumn[] {
  return (v ?? '')
    .split('|')
    .map((s) => {
      const i = s.indexOf(':');
      return i < 0 ? { key: s.trim(), label: s.trim() } : { key: s.slice(0, i).trim(), label: s.slice(i + 1).trim() || s.slice(0, i).trim() };
    })
    .filter((c) => keys.includes(c.key))
    .slice(0, 40);
}

export const exportColumnsParam = (cols: ExportColumn[]): string => cols.map((c) => `${c.key}:${c.label.replace(/\|/g, '/')}`).join('|');

/** What one list exports: each column key's cell and cell type. */
export interface ExportSpec<T> {
  keys: readonly string[];
  type(key: string): ColType;
  cell(row: T, key: string): CellValue;
}

/** CSV the way the desk's other CSV files are written: semicolons, quotes doubled (the desk adds the BOM when it saves). */
export function toCsv(header: string[], rows: CellValue[][]): string {
  const q = (v: CellValue) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    // Same guard as the XLSX writer: text a spreadsheet would run keeps a leading quote.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${[header, ...rows].map((r) => r.map(q).join(';')).join('\r\n')}\r\n`;
}
