import type { Field } from '@pareto/reach/types';
import { useWords, type Key, type T } from '../i18n/index.js';
import { DIMS, WAYS, ZONES_MORE, type Dim, type Slices } from '../lib/stats.js';
import { parkName } from './Charts.js';

/** What the selection of a chart says: "30 to 40 minutes", "Direct, 1", "Yvonand, Moudon". */
export function sliceText(dim: Dim, values: number[], t: T, field: Field): string {
  const v = [...values].sort((a, b) => a - b);
  const list = (name: (x: number) => string): string => v.map(name).join(', ');
  if (dim === 'best') return list((x) => t(`best.${WAYS[x] ?? 'car'}`));
  // Outside the network (0) last.
  if (dim === 'zones' || dim === 'zones2') {
    const network = (dim === 'zones' ? field.meta.zones : field.meta.zones2)?.label ?? '';
    return [...v.filter((x) => x > 0), ...v.filter((x) => x === 0)].map((x) => (x === 0 ? t('zone.out', { network }) : x === ZONES_MORE ? t('zones.more', { n: x }) : String(x))).join(', ');
  }
  if (dim === 'dur') {
    // Steps of 5 minutes, those that touch as one range.
    const runs: [number, number][] = [];
    for (const x of v) {
      const last = runs.at(-1);
      if (last && last[1] === x) last[1] = x + 1;
      else runs.push([x, x + 1]);
    }
    return runs.map(([a, b]) => t('range', { a: a * 5, b: b * 5 })).join(', ');
  }
  if (dim === 'ratio') return list((x) => t(`ratio.${x}` as Key));
  if (dim === 'chg') return list((x) => t(`chg.${x}` as Key));
  if (dim === 'frq') return list((x) => t(`frq.${x}` as Key));
  if (dim === 'railCls' || dim === 'rideCls') return list((x) => t(x === 0 ? 'gain.car' : 'gain.pt'));
  return list((x) => parkName((dim === 'railPark' ? field.railParks : field.rideParks)[x]?.name ?? ''));
}

/** The selection, over the map: one label per chart with something selected, each with its way out. */
export function SliceChips({ slices, field, onRemove, onClear }: { slices: Slices; field: Field; onRemove: (dim: Dim) => void; onClear: () => void }) {
  const { t } = useWords();
  const dims = (Object.keys(slices) as Dim[]).filter((d) => DIMS.includes(d) && (slices[d]?.length ?? 0) > 0);
  // With two fare networks, a zone chip says which.
  const name = (d: Dim): string => (field.meta.zones2 && (d === 'zones' || d === 'zones2') ? `${t('slice.zones')} ${(d === 'zones' ? field.meta.zones : field.meta.zones2)?.label ?? ''}` : t(`slice.${d}`));
  if (dims.length === 0) return null;
  return (
    <div className="chips" role="group" aria-label={t('sel.label')}>
      {dims.map((d) => (
        <span className="chip" key={d}>
          <span>
            <b>{name(d)}</b> {sliceText(d, slices[d]!, t, field)}
          </span>
          <button type="button" aria-label={`${t('sel.remove')}: ${name(d)}`} title={t('sel.remove')} onClick={() => onRemove(d)}>
            ×
          </button>
        </span>
      ))}
      {dims.length > 1 && (
        <button type="button" className="chip-clear" onClick={onClear}>
          {t('sel.clear')}
        </button>
      )}
    </div>
  );
}
