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

describe('Plurals and dates in texts', async () => {
  const { translate } = await import('../src/i18n');
  it('says 1 Platz and 2 Plätze, and keeps one full stop after an abbreviated date', () => {
    expect(translate('de', 'seatsN', { n: 1 })).toBe('1 Platz');
    expect(translate('de', 'seatsN', { n: 2 })).toBe('2 Plätze');
    expect(translate('de', 'seatsLeft', { n: 1 })).toBe('noch 1 Platz frei');
    expect(translate('en', 'sumTrain', { n: 1 })).toBe('Train, 1 traveller');
    expect(translate('de', 'ticketLinkUntil', { date: 'Mi., 23. Dez.' })).toBe('Dieser Link gilt bis Mi., 23. Dez.');
  });
});
