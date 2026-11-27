import type { Weekday } from '@pendular/engine/types';
import { chf } from '@web/lib/format.js';
import type { SearchState } from '@web/lib/state.js';
import type { Lang, T } from '../i18n/index.js';

export const DAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-GB' };

/** "Mon", "lun.", "Mo": the day as the language abbreviates it. 1 January 2024 was a Monday. */
export const dayName = (d: Weekday, lang: Lang, width: 'short' | 'long' = 'short') =>
  new Intl.DateTimeFormat(LOCALE[lang], { weekday: width }).format(new Date(2024, 0, 1 + DAYS.indexOf(d)));

/** "Mon to Fri" for days in a row, "Mon, Wed, Fri" otherwise. */
export function daysLabel(days: Weekday[], t: T, lang: Lang): string {
  const idx = days.map((d) => DAYS.indexOf(d)).sort((a, b) => a - b);
  if (idx.length === 0) return t('sit.noDays');
  const inARow = idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
  const name = (i: number) => dayName(DAYS[i]!, lang);
  return inARow && idx.length >= 3 ? t('sit.daysRange', { first: name(idx[0]!), last: name(idx[idx.length - 1]!) }) : idx.map(name).join(', ');
}

/** What each of the three chips says: the schedule, the tickets, the car. */
export function chipLabels(s: SearchState, t: T, lang: Lang): { when: string; you: string; car: string; summary: string } {
  const days = daysLabel(s.weekdays, t, lang);
  const age = t(`sit.age.${s.ageGroup}`);
  const hf = t(s.halfFare ? 'sit.hf.yes' : 'sit.hf.no');
  return {
    when: t('sit.schedule', { days, from: s.from, to: s.to }),
    you: [age, hf, s.firstClass ? t('sit.first') : ''].filter(Boolean).join(', '),
    car: `${t(s.carCost === 'running' ? 'sit.car.running' : 'sit.car.full')}, ${s.parkingPerMonth > 0 ? t('sit.parking', { chf: chf(s.parkingPerMonth, lang) }) : t('sit.parkingFree')}`,
    summary: t('sit.summary', { days, age, hf }),
  };
}
