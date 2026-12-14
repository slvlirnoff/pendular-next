/** PF1: every text the process flows can draw has desk words in the four languages, with the same placeholders. */
import { describe, expect, it } from 'vitest';
import { companyConfigOf, processFlows, offerFlow, type AppealOutcome, type Flow, type FlowInput, type Offer, type ProcessKind } from '@pareto/parking';
import { loadFixtures } from '@pareto/parking/node';
import { placeholders } from '@pareto/parking-ui';
import { FLOWS } from '../src/i18n/flows.js';
import { wrap } from '../src/components/FlowDiagram.js';

const c = loadFixtures().company;
const config = companyConfigOf(c.company);
const base: FlowInput = { lang: 'en', offers: c.offers, groups: c.exclusivityGroups, policies: c.roundPolicies, config, sites: c.sites, carParks: c.carParks };
const PROCESSES: ProcessKind[] = ['instant', 'firstCome', 'tieredRound', 'deskReview'];
const OUTCOMES: AppealOutcome[] = ['reserveSpace', 'topOfWaitlist', 'grant', 'subsidy'];

function allFlows(): Flow[] {
  const out: Flow[] = [];
  out.push(...processFlows(base));
  out.push(...processFlows({ ...base, config: { ...config, tieBreak: 'seniority', surveyRequired: true, releaseCredit: { chf: 4, onlyWhenRebooked: true } }, modules: { parking: true, fleet: true, travelExpense: true, carpool: true } }));
  out.push(...processFlows({ ...base, policies: base.policies.map((p) => ({ ...p, tieBreak: 'seniority' as const })) }));
  for (const o of c.offers) {
    for (const process of PROCESSES) out.push(offerFlow({ ...o, process } as Offer, base));
    for (const onUphold of OUTCOMES) out.push(offerFlow({ ...o, appeal: { allowed: true, onUphold, withinDays: 10 } } as Offer, base));
    out.push(offerFlow({ ...o, requiresSurvey: true, proofTiming: 'before' } as Offer, base));
  }
  return out;
}

describe('process flow words', () => {
  const refs = allFlows().flatMap((f) => [f.title, ...f.nodes.map((n) => n.text), ...f.edges.flatMap((e) => (e.label ? [e.label] : [])), ...f.settings.flatMap((s) => [s.label, s.value])]);
  it('every key drawn is in the four languages with the placeholders of its params', () => {
    const missing = new Set<string>();
    for (const r of refs) {
      for (const lang of ['fr', 'en', 'de', 'it'] as const) {
        const s = FLOWS[lang]?.[r.key];
        if (s === undefined) {
          missing.add(`${lang} ${r.key}`);
          continue;
        }
        for (const p of placeholders(s)) expect(r.params ?? {}, `${lang} ${r.key} {${p}}`).toHaveProperty(p);
      }
    }
    expect([...missing]).toEqual([]);
  });
  it('the four languages have the same keys and placeholders', () => {
    const en = FLOWS.en!;
    for (const lang of ['fr', 'de', 'it'] as const) {
      expect(Object.keys(FLOWS[lang]!).sort()).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) expect(placeholders(FLOWS[lang]![k]!), `${lang} ${k}`).toEqual(placeholders(en[k]!));
    }
  });
  it('wraps box texts to the width, at most four lines', () => {
    expect(wrap('Waits for its round at the site', 12)).toEqual(['Waits for', 'its round at', 'the site']);
    expect(wrap('a b c d e f g h i j', 3, 2)).toEqual(['a b', 'c …']);
  });
});
