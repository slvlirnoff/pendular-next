/**
 * Stand-in rules until the allocation engine (W2) writes `evaluate`, `fieldValue` and `describe`
 * in packages/parking. Same signatures, so `engine.ts` switches to W2's as soon as they stop
 * throwing.
 */
import type { RuleOutcome, RuleSubject } from '@pareto/parking';
import type { Condition, Localized, Rule, RuleField } from '@pareto/parking/types';
import { RULE_FIELDS } from '@pareto/parking/types';
import { L, toMin } from '../util.js';

const FIELD: Record<RuleField, [en: string, fr: string, unit?: string]> = {
  carMin: ['car time', 'temps en voiture', 'min'],
  ptMin: ['PT time', 'temps en TP', 'min'],
  ptCarRatio: ['PT/car ratio', 'ratio TP/voiture'],
  ptChanges: ['PT changes', 'changements en TP'],
  parkRailExists: ['a P+Rail on the way', 'un P+Rail sur le trajet'],
  bikeKm: ['bike distance', 'distance à vélo', 'km'],
  ebikeMin: ['e-bike time', 'temps en vélo électrique', 'min'],
  bikeClimbM: ['climb by bike', 'dénivelé à vélo', 'm'],
  homeKm: ['distance from home', 'distance du domicile', 'km'],
  shiftGapMin: ['wait between first PT and shift start', 'écart entre premier TP et début du service', 'min'],
  segment: ['segment', 'segment'],
  siteId: ['site', 'site'],
  department: ['department', 'département'],
  grade: ['grade', 'classe'],
  seniorityYears: ['seniority', 'ancienneté', 'y'],
  contractPct: ['work rate', 'taux d’activité', '%'],
  onCall: ['on call', 'de piquet'],
  shiftWork: ['shift work', 'travail en horaires'],
  companyCar: ['company car', 'voiture de service'],
  reducedMobility: ['reduced mobility', 'mobilité réduite'],
  dependants: ['dependants', 'personnes à charge'],
  carpoolConfirmed: ['confirmed carpool', 'covoiturage confirmé'],
  businessCarUse: ['car needed for work', 'voiture nécessaire au travail'],
  hasPlate: ['a plate on file', 'une plaque enregistrée'],
  holdsPermit: ['holds a permit', 'a un macaron'],
  holdsPtSubsidy: ['holds the PT subsidy', 'a la subvention TP'],
  holdsBudget: ['holds the mobility budget', 'a le budget mobilité'],
};

const PERSONAL = new Set<RuleField>(Object.entries(RULE_FIELDS).filter(([, f]) => f === 'personal').map(([k]) => k as RuleField));

const fmt = (v: unknown, unit?: string) => (Array.isArray(v) ? v.join(', ') : `${v}${unit ? ` ${unit}` : ''}`);

export function localDescribe(c: Condition): Localized {
  if ('all' in c) {
    if (!c.all.length) return L('everyone', 'tout le monde');
    const parts = c.all.map(localDescribe);
    return L(parts.map((p) => p.en).join(' and '), parts.map((p) => p.fr).join(' et '));
  }
  if ('any' in c) {
    const parts = c.any.map(localDescribe);
    return L(parts.map((p) => p.en).join(' or '), parts.map((p) => p.fr).join(' ou '));
  }
  if ('not' in c) {
    const p = localDescribe(c.not);
    return L(`not (${p.en})`, `pas (${p.fr})`);
  }
  if (c.label) return c.label;
  const [en, fr, unit] = FIELD[c.field];
  const v = c.value;
  switch (c.op) {
    case 'lt': return L(`${en} under ${fmt(v, unit)}`, `${fr} inférieur à ${fmt(v, unit)}`);
    case 'lte': return L(`${en} at most ${fmt(v, unit)}`, `${fr} d’au plus ${fmt(v, unit)}`);
    case 'gt': return L(`${en} over ${fmt(v, unit)}`, `${fr} supérieur à ${fmt(v, unit)}`);
    case 'gte': return L(`${en} at least ${fmt(v, unit)}`, `${fr} d’au moins ${fmt(v, unit)}`);
    case 'eq': return L(`${en} is ${fmt(v)}`, `${fr} égal à ${fmt(v)}`);
    case 'neq': return L(`${en} is not ${fmt(v)}`, `${fr} différent de ${fmt(v)}`);
    case 'in': return L(`${en} is one of ${fmt(v)}`, `${fr} parmi ${fmt(v)}`);
    case 'notIn': return L(`${en} is not one of ${fmt(v)}`, `${fr} hors de ${fmt(v)}`);
    case 'between': {
      const [a, b] = v as [number, number];
      return L(`${en} between ${a} and ${fmt(b, unit)}`, `${fr} entre ${a} et ${fmt(b, unit)}`);
    }
    case 'isTrue': return L(en, fr);
    case 'isFalse': return L(`not ${en}`, `pas ${fr}`);
  }
}

export function localFieldValue(field: RuleField, s: RuleSubject): number | string | boolean | null {
  const r = s.commute;
  const e = s.employee;
  const active = s.grants.filter((g) => !g.endedOn);
  switch (field) {
    case 'carMin': return r?.modes.car?.minutes ?? null;
    case 'ptMin': return r?.modes.pt?.minutes ?? null;
    case 'ptCarRatio': return r?.ptCarRatio ?? null;
    case 'ptChanges': return r?.modes.pt?.changes ?? null;
    case 'parkRailExists': return r ? !!r.parkRail : null;
    case 'bikeKm': return r?.modes.bike?.km ?? null;
    case 'ebikeMin': return r?.modes.ebike?.minutes ?? null;
    case 'bikeClimbM': return r?.bikeClimbM ?? null;
    case 'homeKm': return r?.homeKm ?? null;
    case 'shiftGapMin':
      // A 15 min walk and margin from the stop to the desk (guess, as in the W0 fixtures).
      if (!r) return null;
      if (!e.workPattern.shiftId && !e.hr.shiftWork) return 0;
      return r.firstPtArrival ? toMin(r.firstPtArrival) - (toMin(e.workPattern.start) - 15) : 999;
    case 'segment': return r?.segment ?? null;
    case 'siteId': return e.siteId;
    case 'department': return e.department;
    case 'grade': return e.hr.grade;
    case 'seniorityYears': return e.hr.seniorityYears;
    case 'contractPct': return e.contractPct;
    case 'onCall': return e.hr.onCall;
    case 'shiftWork': return e.hr.shiftWork;
    case 'companyCar': return e.hr.companyCar;
    case 'reducedMobility': return !!e.declared.reducedMobility;
    case 'dependants': return e.declared.dependants ?? 0;
    case 'carpoolConfirmed': return !!e.declared.carpoolPartnerIds?.length;
    case 'businessCarUse': return !!e.declared.businessCarUse;
    case 'hasPlate': return !!e.declared.plates?.length;
    case 'holdsPermit': return active.some((g) => g.kind === 'permit' || g.kind === 'carpoolPermit');
    case 'holdsPtSubsidy': return active.some((g) => g.kind === 'subsidy' && g.offerId.startsWith('pt'));
    case 'holdsBudget': return active.some((g) => g.kind === 'budget');
  }
}

function test(rule: Rule, x: number | string | boolean | null): boolean {
  if (x === null) return false;
  const v = rule.value;
  switch (rule.op) {
    case 'lt': return (x as number) < (v as number);
    case 'lte': return (x as number) <= (v as number);
    case 'gt': return (x as number) > (v as number);
    case 'gte': return (x as number) >= (v as number);
    case 'eq': return x === v;
    case 'neq': return x !== v;
    case 'in': return (v as unknown[]).includes(x);
    case 'notIn': return !(v as unknown[]).includes(x);
    case 'between': return (x as number) >= (v as number[])[0]! && (x as number) <= (v as number[])[1]!;
    case 'isTrue': return x === true;
    case 'isFalse': return x === false;
  }
}

/**
 * A personal field counts only once checked: a declared value not checked yet makes the rule
 * fail for now and puts the field in `needsCheck`.
 */
export function localEvaluate(c: Condition | null, s: RuleSubject): RuleOutcome {
  if (!c) return { pass: true, failing: [], needsCheck: [] };
  if ('all' in c) {
    const xs = c.all.map((x) => localEvaluate(x, s));
    return { pass: xs.every((x) => x.pass), failing: xs.flatMap((x) => x.failing), needsCheck: [...new Set(xs.flatMap((x) => x.needsCheck))] };
  }
  if ('any' in c) {
    const xs = c.any.map((x) => localEvaluate(x, s));
    const pass = xs.some((x) => x.pass);
    const d = localDescribe(c);
    return { pass, failing: pass ? [] : [L(`None of: ${d.en}`, `Aucune de ces conditions : ${d.fr}`)], needsCheck: pass ? [] : [...new Set(xs.flatMap((x) => x.needsCheck))] };
  }
  if ('not' in c) {
    const x = localEvaluate(c.not, s);
    return { pass: !x.pass, failing: x.pass ? [localDescribe(c)] : [], needsCheck: x.needsCheck };
  }
  const value = localFieldValue(c.field, s);
  const unchecked = PERSONAL.has(c.field) && !!value && s.checked[c.field] === false;
  const pass = !unchecked && test(c, value);
  if (pass) return { pass, failing: [], needsCheck: [] };
  const d = localDescribe(c);
  const unit = FIELD[c.field][2];
  const yours = value === null || typeof value === 'boolean' ? null : fmt(value, unit);
  return {
    pass,
    failing: [unchecked ? L(`${d.en}: declared, not checked yet`, `${d.fr} : déclaré, pas encore vérifié`) : yours ? L(`${d.en} (yours: ${yours})`, `${d.fr} (vous : ${yours})`) : d],
    needsCheck: unchecked ? [c.field] : [],
  };
}
