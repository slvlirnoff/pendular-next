/**
 * The tier editor and the rules builder rendered to HTML (no browser): what the desk reads
 * before saving. Interaction is covered by the pure steps in rules.test.ts and tiers.test.ts.
 */
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { RoundPolicy, SpacePool } from '@pareto/parking';

beforeAll(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('location', { search: '?lang=en', hash: '' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('document', { documentElement: {} });
});

async function render(node: () => ReactNode): Promise<string> {
  const { I18nProvider } = await import('@pareto/parking-ui');
  const { DICTS } = await import('../src/i18n.js');
  return renderToStaticMarkup(h(I18nProvider, { dicts: DICTS, children: node() }));
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ');

describe('RulesBuilder', () => {
  it('shows each rule with its family, its sentence (as the tooltip) and how many pass', async () => {
    const { RulesBuilder } = await import('../src/components/RulesBuilder.js');
    const html = await render(() =>
      h(RulesBuilder, {
        value: { all: [{ any: [{ field: 'homeKm', op: 'gt', value: 3 }, { field: 'ptMin', op: 'gt', value: 25 }] }, { field: 'contractPct', op: 'gte', value: 40 }, { field: 'hasPlate', op: 'isTrue' }] },
        onChange: () => {},
        counts: [1071, 1150, null],
      }),
    );
    const s = text(html);
    expect(s).toContain('One of these:');
    // N4a: one line per rule; the sentence is the row's tooltip, not a second line repeating the menus.
    expect(html).toContain('title="home to site, straight line over 3 km"');
    expect(html).toContain('title="contract at least 40%"');
    expect(s).not.toContain('home to site, straight line over 3 km');
    expect(s).toMatch(/1.071 pass/);
    expect(s).toContain('declared');
    expect(s).toContain('Access');
    expect(s).toContain('Corporate');
    expect(s).toContain('Personal');
    expect(s).toContain('Add rule');
    expect(html.match(/class="dk-rule-row"/g)).toHaveLength(3);
  });

  it('reads as sentences only when read only, and says when there is no rule', async () => {
    const { RulesBuilder } = await import('../src/components/RulesBuilder.js');
    const ro = await render(() => h(RulesBuilder, { value: { field: 'ptCarRatio', op: 'gte', value: 1.3 }, onChange: () => {}, readOnly: true }));
    expect(ro).not.toContain('<select');
    expect(text(ro)).toContain('PT/car time ratio at least 1.3');
    const none = await render(() => h(RulesBuilder, { value: null, onChange: () => {} }));
    expect(text(none)).toContain('No rule: everyone is eligible.');
  });
});

describe('TierEditor', () => {
  const pools: SpacePool[] = [
    { id: 'gen', carParkId: 'g', category: 'yearly', spaces: 240 },
    { id: 'rm', carParkId: 'g', category: 'reducedMobility', spaces: 8 },
  ];
  const policy: RoundPolicy = {
    id: 'p',
    name: { fr: 'P' },
    tiers: [
      { id: 't1', name: { fr: 'Mobilité réduite', en: 'Reduced mobility' }, who: { field: 'reducedMobility', op: 'isTrue' }, rankedBy: [], poolIds: ['rm', 'gen'], ifNotGranted: 'nextTier', grantAll: true },
      { id: 't2', name: { fr: 'Pas de TP', en: 'No real PT alternative' }, who: { any: [{ field: 'ptCarRatio', op: 'gte', value: 2 }, { field: 'ptMin', op: 'gt', value: 60 }] }, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }, { field: 'seniorityYears', dir: 'desc' }], poolIds: ['gen'], ifNotGranted: 'waitlist' },
    ],
    waitlistRankedBy: [],
    renewalTier: false,
    departmentFloorPct: null,
    lotterySeed: 1,
  };
  const poolName = (id: string) => (id === 'gen' ? 'Yearly (240)' : 'Reduced mobility (8)');

  it('lists the tiers in order, each in plain sentences', async () => {
    const { TierEditor } = await import('../src/components/TierEditor.js');
    const html = await render(() => h(TierEditor, { policy, onChange: () => {}, pools, poolName }));
    const s = text(html);
    // Layout round 2: tiers are read blocks in order; fields open in the tier's Change panel.
    expect(html.indexOf('Reduced mobility')).toBeGreaterThan(-1);
    expect(html.indexOf('Reduced mobility')).toBeLessThan(html.indexOf('No real PT alternative'));
    expect(s).toContain('Who: PT/car time ratio at least 2 or PT door to door over 60 min.');
    expect(s).toContain('Ranked by PT/car time ratio, highest first; then seniority, highest first; then a logged lottery.');
    // K4: tiers draw by purpose; the older reduced-mobility pool is a feature of the yearly spaces (K1), so the accessible space comes from the assignment pass.
    expect(s).toContain('Takes spaces from yearly spaces, no cap.');
    expect(s).toContain('If not attributed: goes to the waitlist.');
    expect(s).toContain('Add tier');
  });

  it('has no controls when read only', async () => {
    const { TierEditor } = await import('../src/components/TierEditor.js');
    const html = await render(() => h(TierEditor, { policy, onChange: () => {}, pools, poolName, readOnly: true }));
    expect(html).not.toContain('<select');
    expect(html).not.toContain('<input');
    expect(text(html)).toContain('Everyone in it is attributed, not ranked.');
  });
});
