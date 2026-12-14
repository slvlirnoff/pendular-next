import { describe, expect, it } from 'vitest';
import { ROLE_ACCESS } from '@pareto/parking/contract';
import type { RoundSummary } from '@pareto/parking/contract';
import { landingOf, menuFor, openGroups } from '../src/lib/menu.js';
import { currentRound } from '../src/lib/roundPick.js';
import { matchPeople } from '../src/components/PersonPick.js';
import { fmtSpan } from '../src/lib/format.js';
import { ruleSentence } from '../src/lib/rules.js';

describe('B7 Y11 desk navigation', () => {
  it('each role lands on its own first screen (finance on Finance)', () => {
    const land = (role: keyof typeof ROLE_ACCESS) => landingOf(menuFor(ROLE_ACCESS[role].see, role), role)?.path;
    expect(land('finance')).toBe('finance');
    expect(land('viewer')).toBe('insights');
    expect(land('mobilityManager')).toBe('inbox');
    expect(land('hr')).toBe('inbox');
    expect(land('fleetManager')).toBe('fleet');
    expect(menuFor(ROLE_ACCESS.fleetManager.see, 'fleetManager').inbox).toBeNull();
    expect(menuFor(ROLE_ACCESS.hr.see, 'hr').inbox?.path).toBe('inbox');
    expect(land('reception')).toBe('reception');
  });

  it('Parking and the current group open on a first visit, then what was saved', () => {
    expect(openGroups(null, null)).toEqual({ parking: true });
    expect(openGroups(null, 'travel')).toEqual({ parking: true, travel: true });
    expect(openGroups({ parking: false }, null)).toEqual({ parking: false });
    expect(openGroups({ parking: false }, 'settings')).toEqual({ parking: false, settings: true });
  });

  it('an offer links to the round of the period to come, not one made later for the year after', () => {
    const r = (id: string, from: string, runsAt: string): RoundSummary => ({ id, kind: 'yearly', name: { fr: id }, status: 'published', runsAt, covers: { from, to: `${from.slice(0, 4)}-12-31` }, capacity: 1, requests: 0, granted: null, waitlisted: null, policyId: 'P' });
    const rounds = [r('2026', '2026-01-01', '2025-11-15T15:00:00+01:00'), r('2027', '2027-01-01', '2026-11-15T15:00:00+01:00'), r('2028', '2028-01-01', '2026-12-10T15:00:00+01:00')];
    expect(currentRound(rounds, 'P', '2026-12-10')?.id).toBe('2027');
    expect(currentRound(rounds, 'P', '2027-03-01')?.id).toBe('2028');
    expect(currentRound(rounds, 'Q', '2026-12-10')).toBeNull();
  });
});

describe('B7 Y10 fleet words', () => {
  it('finds people by name parts or E-number, accents ignored', () => {
    const names = { 'E-0001': 'Ines Bovet', 'E-0002': 'Léa Favre', 'E-0185': 'Olivier Duc' };
    expect(matchPeople(names, 'ines bo')).toEqual(['E-0001']);
    expect(matchPeople(names, 'lea')).toEqual(['E-0002']);
    expect(matchPeople(names, 'E-0185')).toEqual(['E-0185']);
    expect(matchPeople(names, ' ')).toEqual([]);
  });

  it('a span over several days names both days, never "18:00–12:00"', () => {
    expect(fmtSpan('2026-12-08T18:00:00+01:00', '2026-12-10T12:00:00+01:00', 'en')).toBe('Tue, 8 Dec 18:00 – Thu, 10 Dec 12:00');
    expect(fmtSpan('2026-12-10T08:00:00+01:00', '2026-12-10T17:00:00+01:00', 'en')).toBe('Thu, 10 Dec 08:00–17:00');
  });
});

describe('B7 Y7 desk tier text', () => {
  it('uses the shared words for yes/no fields and the shift rule', () => {
    expect(ruleSentence({ field: 'holdsPermit', op: 'isFalse' }, 'en')).toBe('only without a parking permit');
    expect(ruleSentence({ field: 'shiftGapMin', op: 'gt', value: 0 }, 'en')).toBe('no train or bus before the shift starts or after it ends');
    expect(ruleSentence({ field: 'shiftGapMin', op: 'gt', value: 0 }, 'fr')).toBe('pas de train ou bus avant le début de l’horaire ou après sa fin');
  });
});
