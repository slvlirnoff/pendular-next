/**
 * R6: no raw key and no missing language on any desk or employee screen. Every key the code asks
 * for (literal `t('a.b')`, and the families built from data) exists in FR, EN, DE and IT, with the
 * same params; no dev note or "(s)" plural shows; API notes and history come as keys.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOTE, noteParts, type Lang } from '@pareto/parking';
import { COMMON, placeholders, translator, type Dicts } from '@pareto/parking-ui';
import { DICTS } from '../src/i18n.js';
import { REPORT_DICTS } from '../src/reports/i18n.js';
import { DICTS as ME } from '../../parking-me/src/i18n.js';
import { historyText, keyText, noteText } from '../src/lib/words.js';

const LANGS: Lang[] = ['fr', 'en', 'de', 'it'];
const merge = (...ds: Dicts[]): Dicts => Object.fromEntries(LANGS.map((l) => [l, Object.assign({}, ...ds.map((d) => d[l]))])) as Dicts;
const DESK = merge(COMMON, DICTS, REPORT_DICTS);
const EMP = merge(COMMON, ME);

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : /\.tsx?$/.test(d.name) && !/i18n/.test(d.name) && !dir.includes('i18n') ? [join(dir, d.name)] : []));
const code = (app: string) => files(join(import.meta.dirname, `../../${app}/src`)).map((f) => readFileSync(f, 'utf8')).join('\n');
const literalKeys = (src: string) => new Set([...src.matchAll(/\b(?:t|rt|say|tr\.current)\(\s*'([a-z][\w]*(?:\.[\w]+)+)'/g)].map((m) => m[1]!));

describe('every key on the screens, in four languages', () => {
  for (const [app, dicts] of [['parking-desk', DESK], ['parking-me', EMP]] as const) {
    it(`${app}: literal keys exist in FR, EN, DE and IT`, () => {
      const keys = literalKeys(code(app));
      expect(keys.size).toBeGreaterThan(50);
      const missing = [...keys].flatMap((k) => LANGS.filter((l) => !dicts[l][k]).map((l) => `${l} ${k}`));
      expect(missing).toEqual([]);
    });
  }

  for (const [name, d] of [['desk', DICTS], ['reports', REPORT_DICTS], ['employee', ME], ['common', COMMON]] as const) {
    it(`${name}: same keys and params in the four languages, no dev notes`, () => {
      const all = new Set(LANGS.flatMap((l) => Object.keys(d[l])));
      const problems: string[] = [];
      for (const k of all) {
        const en = d.en[k] ?? d.fr[k]!;
        for (const l of LANGS) {
          const v = d[l][k];
          if (!v) problems.push(`${l} ${k}: missing`);
          else if (placeholders(v).join() !== placeholders(en).join()) problems.push(`${l} ${k}: params ${placeholders(v)} vs ${placeholders(en)}`);
          else if (/\((?:s|e|en|n|i|r)\)|\b\w+\/(?:i|e|en|e\)?)\b(?=[\s:.,;)])|\bW\d\b|\bguess\b|\bhypoth|\bAnnahme:|\bipotesi:/i.test(v)) problems.push(`${l} ${k}: ${v}`);
        }
      }
      expect(problems).toEqual([]);
    });
  }
});

describe('plurals', () => {
  it('says 1 person, 1 vehicle, 2 people in each language', () => {
    for (const l of LANGS) {
      const t = translator(l, merge(DICTS, REPORT_DICTS));
      expect(t('d.rounds.people', { n: 1 })).not.toMatch(/people|personnes|Personen|persone/);
      expect(t('d.rounds.people', { n: 2 })).toMatch(/people|personnes|Personen|persone/);
      expect(t('r.occ.rows', { n: 1 })).not.toMatch(/vehicles|véhicules|Fahrzeuge|veicoli/);
    }
  });
});

describe('engine notes and history', () => {
  const t = (l: Lang) => translator(l, DESK);
  it('translates every engine note and the crew note, never English in FR/DE/IT', () => {
    for (const [k, en] of Object.entries(NOTE)) {
      expect(noteParts(en)).toEqual([{ key: k }]);
      for (const l of ['fr', 'de', 'it'] as const) expect(noteText(`${en}; crew E-1 + E-2`, t(l), { 'E-1': 'Léo' })).not.toContain(en);
    }
    expect(noteText('pinned in by the desk; crew E-1 + E-2', t('en'), { 'E-1': 'Léo M.', 'E-2': 'Sofia R.' })).toBe('pinned in by the desk · crew Léo M. + Sofia R.');
  });

  it('reads history lines from keys or sentences, not the stored English', () => {
    const fr = t('fr');
    const l = (x?: { fr?: string; en?: string }) => x?.fr ?? '';
    expect(historyText({ at: '', by: 'x', kind: 'reminded', text: 'Reminded Léo', say: { key: 'reminded', params: { names: 'Léo' } } }, fr, l)).toBe('Relance à Léo');
    expect(historyText({ at: '', by: 'x', kind: 'note', text: 'Asked for: x', say: { key: 'askedFor', params: { document: 'ptReceipt' } } }, fr, l)).not.toMatch(/Asked|d\.doc/);
    expect(historyText({ at: '', by: 'x', kind: 'decided', text: 'Granted', sentence: { fr: 'Accordé', en: 'Granted' } }, fr, l)).toBe('Accordé');
    for (const k of ['reminded', 'partnerDeclined']) for (const lg of LANGS) expect(DESK[lg][`d.event.${k}`], `${lg} ${k}`).toBeTruthy();
    for (const k of ['replacedBy', 'askedFor', 'askedForWhy', 'reminded', 'proofChecked', 'proofCleared']) for (const lg of LANGS) expect(DESK[lg][`d.hist.${k}`], `${lg} ${k}`).toBeTruthy();
  });

  it('shows request times in a tier list as dates, not raw stamps', () => {
    expect(keyText('2026-10-28 11:05', 'en')).toBe('28 Oct, 11:05');
    expect(keyText('2.21', 'en')).toBe('2.21');
  });
});

describe('bulk refusals', () => {
  it('turns the API reasons into the desk language', async () => {
    const { refusalText } = await import('../src/lib/words.js');
    const fr = translator('fr', DESK);
    for (const why of ['The request is cancelled', 'refuse needs a reason the employee reads', 'attribution answers appeal, which this request is not waiting for', 'Already attributed', 'No such request', 'dayDecided: 2026-12-10 is already attributed']) {
      const out = refusalText(why, fr);
      expect(out, why).not.toBe(why);
      expect(out, why).not.toMatch(/\b(the|needs|answers|already|request|which)\b|d\.(status|reason)\./i);
    }
  });
});
