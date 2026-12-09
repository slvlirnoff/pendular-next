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
  fr: { 'c.data.liveNow': 'Obtenu en direct', 'c.mock.banner': 'Données de démo (hors ligne) : tout se passe dans le navigateur, les chiffres peuvent différer de la démo en ligne.', 'c.loading': 'Chargement…', 'c.error': 'Erreur : {message}', 'c.mock': 'Mode démo : données fictives dans le navigateur', 'c.signedInAs': 'Connecté comme', 'c.desk': 'Bureau mobilité', 'c.employee': 'Employé·e', 'c.lang': 'Langue', 'c.seeded': 'Données de démo', 'c.todo': 'Écran à construire ({owner})', 'c.credit': 'Un produit PathWorks Tech, Lausanne', 'c.data.savedOn': 'Enregistré le {date}', 'c.data.liveAt': 'Obtenu en direct le {date}', 'c.data.saved': 'Données enregistrées', 'c.data.refresh': 'Actualiser', 'c.data.fetch': 'Obtenir maintenant', 'c.data.refreshing': 'Recherche…', 'c.data.missing': 'Pas encore de données enregistrées.', 'c.data.offline': 'Indisponible hors ligne : Paths et Pareto ne sont pas joignables depuis cette démo.', 'c.data.noAddress': 'Aucun domicile localisé pour l’instant.', 'c.data.error': 'Échec de la recherche : {message}', 'c.data.updated': 'Mis à jour.', 'c.data.list': 'Trajet et données Pareto des {n} personnes affichées', 'c.data.report': '{u} mis à jour · {s} inchangés · {f} en échec', 'c.data.reportUpdated': 'Mis à jour', 'c.data.reportUnchanged': 'Inchangés', 'c.data.reportFailed': 'En échec', 'c.data.reportDetails': 'Détail par personne' },
  en: { 'c.data.liveNow': 'Fetched live', 'c.mock.banner': 'Demo data (offline): everything runs in the browser; figures can differ from the live demo.', 'c.loading': 'Loading…', 'c.error': 'Error: {message}', 'c.mock': 'Demo mode: made-up data, in the browser', 'c.signedInAs': 'Signed in as', 'c.desk': 'Mobility desk', 'c.employee': 'Employee', 'c.lang': 'Language', 'c.seeded': 'Demo data', 'c.todo': 'Screen to build ({owner})', 'c.credit': 'A PathWorks Tech product, Lausanne', 'c.data.savedOn': 'Saved {date}', 'c.data.liveAt': 'Fetched live {date}', 'c.data.saved': 'Saved data', 'c.data.refresh': 'Refresh', 'c.data.fetch': 'Fetch now', 'c.data.refreshing': 'Fetching…', 'c.data.missing': 'No saved data yet.', 'c.data.offline': 'Not available offline: Paths and Pareto cannot be reached from this demo.', 'c.data.noAddress': 'No home location on file yet.', 'c.data.error': 'Could not fetch: {message}', 'c.data.updated': 'Updated.', 'c.data.list': 'Commute and Pareto data of the {n} people shown', 'c.data.report': '{u} updated · {s} unchanged · {f} failed', 'c.data.reportUpdated': 'Updated', 'c.data.reportUnchanged': 'Unchanged', 'c.data.reportFailed': 'Failed', 'c.data.reportDetails': 'Per person' },
  de: { 'c.data.liveNow': 'Live abgerufen', 'c.mock.banner': 'Demodaten (offline): alles läuft im Browser; Zahlen können von der Live-Demo abweichen.', 'c.loading': 'Wird geladen…', 'c.error': 'Fehler: {message}', 'c.mock': 'Demomodus: erfundene Daten im Browser', 'c.signedInAs': 'Angemeldet als', 'c.desk': 'Mobilitätsbüro', 'c.employee': 'Mitarbeitende', 'c.lang': 'Sprache', 'c.seeded': 'Demodaten', 'c.todo': 'Seite folgt ({owner})', 'c.credit': 'Ein Produkt von PathWorks Tech, Lausanne', 'c.data.savedOn': 'Gespeichert am {date}', 'c.data.liveAt': 'Live abgerufen am {date}', 'c.data.saved': 'Gespeicherte Daten', 'c.data.refresh': 'Aktualisieren', 'c.data.fetch': 'Jetzt abrufen', 'c.data.refreshing': 'Wird abgerufen…', 'c.data.missing': 'Noch keine gespeicherten Daten.', 'c.data.offline': 'Offline nicht verfügbar: Paths und Pareto sind von dieser Demo aus nicht erreichbar.', 'c.data.noAddress': 'Noch kein Wohnort verortet.', 'c.data.error': 'Abruf fehlgeschlagen: {message}', 'c.data.updated': 'Aktualisiert.', 'c.data.list': 'Pendel- und Pareto-Daten der {n} angezeigten Personen', 'c.data.report': '{u} aktualisiert · {s} unverändert · {f} fehlgeschlagen', 'c.data.reportUpdated': 'Aktualisiert', 'c.data.reportUnchanged': 'Unverändert', 'c.data.reportFailed': 'Fehlgeschlagen', 'c.data.reportDetails': 'Pro Person' },
  it: { 'c.data.liveNow': 'Ottenuto in diretta', 'c.mock.banner': 'Dati demo (offline): tutto avviene nel browser; i numeri possono differire dalla demo online.', 'c.loading': 'Caricamento…', 'c.error': 'Errore: {message}', 'c.mock': 'Modalità demo: dati inventati nel browser', 'c.signedInAs': 'Connesso come', 'c.desk': 'Ufficio mobilità', 'c.employee': 'Collaboratore', 'c.lang': 'Lingua', 'c.seeded': 'Dati demo', 'c.todo': 'Pagina da costruire ({owner})', 'c.credit': 'Un prodotto PathWorks Tech, Losanna', 'c.data.savedOn': 'Salvato il {date}', 'c.data.liveAt': 'Ottenuto in diretta il {date}', 'c.data.saved': 'Dati salvati', 'c.data.refresh': 'Aggiorna', 'c.data.fetch': 'Ottieni ora', 'c.data.refreshing': 'Recupero…', 'c.data.missing': 'Ancora nessun dato salvato.', 'c.data.offline': 'Non disponibile offline: Paths e Pareto non sono raggiungibili da questa demo.', 'c.data.noAddress': 'Nessun domicilio localizzato per ora.', 'c.data.error': 'Recupero non riuscito: {message}', 'c.data.updated': 'Aggiornato.', 'c.data.list': 'Dati di tragitto e Pareto delle {n} persone mostrate', 'c.data.report': '{u} aggiornati · {s} invariati · {f} non riusciti', 'c.data.reportUpdated': 'Aggiornati', 'c.data.reportUnchanged': 'Invariati', 'c.data.reportFailed': 'Non riusciti', 'c.data.reportDetails': 'Per persona' },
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
