import { Fragment, type ReactNode } from 'react';
import { useI18n as useBase, LANGS, type Key, type Lang, type T as BaseT } from '@web/i18n/index.js';
import { fr as baseFr } from '@web/i18n/fr.js';
import { en as baseEn } from '@web/i18n/en.js';
import { de as baseDe } from '@web/i18n/de.js';
import { it as baseIt } from '@web/i18n/it.js';
import { fr, type NextKey } from './fr.js';
import { en } from './en.js';
import { de } from './de.js';
import { it } from './it.js';

export { I18n, LANGS, type Lang } from '@web/i18n/index.js';
export type K = Key | NextKey;
export type T = (key: K, params?: Record<string, string | number>) => string;

// The current site's words, with those of the redesign on top.
const DICTS: Record<Lang, Record<string, string>> = {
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

/** The same translator for the parts shared with the current site, which know only its keys. */
export const asBase = (t: T): BaseT => t as BaseT;

/** The translator of the page, with the keys of both sites. */
export function useI18n(): { lang: Lang; t: T } {
  const { lang, t } = useBase();
  return { lang, t: t as T };
}

export const isLang = (s: string | undefined): s is Lang => (LANGS as string[]).includes(s ?? '');

/** A translated text with its marks: <b>…</b> is emphasis, <w>…</w> a warning. */
export function Rich({ text }: { text: string }): ReactNode {
  const parts = text.split(/(<b>.*?<\/b>|<w>.*?<\/w>)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('<b>') ? (
          <strong key={i}>{p.slice(3, -4)}</strong>
        ) : p.startsWith('<w>') ? (
          <strong key={i} className="warn">
            {p.slice(3, -4)}
          </strong>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}
