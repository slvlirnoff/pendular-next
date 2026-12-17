import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_TEXTS, errorText, requestLang } from '../src/errorText.js';
import { paymentLine } from '../src/paymentLines.js';
import type { Segment } from '../src/domain/types.js';

const SRC = join(__dirname, '../src');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));

describe('error messages in the customer’s language', () => {
  it('has German, French and Italian for every fixed message the shop and Pocket throw', () => {
    const fixed = new Set<string>();
    const keyed = new Set<string>();
    for (const f of files(SRC)) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/new (?:Shop|Pocket)Error\('[a-z_]+', '([^']+)'/g)) fixed.add(m[1]!);
      for (const m of src.matchAll(/\{ key: '([a-z_]+)'/g)) keyed.add(m[1]!);
    }
    expect(fixed.size).toBeGreaterThan(30);
    expect([...fixed].filter((m) => !ERROR_TEXTS.FIXED[m])).toEqual([]);
    expect([...keyed].filter((k) => !ERROR_TEXTS.KEYED[k])).toEqual([]);
    // card_changed_<card> is built from the traveller's card.
    for (const card of ['none', 'half-fare', 'ga', 'junior']) expect(ERROR_TEXTS.KEYED[`card_changed_${card}`], card).toBeTruthy();
  });

  it('fills names and amounts, and keeps English and unknown messages as thrown', () => {
    expect(errorText('de', 'x', { key: 'nothing_left', values: { name: 'Mia' } })).toBe('Mia hat kein Billett mehr, das erstattet werden kann.');
    expect(errorText('de', 'basket not found')).toBe('Warenkorb nicht gefunden.');
    expect(errorText('en', 'basket not found')).toBe('basket not found');
    expect(errorText('fr', 'something the operator said')).toBe('something the operator said');
    expect(requestLang('de-CH')).toBe('de');
    expect(requestLang(undefined)).toBe('en');
  });
});

describe('payment page lines', () => {
  const train = { kind: 'train', from: { name: 'Zürich HB' }, to: { name: 'Andermatt' } } as Segment;
  const ride = { kind: 'ondemand', from: { name: 'Andermatt' }, to: { name: 'Realp' }, seats: 2 } as Segment;
  it('names the train and the ride in the basket’s language', () => {
    expect(paymentLine('de', train, 2, 'Anna Muster')).toBe('Zug Zürich HB → Andermatt, 2 Personen');
    expect(paymentLine('de', ride, 2, 'Anna Muster')).toBe('mybuxi-Fahrt Andermatt → Realp, 2 Plätze');
    expect(paymentLine('en', train, 1, 'Anna Muster')).toBe('Train Zürich HB → Andermatt, 1 traveller');
  });
});
