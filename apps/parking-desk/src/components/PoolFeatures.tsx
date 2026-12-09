/**
 * K4, A4: what a car park's spaces are (pool purpose and features: EV with kW, accessible,
 * motorbike, wide, covered), who may use a pool, and where its unused featured spaces go.
 */
import type { SpaceFeature, SpacePool, UnusedGoesTo } from '@pareto/parking';
import { useI18n } from '@pareto/parking-ui';
import { POOL_COLOUR } from '../screens/ParkingSetup.js';
import {
  carParkFeatures,
  DEFAULT_UNUSED_GOES_TO,
  FEATURES,
  featureProblems,
  featuresOf,
  featureText,
  isReducedMobilityOnly,
  poolPurposeOf,
  PURPOSES,
  REDUCED_MOBILITY,
  RULED_FEATURES,
  setFeature,
  UNUSED_CHOICES,
  unusedRules,
} from '../lib/spaces.js';

/** On a car park card: "Featured spaces: Accessible 8 · EV 18 (22/11 kW) · …", then per pool its purpose, features and rules. */
export function PoolFeatures({ pools }: { pools: SpacePool[] }) {
  const { t } = useI18n();
  const all = carParkFeatures(pools).filter((f) => f.feature !== 'covered');
  const withDetail = pools.filter((p) => featuresOf(p).length || p.restrictedTo || p.unusedGoesTo);
  if (!all.length && !withDetail.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} aria-label={t('d.k4.featuresTitle')}>
      {all.length ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span className="pd-k">{t('d.k4.featuresTitle')}</span>
          {all.map((f) => (
            <span key={f.feature} className="pd-pill" style={{ background: 'var(--bg-alt)', color: 'var(--text)' }}>
              {f.feature === 'ev' && f.kw.length ? t('d.k4.featureKw', { feature: t('d.k4.f.ev'), n: f.spaces, kw: f.kw.join('/') }) : t('d.k4.featureN', { feature: t(`d.k4.f.${f.feature}`), n: f.spaces })}
            </span>
          ))}
        </div>
      ) : null}
      <table className="pd-table dk-small" style={{ fontSize: 12 }}>
        <thead>
          <tr>
            <th>{t('d.k4.pool')}</th>
            <th>{t('d.k4.purpose')}</th>
            <th>{t('d.k4.features')}</th>
            <th>{t('d.k4.unused')}</th>
          </tr>
        </thead>
        <tbody>
          {withDetail.map((p) => (
            <tr key={p.id}>
              <td style={{ whiteSpace: 'nowrap' }}>
                <span className="dk-swatch" style={{ background: POOL_COLOUR[p.category], marginRight: 6 }} />
                {t(`d.pool.${p.category}`)} <b>{p.spaces}</b>
              </td>
              <td>
                {t(`d.k4.purpose.${poolPurposeOf(p)}`)}
                {isReducedMobilityOnly(p.restrictedTo) ? <div className="pd-k">{t('d.k4.onlyRm')}</div> : p.restrictedTo ? <div className="pd-k">{t('d.k4.restricted')}</div> : null}
              </td>
              <td style={{ minWidth: 170 }}>
                {featuresOf(p).length
                  ? featuresOf(p).map((f) => (
                      <div key={f.feature} style={{ whiteSpace: 'nowrap' }}>
                        {featureText(f, t)}
                      </div>
                    ))
                  : '–'}
              </td>
              <td>
                {unusedRules(p)
                  .map((u) => `${t(`d.k4.f.${u.feature}`)}: ${t(`d.k4.goes.${u.goesTo}`)}${u.isDefault ? ` (${t('d.k4.default')})` : ''}`)
                  .join(' · ') || '–'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type PoolDraft = Omit<SpacePool, 'id' | 'carParkId'>;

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
            {RULED_FEATURES.includes(f) && count(f) > 0 ? (
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span className="pd-k" style={{ minWidth: 90 }}>
                  {t('d.k4.unusedShort')}
                </span>
                <select className="pd-select dk-small" style={{ maxWidth: 190 }} aria-label={t('d.k4.unusedOf', { feature: t(`d.k4.f.${f}`), pool: poolName })} value={pool.unusedGoesTo?.[f] ?? ''} onChange={(e) => setUnused(f, e.target.value as UnusedGoesTo | '')}>
                  <option value="">{t('d.k4.defaultIs', { what: t(`d.k4.goes.${DEFAULT_UNUSED_GOES_TO[f]}`) })}</option>
                  {UNUSED_CHOICES.map((u) => (
                    <option key={u} value={u}>
                      {t(`d.k4.goes.${u}`)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {bad.has(f) ? <span className="pd-error">{t('d.k4.err.featureOver', { feature: t(`d.k4.f.${f}`), n: count(f), spaces: pool.spaces })}</span> : null}
          </div>
        ))}
      </div>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={isReducedMobilityOnly(pool.restrictedTo)}
          disabled={!!pool.restrictedTo && !isReducedMobilityOnly(pool.restrictedTo)}
          onChange={(e) => {
            const { restrictedTo: _r, ...rest } = pool;
            onChange(e.target.checked ? { ...rest, restrictedTo: REDUCED_MOBILITY } : rest);
          }}
        />
        {t('d.k4.onlyRmBox')}
      </label>
    </fieldset>
  );
}
