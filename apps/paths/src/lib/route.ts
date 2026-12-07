import { isLang, type Lang } from '../i18n/index.js';

/** Where the site is served: "/" on its own port, "/paths/" beside Pareto. */
export const BASE = import.meta.env.BASE_URL;
/** The planner on its map, or the search box alone for another site to embed. */
export type Page = 'planner' | 'widget';

const segments = (path: string) => (path.startsWith(BASE) ? path.slice(BASE.length) : path.replace(/^\//, '')).split('/');

/** The language is the first segment (/fr/, /de/…); French when absent. */
export function langFromPath(path: string): Lang {
  const seg = segments(path)[0];
  return isLang(seg) ? seg : 'fr';
}

export const pageFromPath = (path: string): Page => (segments(path)[1] === 'widget' ? 'widget' : 'planner');

/**
 * What the page shows is written after the "#" of its address: that part stays in the browser
 * and is never sent to a server, so that no log holds where someone looked or wanted to go.
 * A link still opens the same view.
 */
export const pageHref = (lang: Lang, query = '', page: Page = 'planner') => `${BASE}${lang}/${page === 'widget' ? 'widget' : ''}${query ? `#${query}` : ''}`;

/** The view written in the address: after the "#", or after a "?" as a link made by hand may have it. */
export const pageQuery = (l: Pick<Location, 'hash' | 'search'> = location): string => (l.hash.length > 1 ? l.hash.slice(1) : l.search.slice(1));

// Pareto: at the root of the same host once installed, on its own port while developing.
const PARETO: string = (import.meta.env.VITE_PARETO_URL as string | undefined) ?? (import.meta.env.DEV ? 'http://127.0.0.1:5173' : '');
export const paretoHref = (lang: Lang) => `${PARETO}/${lang}/`;
