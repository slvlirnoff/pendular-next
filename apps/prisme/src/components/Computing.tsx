import type { Stage } from '@pareto/reach/types';
import { useWords } from '../i18n/index.js';

export type Progress = Partial<Record<Stage, { done: number; total: number }>>;

/** How much each stage weighs in the whole: about its share of the wait. */
const WEIGHT: Record<Stage, number> = { transit: 0.5, car: 0.25, bike: 0.05, hectares: 0.17, parks: 0.03 };
/** In the order they usually end: the walk and the bikes in a second or two, the car and the timetable in 10 to 35 s, then the consolidation (each hectare's time by public transport, from the walk to its stops and
 * the timetable from them: it waits for the timetable) and the car parks (for both). */
const STAGES: Stage[] = ['bike', 'car', 'transit', 'hectares', 'parks'];

export function overall(p: Progress): number {
  let s = 0;
  for (const k of STAGES) {
    const st = p[k];
    if (st && st.total > 0) s += WEIGHT[k] * Math.min(1, st.done / st.total);
  }
  return s;
}

/** While the field is computed: the stages, and one bar for the whole. The map behind fills with hectares. */
export function Computing({ name, progress, onCancel }: { name: string; progress: Progress; onCancel: () => void }) {
  const { t } = useWords();
  const pct = Math.round(overall(progress) * 100);
  return (
    <div className="computing">
      <h2>{name}</h2>
      <div className="bar-track" role="progressbar" aria-label={t('computing')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <i style={{ width: `${Math.max(2, pct)}%` }} />
      </div>
      <ul className="stages">
        {STAGES.map((k) => {
          const st = progress[k];
          const state = !st ? 'todo' : st.done >= st.total ? 'done' : 'doing';
          return (
            <li key={k} className={`is-${state}`}>
              <span className="dot" aria-hidden="true" />
              {t(`stage.${k}`)}
              {state === 'doing' && st && st.total > 1 && <small>{Math.round((st.done / st.total) * 100)} %</small>}
            </li>
          );
        })}
      </ul>
      <button type="button" className="link" onClick={onCancel}>
        {t('cancel')}
      </button>
    </div>
  );
}
