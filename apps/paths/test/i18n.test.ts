import { describe, expect, it } from 'vitest';
import { de } from '../src/i18n/de.js';
import { en } from '../src/i18n/en.js';
import { fr } from '../src/i18n/fr.js';
import { it as italian } from '../src/i18n/it.js';

const marks = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const DICTS: Record<string, Record<string, string>> = { en, de, it: italian };

describe('the texts of Paths', () => {
  for (const [lang, dict] of Object.entries(DICTS)) {
    it(`${lang} says everything French says, with the same marks`, () => {
      expect(Object.keys(dict).sort()).toEqual(Object.keys(fr).sort());
      for (const [key, text] of Object.entries(fr)) {
        const other = dict[key]!;
        expect(other.trim(), key).not.toBe('');
        // A count has a form for one and a form for many, in every language.
        expect(other.includes('|'), key).toBe(text.includes('|'));
        expect([...new Set(marks(other))], key).toEqual([...new Set(marks(text))]);
      }
    });
  }
});
