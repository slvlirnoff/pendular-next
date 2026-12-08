import type { Field } from '@pareto/reach/types';
import { useWords } from '../i18n/index.js';
import { DIMS, type Dim, type Slices } from '../lib/stats.js';
import { sliceText } from '../lib/figures.js';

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
