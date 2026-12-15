import { describe, expect, it } from 'vitest';
import { termsProblem, termsSentence, withTerms, type TermsEnv } from '../src/engine/grantActions.js';
import type { Grant } from '../src/types.js';

const env: TermsEnv = { today: '2026-12-09', now: '2026-12-09T10:00:00+01:00', carParks: [], pools: [], grants: [], priceFor: () => undefined };
const bike = { id: 'G-1', requestId: 'R-1', employeeId: 'E-0007', offerId: 'bike-subsidy', kind: 'subsidy', from: '2026-12-09', to: '2026-12-31', subsidyChf: 600 } as Grant;

describe('attribution terms on a subsidy (follow-up to B3)', () => {
  it('the desk sets the amount; the sentence says it', () => {
    const g = withTerms(bike, { subsidyChf: 250 }, env);
    expect(g.subsidyChf).toBe(250);
    expect(g.carParkId).toBeUndefined();
    expect(termsSentence(g, undefined, { fr: 'Vélo', en: 'Bike subsidy' }, '2026-12-09').en).toContain('Bike subsidy (CHF 250');
  });
  it('without an amount the offer rule stays; a negative amount is refused', () => {
    expect(withTerms(bike, { to: '2026-12-20' }, env).subsidyChf).toBe(600);
    expect(termsProblem({ subsidyChf: -5 }, { from: bike.from, to: bike.to, employeeId: 'E-0007' }, env)).toMatch(/subsidyChf/);
  });
});
