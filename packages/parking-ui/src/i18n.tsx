/**
 * Translations for the Pendular apps: FR, DE, IT, EN, French as the fallback (like Paths).
 * Each app passes its own dictionaries; shared words live in COMMON.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Lang, Localized } from '@pareto/parking';

export const LANGS: Lang[] = ['fr', 'en', 'de', 'it'];
export type Dict = Record<string, string>;
export type Dicts = Record<Lang, Dict> & { fr: Dict };
export type T = (key: string, params?: Record<string, string | number>) => string;

export const COMMON: Dicts = {
  fr: { 'c.loading': 'Chargement…', 'c.error': 'Erreur : {message}', 'c.mock': 'Mode démo : données fictives dans le navigateur', 'c.signedInAs': 'Connecté comme', 'c.desk': 'Bureau mobilité', 'c.employee': 'Employé·e', 'c.lang': 'Langue', 'c.seeded': 'Données de démo', 'c.todo': 'Écran à construire ({owner})', 'c.credit': 'Un produit PathWorks Tech, Lausanne' },
  en: { 'c.loading': 'Loading…', 'c.error': 'Error: {message}', 'c.mock': 'Demo mode: made-up data, in the browser', 'c.signedInAs': 'Signed in as', 'c.desk': 'Mobility desk', 'c.employee': 'Employee', 'c.lang': 'Language', 'c.seeded': 'Demo data', 'c.todo': 'Screen to build ({owner})', 'c.credit': 'A PathWorks Tech product, Lausanne' },
  de: { 'c.loading': 'Wird geladen…', 'c.error': 'Fehler: {message}', 'c.mock': 'Demomodus: erfundene Daten im Browser', 'c.signedInAs': 'Angemeldet als', 'c.desk': 'Mobilitätsbüro', 'c.employee': 'Mitarbeitende', 'c.lang': 'Sprache', 'c.seeded': 'Demodaten', 'c.todo': 'Seite folgt ({owner})', 'c.credit': 'Ein Produkt von PathWorks Tech, Lausanne' },
  it: { 'c.loading': 'Caricamento…', 'c.error': 'Errore: {message}', 'c.mock': 'Modalità demo: dati inventati nel browser', 'c.signedInAs': 'Connesso come', 'c.desk': 'Ufficio mobilità', 'c.employee': 'Collaboratore', 'c.lang': 'Lingua', 'c.seeded': 'Dati demo', 'c.todo': 'Pagina da costruire ({owner})', 'c.credit': 'Un prodotto PathWorks Tech, Losanna' },
};

export function translator(lang: Lang, dicts: Dicts): T {
  return (key, params) => {
    let s = dicts[lang]?.[key] ?? COMMON[lang]?.[key] ?? dicts.fr[key] ?? COMMON.fr[key] ?? key;
    if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}

/** A text of the data (offer names, sentences) in the page's language; French when missing (the Localized contract). */
export const pickLang = (text: Localized | undefined, lang: Lang): string => (text ? (text[lang] ?? text.fr) : '');

interface I18nValue {
  lang: Lang;
  setLang(l: Lang): void;
  t: T;
  l(text: Localized | undefined): string;
}

const Ctx = createContext<I18nValue | null>(null);

function initialLang(): Lang {
  const q = new URLSearchParams(location.search).get('lang');
  const saved = localStorage.getItem('pendular.lang');
  const nav = navigator.language.slice(0, 2);
  for (const c of [q, saved, nav]) if (c && (LANGS as string[]).includes(c)) return c as Lang;
  return 'fr';
}

export function I18nProvider({ dicts, children }: { dicts: Dicts; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const value = useMemo<I18nValue>(() => {
    document.documentElement.lang = lang;
    return {
      lang,
      setLang: (l) => {
        localStorage.setItem('pendular.lang', l);
        setLangState(l);
      },
      t: translator(lang, dicts),
      l: (text) => pickLang(text, lang),
    };
  }, [lang, dicts]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}
