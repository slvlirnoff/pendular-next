import { describe, expect, it } from 'vitest';
import type { Condition, Rule } from '@pareto/parking';
import { conditionSentence, fromRows, move, newRule, rankSentence, ruleSentence, setLocalized, toRows, withField, withOp, withValue } from '../src/lib/rules.js';

describe('rules in plain words', () => {
  it('writes one rule with its unit', () => {
    expect(ruleSentence({ field: 'ptCarRatio', op: 'gte', value: 1.3 }, 'en')).toBe('PT/car time ratio at least 1.3');
    expect(ruleSentence({ field: 'homeKm', op: 'gt', value: 3 }, 'en')).toBe('home to site, straight line over 3 km');
    expect(ruleSentence({ field: 'contractPct', op: 'gte', value: 40 }, 'fr')).toBe('taux d’activité au moins 40%');
    expect(ruleSentence({ field: 'ptCarRatio', op: 'gte', value: 1.3 }, 'fr')).toBe('rapport de temps TP/voiture au moins 1.3') // one number format in every language (R4);
    expect(ruleSentence({ field: 'companyCar', op: 'isFalse' }, 'en')).toBe('not: has a company car');
    expect(ruleSentence({ field: 'ptCarRatio', op: 'between', value: [1.5, 2] }, 'de')).toBe('Zeitverhältnis ÖV/Auto zwischen 1.5 und 2');
  });

  it('uses the desk’s own label when there is one', () => {
    expect(ruleSentence({ field: 'ptMin', op: 'gt', value: 60, label: { fr: 'TP trop long', en: 'PT too long' } }, 'en')).toBe('PT too long');
    expect(ruleSentence({ field: 'ptMin', op: 'gt', value: 60, label: { fr: 'TP trop long' } }, 'it')).toBe('TP trop long');
  });

  it('names enum values', () => {
    expect(ruleSentence({ field: 'segment', op: 'eq', value: 'noAlternative' }, 'en')).toBe('commute segment is no alternative');
    expect(ruleSentence({ field: 'siteId', op: 'in', value: ['lausanne-hq', 'renens'] }, 'en', { 'lausanne-hq': 'Lausanne HQ', renens: 'Renens' })).toBe('site is one of Lausanne HQ, Renens');
  });

  it('writes a whole condition with groups in brackets', () => {
    const c: Condition = { all: [{ any: [{ field: 'homeKm', op: 'gt', value: 3 }, { field: 'ptMin', op: 'gt', value: 25 }] }, { field: 'companyCar', op: 'isFalse' }] };
    expect(conditionSentence(c, 'en')).toBe('(home to site, straight line over 3 km or PT door to door over 25 min) and not: has a company car');
    expect(conditionSentence(null, 'fr')).toBe('Tout le monde');
    expect(conditionSentence({ all: [] }, 'en')).toBe('Everyone');
  });

  it('writes a ranking with tie-breakers and the lottery last', () => {
    expect(rankSentence([{ field: 'ptCarRatio', dir: 'desc' }, { field: 'seniorityYears', dir: 'desc' }], 'en')).toBe(
      'PT/car time ratio, highest first; then seniority, highest first; then a logged lottery',
    );
  });
});

describe('editing rules', () => {
  it('keeps operator and value when the field kind stays the same', () => {
    const r: Rule = { field: 'ptMin', op: 'gt', value: 60, label: { fr: 'x' } };
    expect(withField(r, 'carMin')).toEqual({ field: 'carMin', op: 'gt', value: 60 });
    expect(withField(r, 'onCall')).toEqual({ field: 'onCall', op: 'isTrue' });
    expect(newRule('segment')).toEqual({ field: 'segment', op: 'eq', value: 'goodPt' });
  });

  it('starts an enum field on one of its own choices', () => {
    expect(withField({ field: 'ptMin', op: 'gt', value: 60 }, 'siteId', ['lausanne-hq', 'renens'])).toEqual({ field: 'siteId', op: 'eq', value: 'lausanne-hq' });
    expect(withField({ field: 'segment', op: 'eq', value: 'goodPt' }, 'department', ['HR', 'IT'])).toEqual({ field: 'department', op: 'eq', value: 'HR' });
  });

  it('drops the desk’s label when the value changes', () => {
    expect(withValue({ field: 'ptMin', op: 'gt', value: 60, label: { fr: 'TP plus de 60 min' } }, 45)).toEqual({ field: 'ptMin', op: 'gt', value: 45 });
  });

  it('reshapes the value for between and lists', () => {
    expect(withOp({ field: 'ptCarRatio', op: 'gte', value: 1.5 }, 'between')).toEqual({ field: 'ptCarRatio', op: 'between', value: [1.5, 2.5] });
    expect(withOp({ field: 'department', op: 'eq', value: 'IT' }, 'in')).toEqual({ field: 'department', op: 'in', value: ['IT'] });
    expect(withOp({ field: 'department', op: 'in', value: ['IT', 'HR'] }, 'eq')).toEqual({ field: 'department', op: 'eq', value: 'IT' });
    expect(withOp({ field: 'onCall', op: 'isTrue' }, 'isFalse')).toEqual({ field: 'onCall', op: 'isFalse' });
  });

  it('turns a condition into rows and back', () => {
    const a: Rule = { field: 'ptMin', op: 'gt', value: 25 };
    const b: Rule = { field: 'companyCar', op: 'isFalse' };
    expect(toRows(null)).toEqual([]);
    expect(toRows(a)).toEqual([a]);
    expect(toRows({ all: [a, b] })).toEqual([a, b]);
    expect(fromRows([])).toBeNull();
    expect(fromRows([a])).toEqual(a);
    expect(fromRows([a, b])).toEqual({ all: [a, b] });
  });

  it('moves items and stops at the ends', () => {
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(move([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
  });

  it('fills French first in a localized text', () => {
    expect(setLocalized(undefined, 'en', 'Night shift')).toEqual({ fr: 'Night shift', en: 'Night shift' });
    expect(setLocalized({ fr: 'Nuit' }, 'en', 'Night')).toEqual({ fr: 'Nuit', en: 'Night' });
  });
});
