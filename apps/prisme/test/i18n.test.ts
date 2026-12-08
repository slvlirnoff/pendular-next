import { describe, expect, it } from 'vitest';
import { de } from '../src/i18n/de.js';
import { en } from '../src/i18n/en.js';
import { fr } from '../src/i18n/fr.js';
import { low, translator } from '../src/i18n/index.js';
import { it as italian } from '../src/i18n/it.js';

const marks = (s: string): string[] => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort();
const bold = (s: string): number => [...s.matchAll(/<b>/g)].length;
const DICTS: Record<string, Record<string, string>> = { fr, de, it: italian };

describe('the texts of Prisme', () => {
  for (const [lang, dict] of Object.entries(DICTS)) {
    it(`${lang} says everything English says, with its marks`, () => {
      expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort());
      for (const [key, text] of Object.entries(en)) {
        const other = dict[key]!;
        expect(other.trim(), key).not.toBe('');
        // A count has a form for one and a form for many, in every language.
        expect(other.includes('|'), key).toBe(text.includes('|'));
        // A language may leave a mark out ("working in the commune"), never use one English does not fill.
        expect(marks(text), key).toEqual(expect.arrayContaining(marks(other)));
        expect(bold(other), key).toBe(bold(text));
      }
    });
  }

  it('keeps the names of the sheets within what Excel takes', () => {
    for (const dict of [en, ...Object.values(DICTS)])
      for (const [key, text] of Object.entries(dict)) if (key.startsWith('x.sheet.') && !key.endsWith('.what')) expect(text.length, text).toBeLessThanOrEqual(31);
  });

  it('leaves German nouns their capital after a comma', () => {
    expect(low(translator('de'), 'Werktag')).toBe('Werktag');
    expect(low(translator('fr'), 'Jour ouvrable')).toBe('jour ouvrable');
  });
});
