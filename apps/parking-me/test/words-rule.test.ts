/**
 * Words rule (run 5 W1, Cyprien 11 Dec 2026): plain statements, no sales tone. Fails, in each of
 * the four languages, on:
 * - "!" outside the survey (`m.sv.*`), in the employee app, the desk, the reports and the shared words;
 * - "we", "our" (and FR/DE/IT twins) in the employee app: name the actor or use the passive;
 * - stock phrases ("at a glance", "in one place", "seamless", "effortless", "simply") and the old
 *   tab name ("Home card", "on Home": the tab is Today);
 * - a value ending in "?", unless it is a survey item, a confirm dialog or a placeholder;
 * - in French: a straight apostrophe (use ’), "desk" or "bureau mobilité" in a sentence (say
 *   "bureau de la mobilité"; the app title may stay "Bureau mobilité"), "Personne placé".
 * - module names (Paths, Pareto, Prism) in the employee app and the shared words (M1, Cyprien 11 Dec:
 *   say "route planner", "yearly cost"); the desk may keep them, staff know them.
 * The grant words have their own test (apps/parking-desk/test/grant-words.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { COMMON, type Dicts } from '@pareto/parking-ui';
import { DICTS as ME } from '../src/i18n.js';
import { DICTS as DESK } from '../../parking-desk/src/i18n.js';
import { REPORT_DICTS } from '../../parking-desk/src/reports/i18n.js';

const LANGS = ['en', 'fr', 'de', 'it'] as const;
type Lang = (typeof LANGS)[number];
const ALL: [string, Dicts][] = [
  ['employee', ME],
  ['desk', DESK],
  ['reports', REPORT_DICTS],
  ['common', COMMON],
];

const WE: Record<Lang, RegExp> = {
  en: /\b(we|our|ours|us)\b/i,
  fr: /\b(nous|notre|nos)\b/i,
  de: /\b(wir|uns|unser\w*)\b/i,
  it: /\b(noi|nostr[oaie])\b/i,
};
const STOCK = /at a glance|in one place|seamless|effortless|\bsimply\b|Home card|on Home\b/i;

/** Keys whose value may end in "?": survey items, confirm dialogs, placeholders, decision boxes of the process diagrams (`flow.*`). */
const QUESTION_OK = (k: string) => k.startsWith('m.sv.') || k.startsWith('flow.') || /confirm|Ask$|Ph$|Q$/i.test(k);

const each = (f: (name: string, l: Lang, k: string, v: string) => string | null) => {
  const out: string[] = [];
  for (const [name, d] of ALL) for (const l of LANGS) for (const [k, v] of Object.entries(d[l] ?? {})) {
    const p = f(name, l, k, v);
    if (p) out.push(`${name} ${l} ${k}: ${p}`);
  }
  return out;
};

describe('words rule', () => {
  it('no "!" outside the survey', () => {
    expect(each((_, __, k, v) => (v.includes('!') && !k.startsWith('m.sv.') ? v : null))).toEqual([]);
  });

  it('no "we" or "our" in the employee app', () => {
    expect(each((name, l, _, v) => (name === 'employee' && WE[l].test(v) ? v : null))).toEqual([]);
  });

  it('no module names in the employee app or the shared words', () => {
    expect(each((name, _, __, v) => ((name === 'employee' || name === 'common') && /\b(Paths|Pareto|Prism|Prisme)\b/.test(v) ? v : null))).toEqual([]);
  });

  it('no stock phrases and no "Home" for the Today tab', () => {
    expect(each((_, __, ___, v) => (STOCK.test(v) ? v : null))).toEqual([]);
  });

  it('a value ends in "?" only in the survey, a confirm dialog or a placeholder', () => {
    expect(each((_, __, k, v) => (/\?\s*$/.test(v) && !QUESTION_OK(k) ? v : null))).toEqual([]);
  });

  it('French: curly apostrophes, one name for the desk, agreement', () => {
    const TITLES = new Set(['d.app', 'c.desk', 'm.me.deskView']);
    expect(
      each((_, l, k, v) => (l === 'fr' && (/'/.test(v) || /\bdesk\b/i.test(v) || (/bureau mobilité/i.test(v) && !TITLES.has(k)) || /Personne placé\b/.test(v)) ? v : null)),
    ).toEqual([]);
  });

  it('catches what it is meant to catch', () => {
    expect(WE.en.test('Why we ask')).toBe(true);
    expect(WE.fr.test('Nous avons trouvé votre rue')).toBe(true);
    expect(WE.de.test('Warum wir fragen')).toBe(true);
    expect(WE.it.test('il nostro ufficio')).toBe(true);
    expect(WE.en.test('Your street was found')).toBe(false);
    expect(STOCK.test('The announce goes out on Home')).toBe(true);
    expect(QUESTION_OK('d.confirm.upholdAppeal')).toBe(true);
    expect(QUESTION_OK('m.cl.ahead')).toBe(false);
  });
});
