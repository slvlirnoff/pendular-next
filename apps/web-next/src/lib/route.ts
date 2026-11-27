import { isLang, type Lang } from '../i18n/index.js';

/** Where the site is served: "/" on its own port, "/next/" beside the current site. */
export const BASE = import.meta.env.BASE_URL;
export type Page = 'search' | 'method';

/** The path below the base: "fr/method" → ["fr", "method"]. */
const segments = (path: string) => (path.startsWith(BASE) ? path.slice(BASE.length) : path.replace(/^\//, '')).split('/');

/** The language is the first segment (/fr/, /de/…); French when absent. */
export function langFromPath(path: string): Lang {
  const seg = segments(path)[0];
  return isLang(seg) ? seg : 'fr';
}

/** The page is the second segment: /fr/ is the search, /fr/method the method page. */
export const pageFromPath = (path: string): Page => (segments(path)[1] === 'method' ? 'method' : 'search');

export const pageHref = (lang: Lang, page: Page, query = '') => `${BASE}${lang}/${page === 'method' ? 'method' : ''}${page === 'search' && query ? `?${query}` : ''}`;

// The current site: at the root of the same host once installed, on its own port while developing.
const CLASSIC: string = (import.meta.env.VITE_CLASSIC_URL as string | undefined) ?? (import.meta.env.DEV ? 'http://127.0.0.1:5173' : '');

/** The same search in the current site. */
export const classicHref = (lang: Lang, query = '') => `${CLASSIC}/${lang}/${query ? `?${query}` : ''}`;
