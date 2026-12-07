import { useI18n as useBase, LANGS, type Key, type Lang, type T as BaseT } from '@web/i18n/index.js';
import { fr as baseFr } from '@web/i18n/fr.js';
import { en as baseEn } from '@web/i18n/en.js';
import { de as baseDe } from '@web/i18n/de.js';
import { it as baseIt } from '@web/i18n/it.js';
import { fr, type PathsKey } from './fr.js';
import { en } from './en.js';
import { de } from './de.js';
import { it } from './it.js';

export { I18n, LANGS, type Lang } from '@web/i18n/index.js';
export type K = Key | PathsKey;
export type T = (key: K, params?: Record<string, string | number>) => string;

// The Pareto site's words (the names of the modes under the pictograms), with those of Paths on top.
export const DICTS: Record<Lang, Record<string, string>> = {
  fr: { ...baseFr, ...fr },
  en: { ...baseEn, ...en },
  de: { ...baseDe, ...de },
  it: { ...baseIt, ...it },
};

export function translator(lang: Lang): T {
  const dict = DICTS[lang];
  return (key, params) => {
    let s: string = dict[key] ?? DICTS.fr[key] ?? key;
    // "1 change|{n} changes": the first form for n = 1, the second otherwise.
    if (s.includes('|') && params && typeof params.n === 'number') s = (params.n === 1 ? s.split('|')[0] : s.split('|')[1]) ?? s;
    if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}

/** The same translator for the parts shared with the Pareto site, which know only its keys. */
export const asBase = (t: T): BaseT => t as BaseT;

/** The translator of the page, with the keys of both. */
export function useI18n(): { lang: Lang; t: T } {
  const { lang, t } = useBase();
  return { lang, t: t as T };
}

export const isLang = (s: string | undefined): s is Lang => (LANGS as string[]).includes(s ?? '');
