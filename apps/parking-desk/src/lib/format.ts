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
