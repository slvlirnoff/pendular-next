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

/** The language the address says, if it says one. */
export function langInPath(path: string): Lang | null {
  const seg = segments(path)[0];
  return isLang(seg) ? seg : null;
}

/**
 * The language chosen last, kept in the browser. Within Plaza (VITE_PATHS_PLAZA_URL) it is the shop's
 * own ("plaza.lang", apps/plaza/src/langLinks.ts): on the same site, the shop, Pocket and Paths then
 * keep one language whichever way the visitor goes between them.
 */
const LANG_KEY = import.meta.env.VITE_PATHS_PLAZA_URL ? 'plaza.lang' : 'paths.lang';

export function keptLang(): Lang | null {
  try {
    const v = localStorage.getItem(LANG_KEY) ?? undefined;
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

export function keepLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* private mode: the links still carry it */
  }
}

/**
 * The language to show. An address that says one is followed (shared links open as they were
 * shared), except when the page is come back to with Back or Forward: then the visitor may have
 * changed it since, here or in the shop, and the one chosen last wins. An address without one
 * (/paths/, as the shop linked it before) takes the one chosen last, else French.
 */
export function chooseLang(inPath: Lang | null, kept: Lang | null, back: boolean): Lang {
  if (kept && (back || !inPath)) return kept;
  return inPath ?? 'fr';
}

/** The same address with another language as its first segment (added when it had none). */
export function pathWithLang(path: string, lang: Lang): string {
  const segs = segments(path);
  const rest = isLang(segs[0]) ? segs.slice(1) : segs;
  return `${BASE}${lang}/${rest.join('/')}`;
}

/** Writes the language into the address of the page shown, keeping its "?" and "#" parts. */
export function showLangInAddress(lang: Lang): void {
  if (langInPath(location.pathname) === lang) return;
  history.replaceState(history.state, '', pathWithLang(location.pathname, lang) + location.search + location.hash);
}

/** The page was come back to with Back or Forward, not opened by a link. */
export const cameBack = (): boolean => (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward';

/** The language to open in (see `chooseLang`), written into the address so that every later address keeps it. */
export function startLang(): Lang {
  const lang = chooseLang(langInPath(location.pathname), keptLang(), cameBack());
  showLangInAddress(lang);
  return lang;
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

type End = { lat: number; lon: number; name: string };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}`;

/**
 * Pareto's search for the same two places, as a commute: what a year of it costs by each means
 * (subscriptions, half fare, car, bike). The arrival window is around the arrival of the trip
 * looked at (half an hour either side, in quarters of an hour), the prices those of the half fare
 * card in second class as here; Pareto's own defaults for the rest (Monday to Friday).
 */
export function paretoTripHref(lang: Lang, from: End, to: End, arrival?: string): string {
  const place = (p: End) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)},${p.name}`;
  const q = new URLSearchParams({ h: place(from), w: place(to) });
  if (arrival) {
    const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(arrival)).split(':').map(Number);
    const at = h! * 60 + m!;
    const lo = Math.max(0, Math.floor(at / 15) * 15 - 30);
    const hi = Math.min(23 * 60 + 45, Math.ceil(at / 15) * 15 + 30);
    q.set('a', `${hhmm(lo)}-${hhmm(hi)}`);
  }
  q.set('hf', '1');
  return `${PARETO}/${lang}/?${q}`;
}
