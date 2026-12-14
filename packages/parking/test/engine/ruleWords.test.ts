import { describe as group, expect, it } from 'vitest';
import { checkSentence, evaluate, ruleAsks, ruleChecksFor, scoreWords } from '../../src/process.js';
import type { Condition, Grant } from '../../src/types.js';
import { context } from './build.js';

const permit: Grant = { id: 'G1', requestId: 'R', employeeId: 'A', offerId: 'yearly', kind: 'permit', from: '2026-01-01', to: '2026-12-31' };

group('Y7 rule words', () => {
  it('says what the offer asks and what the person has, never "Parking permit: no"', () => {
    const ctx = context({ people: [{ id: 'A' }], grants: [permit] });
    const out = evaluate({ field: 'holdsPermit', op: 'isFalse' }, ctx.subject('A'));
    expect(out.pass).toBe(false);
    expect(out.failing[0]!.en).toBe('Only without a parking permit: you have one');
    expect(out.failing[0]!.fr).toBe('Seulement sans abonnement de parking : vous en avez un'.replace(' :', ':'));
  });

  it('lists every condition, met or not, with the person’s value', () => {
    const ctx = context({ people: [{ id: 'A', carMin: 20, ptMin: 60 }] });
    const c: Condition = { all: [{ field: 'holdsPermit', op: 'isFalse' }, { field: 'ptCarRatio', op: 'gte', value: 2 }] };
    const checks = ruleChecksFor(c, ctx.subject('A'));
    expect(checks).toHaveLength(2);
    expect(checks[0]!.met).toBe(true);
    expect(checkSentence(checks[0]!).en).toBe('Only without a parking permit: you have none');
    expect(checks[1]!.met).toBe(true);
    expect(checkSentence(checks[1]!).en).toBe('PT/car ratio at least 2.0 (yours: 3.0)');
  });

  it('a "one of" line keeps its branches and says each state', () => {
    const ctx = context({ people: [{ id: 'A' }] });
    const c: Condition = { any: [{ field: 'companyCar', op: 'isTrue' }, { field: 'onCall', op: 'isTrue' }] };
    const [k] = ruleChecksFor(c, ctx.subject('A'));
    expect(k!.met).toBe(false);
    expect(k!.anyOf).toHaveLength(2);
    expect(checkSentence(k!).en).toBe('None of these is met: company car: you have none; on call duty: you are not on call');
  });

  it('a declared value the desk has not checked waits, it is not "no"', () => {
    const ctx = context({ people: [{ id: 'M', declared: { reducedMobility: true } }] });
    const [k] = ruleChecksFor({ field: 'reducedMobility', op: 'isTrue' }, ctx.subject('M'));
    expect(k!.met).toBe(false);
    expect(k!.pending).toBe(true);
    expect(k!.yours!.en).toBe('waiting for the mobility desk to check it');
  });

  it('the shift rule reads "no train or bus before the start or after the end", not "by over 0 min"', () => {
    expect(ruleAsks({ field: 'shiftGapMin', op: 'gt', value: 0 }, 'en')).toBe('no train or bus before the shift starts or after it ends');
    expect(ruleAsks({ field: 'shiftGapMin', op: 'gt', value: 20 }, 'en')).toBe('trains and buses miss the shift by over 20 min (way in or home)');
    expect(ruleAsks({ field: 'ptMin', op: 'gt', value: 20 }, 'en')).toBeNull();
  });

  it('score parts in words, with the person’s value', () => {
    const ctx = context({ people: [{ id: 'A', carMin: 20, ptMin: 48 }] });
    const w = scoreWords([{ field: 'ptCarRatio', points: 20.8, max: 50 }, { field: 'ptMin', points: 12, max: 30 }, { field: 'ptChanges', points: 20, max: 20 }], ctx.subject('A'));
    expect(w[0]!.en).toBe('PT takes 2.4 times as long as the car: 20.8 of 50 points');
    expect(w[1]!.en).toBe('48 min by PT door to door: 12 of 30 points');
    expect(w[2]!.en).toMatch(/PT change.*: 20 of 20 points$/);
  });
});
