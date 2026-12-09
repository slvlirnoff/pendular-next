/** Turns engine notes and history lines into the desk's words (R6): no English from the API on screen. */
import { noteParts, type Localized, type RequestEvent } from '@pareto/parking';
import { fmtStamp, isStamp, type T } from '@pareto/parking-ui';
import type { Lang } from '@pareto/parking';

/** A placement note in the page language: "pinned in by the desk · crew Léo Martin + Sofia Rossi". */
export function noteText(note: string | undefined, t: T, names: Record<string, string> = {}): string {
  return noteParts(note)
    .map((p) => {
      if (p.key === 'text') return p.params?.text ?? '';
      if (p.key === 'crew') return t('d.note.crew', { names: (p.params?.ids ?? '').split(' + ').map((id) => names[id] ?? id).join(' + ') });
      return t(`d.note.${p.key}`);
    })
    .filter(Boolean)
    .join(' · ');
}

/** The extra line under a history event, in the page language; the stored English text only for old records. */
export function historyText(h: RequestEvent, t: T, l: (x: Localized | undefined) => string): string {
  if (h.sentence) return l(h.sentence);
  if (h.say) {
    const p = h.say.params ?? {};
    if (h.say.key === 'askedFor') {
      const document = t(`d.doc.${String(p.document ?? 'other')}`);
      return p.reason ? t('d.hist.askedForWhy', { document, reason: p.reason }) : t('d.hist.askedFor', { document });
    }
    return t(`d.hist.${h.say.key}`, p);
  }
  return h.text ?? '';
}

/** A ranking key as shown in a tier list: request times as "28 Oct, 11:05", the rest as sent. */
export const keyText = (key: number | string, lang: Lang): string => (isStamp(key) ? fmtStamp(key, lang) : String(key));
