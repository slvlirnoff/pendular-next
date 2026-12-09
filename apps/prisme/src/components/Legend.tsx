import { useWords, type Key } from '../i18n/index.js';
import { BAND_FROM, WAYS, layerSwatches, type Layer, type Way } from '../lib/stats.js';

/**
 * What the colours of the map mean, for the layer shown. `limit`: the minutes the layer stops
 * at (those allowed door to door, or the ones accepted on foot or by bike); `ways`: the ways
 * that count on the map of the best way.
 */
export function Legend({ layer, limit, ways = WAYS, network = '', own, beyond = true, selected = false, still = false }: { layer: Layer; limit: number; ways?: readonly Way[]; network?: string; own: boolean; beyond?: boolean; /** Some hectares of the selection are outside what the layer counts. */ selected?: boolean; /** On paper: nothing to click. */ still?: boolean }) {
  const { t } = useWords();
  const s = layerSwatches(layer);
  const key = (c: string, text: string) => (
    <span className="key" key={c}>
      <span className="sw" style={{ background: `var(--${c})` }} />
      {text}
    </span>
  );
  const banded = layer === 'time' || layer === 'car' || layer === 'bike' || layer === 'ebike' || layer === 'walk';
  return (
    <div className="legend">
      <b>{t(`legend.${layer}`, { network })}</b>
      <div className="row">
        {/* Only the bands the minutes allowed leave on the map. */}
        {banded && s.slice(1).map((_, k) => k + 1).filter((i) => !beyond || BAND_FROM[i - 1]! < limit).map((i) => key(s[i]!, t(`band.${i}` as Key)))}
        {banded && beyond && key('cell-base', t('band.beyond', { d: limit }))}
        {layer === 'best' && ways.map((w) => key(s[WAYS.indexOf(w) + 1]!, t(`best.${w}`)))}
        {layer === 'best' && key('cell-base', t('legend.none'))}
        {(layer === 'zones' || layer === 'zones2') && [1, 2, 3, 4, 5, 6, 7, 8].map((i) => key(s[i]!, t(`zone.c${i}` as Key)))}
        {(layer === 'zones' || layer === 'zones2') && key('cell-dim', t('zone.out', { network }))}
        {layer === 'ratio' && [0, 1, 2, 3, 4].map((i) => key(s[i + 1]!, t(`ratio.${i}` as Key)))}
        {(layer === 'rail' || layer === 'ride') && (
          <>
            {key(s[1]!, t('gain.car'))}
            {key(s[2]!, t('gain.pt'))}
            <span className="key">
              <span className="ring" style={{ borderColor: `var(--${s[1]})` }} />
              {t(still ? 'legend.park.still' : 'legend.park')}
            </span>
          </>
        )}
        {selected && key('cell-sel', t('legend.sel'))}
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
