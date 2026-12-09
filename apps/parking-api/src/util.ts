/** Small helpers: dates in the site's time zone (Europe/Zurich), texts, a seeded random, CSV. */
import type { ClockTime, IsoDate, IsoDateTime, IsoMonth, Localized } from '@pareto/parking/types';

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

export function isWorkingDay(date: IsoDate, holidays: IsoDate[]): boolean {
  return !isWeekend(date) && !holidays.includes(date);
}

export function nextWorkingDay(date: IsoDate, holidays: IsoDate[]): IsoDate {
  let d = addDays(date, 1);
  while (!isWorkingDay(d, holidays)) d = addDays(d, 1);
  return d;
}

export function previousWorkingDay(date: IsoDate, holidays: IsoDate[]): IsoDate {
  let d = addDays(date, -1);
  while (!isWorkingDay(d, holidays)) d = addDays(d, -1);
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

/** Last Sunday of a month (UTC date). */
function lastSunday(year: number, month1: number): number {
  const d = new Date(Date.UTC(year, month1, 0));
  return d.getUTCDate() - d.getUTCDay();
}

/** Europe/Zurich offset on a local date: +02:00 from the last Sunday of March to the last Sunday of October. */
export function zurichOffset(date: IsoDate): '+01:00' | '+02:00' {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const start = lastSunday(y, 3);
  const end = lastSunday(y, 10);
  const summer = (m > 3 && m < 10) || (m === 3 && d >= start) || (m === 10 && d < end);
  return summer ? '+02:00' : '+01:00';
}

/** "2026-12-09" + "15:00" → "2026-12-09T15:00:00+01:00". */
export const at = (date: IsoDate, time: ClockTime): IsoDateTime => `${date}T${time}:00${zurichOffset(date)}`;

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

/**
 * Public holidays of the canton of Vaud that fall on a working day, for a year (guess: the demo
 * company follows Vaud). Easter by the anonymous Gregorian algorithm.
 */
export function vaudHolidays(year: number): IsoDate[] {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  // Jeûne fédéral (Vaud): the Monday after the third Sunday of September.
  let sept = `${year}-09-01`;
  while (weekday(sept) !== 0) sept = addDays(sept, 1);
  const jeune = addDays(sept, 15);
  return [
    `${year}-01-01`,
    `${year}-01-02`,
    addDays(easter, -2),
    addDays(easter, 1),
    addDays(easter, 39),
    addDays(easter, 50),
    `${year}-08-01`,
    jeune,
    `${year}-12-25`,
  ]
    .filter((x) => !isWeekend(x))
    .sort();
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
