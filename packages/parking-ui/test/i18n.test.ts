import { describe, expect, it } from 'vitest';
import { plurals, translator, type Dicts } from '../src/i18n.js';

const dicts: Dicts = {
  fr: { k: '{n, plural, one {# personne} other {# personnes}} · {who}', z: '{n, plural, =0 {aucune} one {une} other {#}} demande' },
  en: { k: '{n, plural, one {# person} other {# people}} · {who}', z: '{n, plural, =0 {no} one {one} other {#}} request{n, plural, one {} other {s}}' },
  de: {},
  it: {},
};

describe('plurals', () => {
  it('picks the branch by the language rules', () => {
    const en = translator('en', dicts);
    expect(en('k', { n: 1, who: 'A' })).toBe('1 person · A');
    expect(en('k', { n: 0, who: 'A' })).toBe('0 people · A');
    expect(en('k', { n: 12, who: 'A' })).toBe('12 people · A');
    // French: 0 and 1 are singular.
    const fr = translator('fr', dicts);
    expect(fr('k', { n: 0, who: 'A' })).toBe('0 personne · A');
    expect(fr('k', { n: 2, who: 'A' })).toBe('2 personnes · A');
  });

  it('takes exact matches first, nested params and formatted numbers', () => {
    const en = translator('en', dicts);
    expect(en('z', { n: 0 })).toBe('no requests');
    expect(en('z', { n: 1 })).toBe('one request');
    expect(en('z', { n: '1’250' })).toBe('1’250 requests');
    expect(plurals('{n, plural, one {# day: {d}} other {# days: {d}}}', 'en', { n: 1 })).toBe('1 day: {d}');
  });
});
