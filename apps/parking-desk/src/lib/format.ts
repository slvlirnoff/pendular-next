import type { Lang } from '@pareto/parking';

const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-CH' };
const TZ = 'Europe/Zurich';

export const fmtNum = (n: number, lang: Lang, decimals = 0): string =>
  new Intl.NumberFormat(LOCALE[lang], { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n);

/** "Wednesday 9 December 2026" from "2026-12-09". */
export const fmtDateLong = (d: string, lang: Lang): string =>
  new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** "9 Dec" (or "9 Dec 2027" when the year differs from `year`). */
export function fmtDate(d: string | undefined, lang: Lang, year?: number): string {
  if (!d) return '';
  const x = new Date(`${d.slice(0, 10)}T12:00:00`);
  return x.toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', ...(year && x.getFullYear() !== year ? { year: 'numeric' } : {}) });
}

/** "9 Dec, 15:00" from an ISO date-time with offset, at the site's time. */
export const fmtDateTime = (iso: string, lang: Lang): string =>
  new Date(iso).toLocaleString(LOCALE[lang], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ });

/** "15:00" at the site's time. */
export const fmtTime = (iso: string, lang: Lang): string => new Date(iso).toLocaleTimeString(LOCALE[lang], { hour: '2-digit', minute: '2-digit', timeZone: TZ });

/** Minutes from "HH:MM". */
export const toMin = (hhmm: string): number => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
