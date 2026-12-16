/** Dates and money on screen: Europe/Zurich, 24 h, "Sat 19 Dec", dd.mm.yyyy, CHF 41.20. */
import type { Lang } from './i18n';

const TZ = 'Europe/Zurich';
const loc: Record<Lang, string> = { en: 'en-GB', de: 'de-CH', fr: 'fr-CH', it: 'it-CH' };

export const chf = (centimes: number) => `CHF ${(centimes / 100).toFixed(2)}`;
export const amount = (centimes: number) => (centimes / 100).toFixed(2);

export const hm = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

export const day = (iso: string, lang: Lang) =>
  new Intl.DateTimeFormat(loc[lang], { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));

export const ddmmyyyy = (iso: string) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('day')}.${g('month')}.${g('year')}`;
};
/** yyyy-mm-dd → dd.mm.yyyy */
export const isoDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/** Local date and time in Zurich, for form fields. */
export function zurichNow(plusMinutes = 0): { date: string; time: string } {
  const d = new Date(Date.now() + plusMinutes * 60_000);
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
}

export const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);

export function countdown(until: string, now: number): string {
  const s = Math.max(0, Math.floor((Date.parse(until) - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
