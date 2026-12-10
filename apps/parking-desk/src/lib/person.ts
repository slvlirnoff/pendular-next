/** P1: the API's person and search keys in the page language, with dates, times, spaces and amounts formatted first. */
import type { Lang, TextRef } from '@pareto/parking';
import { formatChf, spaceLabel, type T } from '@pareto/parking-ui';
import { fmtDate, fmtDateTime } from './format.js';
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
  return out;
}

/** A person/search key in the page language. */
export function say(t: T, lang: Lang, ref: TextRef | undefined): string {
  return ref ? tr(t, { ...ref, params: sayParams(ref.params, lang) }) : '';
}

/** Which task makes a "Do for" action work (until then it shows, switched off). */
export const ACTION_TASK: Record<string, string> = {
  logContact: 'P2',
  newRequest: 'P2',
  book: 'P2',
  release: 'P2',
  visitor: 'P2',
  // A grant outside a request is made on behalf (P2); vehicle, suspend and end are on each holding (P3).
  grant: 'P2',
  message: 'P9',
  changeAddress: 'P9',
};
