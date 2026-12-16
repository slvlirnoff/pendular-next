/**
 * PF0 (process flows, Cyprien 11 Dec): the flows drawn from the demo company say what the engine
 * does. One check per drawn rule; every edge joins two nodes; no two nodes share a cell.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '../src/node/loadFixtures.js';
import { processFlows, offerFlow, policyFlow, type Flow, type FlowInput } from '../src/flows.js';
import { appealDaysOf, companyConfigOf, quotaRuleOf } from '../src/config.js';
import { routeOf } from '../src/engine/routing.js';

const fx = loadFixtures();
const c = fx.company;
const config = companyConfigOf(c.company);
const input: FlowInput = { lang: 'en', offers: c.offers, groups: c.exclusivityGroups, policies: c.roundPolicies, config, sites: c.sites, carParks: c.carParks };
const flows = processFlows(input);
const byId = new Map(flows.map((f) => [f.id, f]));
const keys = (f: Flow) => [f.title, ...f.nodes.map((n) => n.text), ...f.edges.flatMap((e) => (e.label ? [e.label] : [])), ...f.settings.flatMap((s) => [s.label, s.value])].map((t) => t.key);

describe('process flows from the demo company', () => {
  it('draws every active offer and every policy an offer uses', () => {
    for (const o of c.offers.filter((x) => x.active)) expect(byId.has(`offer-${o.id}`), o.id).toBe(true);
    expect(flows.filter((f) => f.group === 'rounds').length).toBeGreaterThanOrEqual(3);
  });

  it('every edge joins two nodes, no two nodes share a cell, every text has a flow key and an English fallback', () => {
    for (const f of flows) {
      const ids = new Set(f.nodes.map((n) => n.id));
      expect(ids.size, f.id).toBe(f.nodes.length);
      for (const e of f.edges) expect(ids.has(e.from) && ids.has(e.to), `${f.id} ${e.from}->${e.to}`).toBe(true);
      const cells = new Set<string>();
      for (const n of f.nodes) for (let i = 0; i < (n.w ?? 1); i++) {
        const k = `${n.c + i},${n.r}`;
        expect(cells.has(k), `${f.id} ${n.id} at ${k}`).toBe(false);
        cells.add(k);
      }
      for (const k of keys(f)) expect(k.startsWith('flow.'), `${f.id} ${k}`).toBe(true);
      for (const n of f.nodes) expect(n.text.fallback, `${f.id} ${n.id}`).not.toMatch(/\{\w+\}/);
    }
  });

  it('an appeal upheld before the round runs goes back in the round (Cyprien 11 Dec)', () => {
    const ap = byId.get('appeal')!;
    expect(ap.nodes.find((n) => n.id === 'ro')!.text.key).toBe('flow.ap.backInRound');
    expect(ap.edges.some((x) => x.from === 'd' && x.to === 'ro')).toBe(true);
  });

  it('each offer takes the path routeOf gives it', () => {
    const node = (id: string, n: string) => byId.get(`offer-${id}`)!.nodes.some((x) => x.id === n);
    const path: Record<string, string> = { round: 'tiers', partners: 'wait', firstCome: 'free', instant: 'ok', instantSpotCheck: 'spot', deskChecksFirst: 'chk', deskReview: 'desk' };
    for (const o of c.offers.filter((x) => x.active)) {
      const r = routeOf(o);
      const day = o.type === 'occasional' || o.type === 'visitor' || o.type === 'motorbike';
      expect(node(o.id, r === 'round' && day ? 'before' : path[r]!), `${o.id} ${r}`).toBe(true);
    }
  });

  it('the appeal node carries the offer’s window (Q3), and only appealable offers have one', () => {
    for (const o of c.offers.filter((x) => x.active)) {
      const a = byId.get(`offer-${o.id}`)!.nodes.find((n) => n.id === 'appeal');
      if (a) expect(a.text.params?.days, o.id).toBe(appealDaysOf(o));
    }
    expect(byId.get('offer-occasional')!.nodes.some((n) => n.id === 'appeal')).toBe(false);
    expect(byId.get('offer-yearly-permit-lhq')!.nodes.find((n) => n.id === 'appeal')!.text.params?.days).toBe(14);
  });

  it('the quota check shows the offer’s quota rule', () => {
    const occ = c.offers.find((o) => o.id === 'occasional')!;
    const q = byId.get('offer-occasional')!.nodes.find((n) => n.id === 'quota');
    expect(q?.text.params?.n).toBe(quotaRuleOf(occ, config).perMonth);
  });

  it('medical parking (Q6): desk review, the longest stay, the extension', () => {
    const f = byId.get('offer-temporary-medical')!;
    expect(f.nodes.find((n) => n.id === 'stay')!.text.params?.n).toBe(90);
    expect(f.nodes.some((n) => n.id === 'ext')).toBe(true);
  });

  it('yearly policies (Q5): only reduced mobility is drawn as attributed over capacity', () => {
    for (const p of c.roundPolicies.filter((x) => x.id.startsWith('policy-yearly'))) {
      const f = policyFlow(p, input);
      const over = f.nodes.filter((n) => /^t\d+$/.test(n.id) && n.kind === 'ok');
      expect(over.length, p.id).toBe(p.tiers.filter((t) => t.grantAll).length);
      expect(over.length).toBe(1);
    }
  });

  it('a setting changed in the configuration changes the drawing', () => {
    const f = processFlows({ ...input, config: { ...config, acceptWithinDays: 3, releaseCredit: { chf: 6, onlyWhenRebooked: true } } });
    expect(f.find((x) => x.id === 'deskOffer')!.nodes.find((n) => n.id === 'a')!.text.params?.n).toBe(3);
    expect(f.find((x) => x.id === 'release')!.nodes.find((n) => n.id === 'cr')!.text.key).toBe('flow.rel.creditRebooked');
    const o = c.offers.find((x) => x.id === 'yearly-permit-lhq')!;
    expect(offerFlow({ ...o, appeal: { allowed: true, onUphold: 'topOfWaitlist', withinDays: 30 } }, input).nodes.find((n) => n.id === 'appeal')!.text).toMatchObject({ key: 'flow.o.appeal.topOfWaitlist', params: { days: 30 } });
  });
});

