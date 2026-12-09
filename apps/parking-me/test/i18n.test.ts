import { describe, expect, it } from 'vitest';
import { DICTS } from '../src/i18n.js';

const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

describe('employee front words', () => {
  it('has every key in every language with the same placeholders', () => {
    const en = DICTS.en!;
    for (const lang of ['fr', 'de', 'it'] as const) {
      const d = DICTS[lang]!;
      expect(Object.keys(d).sort()).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) expect(vars(d[k]!), `${lang} ${k}`).toBe(vars(en[k]!));
    }
  });
});
