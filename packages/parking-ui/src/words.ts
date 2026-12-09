/**
 * Small text helpers shared by the desk and the employee app (R6): space labels, cutting long
 * text at a word, and ISO stamps without an offset.
 */
import type { Lang } from '@pareto/parking';

const LEVEL: Record<Lang, string> = { fr: 'niveau', en: 'level', de: 'Ebene', it: 'piano' };

/**
 * A space name as people read it: "-2/105" (level/number) becomes "105 (level -2)"; other names
 * ("P-12") stay as they are. The templates around it already say "space".
 */
export function spaceLabel(space: string | undefined, lang: Lang): string {
  if (!space) return '';
  const m = /^(-?\d+)\s*\/\s*(.+)$/.exec(space.trim());
  return m ? `${m[2]} (${LEVEL[lang] ?? LEVEL.fr} ${m[1]})` : space;
}

/**
 * Cuts `text` to at most `max` characters at a word boundary and adds an ellipsis; `cut` says
 * whether anything was left out (to show a "more" toggle).
 */
export function cutAtWord(text: string, max: number): { text: string; cut: boolean } {
  const s = text.trim();
  if (s.length <= max) return { text: s, cut: false };
  const head = s.slice(0, max + 1);
  const space = head.search(/\s\S*$/);
  const at = space > max * 0.6 ? space : max;
  return { text: `${s.slice(0, at).replace(/[\s,;:.–-]+$/, '')}…`, cut: true };
}

const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-CH' };

/** "28 Oct, 11:05" from a local stamp without offset ("2026-10-28 11:05" or "2026-10-28T11:05"), read as written. */
export function fmtStamp(stamp: string, lang: Lang): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(stamp);
  if (!m) return stamp;
  const day = new Date(`${m[1]}T12:00:00Z`).toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${day}, ${m[2]}`;
}

/** True when a value looks like a date-time stamp (a ranking key by request time). */
export const isStamp = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(v);
