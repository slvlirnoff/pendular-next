import { fmtNumber, formatToday, type Lang } from '@pareto/parking';

const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-CH' };
const TZ = 'Europe/Zurich';

/** "1’944": Swiss style in every language (R4, same as the payslips). */
export const fmtNum = (n: number, _lang: Lang, decimals = 0): string => fmtNumber(n, decimals);

/** "Wednesday 9 December 2026" from "2026-12-09". */
export const fmtDateLong = (d: string, lang: Lang): string =>
  new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** "9 Dec" (or "9 Dec 2027" when the year differs from `year`, by default the demo clock's year). */
export function fmtDate(d: string | undefined, lang: Lang, year?: number): string {
  if (!d) return '';
  const x = new Date(`${d.slice(0, 10)}T12:00:00`);
  const ref = year || Number(formatToday().slice(0, 4));
  return x.toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', ...(x.getFullYear() !== ref ? { year: 'numeric' } : {}) });
}

/** Run 5 D-17: "15 Oct 2026": always with the year (a column of dates that mix years). */
export function fmtDateYear(d: string | undefined, lang: Lang): string {
  if (!d) return '';
  return new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * B8 (Y9, D-01): a period always says its year, once at the end when both days share it:
 * "1 Jan – 31 Dec 2026", "15 Dec 2026 – 14 Jan 2027". A request or appeal line never leaves the year out.
 */
export function fmtPeriod(from: string, to: string, lang: Lang): string {
  const a = new Date(`${from.slice(0, 10)}T12:00:00`);
  const b = new Date(`${to.slice(0, 10)}T12:00:00`);
  const same = a.getFullYear() === b.getFullYear();
  const left = a.toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', ...(same ? {} : { year: 'numeric' }) });
  const right = b.toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' });
  return `${left} – ${right}`;
}

/** "9 Dec, 15:00" from an ISO date-time with offset, at the site's time (the year when not the demo's). */
export const fmtDateTime = (iso: string, lang: Lang): string => {
  const x = new Date(iso);
  const otherYear = x.toLocaleDateString('en-CA', { timeZone: TZ }).slice(0, 4) !== formatToday().slice(0, 4);
  return x.toLocaleString(LOCALE[lang], { day: 'numeric', month: 'short', ...(otherYear ? { year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', timeZone: TZ });
};

/** "15:00" at the site's time. */
export const fmtTime = (iso: string, lang: Lang): string => new Date(iso).toLocaleTimeString(LOCALE[lang], { hour: '2-digit', minute: '2-digit', timeZone: TZ });

/** Minutes from "HH:MM". */
export const toMin = (hhmm: string): number => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** "Fri 11 Dec" from "2026-12-11" (dashboard strip). */
export const fmtDay = (d: string, lang: Lang): string => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(LOCALE[lang], { weekday: 'short', day: 'numeric', month: 'short' });

/** 'today' | 'tomorrow' | 'yesterday' for an ISO date-time against the demo clock, at the site's time; null otherwise. */
export function relDay(iso: string, today: string = formatToday()): 'today' | 'tomorrow' | 'yesterday' | null {
  const d = new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
  const day = (s: string) => Math.round(Date.parse(`${s.slice(0, 10)}T12:00:00Z`) / 86_400_000);
  const n = day(d) - day(today);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : null;
}

/** When a round runs, never mixed up with the day it is for: "today at 15:00", "tomorrow at 15:00" or "Wed 9 Dec at 15:00". */
export function fmtWhen(iso: string, lang: Lang, t: (k: string, v?: Record<string, string | number>) => string, today?: string): string {
  const rel = relDay(iso, today);
  const time = fmtTime(iso, lang);
  if (rel) return t(`d.when.${rel}`, { time });
  const d = new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
  return t('d.when.on', { day: fmtDay(d, lang), time });
}

/**
 * Y10: a time span from two local date-times ("2026-12-08T18:00:00+01:00"): "Thu 10 Dec 08:00–17:00"
 * on one day, "Tue 8 Dec 18:00 – Thu 10 Dec 12:00" over several (never "18:00–12:00", read backwards).
 */
export function fmtSpan(from: string, to: string, lang: Lang): string {
  const d0 = from.slice(0, 10);
  const d1 = to.slice(0, 10);
  const h0 = from.slice(11, 16);
  const h1 = to.slice(11, 16);
  if (d0 === d1) return `${fmtDay(d0, lang)} ${h0}–${h1}`;
  // A span ending at midnight ends on the day before.
  if (h1 === '00:00' && new Date(`${d1}T12:00:00`).getTime() - new Date(`${d0}T12:00:00`).getTime() === 86_400_000) return `${fmtDay(d0, lang)} ${h0}–24:00`;
  return `${fmtDay(d0, lang)} ${h0} – ${fmtDay(d1, lang)} ${h1}`;
}
