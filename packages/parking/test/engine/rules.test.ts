import { describe as group, expect, it } from 'vitest';
import { countPassing, describe, evaluate, exclusivityConflicts, fieldValue, ptCarRatioOf, shiftGap, subjectFor } from '../../src/process.js';
import type { CarpoolCrew, Grant } from '../../src/types.js';
import { commute, CONFIG, context, employee, GROUPS, OFFERS, request } from './build.js';

const offer = (id: string) => OFFERS.find((o) => o.id === id)!;

group('fieldValue', () => {
  it('reads access fields from the commute and corporate fields from HR', () => {
    const ctx = context({ people: [{ id: 'A', carMin: 26, ptMin: 74, homeKm: 12.4, seniority: 6 }] });
    const s = ctx.subject('A');
    expect(fieldValue('ptMin', s)).toBe(74);
    expect(fieldValue('carMin', s)).toBe(26);
    expect(fieldValue('ptCarRatio', s)).toBeCloseTo(74 / 26);
    expect(fieldValue('homeKm', s)).toBe(12.4);
    expect(fieldValue('seniorityYears', s)).toBe(6);
    expect(fieldValue('parkRailExists', s)).toBe(false);
  });

  it('computes the shift gap: first PT arrival against the shift start minus 15 min', () => {
    const p = { id: 'C', shift: { start: '06:00', firstPt: '06:41' } };
    expect(shiftGap(employee(p), commute(p))).toBe(56);
    const q = { id: 'D' };
    expect(shiftGap(employee(q), commute(q))).toBe(0);
    const r = { id: 'E', shift: { start: '06:00', firstPt: null } };
    expect(shiftGap(employee(r), commute(r))).toBeNull();
  });

  it('the shift gap counts the way home once recorded (Cyprien 14 Dec): no PT home after a late shift is a whole day', () => {
    const p = { id: 'L', shift: { start: '14:00', firstPt: '13:10' } };
    const e = { ...employee(p), workPattern: { ...employee(p).workPattern, end: '22:30' } };
    const c = commute(p);
    expect(shiftGap(e, c)).toBeLessThanOrEqual(0); // way in fine, way home not recorded
    expect(shiftGap(e, { ...c, ptHome: { departure: '22:41', minutes: 38, changes: 0 } })).toBeLessThanOrEqual(0); // leaves 11 min after the end
    expect(shiftGap(e, { ...c, ptHome: { departure: '23:20', minutes: 38, changes: 0 } })).toBe(20); // waits 50 min, 30 is normal
    expect(shiftGap(e, { ...c, ptHome: { departure: '00:05', minutes: 38, changes: 0 } })).toBe(65); // after midnight
    expect(shiftGap(e, { ...c, ptHome: null })).toBe(24 * 60);
    expect(shiftGap(e, { ...c, ptHome: null, modes: { ...c.modes, walk: { minutes: 30, changes: 0, km: 2, yearlyChf: 0, co2KgPerYear: 0 } } })).toBeLessThanOrEqual(0); // walks home
  });

  it('the PT/car ratio reads both legs once the way home is recorded', () => {
    const c = commute({ id: 'R', carMin: 20, ptMin: 40 });
    expect(ptCarRatioOf(c)).toBeCloseTo(2);
    expect(ptCarRatioOf({ ...c, ptHome: { departure: '17:40', minutes: 80, changes: 2 } })).toBe(3);
    expect(ptCarRatioOf({ ...c, ptHome: null })).toBeCloseTo(2);
  });

  it('counts a declared field only once the desk checked it', () => {
    const unchecked = context({ people: [{ id: 'M', declared: { reducedMobility: true } }] });
    expect(fieldValue('reducedMobility', unchecked.subject('M'))).toBe(false);
    const checked = context({ people: [{ id: 'M', declared: { reducedMobility: true } }], checked: { M: { reducedMobility: true } } });
    expect(fieldValue('reducedMobility', checked.subject('M'))).toBe(true);
  });

  it('counts a disability card checked on an earlier request, even when the new form leaves the box unticked', () => {
    const p = { id: 'S', declared: { reducedMobility: true } };
    const card = { id: 'P', kind: 'disabilityCard' as const, fileName: 'carte.jpg', uploadedAt: '2026-10-01T09:00:00+01:00', checkedAt: '2026-11-05T09:30:00+01:00', checkedBy: 'desk-mobility', ok: true };
    const earlier = { ...request('S', 'yearly-permit-lhq', { id: 'R1' }), proofs: [card] };
    const now = { ...request('S', 'yearly-permit-lhq', { id: 'R2' }), declared: { reducedMobility: false } };
    const s = subjectFor({ employee: employee(p), commute: commute(p), grants: [], config: CONFIG, request: now, requests: [earlier, now] });
    expect(fieldValue('reducedMobility', s)).toBe(true);
    // Without the earlier card the unticked box counts as not declared.
    expect(fieldValue('reducedMobility', subjectFor({ employee: employee(p), commute: commute(p), grants: [], config: CONFIG, request: now, requests: [now] }))).toBe(false);
    // A card the desk refused does not count.
    const refused = { ...earlier, proofs: [{ ...card, ok: false }] };
    expect(fieldValue('reducedMobility', subjectFor({ employee: employee(p), commute: commute(p), grants: [], config: CONFIG, request: now, requests: [refused, now] }))).toBe(false);
  });

  it('takes dependants on trust (spot-checked later)', () => {
    const ctx = context({ people: [{ id: 'I', declared: { dependants: 2 } }] });
    expect(fieldValue('dependants', ctx.subject('I'))).toBe(2);
  });

  it('reads holdings from attributions', () => {
    const g: Grant = { id: 'G1', requestId: 'R', employeeId: 'A', offerId: 'yearly', kind: 'permit', from: '2026-01-01', to: '2026-12-31' };
    const ctx = context({ people: [{ id: 'A' }], grants: [g] });
    expect(fieldValue('holdsPermit', ctx.subject('A'))).toBe(true);
    expect(fieldValue('holdsPtSubsidy', ctx.subject('A'))).toBe(false);
  });
});

group('evaluate', () => {
  const ctx = context({
    people: [
      { id: 'FAR', homeKm: 12, carMin: 26, ptMin: 74 },
      { id: 'NEAR', homeKm: 2.1, carMin: 10, ptMin: 18 },
      { id: 'CARD', homeKm: 2.1, declared: { reducedMobility: true } },
      { id: 'NOCARD', homeKm: 2.1, declared: { reducedMobility: true } },
    ],
    checked: { NOCARD: { reducedMobility: false } },
  });
  const cond = { all: [{ any: [{ field: 'homeKm' as const, op: 'gt' as const, value: 3 }, { field: 'reducedMobility' as const, op: 'isTrue' as const }] }, { field: 'ptMin' as const, op: 'gte' as const, value: 15 }] };

  it('passes when every rule holds', () => {
    expect(evaluate(cond, ctx.subject('FAR'))).toEqual({ pass: true, failing: [], needsCheck: [] });
    expect(evaluate(null, ctx.subject('NEAR')).pass).toBe(true);
  });

  it('says what failed with the person’s own figure', () => {
    const out = evaluate({ all: [{ field: 'homeKm', op: 'gt', value: 3 }] }, ctx.subject('NEAR'));
    expect(out.pass).toBe(false);
    expect(out.failing[0]!.en).toBe('Distance from home over 3 km (yours: 2.1 km)');
    expect(out.failing[0]!.fr).toBe('Distance du domicile plus de 3 km (vous : 2.1 km)');
    expect(out.failing[0]!.de).toContain('2.1 km');
    expect(out.failing[0]!.it).toContain('2.1 km');
  });

  it('sends an unchecked declared field to the desk instead of refusing', () => {
    const out = evaluate(cond, ctx.subject('CARD'));
    expect(out.pass).toBe(false);
    expect(out.needsCheck).toEqual(['reducedMobility']);
  });

  it('refuses when the desk refused the declared field', () => {
    const out = evaluate(cond, ctx.subject('NOCARD'));
    expect(out.pass).toBe(false);
    expect(out.needsCheck).toEqual([]);
  });

  it('waits for carpool partners to confirm', () => {
    const c = context({ people: [{ id: 'S' }, { id: 'L' }] });
    const r = request('S', 'carpool');
    const crew = (state: 'invited' | 'confirmed') => ({ passengers: [{ employeeId: 'L', state, invitedAt: '2026-12-01T00:00:00Z', invitedVia: 'match' }] }) as unknown as CarpoolCrew;
    const out = evaluate(offer('carpool').eligibility, { ...c.subject('S'), request: r, crew: crew('invited') });
    expect(out.pass).toBe(false);
    expect(out.needsCheck).toEqual(['carpoolConfirmed']);
    expect(evaluate(offer('carpool').eligibility, { ...c.subject('S'), request: r, crew: crew('confirmed') }).pass).toBe(true);
  });

  it('handles not, between, in', () => {
    const s = ctx.subject('FAR');
    expect(evaluate({ not: { field: 'homeKm', op: 'lt', value: 3 } }, s).pass).toBe(true);
    expect(evaluate({ field: 'ptCarRatio', op: 'between', value: [2, 3] }, s).pass).toBe(true);
    expect(evaluate({ field: 'department', op: 'in', value: ['R&D', 'IT'] }, s).pass).toBe(true);
    expect(evaluate({ field: 'department', op: 'notIn', value: ['R&D'] }, s).pass).toBe(false);
  });

  it('counts how many pass, per rule', () => {
    const subjects = ['FAR', 'NEAR', 'CARD'].map((id) => ctx.subject(id));
    const out = countPassing({ all: [{ field: 'homeKm', op: 'gt', value: 3 }, { field: 'ptMin', op: 'gte', value: 15 }] }, subjects);
    expect(out).toMatchObject({ total: 3, pass: 1, perRule: [{ pass: 1 }, { pass: 3 }] });
  });
});

group('describe', () => {
  it('writes a rule as a sentence in four languages', () => {
    const d = describe({ field: 'ptCarRatio', op: 'gte', value: 2 });
    expect(d.en).toBe('PT/car ratio at least 2.0');
    expect(d.fr).toBe('Rapport TP/voiture au moins 2.0');
    expect(d.de).toBe('Verhältnis ÖV/Auto mindestens 2.0');
    expect(d.it).toBe('Rapporto TP/auto almeno 2.0');
  });

  it('writes trees with and, or, brackets', () => {
    const d = describe({ any: [{ field: 'ptCarRatio', op: 'gte', value: 2 }, { all: [{ field: 'ptMin', op: 'gt', value: 60 }, { field: 'dependants', op: 'gt', value: 0 }] }] });
    expect(d.en).toBe('PT/car ratio at least 2.0 or (PT time over 60 min and dependants to drop off over 0)');
    expect(describe({ all: [] }).en).toBe('Everyone');
  });

  it('uses the desk’s own label when there is one', () => {
    expect(describe({ field: 'segment', op: 'eq', value: 'goodPt', label: { fr: 'Bons TP', en: 'Good PT' } }).en).toBe('Good PT');
  });
});

group('exclusivityConflicts', () => {
  const permit: Grant = { id: 'G1', requestId: 'R1', employeeId: 'A', offerId: 'yearly', kind: 'permit', from: '2026-01-01', to: '2026-12-31' };

  it('"one of": asking for the PT subsidy gives up the space', () => {
    const out = exclusivityConflicts(offer('pt-subsidy'), GROUPS, [permit], [], { from: '2026-12-15', to: '2026-12-31' }, OFFERS);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ offerId: 'yearly', grantId: 'G1' });
    expect(out[0]!.sentence.en).toBe('You would give up: Yearly space.');
  });

  it('"one of": an open request in the group counts too; a refused one does not', () => {
    const open = request('A', 'carpool', { status: 'submitted', period: { from: '2027-01-01', to: '2027-12-31' } });
    const gone = request('A', 'carpool', { status: 'refused', period: { from: '2027-01-01', to: '2027-12-31' } });
    const out = exclusivityConflicts(offer('yearly'), GROUPS, [], [open, gone], { from: '2027-01-01', to: '2027-12-31' }, OFFERS);
    expect(out.map((x) => x.requestId)).toEqual([open.id]);
  });

  it('"not in the same month": only overlapping months clash', () => {
    const sub: Grant = { id: 'G2', requestId: 'R2', employeeId: 'A', offerId: 'pt-subsidy', kind: 'subsidy', from: '2026-11-01', to: '2026-12-31' };
    const clash = exclusivityConflicts(offer('monthly'), GROUPS, [sub], [], { from: '2026-12-01', to: '2026-12-31' }, OFFERS);
    expect(clash).toHaveLength(1);
    expect(clash[0]!.sentence.en).toBe('Not in the same month as PT subsidy (2026-12).');
    const later = exclusivityConflicts(offer('monthly'), GROUPS, [sub], [], { from: '2027-01-01', to: '2027-01-31' }, OFFERS);
    expect(later).toHaveLength(0);
  });

  it('nothing to give up outside a group', () => {
    expect(exclusivityConflicts(offer('occasional'), GROUPS, [permit], [], { from: '2026-12-10', to: '2026-12-10' })).toEqual([]);
  });
});
