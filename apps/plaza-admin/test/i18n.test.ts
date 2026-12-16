import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DICTS, LANGS, translate } from '../src/i18n.js';

const src = fileURLToPath(new URL('../src', import.meta.url));
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : e.name.endsWith('.tsx') || e.name.endsWith('.ts') ? [`${d}/${e.name}`] : []));

describe('plaza admin i18n', () => {
  it('has every key in English, German and French', () => {
    const en = Object.keys(DICTS.en).sort();
    for (const l of LANGS) expect(Object.keys(DICTS[l]).sort()).toEqual(en);
  });
  it('knows every literal key the screens use', () => {
    const used = new Set<string>();
    for (const f of files(src)) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('([a-zA-Z]+\.[\w.]+)'/g)) used.add(m[1]!);
    const missing = [...used].filter((k) => !(k in DICTS.en));
    expect(missing).toEqual([]);
  });
  it('picks plural forms', () => {
    expect(translate('en', 'c.rows', { n: 1 })).toBe('1 row');
    expect(translate('de', 'c.rows', { n: 3 })).toBe('3 Zeilen');
  });
});
