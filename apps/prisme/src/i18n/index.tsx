import { createContext, useContext, type ReactNode } from 'react';
import { en, type Key } from './en.js';
import { fr } from './fr.js';

export type { Key } from './en.js';
/** German and Italian follow; until then their addresses show English. */
export const LANGS = ['en', 'fr'] as const;
export type Lang = (typeof LANGS)[number];
export type T = (key: Key, params?: Record<string, string | number>) => string;

const DICTS: Record<Lang, Record<Key, string>> = { en, fr };
const LOCALE: Record<Lang, string> = { en: 'en-US', fr: 'fr-CH' };

export const isLang = (s: string | undefined): s is Lang => (LANGS as readonly string[]).includes(s ?? '');

export function translator(lang: Lang): T {
  const dict = DICTS[lang];
  return (key, params) => {
    let s: string = dict[key] ?? en[key] ?? key;
    // "1 change|{n} changes": the first form for n = 1, the second otherwise.
    if (s.includes('|') && params && typeof params.n === 'number') s = (params.n === 1 ? s.split('|')[0] : s.split('|')[1]) ?? s;
    if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}

export interface Words {
  lang: Lang;
  t: T;
  /** A whole number with the thousands of the language. */
  num: (n: number) => string;
  /** A count rounded to three figures: "232,600". */
  about: (n: number) => string;
  /** A small number with one decimal at most: "2.5". */
  dec: (n: number) => string;
}

export const round3 = (n: number): number => (n >= 10_000 ? Math.round(n / 100) * 100 : n >= 1000 ? Math.round(n / 10) * 10 : Math.round(n));

export function words(lang: Lang): Words {
  const nf = new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 0 });
  const num = (n: number): string => nf.format(Math.round(n));
  const df = new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 1 });
  return { lang, t: translator(lang), num, about: (n) => num(round3(n)), dec: (n) => df.format(n) };
}

const Ctx = createContext<Words>(words('en'));
export const I18n = Ctx.Provider;
export const useWords = (): Words => useContext(Ctx);

/** A sentence with its <b>figures</b> in bold. */
export function rich(s: string): ReactNode[] {
  return s.split(/<b>(.*?)<\/b>/).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));
}

/** "12 %", or "<1 %" for a share that rounds to nothing. */
export function share(a: number, b: number): string {
  if (b <= 0) return '0 %';
  const p = Math.round((a / b) * 100);
  return a > 0 && p === 0 ? '<1 %' : `${p} %`;
}
