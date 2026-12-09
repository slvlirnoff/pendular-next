/** Small helpers: dates in the company's time zone (CompanyConfig.timezone, C1), texts, a seeded random, CSV. */
import type { ClockTime, IsoDate, IsoDateTime, IsoMonth, Localized } from '@pareto/parking/types';
import { tzOffset, type WorkCalendar } from '@pareto/parking';

export const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** A text in French (the fallback) and English; German and Italian fall back to French. */
/** A text for the apps: English, French, then German and Italian (French shows when one is missing). */
export const L = (en: string, fr: string, de?: string, it?: string): Localized => ({ fr, en, ...(de !== undefined ? { de } : {}), ...(it !== undefined ? { it } : {}) });

export const round2 = (x: number) => Math.round(x * 100) / 100;
export const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);

// --- dates -----------------------------------------------------------------------------------

export function addDays(date: IsoDate, n: number): IsoDate {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (date: IsoDate) => new Date(`${date}T12:00:00Z`).getUTCDay();
export const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const isWeekend = (date: IsoDate) => weekday(date) === 0 || weekday(date) === 6;

/** Working days: a list of holidays on Mon-Fri, or the company calendar (C1: workdays, canton holidays, closing days). */
export type Days = IsoDate[] | WorkCalendar;

export function isWorkingDay(date: IsoDate, cal: Days): boolean {
  if (!Array.isArray(cal)) return cal.isWorkingDay(date);
  return !isWeekend(date) && !cal.includes(date);
}

export function nextWorkingDay(date: IsoDate, cal: Days): IsoDate {
  if (!Array.isArray(cal)) return cal.next(date);
  let d = addDays(date, 1);
  while (!isWorkingDay(d, cal)) d = addDays(d, 1);
  return d;
}

export function previousWorkingDay(date: IsoDate, cal: Days): IsoDate {
  if (!Array.isArray(cal)) return cal.previous(date);
  let d = addDays(date, -1);
  while (!isWorkingDay(d, cal)) d = addDays(d, -1);
  return d;
}

export function* days(from: IsoDate, to: IsoDate): Generator<IsoDate> {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

export const monthOf = (date: IsoDate | IsoDateTime): IsoMonth => date.slice(0, 7);
export const firstOfMonth = (m: IsoMonth): IsoDate => `${m}-01`;
export function lastOfMonth(m: IsoMonth): IsoDate {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
}
export function addMonths(m: IsoMonth, n: number): IsoMonth {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

let zone = 'Europe/Zurich';
/** The company's time zone (C1): the service sets it from `CompanyConfig.timezone` when it loads. */
export function setTimeZone(tz: string): void {
  if (tz) zone = tz;
}
export const timeZone = () => zone;

/** The company time zone's offset on a local date and time: "+01:00", "+02:00" in Zurich. */
export function zoneOffset(date: IsoDate, time: ClockTime = '12:00'): string {
  return tzOffset(date, time, zone);
}

/** "2026-12-09" + "15:00" → "2026-12-09T15:00:00+01:00" in the company's time zone. */
export const at = (date: IsoDate, time: ClockTime): IsoDateTime => `${date}T${time}:00${zoneOffset(date, time)}`;

/** Milliseconds since the epoch of an ISO date time with offset. */
export const ms = (t: IsoDateTime) => Date.parse(t);

/** The local date and time of an ISO date time (already in local time with offset). */
export const localDate = (t: IsoDateTime): IsoDate => t.slice(0, 10);
export const localTime = (t: IsoDateTime): ClockTime => t.slice(11, 16);

export const toMin = (t: ClockTime) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const DAYS_DE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const DAYS_IT = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const MONTHS_DE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MONTHS_IT = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

/** "Thu 10 Dec" / "jeudi 10 décembre". */
export function dayName(date: IsoDate): Localized {
  const d = Number(date.slice(8, 10));
  const m = Number(date.slice(5, 7)) - 1;
  const w = weekday(date);
  return L(`${DAYS_EN[w]} ${d} ${MONTHS_EN[m]}`, `${DAYS_FR[w]} ${d} ${MONTHS_FR[m]}`, `${DAYS_DE[w]}, ${d}. ${MONTHS_DE[m]}`, `${DAYS_IT[w]} ${d} ${MONTHS_IT[m]}`);
}


// --- seeded random -----------------------------------------------------------------------------

/** mulberry32: small, fast, deterministic. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable number from a string (FNV-1a). */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// --- CSV ---------------------------------------------------------------------------------------

/** Semicolon CSV (what Swiss Excel opens), quoted where needed. */
export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? '' : String(v);
    // Text that a spreadsheet would run as a formula gets a leading quote (OWASP CSV injection).
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(';')).join('\n') + '\n';
}

/** Parses CSV with ";" or "," (whichever the header uses), quotes allowed. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
