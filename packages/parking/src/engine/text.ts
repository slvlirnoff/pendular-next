/**
 * Small helpers for the sentences the engine writes: four languages, French the fallback.
 */
import { fmtNumber } from '../format.js';
import type { Lang, Localized } from '../types.js';

export const LANGS: Lang[] = ['fr', 'en', 'de', 'it'];

/** A text in the four languages, in the order fr, en, de, it. */
/** A text present in every language (assignable to Localized). */
export type Full = Record<Lang, string>;

export function L(fr: string, en: string, de: string, it: string): Full {
  return { fr, en, de, it };
}

/** Builds one text per language from a function of the language. */
export function each(f: (lang: Lang) => string): Full {
  return { fr: f('fr'), en: f('en'), de: f('de'), it: f('it') };
}

/** A localized text read in one language, French when missing. */
export function inLang(t: Localized, lang: Lang): string {
  return t[lang] ?? t.fr;
}

/** Numbers as the screens show them: "2.9", "1’480" (Swiss style in every language, R4). */
export function num(n: number, digits = 0, _lang: Lang = 'en'): string {
  return fmtNumber(n, digits);
}

/** Joins a list in one language: "a, b and c". */
export function joinList(items: string[], lang: Lang): string {
  if (items.length <= 1) return items.join('');
  const and = { fr: 'et', en: 'and', de: 'und', it: 'e' }[lang];
  return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}
