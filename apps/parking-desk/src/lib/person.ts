/** P1: the API's person and search keys in the page language, with dates, times, spaces and amounts formatted first. */
import { GRANT_WORDS, grantText, type Lang, type TextRef } from '@pareto/parking';
import { formatChf, spaceLabel, type T } from '@pareto/parking-ui';
import { fmtDate, fmtDateTime, fmtPeriod } from './format.js';
import { tr } from './task.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-CH' };

/** "Dec 2026" from "2026-12". */
export const fmtMonth = (m: string, lang: Lang) => new Date(`${m}-15T12:00:00`).toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric' });

/** Formats the params a person key carries: ISO dates and times, a day range, a space, an amount, a month. */
export function sayParams(params: Record<string, string | number> | undefined, lang: Lang): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (typeof v === 'string' && DATE.test(v)) out[k] = fmtDate(v, lang);
    else if (k === 'at' && typeof v === 'string') out[k] = fmtDateTime(v, lang);
    else if (k === 'days' && typeof v === 'string') out[k] = v.split(' – ').map((d) => fmtDate(d, lang)).join(' – ');
    else if (k === 'space' && typeof v === 'string') out[k] = spaceLabel(v, lang);
    else if (k === 'chf' && typeof v === 'number') out[k] = formatChf(v, lang);
    else if (k === 'month' && typeof v === 'string') out[k] = fmtMonth(v, lang);
    else out[k] = v;
  }
  // A period ({from} – {to}) always says its year, once at the end when both days share it (B8, Y9 D-01):
  // the grants card read "1 Jan – 31 Dec" without one.
  const from = params?.from, to = params?.to;
  if (typeof from === 'string' && typeof to === 'string' && DATE.test(from) && DATE.test(to)) {
    const [a, b] = fmtPeriod(from, to, lang).split(' – ');
    out.from = a ?? from;
    out.to = b ?? to;
  }
  return out;
}

/** A person/search key in the page language. */
export function say(t: T, lang: Lang, ref: TextRef | undefined): string {
  if (!ref) return '';
  // P3's grant texts carry their own words in every language (dates written by grantText).
  if (ref.key.startsWith('grant.') && GRANT_WORDS[ref.key]) {
    const full = grantText(ref, new Date().toISOString().slice(0, 10));
    return full[lang] ?? full.fr;
  }
  return tr(t, { ...ref, params: sayParams(ref.params, lang) });
}

/** Which task makes a "Do for" action work (until then it shows, switched off). */
export const ACTION_TASK: Record<string, string> = {
  // Every action works now: vehicle, suspend and end on each holding (P3), a grant through a request
  // made for the person then decided with terms (P2, P3), write and change address on the page (P9).
};
