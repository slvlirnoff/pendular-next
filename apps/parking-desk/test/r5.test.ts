/** R5 (fix plan 2): desk gaps from usability run 2. */
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { RoundPolicy, SpacePool } from '@pareto/parking';
import { translator } from '@pareto/parking-ui';
import { R5 } from '../src/i18n/r5.js';
import { DICTS } from '../src/i18n.js';
import { appealSentence, CONFIRM_ACTIONS, needsConfirm } from '../src/lib/task.js';
import { isEveryone, shadowedBy, shadowWords } from '../src/lib/tiers.js';

beforeAll(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('location', { search: '?lang=en', hash: '' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('document', { documentElement: {} });
});

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');

const tier = (id: string, who: RoundPolicy['tiers'][number]['who'], more: Partial<RoundPolicy['tiers'][number]> = {}): RoundPolicy['tiers'][number] => ({ id, name: { fr: id, en: id }, who, rankedBy: [], poolIds: ['gen'], ifNotGranted: 'nextTier', ...more });
const policy = (tiers: RoundPolicy['tiers']): RoundPolicy => ({ id: 'p', name: { fr: 'P' }, tiers, waitlistRankedBy: [], renewalTier: false, departmentFloorPct: null, lotterySeed: 1 });
const shifts = { field: 'reducedMobility', op: 'isTrue' } as const;

describe('R5 words', () => {
  it('has every key in the four languages, with the same placeholders', () => {
    const en = Object.keys(R5.en!).sort();
    for (const l of ['fr', 'de', 'it'] as const) {
      expect(Object.keys(R5[l]!).sort()).toEqual(en);
      for (const k of en) expect(params(R5[l]![k]!), `${l} ${k}`).toEqual(params(R5.en![k]!));
    }
  });
  it('has a question and a yes for each decision that asks for a confirm', () => {
    for (const l of ['fr', 'en', 'de', 'it'] as const) {
      const t = translator(l, DICTS);
      for (const a of CONFIRM_ACTIONS) {
        expect(t(`d.confirm.${a}`, { name: 'Léa' })).toContain('Léa');
        expect(t(`d.confirm.${a}.yes`)).not.toBe(`d.confirm.${a}.yes`);
      }
    }
  });
});

describe('appeal decisions need a confirm (A1-09)', () => {
  it('both uphold and reject, nothing else', () => {
    expect(needsConfirm('rejectAppeal')).toBe(true);
    expect(needsConfirm('upholdAppeal')).toBe(true);
    expect(needsConfirm('grant')).toBe(false);
    expect(needsConfirm('refuse')).toBe(false);
  });
  it('shows the sentence the API writes (R3 DECIDED words)', () => {
    const request = { decision: { sentence: { fr: 'Liste d’attente', en: 'On the waitlist.' } } } as any;
    const permit = { type: 'yearlyPermit' } as any;
    expect(appealSentence('rejectAppeal', { request, offer: permit }, 3, 'Garage').en).toBe('On the waitlist.');
    expect(appealSentence('upholdAppeal', { request, offer: permit }, 3, 'Lausanne HQ garage').en).toBe('Granted on appeal: a reserve space at Lausanne HQ garage.');
    expect(appealSentence('upholdAppeal', { request, offer: permit }, 0, 'Lausanne HQ garage').en).toMatch(/first on the waitlist/);
    expect(appealSentence('upholdAppeal', { request, offer: { type: 'ptSubsidy' } as any }, 0).en).toBe('Appeal upheld: the subsidy is granted.');
    // C2: the offer says what upholding gives.
    expect(appealSentence('upholdAppeal', { request, offer: { type: 'occasional', appeal: { allowed: true, onUphold: 'grant' } } as any }, 0).en).toBe('Granted on appeal.');
    expect(appealSentence('upholdAppeal', { request, offer: { ...permit, appeal: { allowed: true, onUphold: 'topOfWaitlist' } } }, 3, 'Lausanne HQ garage').en).toBe('Appeal upheld: you are first on the waitlist.');
  });
});

describe('a tier after "Everyone" (B3-04)', () => {
  it('knows an empty rule is everyone', () => {
    expect(isEveryone({ all: [] })).toBe(true);
    expect(isEveryone({ all: [{ all: [] }] })).toBe(true);
    expect(isEveryone({ all: [shifts] })).toBe(false);
    expect(isEveryone(shifts)).toBe(false);
  });
  it('says nobody reaches it when the everyone tier sends the rest to the waitlist or grants all', () => {
    const p = policy([tier('rm', shifts), tier('all', { all: [] }, { ifNotGranted: 'waitlist' }), tier('late', shifts)]);
    expect(shadowedBy(p, 0)).toBeNull();
    expect(shadowedBy(p, 1)).toBeNull();
    expect(shadowedBy(p, 2)).toEqual({ index: 1, nobody: true });
    const t = translator('en', DICTS);
    expect(shadowWords(p, 2, (x) => x.en ?? x.fr, t)).toBe('Nobody reaches this tier: tier 2 “all” takes everyone before it. Move this tier up or add a rule to tier 2.');
    expect(shadowedBy(policy([tier('all', { all: [] }, { grantAll: true }), tier('x', shifts)]), 1)!.nobody).toBe(true);
  });
  it('says only the people left over reach it when the everyone tier falls through', () => {
    const p = policy([tier('all', { all: [] }), tier('late', shifts)]);
    expect(shadowedBy(p, 1)).toEqual({ index: 0, nobody: false });
    expect(shadowWords(p, 1, (x) => x.en ?? x.fr, translator('en', DICTS))).toMatch(/^Only the people tier 1 “all” did not place/);
    expect(shadowWords(p, 5, (x) => x.en ?? x.fr, translator('en', DICTS))).toBeNull();
  });
});

async function render(node: () => ReactNode): Promise<string> {
  const { I18nProvider } = await import('@pareto/parking-ui');
  return renderToStaticMarkup(h(I18nProvider, { dicts: DICTS, children: node() }));
}

describe('TierEditor (R5)', () => {
  const pools: SpacePool[] = [{ id: 'gen', carParkId: 'g', category: 'yearly', spaces: 240 }];
  const poolName = () => 'Yearly (240)';
  const p = policy([tier('all', { all: [] }, { ifNotGranted: 'waitlist' }), tier('shift', shifts)]);

  it('offers the saved rules with their live count, and warns on the tier after Everyone', async () => {
    const { TierEditor } = await import('../src/components/TierEditor.js');
    const savedRules = [{ id: 'rule-1', name: { fr: 'Sans TP utile', en: 'No useful PT' }, condition: shifts }];
    const s = text(await render(() => h(TierEditor, { policy: p, onChange: () => {}, pools, poolName, savedRules, savedRuleCounts: { 'rule-1': 49 } })));
    expect(s).toContain('No useful PT · 49 people');
    expect(s).toContain('Nobody reaches this tier: tier 1 “all” takes everyone before it.');
    expect(s.match(/Nobody reaches this tier/g)).toHaveLength(1);
  });

  it('says where saved rules come from when there is none yet', async () => {
    const { TierEditor } = await import('../src/components/TierEditor.js');
    const s = text(await render(() => h(TierEditor, { policy: p, onChange: () => {}, pools, poolName })));
    expect(s).toContain('No saved rule yet: in Insights, pick a finder and “Save as a rule”.');
    expect(s).toContain('Open Insights');
  });
});

describe('gate list days (A10-02)', () => {
  it('today and the next 7 days', async () => {
    const { gateDays } = await import('../src/reports/Occupancy.js');
    expect(gateDays('2026-12-09')).toEqual(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']);
  });
});
