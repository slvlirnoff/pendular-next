/**
 * One set of number and date formats for every screen, export and report (R4): the desk, the
 * employee app, the engine's sentences, the PDF and the API all format through here, so the same
 * figure reads the same everywhere.
 *
 * - Numbers: Swiss style in every language, apostrophe thousands and a decimal point:
 *   "1’000", "27.50" (Cyprien, Q4: same as the payslips). No Intl for digits: browsers and Node
 *   disagree on the separator ("'" vs "’") and fr-CH uses a narrow space.
 * - Money: "CHF 1’000", "CHF 27.50", "−CHF 4", "+CHF 3’717".
 * - PT/car ratio: "2.3×"; no usable PT (none found, the 9.99 sentinel, or from the company's
 *   `badPt.noUsablePtRatio`, default RATIO_CAP) says so.
 * - Durations: "50 min", "1 h 05".
 * - Dates: "14 Oct" in the demo's year, "14 Oct 2025" otherwise (the year is added whenever it is
 *   not the year of the demo clock; `setFormatToday` sets it, the API provider calls it).
 */
import type { Lang } from './types.js';

export const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-CH' };
export const TIME_ZONE = 'Europe/Zurich';

/** Thousands separator, every language (U+2019, as Swiss payslips print it). */
export const THOUSANDS = '’';
/** A ratio from this value up means PT is not a real option; 9.99 was the "no PT" sentinel. Tool default of `CompanyConfig.badPt.noUsablePtRatio`. */
export const RATIO_CAP = 5;
let ratioCap = RATIO_CAP;
/** The company's "no usable PT" ratio (C1, `badPt.noUsablePtRatio`); the API and the apps set it when they read the configuration. */
export function setNoUsablePtRatio(n: number | null | undefined): void {
  ratioCap = typeof n === 'number' && n > 1 ? n : RATIO_CAP;
}

const MINUS = '−';

/** "1’234", "1’234.5" with `digits` decimals (fixed); negatives with a true minus. */
/**
 * `n` rounded to `digits` decimals, halves away from zero as on paper and in Excel: 4.965 gives
 * 4.97 (toFixed gives 4.96, as 4.965 is stored as 4.96499…). Outside review C4.
 */
export function roundTo(n: number, digits = 0): number {
  const f = 10 ** digits;
  return (Math.sign(n) * Math.round(Number((Math.abs(n) * f).toPrecision(15)))) / f;
}

export function fmtNumber(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return '–';
  const fixed = roundTo(Math.abs(n), digits).toFixed(digits);
  const [int = '0', dec] = fixed.split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS);
  const neg = n < 0 && Number(fixed) !== 0;
  return `${neg ? MINUS : ''}${grouped}${dec ? `.${dec}` : ''}`;
}

/** A number with up to `max` decimals, trailing zeros dropped: "2.9", "45.3", "1’944". */
export function fmtDecimal(n: number, max = 1): string {
  if (!Number.isFinite(n)) return '–';
  const f = Number(n.toFixed(max));
  const digits = Number.isInteger(f) ? 0 : Math.min(max, String(f).split('.')[1]?.length ?? 0);
  return fmtNumber(f, digits);
}

export interface ChfOptions {
  /** Fixed decimals; default: none for whole francs, 2 otherwise ("CHF 27.50"). */
  decimals?: number;
  /** "+CHF 3’717" for positive amounts. */
  sign?: boolean;
}

/** "CHF 1’000", "CHF 27.50", "−CHF 4". */
export function fmtChf(v: number, opts: ChfOptions = {}): string {
  if (!Number.isFinite(v)) return 'CHF –';
  const cents = Math.round(Math.abs(v) * 100);
  const decimals = opts.decimals ?? (cents % 100 === 0 ? 0 : 2);
  const n = fmtNumber(Math.abs(v), decimals);
  const zero = Number(Math.abs(v).toFixed(decimals)) === 0;
  const s = v < 0 && !zero ? MINUS : opts.sign && v > 0 && !zero ? '+' : '';
  return `${s}CHF ${n}`;
}

/** "45.3%" (one decimal unless whole); `share` is 0..1 when `fraction`, else already a percent. */
export function fmtPct(v: number, opts: { fraction?: boolean; digits?: number } = {}): string {
  const pct = opts.fraction ? v * 100 : v;
  return `${fmtDecimal(pct, opts.digits ?? 1)}%`;
}

const WORDS: Record<Lang, { noPt: string; min: string; h: string; liveNow: string }> = {
  fr: { noPt: 'pas de TP utilisable', min: 'min', h: 'h', liveNow: 'obtenu en direct' },
  en: { noPt: 'no usable PT', min: 'min', h: 'h', liveNow: 'fetched live' },
  de: { noPt: 'kein brauchbarer ÖV', min: 'Min.', h: 'Std.', liveNow: 'live abgerufen' },
  it: { noPt: 'nessun TP utilizzabile', min: 'min', h: 'h', liveNow: 'ottenuto in diretta' },
};

/** Whether a PT/car ratio describes a usable PT trip (not missing, not the 9.99 sentinel, below the cap). */
export function ratioUsable(r: number | null | undefined): r is number {
  return typeof r === 'number' && Number.isFinite(r) && r > 0 && r < ratioCap;
}

/** "2.3×", or "no usable PT" in the language; never 9.99. */
export function fmtRatio(r: number | null | undefined, lang: Lang, digits = 1): string {
  return ratioUsable(r) ? `${fmtNumber(r, digits)}×` : WORDS[lang].noPt;
}

/** "50 min", "1 h 05"; "–" when unknown. */
export function fmtMinutes(m: number | null | undefined, lang: Lang): string {
  if (m == null || !Number.isFinite(m)) return '–';
  const n = Math.round(m);
  if (n < 60) return `${n} ${WORDS[lang].min}`;
  return `${Math.floor(n / 60)} ${WORDS[lang].h} ${String(n % 60).padStart(2, '0')}`;
}

// --- dates -------------------------------------------------------------------------------------

let refDay: string | null = null;

/** The demo clock's date (or instant): dates in another year then print their year. */
export function setFormatToday(nowOrDate: string | null): void {
  refDay = nowOrDate ? nowOrDate.slice(0, 10) : null;
}

/** The reference date of the formats: the demo clock when set, else the real date. */
export function formatToday(): string {
  return refDay ?? new Date().toISOString().slice(0, 10);
}

const noon = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`);

/**
 * "14 Oct" in the reference year, "14 Oct 2025" otherwise. `opts.weekday` adds the day name,
 * `opts.month: 'long'` writes it out, `opts.year` forces the year.
 */
export function fmtDate(d: string | null | undefined, lang: Lang, opts: { weekday?: 'short' | 'long'; month?: 'short' | 'long'; year?: boolean; today?: string } = {}): string {
  if (!d) return '';
  const x = noon(d);
  if (Number.isNaN(x.getTime())) return d;
  const ref = (opts.today ?? formatToday()).slice(0, 4);
  const withYear = opts.year ?? d.slice(0, 4) !== ref;
  return x.toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', day: 'numeric', month: opts.month ?? 'short', ...(opts.weekday ? { weekday: opts.weekday } : {}), ...(withYear ? { year: 'numeric' } : {}) });
}

/** "December 2026" (a payroll month, "2026-12"), written out in the language. */
export function fmtMonth(m: string, lang: Lang): string {
  const x = noon(`${m.slice(0, 7)}-15`);
  if (Number.isNaN(x.getTime())) return m;
  return x.toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', month: 'long', year: 'numeric' });
}

/** "15:00" at the site's time, from an ISO instant. */
export function fmtClock(iso: string, lang: Lang): string {
  const x = new Date(iso);
  if (Number.isNaN(x.getTime())) return iso;
  return x.toLocaleTimeString(LOCALE[lang], { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE });
}

/** "9 Dec, 15:00" (the year when not the reference year), site time. */
export function fmtDateTime(iso: string, lang: Lang, opts: { year?: boolean } = {}): string {
  const x = new Date(iso);
  if (Number.isNaN(x.getTime())) return iso;
  const local = x.toLocaleDateString('en-CA', { timeZone: TIME_ZONE });
  return `${fmtDate(local, lang, opts.year !== undefined ? { year: opts.year } : {})}, ${fmtClock(iso, lang)}`;
}

/**
 * How old fetched data is, against the demo clock: "9 Dec, 13:25" when it was fetched before the
 * demo's now; data fetched after it (live, on the real clock) has no time that fits the demo, so
 * it reads "fetched live" (null `at`).
 */
export function dataAge(fetchedAt: string, lang: Lang, demoNow?: string | null): { at: string | null; liveWord: string } {
  const f = Date.parse(fetchedAt);
  const n = demoNow ? Date.parse(demoNow) : NaN;
  if (!Number.isNaN(f) && !Number.isNaN(n) && f > n) return { at: null, liveWord: WORDS[lang].liveNow };
  return { at: fmtDateTime(fetchedAt, lang), liveWord: WORDS[lang].liveNow };
}
