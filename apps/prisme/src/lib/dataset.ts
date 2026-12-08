import { wgs84ToLv95 } from '@pareto/reach/geo';
import type { Field } from '@pareto/reach/types';

/** A row of the list the reader brings, as it came. */
export interface OwnRow {
  /** Its cells, in the columns of the file: an identifier, a name, whatever it holds. */
  cells: string[];
  /** How much it counts. */
  n: number;
  /** Where it is: null until its address is located, or when it has no place. */
  at: { lat: number; lon: number } | null;
  /** The address to locate, for a row without coordinates. */
  address: string | null;
}

/** A list the reader brings: staff, customers, places. Read in the browser. */
export interface OwnRows {
  /** The names of its columns as written; none for plain text, one address a line. */
  head: string[];
  rows: OwnRow[];
}

export const MAX_ROWS = 5000;

const LAT = ['lat', 'latitude'];
const LON = ['lon', 'lng', 'long', 'longitude'];
const COUNT = ['count', 'n', 'weight', 'nombre', 'effectif', 'anzahl', 'numero'];
const ADDRESS = ['address', 'adresse', 'indirizzo'];
const STREET = ['street', 'rue', 'strasse', 'straße', 'via'];
const ZIP = ['zip', 'npa', 'plz', 'postcode', 'postal code', 'cap'];
const CITY = ['city', 'town', 'ville', 'localité', 'localite', 'ort', 'località', 'localita', 'commune', 'gemeinde'];

/** One line of a delimited file into its cells; quotes may hold the delimiter. */
function cells(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/**
 * Reads a list: a CSV with "lat" and "lon" columns, or with an "address" column (or street, zip
 * and town), or plain text with one address per line. An optional "count" column says how much a
 * row counts; a row that counts nothing is left out. Every other column is kept as it is.
 * Throws 'empty' or 'too-many'.
 */
export function readRows(text: string): OwnRows {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) throw new Error('empty');
  const first = lines[0]!;
  const sep = [';', '\t', ','].map((s) => ({ s, n: first.split(s).length })).sort((a, b) => b.n - a.n)[0]!.s;
  const named = cells(first, sep);
  const head = named.map((h) => h.toLowerCase());
  const col = (names: string[]): number => head.findIndex((h) => names.includes(h));
  const [iLat, iLon, iCount, iAddr, iStreet, iZip, iCity] = [col(LAT), col(LON), col(COUNT), col(ADDRESS), col(STREET), col(ZIP), col(CITY)];
  const hasHead = (iLat >= 0 && iLon >= 0) || iAddr >= 0 || iStreet >= 0 || iCity >= 0;
  const body = hasHead ? lines.slice(1) : lines;
  if (body.length === 0) throw new Error('empty');
  if (body.length > MAX_ROWS) throw new Error('too-many');
  const out: OwnRows = { head: hasHead ? named : [], rows: [] };
  for (const line of body) {
    if (!hasHead) {
      // Plain text: the whole line is an address.
      out.rows.push({ cells: [line.trim()], n: 1, at: null, address: line.trim() });
      continue;
    }
    const c = cells(line, sep);
    const n = iCount >= 0 ? Math.max(0, Math.round(Number(c[iCount]?.replace(',', '.')) || 0)) : 1;
    if (n === 0) continue;
    if (iLat >= 0 && iLon >= 0) {
      const lat = Number(c[iLat]?.replace(',', '.'));
      const lon = Number(c[iLon]?.replace(',', '.'));
      // Coordinates that cannot be read: a row without a place.
      out.rows.push({ cells: c, n, at: Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 ? { lat, lon } : null, address: null });
      continue;
    }
    const textOf = (iAddr >= 0 ? (c[iAddr] ?? '') : [c[iStreet] ?? '', [c[iZip] ?? '', c[iCity] ?? ''].filter(Boolean).join(' ')].filter(Boolean).join(', ')).trim();
    out.rows.push({ cells: c, n, at: null, address: textOf.length >= 3 ? textOf : null });
  }
  return out;
}

/** A row without a place (address not found), and one outside the hectares analysed. */
export const NOWHERE = -2;
export const OUTSIDE = -1;

/** The reader's places on the hectares of a field. */
export interface OwnOnField {
  /** How much counts in each hectare of the field. */
  w: Uint32Array;
  /** Per row of the list: the hectare it falls in, OUTSIDE or NOWHERE. */
  cell: Int32Array;
  placed: number;
  outside: number;
}

/** A hectare of the field by its column and row. */
export function cellIndex(f: Field): Map<number, number> {
  const m = new Map<number, number>();
  for (let i = 0; i < f.n; i++) m.set(f.y[i]! * 65536 + f.x[i]!, i);
  return m;
}

/**
 * Puts places on the hectares of a field: the hectare a place falls in, or the nearest inhabited
 * one within 300 m (a workplace, a station forecourt). Places further from any are outside the
 * analysis: beyond two hours by car and by public transport, or abroad. Rows without a place stay
 * NOWHERE.
 */
export function placeOnField(f: Field, index: Map<number, number>, rows: Pick<OwnRow, 'n' | 'at'>[]): OwnOnField {
  const w = new Uint32Array(f.n);
  const out: OwnOnField = { w, cell: new Int32Array(rows.length).fill(NOWHERE), placed: 0, outside: 0 };
  rows.forEach((p, r) => {
    if (!p.at) return;
    const { e, n } = wgs84ToLv95(p.at.lat, p.at.lon);
    const x = Math.floor((e - f.meta.e0) / f.meta.cellM);
    const y = Math.floor((n - f.meta.n0) / f.meta.cellM);
    let cell = index.get(y * 65536 + x) ?? OUTSIDE;
    if (cell < 0) {
      let best = Infinity;
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++) {
          const i = index.get((y + dy) * 65536 + (x + dx));
          if (i !== undefined && dx * dx + dy * dy < best) {
            best = dx * dx + dy * dy;
            cell = i;
          }
        }
    }
    if (cell >= 0) {
      w[cell]! += p.n;
      out.placed += p.n;
    } else out.outside += p.n;
    out.cell[r] = cell;
  });
  return out;
}
