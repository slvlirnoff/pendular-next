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

describe('Pocket texts', async () => {
  const { POCKET_DICTS } = await import('../src/pocket/i18n');
  it('has every key in all four languages, with the same placeholders', () => {
    const en = POCKET_DICTS.en;
    for (const l of LANGS) {
      for (const k of Object.keys(en) as (keyof typeof en)[]) {
        expect(POCKET_DICTS[l][k], `${l}.${k}`).toBeTruthy();
        const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
        expect(marks(POCKET_DICTS[l][k]), `${l}.${k}`).toBe(marks(en[k]));
      }
    }
  });
});

describe('Region hours in the catalogue', async () => {
  const { ZONES } = await import('../../plaza-api/src/catalogue');
  const { zoneRuns, bookingNote } = await import('../src/zoneRuns');
  it('has the service hours of every region in German, French and Italian', () => {
    for (const z of ZONES) for (const l of ['de', 'fr', 'it'] as const) expect(zoneRuns(z.runs, l), `${z.id} ${l}`).not.toBe(z.runs);
    expect(bookingNote('mybuxi app', 'de')).toBe('mybuxi-App');
    expect(bookingNote('0800 60 30 60', 'de')).toBe('0800 60 30 60');
  });
});
