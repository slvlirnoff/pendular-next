import { useWords, type Key } from '../i18n/index.js';
import { layerSwatches, type Layer } from '../lib/stats.js';

/** What the colours of the map mean, for the layer shown. */
export function Legend({ layer, D, own, beyond = true, picked = false }: { layer: Layer; D: number; own: boolean; beyond?: boolean; picked?: boolean }) {
  const { t } = useWords();
  const s = layerSwatches(layer);
  const key = (c: string, text: string) => (
    <span className="key" key={c}>
      <span className="sw" style={{ background: `var(--${c})` }} />
      {text}
    </span>
  );
  const banded = layer === 'time' || layer === 'car' || layer === 'bike';
  return (
    <div className="legend">
      <b>{t(`legend.${layer}`)}</b>
      <div className="row">
        {/* Only the bands the minutes allowed leave on the map. */}
        {banded && [1, 2, 3, 4, 5].filter((i) => !beyond || [0, 15, 30, 45, 60][i - 1]! < D).map((i) => key(s[i]!, t(`band.${i}` as Key)))}
        {banded && beyond && key('cell-base', t('band.beyond', { d: D }))}
        {layer === 'ratio' && [0, 1, 2, 3, 4].map((i) => key(s[i + 1]!, t(`ratio.${i}` as Key)))}
        {(layer === 'rail' || layer === 'ride') && (
          <>
            {key(s[1]!, t('gain.car'))}
            {key(s[2]!, t('gain.pt'))}
            {picked && key('cell-dim', t(layer === 'ride' ? 'legend.other.ride' : 'legend.other'))}
            <span className="key">
              <span className="ring" style={{ borderColor: `var(--${s[1]})` }} />
              {t('legend.park')}
            </span>
          </>
        )}
        {own && (
          <span className="key">
            <span className="dot-key" />
            {t('legend.own')}
          </span>
        )}
      </div>
    </div>
  );
}
