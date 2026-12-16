import type { Condition, PoolPurpose, RankKey, RoundPolicy, SavedRule, SpacePool, Tier } from '@pareto/parking';
import { DAILY_PURPOSES, purposesOf, ROUND_PURPOSES, togglePurpose } from '../lib/spaces.js';
import type { EligibilityCount } from '@pareto/parking/contract';
import { useState } from 'react';
import { FormActions, href, Notice, Panel, RowMenu, useI18n } from '@pareto/parking-ui';
import { fmtNum } from '../lib/format.js';
import { FIELDS_BY_FAMILY, FIELD_META, fieldLabel, ruleWords } from '../lib/rules.js';
import { addTier, moveTier, newTier, removeTier, replaceTier, setCap, setRank, shadowWords, tierSentences, updateTier } from '../lib/tiers.js';
import { RulesBuilder, type EnumOptions } from './RulesBuilder.js';

const RANK_FIELDS = ['requestedAt', 'score', ...FIELDS_BY_FAMILY.flatMap((g) => g.fields).filter((f) => FIELD_META[f].kind === 'number')] as RankKey['field'][];

/**
 * The tier policy of a round, edited in plain sentences: tiers in order, each with who is in it,
 * how it ranks, its cap, the pools it takes from and what happens when not granted. Saving and
 * simulating are the round screen's buttons; this only edits the policy it is given.
 */
export function TierEditor({
  policy,
  onChange,
  pools,
  poolName,
  enums,
  readOnly,
  counts = [],
  savedRules = [],
  savedRuleCounts = {},
  generalPurpose = 'yearly',
  startOpen,
}: {
  /** The tier whose Change panel starts open (tests, deep links). */
  startOpen?: number;
  /** K4: what the round hands out when a tier names nothing (yearly, or occasional for a daily round). */
  generalPurpose?: PoolPurpose;
  /** Rules saved from Insights ("Save as a rule"), offered as a ready-made "who". */
  savedRules?: SavedRule[];
  /** Live "n people match" per saved rule id (R5). */
  savedRuleCounts?: Record<string, number | null>;
  /** Per tier: how many employees pass its rules, and each rule (the round screen asks the API). */
  counts?: (EligibilityCount | null)[];
  policy: RoundPolicy;
  onChange(p: RoundPolicy): void;
  pools: SpacePool[];
  poolName(id: string): string;
  enums?: EnumOptions;
  readOnly?: boolean;
}) {
  const { t, l, lang } = useI18n();
  const w = ruleWords(lang);
  const general = pools.find((p) => p.category === 'yearly') ?? pools[0];
  // Daily policies (11 Dec): the round takes only what each tier ticks, released spaces included.
  const daily = generalPurpose === 'occasional';
  const purposes = (tier: Tier) => purposesOf(tier, generalPurpose, pools).filter((x): x is PoolPurpose => x !== 'released');
  const purposeWords = (tier: Tier) => purposesOf(tier, generalPurpose, pools).map((x) => t(`d.k4.draws.${x}`));
  // Purposes the round's car parks have spaces for, in a fixed order.
  const offered = daily
    ? DAILY_PURPOSES.filter((x) => x === generalPurpose || pools.some((p) => (p.purpose ?? p.category) === x && (x === 'reserve' ? p.openToDaily === true : x !== 'visitor' || p.openToDaily !== false)))
    : ROUND_PURPOSES.filter((x) => x === generalPurpose || pools.some((p) => (p.purpose ?? p.category) === x));
  const rankLabel = (f: RankKey['field']) => (f === 'requestedAt' ? w.rank.requestedAt : f === 'score' ? w.rank.score : fieldLabel(f, lang));
  // Layout round 2 (M2, option A, Cyprien 11 Dec): each tier reads as a block with all its settings in
  // words and its count; ↑ ↓ move it at once; Change opens the tier in a side panel; ⋯ duplicates or
  // removes. The changes stay a draft until the screen's Save (or the round's Simulate / Save).
  const [open, setOpen] = useState<{ i: number; before: RoundPolicy } | null>(startOpen !== undefined && !readOnly ? { i: startOpen, before: policy } : null);
  const openTier = open ? policy.tiers[open.i] : undefined;
  const tierForm = (tier: Tier, i: number) => {
    const set = (patch: Partial<Tier>) => onChange(updateTier(policy, i, patch));
    const capKind = tier.cap?.spaces !== undefined ? 'spaces' : tier.cap?.crews !== undefined ? 'crews' : tier.cap?.pct !== undefined ? 'pct' : 'none';
    const capN = tier.cap?.spaces ?? tier.cap?.crews ?? tier.cap?.pct ?? 0;
    return (
      <>
        <label className="dk-field">
          <span className="pd-k">{t('d.tiers.name')}</span>
          <input className="dk-input" value={tier.name[lang] ?? tier.name.fr} onChange={(e) => set({ name: { ...tier.name, [lang]: e.target.value, fr: lang === 'fr' || !tier.name.fr ? e.target.value : tier.name.fr } })} />
        </label>
        {counts[i] ? <span className="pd-k pd-strong">{t('d.tiers.passAll', { n: fmtNum(counts[i]!.eligible, lang), of: fmtNum(counts[i]!.employees, lang) })}</span> : null}
              <div className="dk-form">
          <span className="pd-k">{t('d.tiers.who')}</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <RulesBuilder value={tier.who} onChange={(c) => set({ who: c ?? { all: [] } })} enums={enums} label={t('d.tiers.who')} {...(counts[i] ? { counts: counts[i]!.perRule } : {})} />
            {savedRules.length ? (
              <select
                className="pd-select"
                style={{ alignSelf: 'flex-start' }}
                aria-label={t('d.tiers.savedRule')}
                value=""
                onChange={(e) => {
                  const r = savedRules.find((x) => x.id === e.target.value);
                  if (r) set({ who: withRule(tier.who, r.condition) });
                }}
              >
                <option value="">{t('d.tiers.savedRule')}</option>
                {savedRules.map((r) => {
                  const n = savedRuleCounts[r.id];
                  return (
                    <option key={r.id} value={r.id}>
                      {typeof n === 'number' ? t('d.tiers.savedRuleN', { name: l(r.name), n: fmtNum(n, lang) }) : l(r.name)}
                    </option>
                  );
                })}
              </select>
            ) : (
              <span className="pd-k">
                {t('d.tiers.noSavedRule')} <a href={href('insights')}>{t('d.tiers.toInsights')}</a>
              </span>
            )}
          </div>

          <span className="pd-k">{t('d.tiers.ranked')}</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={!!tier.grantAll} onChange={(e) => set({ grantAll: e.target.checked || undefined })} />
              {t('d.tiers.grantAll')}
            </label>
            {tier.grantAll
              ? null
              : [...tier.rankedBy, null].map((k, j) => (
                  <span key={j} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="pd-k" style={{ width: 40 }}>{j === 0 ? '' : w.rank.then}</span>
                    <select
                      className="pd-select"
                      aria-label={t('d.tiers.rankKey', { n: j + 1 })}
                      value={k?.field ?? ''}
                      onChange={(e) => set({ rankedBy: setRank(tier.rankedBy, j, e.target.value ? { field: e.target.value as RankKey['field'], dir: k?.dir ?? 'desc' } : null) })}
                    >
                      <option value="">{j === 0 ? t('d.tiers.pick') : t('d.tiers.noMore')}</option>
                      {RANK_FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {rankLabel(f)}
                        </option>
                      ))}
                    </select>
                    {k ? (
                      <select className="pd-select" aria-label={t('d.tiers.dir')} value={k.dir} onChange={(e) => set({ rankedBy: setRank(tier.rankedBy, j, { ...k, dir: e.target.value as RankKey['dir'] }) })}>
                        <option value="desc">{w.rank.desc}</option>
                        <option value="asc">{w.rank.asc}</option>
                      </select>
                    ) : null}
                  </span>
                ))}
            {tier.grantAll ? null : <span className="pd-k">{w.rank.lottery}</span>}
          </div>

          <span className="pd-k">{t('d.tiers.cap')}</span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <select className="pd-select" aria-label={t('d.tiers.cap')} value={capKind} onChange={(e) => onChange(replaceTier(policy, i, setCap(tier, e.target.value as 'none', capN || 10)))}>
              <option value="none">{t('d.tiers.capNone')}</option>
              <option value="spaces">{t('d.tiers.capSpaces')}</option>
              <option value="crews">{t('d.tiers.capCrews')}</option>
              <option value="pct">{t('d.tiers.capPct')}</option>
            </select>
            {capKind === 'none' ? null : <input className="dk-input dk-num" type="number" min={0} aria-label={t('d.tiers.capN')} value={capN} onChange={(e) => onChange(replaceTier(policy, i, setCap(tier, capKind, Number(e.target.value))))} />}
          </span>

          <span className="pd-k">{t('d.tiers.pools')}</span>
          <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {[...offered, ...(daily ? (['released'] as const) : [])].map((x) => {
              const cur = purposes(tier);
              const at = x === 'released' ? -1 : cur.indexOf(x);
              // Released spaces (daily, 11 Dec): a switch of their own, always drawn last.
              const toggle = (on: boolean) => {
                if (x !== 'released') return set({ poolPurposes: togglePurpose(cur, x, on) });
                const { releasedSpaces: _r, ...rest } = tier;
                onChange(replaceTier(policy, i, on ? { ...rest, releasedSpaces: true } : rest));
              };
              return (
                <label key={x} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <input type="checkbox" checked={x === 'released' ? !!tier.releasedSpaces : at >= 0} onChange={(e) => toggle(e.target.checked)} />
                  {at >= 0 && cur.length > 1 ? <span className="dk-num-badge" style={{ width: 18, height: 18, fontSize: 11 }}>{at + 1}</span> : null}
                  {t(`d.k4.draws.${x}`)}
                </label>
              );
            })}
            <span className="pd-k" style={{ flexBasis: '100%' }}>
              {t(daily ? 'd.k4.drawsHintDaily' : 'd.k4.drawsHint')}
            </span>
          </span>

          <span className="pd-k">{t('d.tiers.ifNot')}</span>
          <select className="pd-select" aria-label={t('d.tiers.ifNot')} value={tier.ifNotGranted} onChange={(e) => set({ ifNotGranted: e.target.value as Tier['ifNotGranted'] })}>
            <option value="nextTier">{t('d.tiers.next')}</option>
            <option value="waitlist">{t('d.tiers.wait')}</option>
          </select>
        </div>
      </>
    );
  };
  return (
    <div className="pd-stack">
      {policy.tiers.map((tier, i) => (
        <section key={tier.id} className="pd-card dk-tier" aria-label={t('d.tiers.tierN', { n: i + 1 })} data-testid="tier-block">
          <div className="pd-row">
            <span className="dk-num-badge">{i + 1}</span>
            <b className="dk-tier-name">{l(tier.name)}</b>
            {counts[i] ? (
              <span className="pd-k pd-strong" title={t('d.tiers.passTitle')}>
                {t('d.tiers.passAll', { n: fmtNum(counts[i]!.eligible, lang), of: fmtNum(counts[i]!.employees, lang) })}
              </span>
            ) : null}
            {readOnly ? null : (
              <span className="pd-row dk-tier-actions">
                <button type="button" className="pd-btn pd-btn-s" aria-label={t('d.tiers.up')} title={t('d.tiers.up')} disabled={i === 0} onClick={() => onChange(moveTier(policy, i, -1))}>
                  ↑
                </button>
                <button type="button" className="pd-btn pd-btn-s" aria-label={t('d.tiers.down')} title={t('d.tiers.down')} disabled={i === policy.tiers.length - 1} onClick={() => onChange(moveTier(policy, i, 1))}>
                  ↓
                </button>
                <button type="button" className="pd-btn pd-btn-s" onClick={() => setOpen({ i, before: policy })} data-testid="tier-change">
                  {t('d.lay.change')}
                </button>
                <RowMenu
                  label={t('d.lay.more')}
                  actions={[
                    { label: t('d.tiers.duplicate'), onClick: () => onChange(addTier(policy, { ...tier, id: `${tier.id}-${policy.tiers.length + 1}`, name: Object.fromEntries(Object.entries(tier.name).map(([k, v]) => [k, v ? t('d.b2.pol.copyName', { name: v }) : v])) as Tier['name'] })) },
                    { label: t('d.tiers.remove'), danger: true, onClick: () => onChange(removeTier(policy, i)) },
                  ]}
                />
              </span>
            )}
          </div>
          <ul className="dk-sentences">
            {tierSentences(tier, lang, poolName, undefined, purposeWords).map((x, j) => (
              <li key={j}>{x}</li>
            ))}
          </ul>
          {shadowWords(policy, i, l, t) ? <Notice tone="warn">{shadowWords(policy, i, l, t)}</Notice> : null}
        </section>
      ))}
      {open && openTier ? (
        <Panel
          title={t('d.tiers.changeN', { n: open.i + 1 })}
          sub={l(openTier.name)}
          onClose={() => (onChange(open.before), setOpen(null))}
          testId="tier-panel"
          footer={
            <FormActions onCancel={() => (onChange(open.before), setOpen(null))} cancelLabel={t('d.p2.cancel')} note={t('d.tiers.draftNote')}>
              <button type="button" className="pd-btn pri" onClick={() => setOpen(null)} data-testid="tier-keep">
                {t('d.of.keep')}
              </button>
            </FormActions>
          }
        >
          <div className="dk-tier dk-tier-panel pd-stack">{tierForm(openTier, open.i)}</div>
        </Panel>
      ) : null}
      {readOnly ? null : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="pd-btn pd-btn-s"
            onClick={() => {
              setOpen({ i: policy.tiers.length, before: policy });
              onChange(addTier(policy, newTier(policy, t('d.tiers.newName'), general?.id, generalPurpose)));
            }}
          >
            {t('d.tiers.add')}
          </button>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={policy.renewalTier} onChange={(e) => onChange({ ...policy, renewalTier: e.target.checked })} />
            {t('d.tiers.renewal')}
          </label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={policy.departmentFloorPct !== null} onChange={(e) => onChange({ ...policy, departmentFloorPct: e.target.checked ? 5 : null })} />
            {t('d.tiers.floor')}
            {policy.departmentFloorPct !== null ? (
              <input className="dk-input dk-num" type="number" min={0} max={100} aria-label={t('d.tiers.floorPct')} value={policy.departmentFloorPct} onChange={(e) => onChange({ ...policy, departmentFloorPct: Number(e.target.value) })} />
            ) : null}
          </label>
        </div>
      )}
    </div>
  );
}


/** A tier's "who" with one more rule that must also hold. */
export function withRule(who: Condition, rule: Condition): Condition {
  const rows = 'all' in who ? who.all : [who];
  return { all: [...rows, ...('all' in rule ? rule.all : [rule])] };
}
