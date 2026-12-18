import { LANGS, type Lang } from './i18n';

/**
 * The language goes with the visitor from one app of the demonstration to the next (shop, Pocket,
 * Paths): every link to another app says it, and each app keeps the last one chosen in the browser
 * ("plaza.lang", which Paths on the shop's site reads and writes too). The addresses stay those
 * already shared: Paths takes the language as its first segment (/paths/de/), the shop and Pocket
 * as "?lang=".
 */
export const LANG_KEY = 'plaza.lang';

export function keptLang(): Lang | null {
  try {
    const v = localStorage.getItem(LANG_KEY);
    return v && LANGS.includes(v as Lang) ? (v as Lang) : null;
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

/** Paths' planner in a language: {paths}{lang}/, then what follows (a "?" or "#" part). */
export const pathsHref = (pathsUrl: string, lang: Lang | string, rest = '') => `${pathsUrl.replace(/\/?$/, '/')}${lang}/${rest}`;

/** Another app's address with "?lang=" set (before any "#"). */
export function withLang(url: string, lang: Lang | string): string {
  const [head, ...hash] = url.split('#');
  const [path, query = ''] = head!.split('?');
  const q = new URLSearchParams(query);
  q.set('lang', lang);
  return `${path}?${q}${hash.length ? `#${hash.join('#')}` : ''}`;
}

/** The page was come back to with Back or Forward, not opened by a link. */
export const cameBack = (): boolean => (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward';

/**
 * The language to open in: coming back with Back or Forward, the one chosen last (it may have been
 * changed in another app since this page's address was written); else the address's "?lang=", the
 * one kept, the browser's, English.
 */
export function chooseLang(query: string | null, kept: Lang | null, back: boolean, browser: string): Lang {
  const isLang = (s: string | null): s is Lang => !!s && LANGS.includes(s as Lang);
  if (back && kept) return kept;
  if (isLang(query)) return query;
  if (kept) return kept;
  const nav = browser.slice(0, 2);
  return isLang(nav) ? nav : 'en';
}
