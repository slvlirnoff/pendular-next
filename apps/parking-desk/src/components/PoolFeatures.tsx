/**
 * K4, A4: what a car park's spaces are (pool purpose and features: EV with kW, accessible,
 * motorbike, wide, covered), what happens to a feature's spaces when nobody with the need takes
 * them, and whether the whole pool lends its unheld spaces to the daily round (10 Dec).
 */
import { keptForSameDayOf, type SpaceFeature, type SpacePool, type UnusedGoesTo } from '@pareto/parking';
import { useI18n } from '@pareto/parking-ui';
import { POOL_COLOUR } from '../screens/ParkingSetup.js';
import {
  DEFAULT_UNUSED_GOES_TO,
  FEATURES,
  featureProblems,
  featuresOf,
  dailySwitchApplies,
  featureText,
  openToDailyOf,
  poolPurposeOf,
  PURPOSES,
  RULED_FEATURES,
  setFeature,
  UNUSED_CHOICES,
  unusedRules,
} from '../lib/spaces.js';

/**
 * On a car park card (N4a): one table of all its pools, swatch, spaces, purpose (one line), features,
 * where unused featured spaces go. It replaces the pill row, the "special spaces" chips and the legend.
 */
export function PoolFeatures({ pools }: { pools: SpacePool[] }) {
  const { t } = useI18n();
  if (!pools.length) return null;
  const anyUnused = pools.some((p) => unusedRules(p).length);
  return (
    <table className="pd-table dk-small dk-pooltable" style={{ fontSize: 12 }}>
      <thead>
        <tr>
          <th>{t('d.k4.pool')}</th>
          <th className="num">{t('d.b4.setup.spaces')}</th>
          <th>{t('d.k4.purpose')}</th>
          <th>{t('d.k4.features')}</th>
          {anyUnused ? <th>{t('d.k4.unused')}</th> : null}
        </tr>
      </thead>
      <tbody>
        {pools.map((p) => (
          <tr key={p.id}>
            <td style={{ whiteSpace: 'nowrap' }}>
              <span className="dk-swatch" style={{ background: POOL_COLOUR[p.category], marginRight: 6 }} />
              {t(`d.pool.${p.category}`)}
            </td>
            <td className="num">
              <b>{p.spaces}</b>
            </td>
            <td>
              {t(`d.k4.purpose.${poolPurposeOf(p)}`)}
              {dailyNote(p) ? <div className="pd-k">{t(dailyNote(p)!)}</div> : null}
            </td>
            <td>{featuresOf(p).length ? [...featuresOf(p)].sort((a, b) => FEATURES.indexOf(a.feature) - FEATURES.indexOf(b.feature)).map((f) => featureText(f, t)).join(' · ') : '–'}</td>
            {anyUnused ? (
              <td>
                {unusedRules(p)
                  .map((u) => `${t('d.k4.featureN', { feature: t(`d.k4.f.${u.feature}`), n: u.spaces })}: ${t(`d.k4.goes.${u.goesTo}`)}${u.isDefault ? ` (${t('d.k4.default')})` : ''}`)
                  .join(' · ') || '–'}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type PoolDraft = Omit<SpacePool, 'id' | 'carParkId'>;

/** The line under a pool's purpose when its daily-round setting is not what its purpose implies at a glance. */
function dailyNote(p: SpacePool): string | null {
  if (!dailySwitchApplies(p)) return null;
  const purpose = poolPurposeOf(p);
  const usual = purpose === 'yearly' || purpose === 'carpool' || purpose === 'visitor';
  const open = openToDailyOf(p);
  if (open && !usual) return 'd.k4.daily.on';
  if (!open && usual) return 'd.k4.daily.off';
  return null;
}

/** In the car park form, under a pool row: purpose, feature counts (kW for EV), restriction, unused rules. */
export function PoolFeaturesEditor({ pool, poolName, onChange }: { pool: PoolDraft; poolName: string; onChange(p: PoolDraft): void }) {
  const { t } = useI18n();
  const count = (f: SpaceFeature) => pool.features?.find((x) => x.feature === f)?.spaces ?? 0;
  const kw = pool.features?.find((x) => x.feature === 'ev')?.kw;
  const bad = new Set(featureProblems(pool));
  const purpose = poolPurposeOf({ ...pool, id: '', carParkId: '' });
  const setUnused = (f: SpaceFeature, v: UnusedGoesTo | '') => {
    const next = { ...(pool.unusedGoesTo ?? {}) };
    if (v === '') delete next[f];
    else next[f] = v;
    const { unusedGoesTo: _u, ...rest } = pool;
    onChange(Object.keys(next).length ? { ...rest, unusedGoesTo: next } : rest);
  };
  return (
    <fieldset className="dk-fieldset" style={{ flexBasis: '100%', background: 'var(--bg-alt)' }} aria-label={t('d.k4.featuresOf', { pool: poolName })}>
      <legend className="pd-k">{t('d.k4.featuresOf', { pool: poolName })}</legend>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="pd-k" style={{ minWidth: 120 }}>
          {t('d.k4.purpose')}
        </span>
        <select className="pd-select" value={purpose} onChange={(e) => onChange({ ...pool, purpose: e.target.value as PoolDraft['purpose'] })}>
          {PURPOSES.map((x) => (
            <option key={x} value={x}>
              {t(`d.k4.purpose.${x}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="dk-grid3">
        {FEATURES.map((f) => (
          <div key={f} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <span style={{ minWidth: 90 }}>{t(`d.k4.f.${f}`)}</span>
              <input
                className="dk-input dk-num"
                type="number"
                min={0}
                max={pool.spaces}
                aria-label={t('d.k4.featureSpaces', { feature: t(`d.k4.f.${f}`), pool: poolName })}
                aria-invalid={bad.has(f) || undefined}
                value={count(f)}
                onChange={(e) => {
                  const features = setFeature(pool.features, f, Number(e.target.value), kw);
                  const { features: _f, ...rest } = pool;
                  onChange(features ? { ...rest, features } : rest);
                }}
              />
            </label>
            {f === 'ev' && count('ev') > 0 ? (
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span className="pd-k" style={{ minWidth: 90 }}>
                  {t('d.k4.kw')}
                </span>
                <input className="dk-input dk-num" type="number" min={0} aria-label={t('d.k4.kwOf', { pool: poolName })} value={kw ?? ''} onChange={(e) => onChange({ ...pool, features: setFeature(pool.features, 'ev', count('ev'), Number(e.target.value)) })} />
              </label>
            ) : null}
            {RULED_FEATURES.includes(f) && count(f) > 0 && purpose !== 'fleet' ? (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <span className="pd-k">{t('d.k4.unusedShort', { n: count(f) })}</span>
                <select className="pd-select dk-small" style={{ width: '100%', minWidth: 0 }} aria-label={t('d.k4.unusedOf', { feature: t(`d.k4.f.${f}`), pool: poolName })} value={pool.unusedGoesTo?.[f] ?? ''} onChange={(e) => setUnused(f, e.target.value as UnusedGoesTo | '')}>
                  <option value="">{t('d.k4.defaultIs', { what: t(`d.k4.opt.${DEFAULT_UNUSED_GOES_TO[f]}`) })}</option>
                  {UNUSED_CHOICES.map((u) => (
                    <option key={u} value={u} title={t(`d.k4.goes.${u}`)}>
                      {t(`d.k4.opt.${u}`)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {bad.has(f) ? <span className="pd-error">{t('d.k4.err.featureOver', { feature: t(`d.k4.f.${f}`), n: count(f), spaces: pool.spaces })}</span> : null}
          </div>
        ))}
      </div>
      {dailySwitchApplies(pool) ? (
        <label style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
          <input
            type="checkbox"
            checked={openToDailyOf(pool)}
            onChange={(e) => {
              const { openToDaily: _o, ...rest } = pool;
              const usual = purpose === 'yearly' || purpose === 'carpool' || purpose === 'visitor';
              onChange(e.target.checked === usual ? rest : { ...rest, openToDaily: e.target.checked });
            }}
          />
          <span>
            {t('d.k4.dailyBox')}
            <span className="pd-k" style={{ display: 'block' }}>
              {t('d.k4.dailyHint')}
            </span>
          </span>
        </label>
      ) : null}
      {purpose === 'visitor' && openToDailyOf(pool) ? (
        <label className="dk-field">
          <span className="pd-k">{t('d.k4.keptForSameDay')}</span>
          <input
            className="dk-input"
            type="number"
            min={0}
            max={pool.spaces}
            value={keptForSameDayOf(pool)}
            onChange={(e) => {
              const n = Math.max(0, Math.min(pool.spaces, Math.round(Number(e.target.value) || 0)));
              const { keptForSameDay: _k, ...rest } = pool;
              onChange(n === Math.ceil(pool.spaces / 4) ? rest : { ...rest, keptForSameDay: n });
            }}
          />
        </label>
      ) : null}
    </fieldset>
  );
}
