/**
 * U4a: a failed API call as one plain sentence in the page's language, never the route, the
 * status code or a raw key ("POST /api/me/…: 429 tooSoon …2026-12-10T14:05:00.000Z").
 */
import type { Lang } from '@pareto/parking';
import { ApiCallError } from '@pareto/parking/contract';
import { ERROR_ALIASES, ERROR_WORDS } from './i18n-errors.js';

const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-GB' };
const TZ = 'Europe/Zurich';

/** "10.12.2026" from "2026-12-10". */
export function fmtDateCh(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

/** A UTC or offset stamp as Swiss local time: "15:05" on the demo day's date, else "11.12.2026 15:05". */
export function fmtLocalStamp(stamp: string, lang: Lang, today?: string): string {
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return stamp;
  const time = new Intl.DateTimeFormat(LOCALE[lang], { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(d);
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: TZ }).format(d);
  return today && parts === today.slice(0, 10) ? time : `${fmtDateCh(parts)} ${time}`;
}

const STAMP = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const DAY = /\b\d{4}-\d{2}-\d{2}\b/g;

/** ISO stamps and dates inside a sentence, written as people read them (U4). */
export function plainIsoDates(text: string, lang: Lang, today?: string): string {
  return text.replace(STAMP, (s) => (/Z|[+-]\d{2}:?\d{2}$/.test(s) ? fmtLocalStamp(s, lang, today) : `${fmtDateCh(s)} ${s.slice(11, 16)}`)).replace(DAY, fmtDateCh);
}

/** A server sentence fit to show: no routes, dotted keys, braces or empty values. */
export function isPlainSentence(text: string): boolean {
  if (!text || text.length > 240) return false;
  return !/\/api\/|\b[a-z]+\.[a-z]+\.[a-z]|\b[a-z]+\.(fr|en|de|it)\b|[{}[\]<>]|\b(undefined|null|NaN)\b/.test(text);
}

/** Field names in a server sentence as words: "lastDay must be after today" → "Last day must be after today". */
export function humanizeNames(text: string): string {
  const s = text.replace(/\b([a-z]+)((?:[A-Z][a-z]+)+)\b/g, (_m, head: string, rest: string) => [head, ...rest.match(/[A-Z][a-z]+/g)!.map((w) => w.toLowerCase())].join(' '));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const words = (lang: Lang) => ERROR_WORDS[lang] ?? ERROR_WORDS.fr;

function sentenceFor(code: string, status: number, lang: Lang): { text: string; specific: boolean } {
  const w = words(lang);
  const key = ERROR_ALIASES[code] ?? code;
  const own = w[`c.err.${key}`];
  if (own && !/^s\d{3}$/.test(key)) return { text: own, specific: true };
  if (own) return { text: own, specific: false };
  const bucket = status >= 500 ? 's500' : `s${status}`;
  return { text: w[`c.err.${bucket}`] ?? w[`c.err.s${Math.floor(status / 100)}00`] ?? w['c.err.s500']!, specific: false };
}

/**
 * The sentence for any error a call can throw. A code with its own sentence uses it; otherwise
 * the status sentence, followed by the server's own sentence when it is plain (it is English, so
 * in English it stands alone).
 */
export function errorSentence(e: unknown, lang: Lang, today?: string): string {
  if (e instanceof ApiCallError) {
    const code = typeof e.body === 'string' ? '' : e.body.error;
    const server = typeof e.body === 'string' ? '' : (e.body.message ?? '');
    if (code === 'tooSoon') {
      const at = server.match(STAMP)?.[0];
      return at ? words(lang)['c.err.tooSoonAt']!.replace('{time}', fmtLocalStamp(at, lang, today)) : words(lang)['c.err.tooSoon']!;
    }
    const { text, specific } = sentenceFor(code, e.status, lang);
    if (specific || e.status >= 500 || !isPlainSentence(server)) return text;
    const detail = plainIsoDates(humanizeNames(server.trim()).replace(/([^.!?])$/, '$1.'), lang, today);
    return lang === 'en' ? detail : `${text} ${detail}`;
  }
  if (e instanceof TypeError && /fetch|network|load failed/i.test(e.message)) return words(lang)['c.err.network']!;
  if (e instanceof Error) {
    // A call error rebuilt elsewhere as text: "PUT /api/x: 409 code: The message".
    const m = /^[A-Z]+ \S+: (\d{3}) (\w+)(?:: (.*))?$/s.exec(e.message);
    if (m) return errorSentence(new ApiCallError(Number(m[1]), { error: m[2]!, message: m[3] ?? '' }, ''), lang, today);
    return plainIsoDates(e.message, lang, today);
  }
  return String(e);
}

/** An ApiCallError whose message is already the plain sentence; status and body stay for code that checks them. */
export class PlainApiError extends ApiCallError {
  readonly plain = true;
  constructor(src: ApiCallError, sentence: string) {
    super(src.status, src.body, src.route);
    this.message = sentence;
    this.name = 'PlainApiError';
  }
}

/** The error to throw to screens: call errors carry their sentence as message. */
export function toPlainError(e: unknown, lang: Lang, today?: string): unknown {
  if (e instanceof PlainApiError) return e;
  if (e instanceof ApiCallError) return new PlainApiError(e, errorSentence(e, lang, today));
  if (e instanceof TypeError && /fetch|network|load failed/i.test(e.message)) return new Error(errorSentence(e, lang, today));
  return e;
}
