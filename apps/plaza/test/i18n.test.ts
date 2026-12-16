import { describe, expect, it } from 'vitest';
import { DICTS, LANGS } from '../src/i18n';

describe('Plaza texts', () => {
  it('has every key in all four languages, with the same placeholders', () => {
    const en = DICTS.en;
    for (const l of LANGS) {
      for (const k of Object.keys(en) as (keyof typeof en)[]) {
        expect(DICTS[l][k], `${l}.${k}`).toBeTruthy();
        const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
        expect(marks(DICTS[l][k]), `${l}.${k}`).toBe(marks(en[k]));
      }
    }
  });
});
